#!/usr/bin/env python3
"""Build state Interstate coverage from official FHWA and Census sources.

Requires pyshp. The output is a static artifact used by the browser; route
length is FHWA's reported public-road mileage, not a sum of TIGER line shapes.
"""

import io
import json
import math
import urllib.parse
import urllib.request
import zipfile
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

import shapefile


FHWA_SOURCE = "https://datahub.transportation.gov/resource/3hqe-sh4k.json"
CENSUS_SOURCE = "https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_state_5m.zip"
OUTPUT = Path(__file__).resolve().parents[1] / "public/data/interstate_coverage_2025.json"
SQ_METERS_PER_SQ_MILE = 2_589_988.110336
YEAR = 2025

# Census state FIPS codes for the 50 states and District of Columbia. Puerto
# Rico and the island areas are deliberately outside the map's scope.
INCLUDED_FIPS = {
    "01", "02", "04", "05", "06", "08", "09", "10", "11", "12", "13",
    "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25",
    "26", "27", "28", "29", "30", "31", "32", "33", "34", "35", "36",
    "37", "38", "39", "40", "41", "42", "44", "45", "46", "47", "48",
    "49", "50", "51", "53", "54", "55", "56",
}


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "geo-info-desk-data-builder/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response:
        return response.read()


def fhwa_miles():
    query = urllib.parse.urlencode({"year": str(YEAR), "fclass": "Interstate", "$limit": "500"})
    rows = json.loads(download(f"{FHWA_SOURCE}?{query}"))
    totals = defaultdict(float)
    areas = defaultdict(set)
    for row in rows:
        if row.get("year") != str(YEAR) or row.get("fclass") != "Interstate":
            raise ValueError(f"Unexpected FHWA row: {row}")
        area = row.get("area")
        if area not in ("Rural", "Urban"):
            raise ValueError(f"Unexpected FHWA area: {area}")
        state = row["state"]
        if area in areas[state]:
            raise ValueError(f"Duplicate FHWA row: {state}, {area}")
        areas[state].add(area)
        miles = float(row["miles"])
        if not math.isfinite(miles) or miles < 0:
            raise ValueError(f"Invalid FHWA miles: {state}, {miles}")
        totals[state] += miles
    if not rows or any(parts != {"Rural", "Urban"} for parts in areas.values()):
        raise ValueError("Incomplete FHWA rural/urban Interstate records")
    return totals


def census_states():
    archive = zipfile.ZipFile(io.BytesIO(download(CENSUS_SOURCE)))
    base = "cb_2025_us_state_5m"
    reader = shapefile.Reader(
        shp=io.BytesIO(archive.read(base + ".shp")),
        shx=io.BytesIO(archive.read(base + ".shx")),
        dbf=io.BytesIO(archive.read(base + ".dbf")),
    )
    states = []
    for shape_record in reader.iterShapeRecords():
        record = shape_record.record.as_dict()
        if record["STATEFP"] not in INCLUDED_FIPS:
            continue
        land_sq_mi = record["ALAND"] / SQ_METERS_PER_SQ_MILE
        if land_sq_mi <= 0:
            raise ValueError(f"Invalid Census land area: {record['NAME']}")
        states.append({
            "fips": record["STATEFP"],
            "postal": record["STUSPS"],
            "name": record["NAME"],
            "land_sq_mi": round(land_sq_mi, 1),
            "geometry": shape_record.shape.__geo_interface__,
        })
    if len(states) != 51 or {state["fips"] for state in states} != INCLUDED_FIPS:
        raise ValueError(f"Expected 50 states + DC; found {len(states)}")
    return states


def build():
    route_miles = fhwa_miles()
    states = census_states()
    for state in states:
        miles = route_miles.get(state["name"])
        if miles is None:
            raise ValueError(f"No FHWA Interstate value: {state['name']}")
        state["route_miles"] = round(miles, 1)
        state["density"] = round(miles / state["land_sq_mi"] * 1000, 2)
    states.sort(key=lambda state: state["name"])
    return {
        "metadata": {
            "year": YEAR,
            "retrieved_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "fhwa_source": FHWA_SOURCE,
            "census_source": CENSUS_SOURCE,
            "scope": "50 US states and District of Columbia; Puerto Rico and island areas excluded.",
            "method": "Sum FHWA HM-20 Rural and Urban Interstate road miles for each state. Divide by 2025 Census ALAND converted to square miles and multiply by 1,000. These are reported route miles, not lane-miles, driving distances, or sums of TIGER geometry.",
            "unit": "Interstate route miles per 1,000 square miles of land area",
            "state_count": len(states),
        },
        "states": states,
    }


def main():
    result = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(result['states'])} state records to {OUTPUT}")


if __name__ == "__main__":
    main()
