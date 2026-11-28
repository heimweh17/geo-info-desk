#!/usr/bin/env python3
"""Build a 1°×1° gridded summary of US wind turbine data.

The script downloads the U.S. Wind Turbine Database (USWTD) from the official
USGS endpoint using only the Python standard library.  It pages through the
entire dataset (no first‑page shortcut), filters to the 50 states + District of
Columbia, discards records with missing or non‑numeric latitude/longitude, and
aggregates the remaining turbines into 1‑degree latitude/longitude cells.

For each cell the following statistics are computed:

* ``turbine_count`` – number of turbine records in the cell.
* ``total_capacity_kw`` – sum of ``t_cap`` (kilowatts) where the value is
  present and numeric.  Missing capacities are ignored – we never invent a
  value.
* ``min_year`` / ``max_year`` – earliest and latest ``p_year`` (project year)
  seen in the cell (numeric values only).
* ``state_counts`` – mapping from state abbreviation to the number of turbines
  from that state that fall in the cell.

The resulting JSON is written to ``public/data/wind_grid_2026.json`` and includes
metadata about the source URL, the retrieval date, and a short description of
the methodology.  Cells are sorted by latitude then longitude to guarantee a
deterministic output order.
"""

from __future__ import annotations

import json
import math
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Tuple

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
BASE_URL = (
    "https://energy.usgs.gov/api/uswtdb/v1/turbines"
    "?select=case_id,t_state,ylat,xlong,p_year,t_cap&order=case_id.asc"
)
PAGE_LIMIT = 5000
OUTPUT_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / "wind_grid_2026.json"

# 50 states + District of Columbia (ISO 3166‑2 US abbreviations).
US_STATES = {
    "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
    "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
    "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
    "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
    "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "DC",
}

# ---------------------------------------------------------------------------
# Helper functions
# ---------------------------------------------------------------------------

def fetch_page(offset: int) -> List[dict]:
    """Fetch a single page of turbine records starting at ``offset``.

    The API uses ``limit`` and ``offset`` query parameters for pagination.  This
    function returns a list of dictionaries decoded from JSON.  An empty list
    signals that there are no more records.
    """
    url = f"{BASE_URL}&limit={PAGE_LIMIT}&offset={offset}"
    req = urllib.request.Request(url, headers={"User-Agent": "build_wind.py"})
    with urllib.request.urlopen(req, timeout=45) as resp:  # noqa: S310 – official USGS host
        data = resp.read()
    try:
        records = json.loads(data)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"Failed to decode JSON from {url}") from exc
    if not isinstance(records, list):
        raise RuntimeError(f"Unexpected API shape: expected list, got {type(records)}")
    return records


def is_valid_coord(value) -> bool:
    """Return True if *value* can be converted to a float latitude/longitude.
    """
    try:
        return math.isfinite(float(value))
    except (TypeError, ValueError):
        return False


def cell_key(lat: float, lon: float) -> Tuple[int, int]:
    """Return the integer cell indices for a latitude/longitude.
    Cells are 1° × 1° and anchored at integer degrees using ``math.floor``.
    """
    return (math.floor(lat), math.floor(lon))


def aggregate(records: List[dict]) -> List[dict]:
    """Aggregate filtered turbine records into 1° cells.

    Returns a list of cell dictionaries ready for JSON serialization.
    """
    cells: Dict[Tuple[int, int], dict] = {}
    for rec in records:
        state = rec.get("t_state")
        if state not in US_STATES:
            continue
        lat_raw = rec.get("ylat")
        lon_raw = rec.get("xlong")
        if not (is_valid_coord(lat_raw) and is_valid_coord(lon_raw)):
            continue
        lat = float(lat_raw)
        lon = float(lon_raw)
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        cell = cell_key(lat, lon)
        cell_data = cells.setdefault(
            cell,
            {
                "lat": cell[0],
                "lon": cell[1],
                "turbine_count": 0,
                "total_capacity_kw": 0,
                "min_year": None,
                "max_year": None,
                "state_counts": {},
            },
        )
        # Increment turbine count
        cell_data["turbine_count"] += 1
        # Capacity (t_cap) – optional
        cap_raw = rec.get("t_cap")
        if is_valid_coord(cap_raw) and float(cap_raw) >= 0:
            cell_data["total_capacity_kw"] += float(cap_raw)
        # Project year – optional
        year_raw = rec.get("p_year")
        if isinstance(year_raw, (int, float)):
            year = int(year_raw)
        elif isinstance(year_raw, str) and year_raw.isdigit():
            year = int(year_raw)
        else:
            year = None
        if year is not None:
            if cell_data["min_year"] is None or year < cell_data["min_year"]:
                cell_data["min_year"] = year
            if cell_data["max_year"] is None or year > cell_data["max_year"]:
                cell_data["max_year"] = year
        # State count per cell
        sc = cell_data["state_counts"]
        sc[state] = sc.get(state, 0) + 1

    # Convert dict to sorted list
    sorted_cells = sorted(cells.values(), key=lambda c: (c["lat"], c["lon"]))
    return sorted_cells


def main() -> None:
    # Retrieve all records via pagination.
    offset = 0
    all_records: List[dict] = []
    while True:
        batch = fetch_page(offset)
        if not batch:
            break
        all_records.extend(batch)
        offset += len(batch)
        # Defensive: avoid infinite loops if API misbehaves.
        if len(batch) < PAGE_LIMIT:
            break
    if not all_records:
        print("No records retrieved – exiting.", file=sys.stderr)
        sys.exit(1)

    # Aggregate into cells.
    cells = aggregate(all_records)

    payload = {
        "metadata": {
            "source_url": BASE_URL,
            "retrieved_date": datetime.now(timezone.utc).isoformat(),
            "methodology": (
                "Downloaded the USGS Wind Turbine Database via its public API, "
                "paged through all records, filtered to the 50 US states + DC "
                "and records with valid latitude/longitude.  Records were then "
                "binned into 1‑degree latitude/longitude cells.  For each cell "
                "the script counts turbines, sums known capacities (kW), records "
                "the minimum and maximum project year, and tallies per‑state "
                "contributions.  Cells with no capacity or year data simply omit "
                "those fields (null values)."
            ),
            "record_count": len(all_records),
            "cell_count": len(cells),
        },
        "cells": cells,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, indent=2, sort_keys=False)
        fh.write("\n")
    print(f"Wrote {len(cells)} cells to {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
