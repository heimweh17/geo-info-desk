#!/usr/bin/env python3
"""Build FBS road and neutral-site travel datasets for specified seasons.

Generates JSON files like ``public/data/football_travel_2022.json`` containing
per-team travel routes based on sportsdataverse cfbfastR team and schedule
Parquet files. Neutral-site routes are assigned to both participating teams
using reviewed stadium coordinates in football_venue_coordinates.json.

Usage::

    python scripts/build_travel.py --season 2023
    python scripts/build_travel.py --all

The ``--season`` argument generates a single season file; ``--all`` produces
files for 2022-2026. The current season contains completed games only.
"""

from __future__ import annotations

import io
import json
import math
import os
import sys
import argparse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from collections import Counter, defaultdict

import pyarrow.parquet as pq

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
EARTH_RADIUS_MI = 3958.7613
VENUE_CACHE = Path(__file__).with_name("football_venue_coordinates.json")
BASE_TEAMS_URL = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/"
    "cfb/cfb_teams/parquet/cfb_teams_{season}.parquet"
)
BASE_SCHEDULES_URL = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/"
    "cfb/cfb_schedules/parquet/cfb_schedules_{season}.parquet"
)

# ---------------------------------------------------------------------------
# Helper functions (unchanged from original script)
# ---------------------------------------------------------------------------

def fetch_bytes(url: str) -> bytes:
    """Download a URL and return its bytes."""
    print(f"  downloading {url}", file=sys.stderr)
    req = urllib.request.Request(url, headers={"User-Agent": "build_travel/1.0"})
    with urllib.request.urlopen(req) as resp:  # noqa: S310 (official host)
        return resp.read()


def read_parquet_rows(url: str) -> list:
    """Download a parquet file and return it as a list of dict rows."""
    data = fetch_bytes(url)
    table = pq.read_table(io.BytesIO(data))
    return table.to_pylist()


def pick_field(available, *candidates):
    """Return the first candidate present in `available` (case‑insensitive)."""
    lower = {a.lower(): a for a in available}
    for c in candidates:
        if c.lower() in lower:
            return lower[c.lower()]
    return None


def as_bool(v) -> bool | None:
    """Interpret a parquet value as a boolean, or None if unknown."""
    if v is None:
        return None
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return bool(v)
    if isinstance(v, str):
        s = v.strip().lower()
        if s in ("true", "1", "t", "yes", "y"):
            return True
        if s in ("false", "0", "f", "no", "n", ""):
            return False
    return None


def as_coord(v) -> float | None:
    """Interpret a parquet value as a finite coordinate, or None."""
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(f) or f == 0.0:
        return None
    return f


def haversine_miles(lat1, lon1, lat2, lon2) -> float:
    r1, r2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(r1) * math.cos(r2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(math.sqrt(a))

# ---------------------------------------------------------------------------
# Data loaders (unchanged but use season‑specific URLs)
# ---------------------------------------------------------------------------

def load_teams(season: int):
    """Return a mapping ``team_id -> team info`` for the given season."""
    url = BASE_TEAMS_URL.format(season=season)
    rows = read_parquet_rows(url)
    if not rows:
        raise RuntimeError("teams parquet is empty")
    cols = list(rows[0].keys())

    f_id = pick_field(cols, "team_id", "id")
    f_school = pick_field(cols, "school", "team", "name")
    f_conf = pick_field(cols, "conference_short_name", "conference", "conference_name")
    f_fbs = pick_field(cols, "is_fbs", "classification", "division")
    f_lat = pick_field(cols, "latitude", "lat")
    f_lon = pick_field(cols, "longitude", "lon", "lng")
    f_venue = pick_field(cols, "venue_id")
    missing = [n for n, v in {
        "team_id": f_id,
        "school": f_school,
        "latitude": f_lat,
        "longitude": f_lon,
    }.items() if v is None]
    if missing:
        raise RuntimeError(f"teams parquet missing fields {missing}; have {cols}")

    teams = {}
    for r in rows:
        tid = r.get(f_id)
        if tid is None:
            continue
        tid = int(tid)
        conf = str((r.get(f_conf) or "") if f_conf else "").strip()

        is_fbs = False
        if f_fbs:
            v = r.get(f_fbs)
            b = as_bool(v)
            if b is not None and isinstance(v, (bool, int, float)):
                is_fbs = b
            elif isinstance(v, str):
                is_fbs = v.strip().lower() in ("fbs", "i-a", "i a")

        lat = as_coord(r.get(f_lat))
        lon = as_coord(r.get(f_lon))
        if lat is None or lon is None:
            lat = lon = None

        teams[tid] = {
            "name": str(r.get(f_school) or f"team {tid}"),
            "conference": conf,
            "is_fbs": is_fbs,
            "lat": lat,
            "lon": lon,
            "venue_id": r.get(f_venue) if f_venue else None,
        }
    return teams, url


def load_games(season: int):
    """Return completed regular‑season games and source URL for the season."""
    url = BASE_SCHEDULES_URL.format(season=season)
    rows = read_parquet_rows(url)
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
    f_neutral = pick_field(cols, "neutral_site", "neutral")
    f_venue = pick_field(cols, "venue_id")
    f_venue_name = pick_field(cols, "venue", "venue_name")

    missing = [n for n, v in {"home_id": f_home, "away_id": f_away, "week": f_week}.items() if v is None]
    if missing:
        raise RuntimeError(f"schedule parquet missing fields {missing}; have {cols}")

    games = []
    excl_not_regular = 0
    excl_not_completed = 0
    for r in rows:
        # Regular season only.
        if f_stype is not None:
            st = r.get(f_stype)
            if st is not None and str(st).strip().lower() not in ("regular", "regular season"):
                excl_not_regular += 1
                continue
        # Completed only.
        if f_done is not None:
            v = r.get(f_done)
            done = v if isinstance(v, bool) else str(v).strip().lower() in ("true", "1", "completed", "final")
            if not done:
                excl_not_completed += 1
                continue

        home = r.get(f_home)
        away = r.get(f_away)
        if home is None or away is None:
            continue

        def num(x):
            if x is None:
                return None
            try:
                return float(x)
            except (TypeError, ValueError):
                return None

        games.append({
            "game_id": r.get(f_gid) if f_gid else None,
            "home_id": int(home),
            "away_id": int(away),
            "home_points": num(r.get(f_hp)) if f_hp else None,
            "away_points": num(r.get(f_ap)) if f_ap else None,
            "week": int(r.get(f_week)) if r.get(f_week) is not None else 0,
            "start_date": str(r.get(f_start)) if f_start else "",
            "neutral_site": as_bool(r.get(f_neutral)) if f_neutral else None,
            "neutral_field_present": f_neutral is not None,
            "venue_id": r.get(f_venue) if f_venue else None,
            "venue": str(r.get(f_venue_name) or "") if f_venue_name else "",
        })

    return games, {"not_regular_season": excl_not_regular, "not_completed": excl_not_completed}, url

# ---------------------------------------------------------------------------
# Core builder for a single season
# ---------------------------------------------------------------------------

def build_season(season: int):
    out_path = os.path.join("public", "data", f"football_travel_{season}.json")
    os.makedirs(os.path.dirname(out_path), exist_ok=True)

    print(f"Loading teams for {season}...", file=sys.stderr)
    teams, teams_url = load_teams(season)

    print(f"Loading schedule for {season}...", file=sys.stderr)
    games, sched_excl, sched_url = load_games(season)

    with VENUE_CACHE.open(encoding="utf-8") as fh:
        venue_cache = json.load(fh)
    # The team file locates home stadiums; the curated cache covers venues
    # without a college team (NFL stadiums, overseas sites, and other fields).
    venue_coords = {
        str(t["venue_id"]): (t["lat"], t["lon"])
        for t in teams.values()
        if t["venue_id"] and t["lat"] is not None and t["lon"] is not None
    }
    venue_coords.update({
        venue_id: tuple(point)
        for venue_id, point in venue_cache["venues"].items()
    })

    # Some team-file venue IDs are obsolete although their coordinates look
    # current (Baylor, UAB, Hawai'i, etc.). Use each team's most frequent
    # completed, non-neutral regular-season home venue as its trip origin.
    home_venues: dict[int, Counter] = defaultdict(Counter)
    for game in games:
        if game["neutral_site"] is not True and game["venue_id"] is not None:
            home_venues[game["home_id"]][str(game["venue_id"])] += 1
    for team_id, counts in home_venues.items():
        team = teams.get(team_id)
        if team is None or not team["is_fbs"]:
            continue
        actual_venue_id = counts.most_common(1)[0][0]
        if actual_venue_id in venue_coords:
            team["lat"], team["lon"] = venue_coords[actual_venue_id]
            team["venue_id"] = actual_venue_id

    excl = {
        "not_regular_season": sched_excl["not_regular_season"],
        "not_completed": sched_excl["not_completed"],
        "non_fbs_opponent": 0,
        "missing_coordinates": 0,
        "unknown_venue": 0,
        "fbs_teams_without_home_coordinates": sum(
            bool(t["is_fbs"] and t["lat"] is None) for t in teams.values()
        ),
    }

    routes_by_team: dict[int, list] = {}
    included_games = 0
    neutral_games = 0
    missing_venue_ids: dict[str, int] = {}

    for g in games:
        home_id = g["home_id"]
        away_id = g["away_id"]
        home = teams.get(home_id)
        away = teams.get(away_id)
        if home is None or away is None or not (home["is_fbs"] and away["is_fbs"]):
            excl["non_fbs_opponent"] += 1
            continue
        if home["lat"] is None or away["lat"] is None:
            excl["missing_coordinates"] += 1
            continue
        venue_id = str(g["venue_id"]) if g["venue_id"] is not None else ""
        destination = venue_coords.get(venue_id)
        if destination is None:
            excl["unknown_venue"] += 1
            missing_venue_ids[venue_id or "missing"] = missing_venue_ids.get(venue_id or "missing", 0) + 1
            continue

        is_neutral = g["neutral_site"] is True
        included_games += 1
        if is_neutral:
            neutral_games += 1

        def add_route(team_id: int, opponent_id: int, site_role: str):
            team, opponent = teams[team_id], teams[opponent_id]
            one_way = round(haversine_miles(team["lat"], team["lon"], *destination), 1)
            hp, ap = g["home_points"], g["away_points"]
            result = None
            if hp is not None and ap is not None:
                points_for, points_against = (hp, ap) if team_id == home_id else (ap, hp)
                outcome = "W" if points_for > points_against else "L" if points_for < points_against else "T"
                result = {
                    "outcome": outcome,
                    "away_points": int(ap) if ap == int(ap) else ap,
                    "home_points": int(hp) if hp == int(hp) else hp,
                }
            route = {
                "opponent": opponent["name"],
                "opponent_id": opponent_id,
                "opponent_conference": opponent["conference"],
                "week": g["week"],
                "start_date": g["start_date"],
                "game_id": g["game_id"],
                "venue_id": g["venue_id"],
                "venue": g["venue"],
                "neutral_site": is_neutral,
                "site_role": site_role,
                "destination": {"lat": round(destination[0], 5), "lon": round(destination[1], 5)},
                "one_way_miles": one_way,
                "round_trip_miles": round(one_way * 2, 1),
            }
            if result is not None:
                route["result"] = result
            routes_by_team.setdefault(team_id, []).append(route)

        add_route(away_id, home_id, "neutral" if is_neutral else "away")
        # A neutral label means both schools travel to the actual venue.
        # Some non-neutral games are also hosted away from the listed home
        # stadium; count the designated home team's trip when it exceeds 1 mi.
        home_to_venue = haversine_miles(home["lat"], home["lon"], *destination)
        if is_neutral or home_to_venue >= 1:
            add_route(home_id, away_id, "neutral" if is_neutral else "relocated_home")

    team_records = []
    total_route_count = 0
    for team_id in sorted(teams):
        t = teams[team_id]
        if not t["is_fbs"] or t["lat"] is None or t["lon"] is None:
            continue
        routes = routes_by_team.get(team_id, [])
        routes.sort(key=lambda r: (r["week"], r["opponent"], r["opponent_id"]))
        total_route_count += len(routes)
        season_round_trip = round(sum(r["round_trip_miles"] for r in routes), 1)
        season_one_way = round(sum(r["one_way_miles"] for r in routes), 1)
        team_records.append({
            "team_id": team_id,
            "team": t["name"],
            "conference": t["conference"],
            "origin": {"lat": round(t["lat"], 5), "lon": round(t["lon"], 5)},
            "away_games": len(routes),
            "neutral_games": sum(bool(r["neutral_site"]) for r in routes),
            "season_one_way_miles": season_one_way,
            "season_round_trip_miles": season_round_trip,
            "routes": routes,
        })

    team_records.sort(key=lambda rec: (rec["team"], rec["team_id"]))
    as_of_utc = datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")

    output = {
        "season": season,
        "as_of_utc": as_of_utc,
        "season_to_date": season == 2026,
        "sources": {
            "teams_parquet": teams_url,
            "schedules_parquet": sched_url,
            "venue_coordinates": "scripts/football_venue_coordinates.json",
            "venue_coordinates_attribution": venue_cache["source"],
        },
        "methodology": {
            "distance": (
                "Great-circle (haversine) distance in miles between each traveling "
                "team's home venue and the game's actual venue. Earth radius "
                f"{EARTH_RADIUS_MI} mi."
            ),
            "routing": (
                "Each road or neutral-site game is modeled as a round trip from "
                "the team's home venue to the game venue. At neutral sites, both "
                "teams travel. A designated home team's trip to a relocated "
                "non-neutral venue is counted if its distance is at least 1 mile."
            ),
            "scope": (
                f"Completed {season} regular-season games between two FBS teams that "
                "both have usable home-venue and game-venue coordinates."
            ),
            "caveats": [
                "Distances are straight-line great-circle miles, not actual flight or itinerary mileage.",
                "Postseason games and FCS opponents are excluded; teams without usable home coordinates cannot be ranked.",
                "The game venue is joined by ESPN venue ID to team home venues or reviewed OpenStreetMap coordinates; games without a known venue are excluded.",
                "2026 is season-to-date, so its totals are not directly comparable with complete seasons.",
            ],
        },
        "exclusions": excl,
        "unlocated_venue_ids": missing_venue_ids,
        "included_game_count": included_games,
        "neutral_game_count": neutral_games,
        "team_count": len(team_records),
        "route_count": total_route_count,
        "teams": team_records,
    }

    with open(out_path, "w", encoding="utf-8") as fh:
        json.dump(output, fh, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        fh.write("\n")

    print(
        f"wrote {out_path} ({len(team_records)} teams, {total_route_count} routes; excluded {excl})",
        file=sys.stderr,
    )

# ---------------------------------------------------------------------------
# CLI handling
# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="Generate football travel JSON files.")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--season", type=int, choices=[2022, 2023, 2024, 2025, 2026], help="Single season to generate.")
    group.add_argument("--all", action="store_true", help="Generate all seasons 2022-2026.")
    args = parser.parse_args()

    seasons = [args.season] if args.season else [2022, 2023, 2024, 2025, 2026]
    for s in seasons:
        build_season(s)

if __name__ == "__main__":
    main()
