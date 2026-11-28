#!/usr/bin/env python3
"""Build tornado event data for 2025.

Downloads the NOAA NCEI Storm Events details CSV (gzip) for 2025, filters
records to Tornado events occurring in the 50 US states plus the District of
Columbia, validates coordinates, and writes a compact JSON file with the
records and simple aggregates.

Output: ``public/data/tornado_2025.json``
"""

from __future__ import annotations

import csv
import datetime
import gzip
import io
import json
import math
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
SOURCE_URL = (
    "https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/"
    "StormEvents_details-ftp_v1.0_d2025_c20261119.csv.gz"
)

OUTPUT_PATH = (
    Path(__file__).resolve().parent.parent / "public" / "data" / "tornado_2025.json"
)

# 50 states + District of Columbia (full names as appear in the CSV ``STATE`` column)
STATE_NAMES_50DC = {
    "Alabama",
    "Alaska",
    "Arizona",
    "Arkansas",
    "California",
    "Colorado",
    "Connecticut",
    "Delaware",
    "District of Columbia",
    "Florida",
    "Georgia",
    "Hawaii",
    "Idaho",
    "Illinois",
    "Indiana",
    "Iowa",
    "Kansas",
    "Kentucky",
    "Louisiana",
    "Maine",
    "Maryland",
    "Massachusetts",
    "Michigan",
    "Minnesota",
    "Mississippi",
    "Missouri",
    "Montana",
    "Nebraska",
    "Nevada",
    "New Hampshire",
    "New Jersey",
    "New Mexico",
    "New York",
    "North Carolina",
    "North Dakota",
    "Ohio",
    "Oklahoma",
    "Oregon",
    "Pennsylvania",
    "Rhode Island",
    "South Carolina",
    "South Dakota",
    "Tennessee",
    "Texas",
    "Utah",
    "Vermont",
    "Virginia",
    "Washington",
    "West Virginia",
    "Wisconsin",
    "Wyoming",
}

# ---------------------------------------------------------------------------
# Helper functions
# ---------------------------------------------------------------------------

def fetch_gzip_bytes(url: str) -> bytes:
    """Download a gzip file and return its raw bytes.

    Standard‑library ``urllib.request`` is used with a short timeout and a custom
    ``User‑Agent`` header to be polite.
    """
    req = urllib.request.Request(url, headers={"User-Agent": "build_tornado/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:  # noqa: S310 (fixed host)
        return resp.read()


def parse_float(value: str | None) -> float | None:
    try:
        return float(value) if value not in ("", None) else None
    except ValueError:
        return None


def valid_lat_lon(lat: float | None, lon: float | None) -> bool:
    if lat is None or lon is None:
        return False
    return math.isfinite(lat) and math.isfinite(lon) and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0

# ---------------------------------------------------------------------------
# Main processing
# ---------------------------------------------------------------------------

def main() -> None:
    # Download and decompress CSV
    raw_bytes = fetch_gzip_bytes(SOURCE_URL)
    with gzip.GzipFile(fileobj=io.BytesIO(raw_bytes)) as gz:
        text_io = io.TextIOWrapper(gz, encoding="utf-8", newline="\n")
        reader = csv.DictReader(text_io)

        records: list[dict] = []
        ef_counts: defaultdict[str, int] = defaultdict(int)
        month_counts: defaultdict[str, int] = defaultdict(int)
        state_counts: defaultdict[str, int] = defaultdict(int)

        for row in reader:
            if row.get("EVENT_TYPE") != "Tornado":
                continue
            state = (row.get("STATE") or "").strip().title()
            if state not in STATE_NAMES_50DC:
                continue
            # Begin coordinates – required and must be valid.
            beg_lat = parse_float(row.get("BEGIN_LAT"))
            beg_lon = parse_float(row.get("BEGIN_LON"))
            if not valid_lat_lon(beg_lat, beg_lon):
                continue

            # End coordinates – optional; keep only when both present and valid.
            end_lat = parse_float(row.get("END_LAT"))
            end_lon = parse_float(row.get("END_LON"))
            end_valid = valid_lat_lon(end_lat, end_lon)

            # Basic numeric fields – fall back to None if not parsable.
            event_id = int(row["EVENT_ID"]) if row.get("EVENT_ID") else None
            tor_length = parse_float(row.get("TOR_LENGTH"))
            tor_width = parse_float(row.get("TOR_WIDTH"))
            injuries = int(row["INJURIES_DIRECT"]) if row.get("INJURIES_DIRECT") else 0
            deaths = int(row["DEATHS_DIRECT"]) if row.get("DEATHS_DIRECT") else 0

            record: dict = {
                "event_id": event_id,
                "state": state,
                "begin_date_time": row.get("BEGIN_DATE_TIME"),
                "month": row.get("MONTH_NAME"),
                "tor_f_scale": row.get("TOR_F_SCALE") or "",
                "tor_length": tor_length,
                "tor_width": tor_width,
                "begin_lat": round(beg_lat, 6),
                "begin_lon": round(beg_lon, 6),
                "injuries_direct": injuries,
                "deaths_direct": deaths,
            }
            if end_valid:
                record["end_lat"] = round(end_lat, 6)
                record["end_lon"] = round(end_lon, 6)

            records.append(record)

            # Aggregates
            ef_category = record["tor_f_scale"] or "unknown"
            ef_counts[ef_category] += 1
            month = record["month"] or "unknown"
            month_counts[month] += 1
            state_counts[state] += 1

    # NOAA's day-month-year strings need parsing before chronological sorting.
    records.sort(key=lambda r: (
        datetime.datetime.strptime(r["begin_date_time"], "%d-%b-%y %H:%M:%S"),
        r.get("event_id") or 0,
    ))

    # Build final payload
    payload = {
        "metadata": {
            "source": SOURCE_URL,
            "date": datetime.date.today().isoformat(),
            "description": "Tornado events in the US (50 states + DC) for 2025, filtered and validated.",
        },
        "records": records,
        "aggregates": {
            "by_ef_category": dict(sorted(ef_counts.items())),
            "by_month": dict(sorted(month_counts.items())),
            "by_state": dict(sorted(state_counts.items())),
        },
    }

    # Write compact JSON
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"), ensure_ascii=False)
        fh.write("\n")
    print(
        f"Wrote {len(records)} tornado records to {OUTPUT_PATH}",
        file=sys.stderr,
    )


if __name__ == "__main__":
    main()
