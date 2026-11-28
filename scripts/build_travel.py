#!/usr/bin/env python3
"""Build a 2025 FBS away-game travel dataset from official 2025 sources.

Reuses the sportsdataverse cfbfastR 2025 teams and schedules parquet URLs from
``scripts/build_territory.py``. Produces:

  public/data/football_travel_2025.json

Model
-----
For every completed 2025 regular-season game between two FBS teams that both
have usable home-venue coordinates, the away team is modeled as traveling from
its own home venue to the opponent's home venue and back. One-way great-circle
distance (miles, haversine) is recorded per route; each team's season round-trip
total is the sum of ``2 * one_way`` over its away games.

Caveats (documented in the output under ``methodology`` / ``exclusions``)
------------------------------------------------------------------------
* Routes use the scheduled home team's venue coordinates only when the game's
  venue ID matches that home venue ID. Neutral-site and unmatched-venue games
  are excluded. The source does not carry per-game venue coordinates.
* Distances are straight-line great-circle miles between venue coordinates, not
  actual itinerary/flight mileage.
* Only FBS-vs-FBS games are included; games involving a non-FBS opponent or a
  team without usable coordinates are excluded and counted.

Dependencies: pyarrow. Everything else is standard library. This script writes
only the one runtime output above; run it from the repo root. It performs no
shell commands and only downloads the two fixed parquet URLs.
"""

from __future__ import annotations

import io
import json
import math
import os
import sys
import urllib.request

import pyarrow.parquet as pq

# ---------------------------------------------------------------------------
# Sources (identical to scripts/build_territory.py)
# ---------------------------------------------------------------------------
TEAMS_PARQUET = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/"
    "cfb/cfb_teams/parquet/cfb_teams_2025.parquet"
)
SCHEDULES_PARQUET = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/"
    "cfb/cfb_schedules/parquet/cfb_schedules_2025.parquet"
)

OUT_TRAVEL = os.path.join("public", "data", "football_travel_2025.json")

# Mean Earth radius in miles (great-circle distance).
EARTH_RADIUS_MI = 3958.7613


# ---------------------------------------------------------------------------
# Download / parquet helpers
# ---------------------------------------------------------------------------
def fetch_bytes(url: str) -> bytes:
    """Download a URL and return its bytes."""
    print(f"  downloading {url}", file=sys.stderr)
    req = urllib.request.Request(url, headers={"User-Agent": "build_travel/1.0"})
    with urllib.request.urlopen(req) as resp:  # noqa: S310 (fixed official hosts)
        return resp.read()


def read_parquet_rows(url: str) -> list:
    """Download a parquet file and return it as a list of dict rows."""
    data = fetch_bytes(url)
    table = pq.read_table(io.BytesIO(data))
    return table.to_pylist()


def pick_field(available, *candidates):
    """Return the first candidate present in `available` (case-insensitive)."""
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
    if not math.isfinite(f):
        return None
    # 0/0 is the sentinel for "no venue" in these feeds; treat as missing.
    if f == 0.0:
        return None
    return f


# ---------------------------------------------------------------------------
# Loaders
# ---------------------------------------------------------------------------
def load_teams():
    """Return {team_id: {"name", "conference", "is_fbs", "lat", "lon"}}.

    lat/lon are None when the team has no usable home-venue coordinates.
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
    f_venue = pick_field(cols, "venue_id")
    missing = [n for n, v in {
        "team_id": f_id, "school": f_school, "latitude": f_lat, "longitude": f_lon,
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
    return teams


def load_games():
    """Return completed 2025 regular-season games with parsed fields.

    Each game dict: home_id, away_id, home_points, away_points (float or None),
    week, start_date, neutral_site (bool or None), game_id.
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
    f_neutral = pick_field(cols, "neutral_site", "neutral")
    f_venue = pick_field(cols, "venue_id")
    missing = [n for n, v in {
        "home_id": f_home, "away_id": f_away, "week": f_week,
    }.items() if v is None]
    if missing:
        raise RuntimeError(f"schedule parquet missing fields {missing}; have {cols}")

    games = []
    excluded_not_regular = 0
    excluded_not_completed = 0
    for r in rows:
        # Regular season only.
        if f_stype is not None:
            st = r.get(f_stype)
            if st is not None and str(st).strip().lower() not in (
                "regular", "regular season"
            ):
                excluded_not_regular += 1
                continue
        # Completed only.
        if f_done is not None:
            v = r.get(f_done)
            done = v if isinstance(v, bool) else str(v).strip().lower() in (
                "true", "1", "completed", "final"
            )
            if not done:
                excluded_not_completed += 1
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
        })

    return games, {
        "not_regular_season": excluded_not_regular,
        "not_completed": excluded_not_completed,
    }


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------
def haversine_miles(lat1, lon1, lat2, lon2) -> float:
    r1, r2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat / 2) ** 2 + math.cos(r1) * math.cos(r2) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_RADIUS_MI * math.asin(math.sqrt(a))


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    os.makedirs(os.path.dirname(OUT_TRAVEL), exist_ok=True)

    print("Loading teams...", file=sys.stderr)
    teams = load_teams()

    print("Loading schedule...", file=sys.stderr)
    games, sched_excl = load_games()

    # Exclusion counters.
    excl = {
        "not_regular_season": sched_excl["not_regular_season"],
        "not_completed": sched_excl["not_completed"],
        "neutral_site": 0,
        "non_fbs_opponent": 0,
        "missing_coordinates": 0,
        "different_or_unknown_venue": 0,
    }

    # Accumulate per-team away routes keyed by away_id.
    routes_by_team: dict[int, list] = {}

    for g in games:
        home_id = g["home_id"]
        away_id = g["away_id"]
        home = teams.get(home_id)
        away = teams.get(away_id)
        if home is None or away is None:
            excl["non_fbs_opponent"] += 1
            continue

        # Neutral-site / unconfirmed-venue games are excluded. The feed does not
        # carry a reliable actual per-game venue coordinate, so a neutral game
        # cannot be routed to the scheduled home venue without fabricating it.
        if g["neutral_site"] is True:
            excl["neutral_site"] += 1
            continue

        # A nominal home team can host at a different stadium. Require the
        # scheduled game venue to match that team's listed home venue.
        if not g["venue_id"] or not home["venue_id"] or str(g["venue_id"]) != str(home["venue_id"]):
            excl["different_or_unknown_venue"] += 1
            continue

        # FBS-vs-FBS only.
        if not (home["is_fbs"] and away["is_fbs"]):
            excl["non_fbs_opponent"] += 1
            continue

        # Both venues need usable coordinates.
        if home["lat"] is None or away["lat"] is None:
            excl["missing_coordinates"] += 1
            continue

        one_way = haversine_miles(away["lat"], away["lon"], home["lat"], home["lon"])
        one_way = round(one_way, 1)

        # Result from the away team's perspective, only when both scores exist.
        result = None
        hp, ap = g["home_points"], g["away_points"]
        if hp is not None and ap is not None:
            if ap > hp:
                outcome = "W"
            elif ap < hp:
                outcome = "L"
            else:
                outcome = "T"
            result = {
                "outcome": outcome,
                "away_points": int(ap) if ap == int(ap) else ap,
                "home_points": int(hp) if hp == int(hp) else hp,
            }

        route = {
            "opponent": home["name"],
            "opponent_id": home_id,
            "opponent_conference": home["conference"],
            "week": g["week"],
            "start_date": g["start_date"],
            "destination": {
                "lat": round(home["lat"], 5),
                "lon": round(home["lon"], 5),
            },
            "one_way_miles": one_way,
            "round_trip_miles": round(one_way * 2, 1),
        }
        if result is not None:
            route["result"] = result

        routes_by_team.setdefault(away_id, []).append(route)

    # Build deterministic, sorted team records.
    team_records = []
    total_route_count = 0
    for away_id in sorted(routes_by_team):
        t = teams[away_id]
        routes = routes_by_team[away_id]
        # Sort routes by (week, opponent, opponent_id) for determinism.
        routes.sort(key=lambda r: (r["week"], r["opponent"], r["opponent_id"]))
        total_route_count += len(routes)
        season_round_trip = round(sum(r["round_trip_miles"] for r in routes), 1)
        season_one_way = round(sum(r["one_way_miles"] for r in routes), 1)
        team_records.append({
            "team_id": away_id,
            "team": t["name"],
            "conference": t["conference"],
            "origin": {
                "lat": round(t["lat"], 5),
                "lon": round(t["lon"], 5),
            },
            "away_games": len(routes),
            "season_one_way_miles": season_one_way,
            "season_round_trip_miles": season_round_trip,
            "routes": routes,
        })

    # Sort teams by name, then id, for stable output regardless of id order.
    team_records.sort(key=lambda rec: (rec["team"], rec["team_id"]))

    any_neutral_flag = any(g["neutral_field_present"] for g in games)

    output = {
        "season": 2025,
        "sources": {
            "teams_parquet": TEAMS_PARQUET,
            "schedules_parquet": SCHEDULES_PARQUET,
        },
        "methodology": {
            "distance": (
                "Great-circle (haversine) distance in miles between the away "
                "team's home-venue coordinates and the scheduled home team's "
                "home-venue coordinates. Earth radius "
                f"{EARTH_RADIUS_MI} mi."
            ),
            "routing": (
                "Each away game is modeled as a round trip from the away team's "
                "home venue to the opponent's home venue (one_way_miles doubled)."
            ),
            "scope": (
                "Completed 2025 regular-season games between two FBS teams that "
                "both have usable venue coordinates."
            ),
            "caveats": [
                "Distances are straight-line great-circle miles, not actual "
                "flight or itinerary mileage.",
                "The schedule venue ID must match the scheduled home team's "
                "listed venue ID. The source has no per-game venue coordinate; "
                "neutral-site and unmatched-venue games are excluded.",
                (
                    "A neutral_site flag was present in the schedule data and "
                    "honored for exclusion."
                    if any_neutral_flag else
                    "No neutral_site flag was present in the schedule data; "
                    "games were assumed to be at the home venue and neutral-site "
                    "games could not be programmatically excluded."
                ),
            ],
        },
        "exclusions": excl,
        "team_count": len(team_records),
        "route_count": total_route_count,
        "teams": team_records,
    }

    with open(OUT_TRAVEL, "w", encoding="utf-8") as fh:
        json.dump(output, fh, ensure_ascii=False, sort_keys=True,
                  separators=(",", ":"))
        fh.write("\n")

    print(
        f"wrote {OUT_TRAVEL} "
        f"({len(team_records)} teams, {total_route_count} routes; "
        f"excluded {excl})",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
