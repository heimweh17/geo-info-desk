#!/usr/bin/env python3
"""Build a map-ready index of repeated US place names from Census Gazetteer."""

import csv
import io
import json
import re
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

SOURCE_URL = (
    "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/"
    "2025_Gazetteer/2025_Gaz_place_national.zip"
)
OUTPUT = Path(__file__).resolve().parents[1] / "public/data/repeated_places.json"
SUFFIX = re.compile(r"\s+(?:city|town|village|borough|CDP|municipality)$", re.I)


def base_name(full_name):
    return SUFFIX.sub("", full_name.strip()).strip()


def build(rows):
    grouped = defaultdict(list)
    seen = set()
    for row in rows:
        geoid = row["GEOID"]
        if geoid in seen:
            continue
        seen.add(geoid)
        name = base_name(row["NAME"])
        if not name:
            continue
        try:
            lat, lon = float(row["INTPTLAT"]), float(row["INTPTLONG"])
        except (ValueError, KeyError):
            continue
        grouped[name].append({"state": row["USPS"], "lat": lat, "lon": lon})

    places = []
    for name, points in grouped.items():
        if len({point["state"] for point in points}) < 2:
            continue
        points.sort(key=lambda point: (point["state"], point["lat"], point["lon"]))
        places.append({"name": name, "count": len(points), "states": points})
    places.sort(key=lambda place: (-place["count"], place["name"]))
    return {"source": SOURCE_URL, "year": 2025, "definition": "Same base name in at least two states or territories; count is Census place records.", "places": places}


def main():
    with urllib.request.urlopen(SOURCE_URL, timeout=30) as response:
        archive = zipfile.ZipFile(io.BytesIO(response.read()))
    with archive.open("2025_Gaz_place_national.txt") as file:
        text = io.TextIOWrapper(file, encoding="utf-8-sig")
        result = build(csv.DictReader(text, delimiter="|"))
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(result['places'])} repeated names to {OUTPUT}")


if __name__ == "__main__":
    main()
