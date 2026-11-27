#!/usr/bin/env python3
"""Build a compact 2025 SEC hometown map from public sportsdataverse files.

Build dependency: pyarrow (only used to read the published team Parquet file).
"""

import csv
import io
import json
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import pyarrow.parquet as parquet

ROSTERS_URL = "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-data/master/rosters/csv/cfb_rosters_2025.csv"
TEAMS_URL = "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/cfb/cfb_teams/parquet/cfb_teams_2025.parquet"
OUTPUT = Path(__file__).resolve().parents[1] / "public/data/sec_hometowns_2025.json"


def get(url):
    request = urllib.request.Request(url, headers={"User-Agent": "geo-info-desk-data-builder"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def coordinate(value):
    try:
        number = float(value)
        return number if -180 <= number <= 180 else None
    except (TypeError, ValueError):
        return None


def build():
    teams = parquet.read_table(io.BytesIO(get(TEAMS_URL))).to_pylist()
    teams = {team["school"]: team for team in teams if team["conference_short_name"] == "SEC" and team["is_fbs"] and team["latitude"] is not None and team["longitude"] is not None}
    rosters = csv.DictReader(io.StringIO(get(ROSTERS_URL).decode("utf-8-sig")))
    grouped = defaultdict(lambda: defaultdict(int))
    totals = Counter()
    missing = Counter()
    non_us_unmapped = Counter()
    seen = set()
    for player in rosters:
        school = player["team"]
        if school not in teams:
            continue
        identity = (school, player["athlete_id"])
        if identity in seen:
            continue
        seen.add(identity)
        totals[school] += 1
        lat, lon = coordinate(player["home_latitude"]), coordinate(player["home_longitude"])
        city = player["home_city"].strip()
        state = player["home_state"].strip()
        country = player["home_country"].strip()
        if lat is None or lon is None or not city:
            missing[school] += 1
            if country not in ("USA", "", "NA"):
                non_us_unmapped[school] += 1
            continue
        grouped[school][(city, state, country, round(lat, 5), round(lon, 5))] += 1

    output = []
    for school, team in sorted(teams.items()):
        locations = [
            {"city": city, "state": state, "country": country, "lat": lat, "lon": lon, "players": count}
            for (city, state, country, lat, lon), count in grouped[school].items()
        ]
        locations.sort(key=lambda location: (-location["players"], location["city"], location["state"]))
        output.append({"school": school, "state": team["state"], "venue": team["venue_name"], "lat": team["latitude"], "lon": team["longitude"], "roster": totals[school], "missing_coordinates": missing[school], "non_us_unmapped": non_us_unmapped[school], "locations": locations})
    return {"season": 2025, "rosters_source": ROSTERS_URL, "teams_source": TEAMS_URL, "teams": output}


def main():
    data = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(data['teams'])} SEC teams to {OUTPUT}")


if __name__ == "__main__":
    main()
