#!/usr/bin/env python3
"""Build college-football territory data from official 2025 sources.

Downloads the 2025 Census county cartographic shapefile and county gazetteer,
plus sportsdataverse cfbfastR 2025 teams and schedules parquet. Produces:

  public/data/counties_2025.geojson          county geometry (50 states + DC)
  public/data/football_territory_2025.json   preseason + weekly ownership

Territory rule ("college football risk"): every county starts owned by the
nearest FBS team (preseason). It is additionally tagged with the nearest Power-4
team (SEC, ACC, Big Ten, Big 12). Completed regular-season games are replayed in
(start_date, game_id) order; the winner takes every county currently owned by the
loser, including when an FCS team beats an FBS team. A snapshot of ownership is
emitted per schedule week.

Dependencies: pyarrow, pyshp (shapefile). Everything else is standard library.
This script writes only the two runtime outputs above; run it from the repo root.
"""

from __future__ import annotations

import io
import json
import math
import os
import sys
import urllib.request
import zipfile
from collections import defaultdict

import pyarrow.parquet as pq
import shapefile  # pyshp

# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------
COUNTY_SHP_ZIP = (
    "https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_5m.zip"
)
GAZETTEER_ZIP = (
    "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/"
    "2025_Gazetteer/2025_Gaz_counties_national.zip"
)
TEAMS_PARQUET = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/"
    "cfb/cfb_teams/parquet/cfb_teams_2025.parquet"
)
SCHEDULES_PARQUET = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/"
    "cfb/cfb_schedules/parquet/cfb_schedules_2025.parquet"
)

OUT_GEOJSON = os.path.join("public", "data", "counties_2025.geojson")
OUT_TERRITORY = os.path.join("public", "data", "football_territory_2025.json")

# FIPS codes to keep: 50 states + DC (11). Exclude PR (72) and other territories.
EXCLUDED_STATE_FIPS = {
    "60", "66", "69", "72", "78",  # AS, GU, MP, PR, VI
}

# Power-4 conferences (normalized to lowercase for matching).
P4_CONFERENCES = {"sec", "acc", "big ten", "big 12"}

EARTH_RADIUS_KM = 6371.0088


# ---------------------------------------------------------------------------
# Download helpers
# ---------------------------------------------------------------------------
def fetch_bytes(url: str) -> bytes:
    """Download a URL and return its bytes."""
    print(f"  downloading {url}", file=sys.stderr)
    req = urllib.request.Request(url, headers={"User-Agent": "build_territory/1.0"})
    with urllib.request.urlopen(req) as resp:  # noqa: S310 (fixed official hosts)
        return resp.read()


def open_shapefile_from_zip(zip_bytes: bytes) -> shapefile.Reader:
    """Open a pyshp Reader from the .shp/.dbf/.shx members of a zip archive."""
    zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    members = {}
    for name in zf.namelist():
        ext = os.path.splitext(name)[1].lower()
        if ext in (".shp", ".dbf", ".shx"):
            members[ext] = io.BytesIO(zf.read(name))
    if ".shp" not in members or ".dbf" not in members:
        raise RuntimeError("shapefile zip missing .shp or .dbf")
    return shapefile.Reader(
        shp=members[".shp"],
        dbf=members[".dbf"],
        shx=members.get(".shx"),
    )


def read_gazetteer(zip_bytes: bytes) -> dict:
    """Return {geoid: (lat, lon)} representative points from the gazetteer.

    The gazetteer is pipe-delimited in the 2025 release. Detect the delimiter
    from its header so the parser also handles earlier tab-delimited releases.
    """
    zf = zipfile.ZipFile(io.BytesIO(zip_bytes))
    txt_name = next(
        (n for n in zf.namelist() if n.lower().endswith(".txt")), None
    )
    if txt_name is None:
        raise RuntimeError("gazetteer zip has no .txt member")
    # Census gazetteer files are latin-1 encoded.
    raw = zf.read(txt_name).decode("latin-1")
    lines = raw.splitlines()
    delimiter = "|" if lines[0].count("|") > lines[0].count("\t") else "\t"
    header = [h.strip() for h in lines[0].split(delimiter)]
    idx = {name: i for i, name in enumerate(header)}

    def col(*candidates):
        for c in candidates:
            if c in idx:
                return idx[c]
        raise KeyError(f"gazetteer missing any of {candidates}; have {header}")

    geoid_i = col("GEOID")
    lat_i = col("INTPTLAT")
    lon_i = col("INTPTLONG", "INTPTLON")

    points = {}
    for line in lines[1:]:
        if not line.strip():
            continue
        parts = line.split(delimiter)
        geoid = parts[geoid_i].strip()
        try:
            lat = float(parts[lat_i].strip())
            lon = float(parts[lon_i].strip())
        except (ValueError, IndexError):
            continue
        points[geoid] = (lat, lon)
    return points


# ---------------------------------------------------------------------------
# Parquet field detection
# ---------------------------------------------------------------------------
def pick_field(available, *candidates):
    """Return the first candidate present in `available` (case-insensitive)."""
    lower = {a.lower(): a for a in available}
    for c in candidates:
        if c.lower() in lower:
            return lower[c.lower()]
    return None


def read_parquet_rows(url: str) -> list:
    """Download a parquet file and return it as a list of dict rows."""
    data = fetch_bytes(url)
    table = pq.read_table(io.BytesIO(data))
    return table.to_pylist()


def load_teams():
    """Return (teams_by_id, meta_list).

    teams_by_id: {team_id: {"name", "conference", "is_fbs", "lat", "lon", "is_p4"}}
    meta_list:   list of team metadata dicts for the browser.
    """
    rows = read_parquet_rows(TEAMS_PARQUET)
    if not rows:
        raise RuntimeError("teams parquet is empty")
    cols = list(rows[0].keys())

    f_id = pick_field(cols, "team_id", "id")
    f_school = pick_field(cols, "school", "team", "name")
    f_conf = pick_field(cols, "conference_short_name", "conference", "conference_name")
    f_fbs = pick_field(cols, "is_fbs", "classification", "division")
    f_lat = pick_field(cols, "latitude", "lat")
    f_lon = pick_field(cols, "longitude", "lon", "lng")
    missing = [n for n, v in {
        "team_id": f_id, "school": f_school, "latitude": f_lat, "longitude": f_lon,
    }.items() if v is None]
    if missing:
        raise RuntimeError(f"teams parquet missing fields {missing}; have {cols}")

    teams_by_id = {}
    meta = []
    for r in rows:
        tid = r.get(f_id)
        if tid is None:
            continue
        tid = int(tid)
        conf_raw = (r.get(f_conf) or "") if f_conf else ""
        conf = str(conf_raw).strip()
        conf_l = conf.lower()

        # is_fbs: accept boolean, or derive from a classification string.
        is_fbs = False
        if f_fbs:
            v = r.get(f_fbs)
            if isinstance(v, bool):
                is_fbs = v
            elif isinstance(v, (int, float)):
                is_fbs = bool(v)
            elif isinstance(v, str):
                is_fbs = v.strip().lower() in ("fbs", "true", "1", "i-a", "i a")
        lat = r.get(f_lat)
        lon = r.get(f_lon)
        if lat is None or lon is None:
            # Team without coordinates cannot win preseason land; keep metadata.
            lat = lon = None
        else:
            lat = float(lat)
            lon = float(lon)
        is_p4 = conf_l in P4_CONFERENCES
        teams_by_id[tid] = {
            "name": str(r.get(f_school) or f"team {tid}"),
            "conference": conf,
            "is_fbs": is_fbs,
            "is_p4": is_p4,
            "lat": lat,
            "lon": lon,
        }
        meta.append({
            "team_id": tid,
            "school": teams_by_id[tid]["name"],
            "conference": conf,
            "is_fbs": is_fbs,
            "is_p4": is_p4,
            "latitude": lat,
            "longitude": lon,
        })
    return teams_by_id, meta


def load_schedule():
    """Return completed regular-season games sorted by (start_date, game_id).

    Each game: {"home_id", "away_id", "home_points", "away_points", "week"}.
    """
    rows = read_parquet_rows(SCHEDULES_PARQUET)
    if not rows:
        raise RuntimeError("schedules parquet is empty")
    cols = list(rows[0].keys())

    f_gid = pick_field(cols, "game_id", "id")
    f_home = pick_field(cols, "home_id", "home_team_id")
    f_away = pick_field(cols, "away_id", "away_team_id")
    f_hp = pick_field(cols, "home_points", "home_score")
    f_ap = pick_field(cols, "away_points", "away_score")
    f_done = pick_field(cols, "completed", "status")
    f_week = pick_field(cols, "week")
    f_stype = pick_field(cols, "season_type")
    f_start = pick_field(cols, "start_date", "start_time", "game_date")
    missing = [n for n, v in {
        "home_id": f_home, "away_id": f_away,
        "home_points": f_hp, "away_points": f_ap, "week": f_week,
    }.items() if v is None]
    if missing:
        raise RuntimeError(f"schedule parquet missing fields {missing}; have {cols}")

    games = []
    for r in rows:
        # Regular season only.
        if f_stype is not None:
            st = r.get(f_stype)
            if st is not None and str(st).strip().lower() not in ("regular", "regular season"):
                continue
        # Completed only.
        if f_done is not None:
            v = r.get(f_done)
            done = v if isinstance(v, bool) else str(v).strip().lower() in (
                "true", "1", "completed", "final"
            )
            if not done:
                continue
        hp = r.get(f_hp)
        ap = r.get(f_ap)
        if hp is None or ap is None:
            continue
        home = r.get(f_home)
        away = r.get(f_away)
        if home is None or away is None:
            continue
        games.append({
            "game_id": r.get(f_gid) if f_gid else None,
            "home_id": int(home),
            "away_id": int(away),
            "home_points": float(hp),
            "away_points": float(ap),
            "week": int(r.get(f_week)) if r.get(f_week) is not None else 0,
            "start_date": str(r.get(f_start)) if f_start else "",
        })

    def sort_key(g):
        gid = g["game_id"]
        gid_key = (0, int(gid)) if isinstance(gid, (int, float)) else (1, str(gid))
        return (g["start_date"] or "", gid_key)

    games.sort(key=sort_key)
    return games


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------
def haversine_km(lat1, lon1, lat2, lon2):
    r1, r2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(r1) * math.cos(r2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def nearest_team(lat, lon, teams, predicate):
    """Return the team_id of the nearest team satisfying predicate, else None."""
    best_id = None
    best_d = float("inf")
    for tid, t in teams.items():
        if t["lat"] is None or t["lon"] is None:
            continue
        if not predicate(t):
            continue
        d = haversine_km(lat, lon, t["lat"], t["lon"])
        if d < best_d:
            best_d = d
            best_id = tid
    return best_id


def shape_record_to_geometry(shp):
    """Convert a pyshp shape to a GeoJSON geometry (Polygon or MultiPolygon).

    pyshp shapefile polygons store exterior rings clockwise and holes
    counter-clockwise. We group rings into polygons by shoelace orientation:
    each clockwise ring starts a new polygon, following CCW rings are its holes.
    """
    pts = shp.points
    parts = list(shp.parts) + [len(pts)]
    rings = []
    for i in range(len(parts) - 1):
        ring = [[float(x), float(y)] for x, y in pts[parts[i]:parts[i + 1]]]
        if len(ring) >= 4:
            rings.append(ring)

    def signed_area(ring):
        s = 0.0
        for i in range(len(ring) - 1):
            x1, y1 = ring[i]
            x2, y2 = ring[i + 1]
            s += x1 * y2 - x2 * y1
        return s / 2.0

    polygons = []
    current = None
    for ring in rings:
        area = signed_area(ring)
        if area < 0:  # clockwise -> exterior ring (shapefile convention)
            if current is not None:
                polygons.append(current)
            current = [ring]
        else:  # counter-clockwise -> hole
            if current is None:
                current = [ring]  # defensive: treat as exterior
            else:
                current.append(ring)
    if current is not None:
        polygons.append(current)

    if len(polygons) == 1:
        return {"type": "Polygon", "coordinates": polygons[0]}
    return {"type": "MultiPolygon", "coordinates": polygons}


def build_counties():
    """Return (features, gazetteer_points).

    features: list of GeoJSON county features (50 states + DC).
    """
    shp_zip = fetch_bytes(COUNTY_SHP_ZIP)
    reader = open_shapefile_from_zip(shp_zip)
    field_names = [f[0] for f in reader.fields[1:]]  # skip DeletionFlag

    f_geoid = pick_field(field_names, "GEOID", "GEOIDFQ")
    f_statefp = pick_field(field_names, "STATEFP", "STATE")
    f_name = pick_field(field_names, "NAMELSAD", "NAME")
    f_name_short = pick_field(field_names, "NAME")

    features = []
    for sr in reader.iterShapeRecords():
        rec = sr.record.as_dict()
        statefp = str(rec.get(f_statefp, "")).zfill(2)
        if statefp in EXCLUDED_STATE_FIPS:
            continue
        geoid = str(rec.get(f_geoid, ""))
        # GEOIDFQ looks like "0500000US01001"; take trailing 5-digit FIPS.
        if "US" in geoid:
            geoid = geoid.split("US")[-1]
        geom = shape_record_to_geometry(sr.shape)
        features.append({
            "type": "Feature",
            "properties": {
                "geoid": geoid,
                "statefp": statefp,
                "name": str(rec.get(f_name_short, rec.get(f_name, ""))),
                "namelsad": str(rec.get(f_name, "")),
            },
            "geometry": geom,
        })
    return features


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    os.makedirs(os.path.dirname(OUT_GEOJSON), exist_ok=True)

    print("Loading teams...", file=sys.stderr)
    teams, team_meta = load_teams()

    print("Loading schedule...", file=sys.stderr)
    games = load_schedule()

    print("Loading county geometry...", file=sys.stderr)
    features = build_counties()

    print("Loading gazetteer...", file=sys.stderr)
    gaz = read_gazetteer(fetch_bytes(GAZETTEER_ZIP))

    # Write county geometry GeoJSON.
    geojson = {"type": "FeatureCollection", "features": features}
    with open(OUT_GEOJSON, "w", encoding="utf-8") as fh:
        json.dump(geojson, fh)
    print(f"wrote {OUT_GEOJSON} ({len(features)} counties)", file=sys.stderr)

    # Preseason assignment: nearest FBS, plus nearest P4 tag.
    county_ids = [f["properties"]["geoid"] for f in features]
    preseason = {}        # geoid -> owner team_id (nearest FBS)
    nearest_p4 = {}       # geoid -> nearest P4 team_id
    missing_points = 0
    for geoid in county_ids:
        pt = gaz.get(geoid)
        if pt is None:
            missing_points += 1
            continue
        lat, lon = pt
        fbs_owner = nearest_team(lat, lon, teams, lambda t: t["is_fbs"])
        p4_owner = nearest_team(lat, lon, teams, lambda t: t["is_p4"])
        if fbs_owner is not None:
            preseason[geoid] = fbs_owner
        if p4_owner is not None:
            nearest_p4[geoid] = p4_owner
    if missing_points:
        print(f"  warning: {missing_points} counties had no gazetteer point",
              file=sys.stderr)

    # Replay games; snapshot ownership per schedule week.
    ownership = dict(preseason)  # geoid -> team_id
    weekly = []                  # list of {"week", "owners": {geoid: team_id}}

    def snapshot(week):
        weekly.append({"week": week, "owners": dict(ownership)})

    # Build reverse index once, maintained incrementally.
    owned_by = defaultdict(set)
    for geoid, tid in ownership.items():
        owned_by[tid].add(geoid)

    weeks_in_order = sorted({g["week"] for g in games})
    games_by_week = defaultdict(list)
    for g in games:
        games_by_week[g["week"]].append(g)

    # Preseason snapshot (week 0).
    snapshot(0)

    for week in weeks_in_order:
        for g in games_by_week[week]:
            if g["home_points"] == g["away_points"]:
                continue  # ties change no ownership
            if g["home_points"] > g["away_points"]:
                winner, loser = g["home_id"], g["away_id"]
            else:
                winner, loser = g["away_id"], g["home_id"]
            # Winner takes all land currently owned by loser.
            lost = owned_by.get(loser)
            if not lost:
                continue
            for geoid in lost:
                ownership[geoid] = winner
                owned_by[winner].add(geoid)
            owned_by[loser] = set()
        snapshot(week)

    territory = {
        "season": 2025,
        "generated_counties": len(features),
        "teams": team_meta,
        "preseason": {
            "owners": preseason,      # nearest FBS
            "nearest_p4": nearest_p4,
        },
        "weeks": weekly,              # week 0 = preseason, then per schedule week
    }
    with open(OUT_TERRITORY, "w", encoding="utf-8") as fh:
        json.dump(territory, fh)
    print(f"wrote {OUT_TERRITORY} "
          f"({len(weekly)} snapshots, {len(team_meta)} teams)", file=sys.stderr)


if __name__ == "__main__":
    main()
