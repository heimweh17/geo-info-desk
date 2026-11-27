#!/usr/bin/env python3
"""Build per-county mean solar-noon shift data for the US 50 states + DC.

What this computes
------------------
For each county we take a representative interior point (the Gazetteer
``INTPTLAT`` / ``INTPTLONG`` columns) and ask two questions:

1. What IANA time zone governs that point? (via ``timezonefinder``)
2. What is that zone's *standard* UTC offset? (via ``zoneinfo`` evaluated on
   2025-01-15, a winter date on which the whole country is on standard time,
   so no daylight-saving rule is in effect.)

The "mean solar-noon shift" is how far the clock reads from 12:00 at the
instant the mean sun crosses the county's meridian, expressed in minutes::

    shift = (offset_minutes - 4 * longitude_east_positive + 720) % 1440 - 720

where ``offset_minutes`` is the standard UTC offset in minutes (negative for
the Americas) and longitude is in degrees east (negative in the western
hemisphere). The factor 4 is minutes of clock time per degree of longitude
(360 degrees / 1440 minutes). The wrap handles the antimeridian. A positive
shift means mean solar noon happens
*after* 12:00 on the local standard clock (clocks run "ahead" of the sun); a
negative shift means it happens before.

Explicitly omitted
-------------------
* **Equation of time.** We use *mean* solar time, not apparent solar time, so
  the seasonal +/- ~16 minute analemma correction is not applied.
* **Daylight saving time.** We deliberately read the standard-time offset on a
  winter date; summer DST shifts clocks another hour and is ignored here.

Exclusions
----------
* Only the 50 states plus the District of Columbia are kept. Territories
  (Puerto Rico 72, Guam 66, American Samoa 60, Virgin Islands 78, Northern
  Mariana Islands 69) are dropped by state FIPS filter.
* A county is skipped (and counted in ``metadata.skipped``) if
  ``timezonefinder`` returns no zone for its point or if ``zoneinfo`` cannot
  resolve that zone name.

Dependencies
------------
* Python 3.9+ (for the standard-library ``zoneinfo`` module).
* ``timezonefinder`` (``pip install timezonefinder``).
* On Windows, ``zoneinfo`` needs the IANA database: ``pip install tzdata``.
* Standard library only otherwise (``urllib``, ``zipfile``, ``io``, ``csv``,
  ``json``, ``datetime``).

Output
------
Writes ``public/data/solar_counties_2025.json`` relative to the repository
root, sorted by absolute shift (largest first). This script downloads live
Census data at runtime; the generated JSON is produced by running the script,
not committed as part of authoring it.
"""

from __future__ import annotations

import csv
import io
import json
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

GAZETTEER_URL = (
    "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/"
    "2025_Gazetteer/2025_Gaz_counties_national.zip"
)

# Reference instant for the *standard* UTC offset. Mid-January is standard time
# across the entire United States, so no DST rule is active.
STANDARD_DATE = datetime(2025, 1, 15, 12, 0, 0)

# State FIPS codes for the 50 states + DC (11). Everything else (territories)
# is excluded.
STATE_FIPS_5050_DC = {
    "01", "02", "04", "05", "06", "08", "09", "10", "11", "12",
    "13", "15", "16", "17", "18", "19", "20", "21", "22", "23",
    "24", "25", "26", "27", "28", "29", "30", "31", "32", "33",
    "34", "35", "36", "37", "38", "39", "40", "41", "42", "44",
    "45", "46", "47", "48", "49", "50", "51", "53", "54", "55",
    "56",
}

# FIPS -> USPS abbreviation, for the state label.
STATE_ABBR = {
    "01": "AL", "02": "AK", "04": "AZ", "05": "AR", "06": "CA",
    "08": "CO", "09": "CT", "10": "DE", "11": "DC", "12": "FL",
    "13": "GA", "15": "HI", "16": "ID", "17": "IL", "18": "IN",
    "19": "IA", "20": "KS", "21": "KY", "22": "LA", "23": "ME",
    "24": "MD", "25": "MA", "26": "MI", "27": "MN", "28": "MS",
    "29": "MO", "30": "MT", "31": "NE", "32": "NV", "33": "NH",
    "34": "NJ", "35": "NM", "36": "NY", "37": "NC", "38": "ND",
    "39": "OH", "40": "OK", "41": "OR", "42": "PA", "44": "RI",
    "45": "SC", "46": "SD", "47": "TN", "48": "TX", "49": "UT",
    "50": "VT", "51": "VA", "53": "WA", "54": "WV", "55": "WI",
    "56": "WY",
}

OUTPUT_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / (
    "solar_counties_2025.json"
)


def download_gazetteer_bytes(url: str = GAZETTEER_URL) -> bytes:
    """Fetch the Gazetteer ZIP and return the bytes of its single text member."""
    request = Request(url, headers={"User-Agent": "build_solar.py"})
    with urlopen(request) as response:  # noqa: S310 - fixed Census URL
        raw = response.read()
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        # The archive contains one .txt file; find it rather than assume a name.
        names = [n for n in archive.namelist() if n.lower().endswith(".txt")]
        if not names:
            names = archive.namelist()
        with archive.open(names[0]) as member:
            return member.read()


def _normalize_header(name: str) -> str:
    """Strip surrounding whitespace from a Gazetteer header cell."""
    return name.strip()


def parse_gazetteer(data: bytes) -> list[dict[str, str]]:
    """Parse the Gazetteer text into row dicts keyed by normalized headers.

    Robustness notes:
    * The file is tab-delimited but every field (including the header row) is
      padded with surrounding spaces, so each value is ``.strip()``-ed.
    * Some historical/related Census files use ``|`` as the delimiter; we
      sniff the header line to pick ``\\t`` or ``|`` and fall back to tab.
    * Census publishes this file as Latin-1 (``cp1252``); decode leniently.
    """
    text = data.decode("latin-1")
    # Normalize newlines and drop a possible UTF-8/BOM artifact.
    text = text.lstrip("\ufeff").replace("\r\n", "\n").replace("\r", "\n")
    lines = [line for line in text.split("\n") if line.strip() != ""]
    if not lines:
        return []

    header_line = lines[0]
    delimiter = "|" if header_line.count("|") > header_line.count("\t") else "\t"

    reader = csv.reader(lines, delimiter=delimiter)
    raw_rows = list(reader)
    headers = [_normalize_header(h) for h in raw_rows[0]]

    rows: list[dict[str, str]] = []
    for raw in raw_rows[1:]:
        values = [v.strip() for v in raw]
        # Pad/truncate defensively so zip() lines up even on ragged rows.
        if len(values) < len(headers):
            values += [""] * (len(headers) - len(values))
        rows.append(dict(zip(headers, values)))
    return rows


def _get(row: dict[str, str], *candidates: str) -> str:
    """Return the first present, non-empty value among candidate header names."""
    for key in candidates:
        if key in row and row[key] != "":
            return row[key]
    return ""


def build_records(rows: list[dict[str, str]]):
    """Turn parsed rows into solar records plus a skip count."""
    try:
        from timezonefinder import TimezoneFinder
    except ImportError as exc:  # pragma: no cover - dependency guard
        raise SystemExit(
            "timezonefinder is required: pip install timezonefinder"
        ) from exc

    finder = TimezoneFinder()
    records = []
    skipped = 0

    for row in rows:
        geoid = _get(row, "GEOID")
        if len(geoid) < 2:
            continue
        state_fips = geoid[:2]
        if state_fips not in STATE_FIPS_5050_DC:
            continue

        name = _get(row, "NAME")
        lat_raw = _get(row, "INTPTLAT")
        lon_raw = _get(row, "INTPTLONG", "INTPTLON")
        if not lat_raw or not lon_raw:
            skipped += 1
            continue

        try:
            lat = float(lat_raw)
            lon = float(lon_raw)
        except ValueError:
            skipped += 1
            continue

        zone_name = finder.timezone_at(lat=lat, lng=lon)
        if zone_name is None:
            skipped += 1
            continue

        try:
            tz = ZoneInfo(zone_name)
        except ZoneInfoNotFoundError:
            skipped += 1
            continue

        aware = STANDARD_DATE.replace(tzinfo=tz)
        utcoffset = aware.utcoffset()
        if utcoffset is None:
            skipped += 1
            continue
        offset_minutes = utcoffset.total_seconds() / 60.0

        # longitude already east-positive (west is negative) in the Gazetteer.
        # The Aleutians cross the antimeridian: +179 degrees and -181 degrees
        # describe the same meridian. Wrap to the nearest clock day.
        shift_minutes = (offset_minutes - 4.0 * lon + 720.0) % 1440.0 - 720.0

        records.append(
            {
                "geoid": geoid,
                "name": name,
                "state": STATE_ABBR.get(state_fips, state_fips),
                "lat": round(lat, 6),
                "lon": round(lon, 6),
                "timezone": zone_name,
                "standard_offset_minutes": round(offset_minutes, 1),
                "solar_noon_shift_minutes": round(shift_minutes, 2),
            }
        )

    records.sort(key=lambda r: abs(r["solar_noon_shift_minutes"]), reverse=True)
    return records, skipped


def main() -> None:
    data = download_gazetteer_bytes()
    rows = parse_gazetteer(data)
    records, skipped = build_records(rows)

    payload = {
        "metadata": {
            "description": (
                "Mean solar-noon shift per US county (50 states + DC), minutes "
                "of clock time between 12:00 local standard time and mean solar "
                "noon at a representative county point. Positive = noon later "
                "than 12:00."
            ),
            "formula": "shift = (standard_offset_minutes - 4 * longitude_east + 720) % 1440 - 720",
            "source": GAZETTEER_URL,
            "source_dataset": "US Census 2025 National County Gazetteer",
            "standard_offset_reference_date": STANDARD_DATE.date().isoformat(),
            "equation_of_time_applied": False,
            "daylight_saving_applied": False,
            "excludes": (
                "US territories (Puerto Rico, Guam, American Samoa, US Virgin "
                "Islands, Northern Mariana Islands); counties with no resolvable "
                "time zone."
            ),
            "dependencies": ["timezonefinder", "zoneinfo (Python 3.9+)", "tzdata"],
            "sorted_by": "absolute solar_noon_shift_minutes, descending",
            "county_count": len(records),
            "skipped": skipped,
        },
        "counties": records,
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)
        handle.write("\n")

    print(f"Wrote {len(records)} counties to {OUTPUT_PATH} ({skipped} skipped)")


if __name__ == "__main__":
    main()
