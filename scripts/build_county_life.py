#!/usr/bin/env python3
"""Build compact county housing and commuting measures from 2024 ACS 5-year tables.

The Census API now requires a key. Its public, table-based summary files are
downloadable without one. Only 50-state/DC county rows already present in the
atlas county geometry are retained. Estimates are never imputed.
"""

from __future__ import annotations

import csv
import io
import json
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public/data/county_life_2024.json"
COUNTIES = ROOT / "public/data/counties_2025.geojson"
SOURCE_BASE = "https://www2.census.gov/programs-surveys/acs/summary_file/2024/table-based-SF/data/5YRData/"
TABLES = {
    "B19013": ("B19013_E001",),
    "B25077": ("B25077_E001",),
    "B08303": ("B08303_E001", "B08303_E011", "B08303_E012", "B08303_E013"),
    "B08301": ("B08301_E001", "B08301_E021"),
}
COUNTY_GEO_ID = re.compile(r"^0500000US(\d{5})$")


def read_table(table: str, wanted_fips: set[str]) -> tuple[dict[str, dict], str]:
    url = SOURCE_BASE + f"acsdt5y2024-{table.lower()}.dat"
    request = urllib.request.Request(url, headers={"User-Agent": "geo-info-desk-data-builder/1.0"})
    values = {}
    with urllib.request.urlopen(request, timeout=120) as response:
        lines = io.TextIOWrapper(response, encoding="utf-8-sig", newline="")
        reader = csv.DictReader(lines, delimiter="|")
        expected = set(TABLES[table]) | {"GEO_ID"}
        if not expected.issubset(reader.fieldnames or []):
            raise RuntimeError(f"{table} missing fields: {expected - set(reader.fieldnames or [])}")
        for row in reader:
            match = COUNTY_GEO_ID.fullmatch(row["GEO_ID"])
            if match and match.group(1) in wanted_fips:
                fips = match.group(1)
                if fips in values:
                    raise RuntimeError(f"Duplicate {table} county: {fips}")
                values[fips] = {field: row[field] for field in TABLES[table]}
    return values, url


def estimate(value: str | None) -> int | None:
    if value is None or value in ("", "-", "**", "***"):
        return None
    number = int(value)
    # Census special negative codes indicate unavailable/suppressed estimates.
    return number if number >= 0 else None


def percent(numerator: int | None, denominator: int | None) -> float | None:
    if numerator is None or denominator is None or denominator <= 0 or numerator > denominator:
        return None
    return round(100 * numerator / denominator, 1)


def build() -> dict:
    geography = json.loads(COUNTIES.read_text(encoding="utf-8"))
    fips_set = {feature["properties"]["geoid"] for feature in geography["features"]}
    if len(fips_set) != 3144:
        raise RuntimeError(f"Unexpected 50-state/DC county geometry count: {len(fips_set)}")
    tables = {}
    urls = {}
    for name in TABLES:
        tables[name], urls[name] = read_table(name, fips_set)
        if len(tables[name]) < 3100:
            raise RuntimeError(f"Unexpectedly sparse {name} coverage: {len(tables[name])}")

    counties = {}
    for fips in sorted(fips_set):
        housing = tables["B25077"].get(fips, {})
        income = tables["B19013"].get(fips, {})
        commute = tables["B08303"].get(fips, {})
        mode = tables["B08301"].get(fips, {})
        home_value = estimate(housing.get("B25077_E001"))
        household_income = estimate(income.get("B19013_E001"))
        commute_total = estimate(commute.get("B08303_E001"))
        long_bins = [estimate(commute.get(f"B08303_E{i:03}")) for i in (11, 12, 13)]
        long_commuters = sum(long_bins) if all(value is not None for value in long_bins) else None
        workers_total = estimate(mode.get("B08301_E001"))
        worked_from_home = estimate(mode.get("B08301_E021"))
        ratio = round(home_value / household_income, 2) if home_value and household_income else None
        counties[fips] = {
            "home_value": home_value,
            "household_income": household_income,
            "value_income_ratio": ratio,
            "commute_45_plus_pct": percent(long_commuters, commute_total),
            "work_from_home_pct": percent(worked_from_home, workers_total),
            "commuters": commute_total,
            "workers": workers_total,
        }

    coverage = {
        key: sum(record[key] is not None for record in counties.values())
        for key in ("home_value", "household_income", "value_income_ratio", "commute_45_plus_pct", "work_from_home_pct")
    }
    return {
        "metadata": {
            "survey": "2024 ACS 5-year estimates (2020-2024)",
            "retrieved_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "sources": urls,
            "geometry_join": "2025 Census county GEOID, 50 states and DC; no geometry copied",
            "county_count": len(counties),
            "coverage": coverage,
            "definitions": {
                "home_value": "B25077: median value in dollars of owner-occupied housing units",
                "household_income": "B19013: median household income in 2024 inflation-adjusted dollars",
                "value_income_ratio": "B25077 / B19013; rough comparison, not a mortgage affordability measure",
                "commute_45_plus_pct": "100 × (B08303 45–59 + 60–89 + 90+ minute workers) / B08303 total workers with travel time to work",
                "work_from_home_pct": "100 × B08301 worked-from-home workers / B08301 total workers",
            },
            "caveats": "ACS sample estimates have margins of error; the ratios and shares here do not propagate them. Null or Census negative sentinel values remain null. Small counties can have high uncertainty. The housing ratio compares medians from different populations and is not a payment burden.",
        },
        "counties": counties,
    }


def main() -> None:
    data = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(data['counties'])} counties to {OUTPUT}")
    print("Coverage:", data["metadata"]["coverage"])


if __name__ == "__main__":
    main()
