#!/usr/bin/env python3
"""Build county population change, 2020–2025, from one Census PEP vintage.

Both endpoints are July 1 resident population estimates from Vintage 2025,
which keeps the time series on a consistent county geography. This is not a
comparison of the April 1 decennial Census counts.
"""

from __future__ import annotations

import csv
import io
import json
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = (
    "https://www2.census.gov/programs-surveys/popest/datasets/2020-2025/"
    "counties/totals/co-est2025-alldata.csv"
)
SOURCE_PAGE = "https://www.census.gov/data/datasets/time-series/demo/popest/2020s-counties-total.html"
GEOMETRY = ROOT / "public/data/counties_2025.geojson"
OUTPUT = ROOT / "public/data/county_population_change_2025.json"
YEARS = list(range(2020, 2026))


def build() -> dict:
    request = urllib.request.Request(SOURCE, headers={"User-Agent": "geo-info-desk-data-builder/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response:
        data = response.read()
    rows = csv.DictReader(io.StringIO(data.decode("latin-1")))
    county_values = {}
    for row in rows:
        if row["SUMLEV"] != "050":
            continue
        geoid = row["STATE"].zfill(2) + row["COUNTY"].zfill(3)
        populations = [int(row[f"POPESTIMATE{year}"]) for year in YEARS]
        if any(value <= 0 for value in populations):
            raise ValueError(f"Invalid population for county {geoid}")
        change = populations[-1] - populations[0]
        county_values[geoid] = {
            "name": row["CTYNAME"],
            "state": row["STNAME"],
            "population": populations,
            "change": change,
            "change_pct": round(change / populations[0] * 100, 1),
        }

    geometry_ids = {feature["properties"]["geoid"] for feature in json.loads(GEOMETRY.read_text(encoding="utf-8"))["features"]}
    unmatched_geometry = sorted(geometry_ids - county_values.keys())
    extra_counties = sorted(county_values.keys() - geometry_ids)
    if unmatched_geometry or extra_counties:
        raise ValueError(f"County FIPS mismatch: geometry-only={unmatched_geometry[:10]}, data-only={extra_counties[:10]}")
    if len(county_values) != 3144:
        raise ValueError(f"Expected 3,144 county equivalents, got {len(county_values)}")

    return {
        "metadata": {
            "source": SOURCE,
            "source_page": SOURCE_PAGE,
            "retrieved_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "vintage": 2025,
            "years": YEARS,
            "definition": "July 1 resident population estimates for each year, from the same Census Vintage 2025 series. Change is 2025 minus 2020; percentage uses 2020 as denominator.",
            "caveat": "These are revised estimates, not decennial Census counts. County boundaries follow the Census Vintage 2025 series. Rates for very small counties can be volatile.",
            "county_count": len(county_values),
            "geometry_join_count": len(geometry_ids & county_values.keys()),
        },
        "counties": county_values,
    }


def main() -> None:
    result = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(result['counties'])} counties to {OUTPUT}")


if __name__ == "__main__":
    main()
