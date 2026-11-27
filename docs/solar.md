# Solar-noon shift by county

`scripts/build_solar.py` computes, for every county in the 50 US states plus
the District of Columbia, how far a standard-time clock reads from 12:00 at the
moment mean solar noon occurs. The result is written to
`public/data/solar_counties_2025.json`.

## What it does

1. Downloads the official US Census **2025 National County Gazetteer** ZIP:
   <https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_counties_national.zip>
2. Reads each county's representative interior point (`INTPTLAT`, `INTPTLONG`)
   keyed by `GEOID`.
3. Looks up the IANA time zone for that point with `timezonefinder`.
4. Reads that zone's **standard** UTC offset from `zoneinfo`, evaluated on
   **2025-01-15** (a winter date when the whole country is on standard time).
5. Computes the mean solar-noon shift in minutes.

## The formula

```
shift = (standard_offset_minutes - 4 * longitude_east + 720) % 1440 - 720
```

* `standard_offset_minutes` — the zone's UTC offset in minutes (negative across
  the Americas). 4 minutes of clock time equals 1 degree of longitude
  (1440 minutes / 360 degrees).
* `longitude_east` — longitude in degrees, east-positive. Values in the western
  hemisphere are negative, as published in the Gazetteer.
* The modulo wraps longitudes across the antimeridian to the nearest clock
  day. This matters for Aleutian counties whose representative longitude is
  positive even though their civil time zone is west of Greenwich.

Interpretation:

* **Positive shift** — mean solar noon happens *after* 12:00 on the local
  standard clock; the clock runs ahead of the sun.
* **Negative shift** — mean solar noon happens *before* 12:00.

Example: a point at the eastern edge of the Eastern zone sits east of the 75°W
meridian the zone is centred on, so solar noon arrives before 12:00 (negative
shift); a point near the western edge of the same zone sees solar noon after
12:00 (positive shift). The largest magnitudes appear at zone boundaries and in
the far reaches of Alaska.

## Explicitly omitted

* **Equation of time.** We use *mean* solar time, not apparent solar time. The
  seasonal analemma correction (roughly +/-16 minutes) is **not** applied.
* **Daylight saving time.** We read the standard-time offset on a winter date,
  so summer DST (another hour) is **not** applied.

## Exclusions

* US territories are dropped (Puerto Rico, Guam, American Samoa, US Virgin
  Islands, Northern Mariana Islands) by filtering on state FIPS code.
* Any county whose point yields no time zone from `timezonefinder`, or whose
  zone name `zoneinfo` cannot resolve, is skipped and counted in
  `metadata.skipped`.

## Output format

`public/data/solar_counties_2025.json`:

```json
{
  "metadata": {
    "description": "...",
    "formula": "shift = (standard_offset_minutes - 4 * longitude_east + 720) % 1440 - 720",
    "source": "https://www2.census.gov/.../2025_Gaz_counties_national.zip",
    "source_dataset": "US Census 2025 National County Gazetteer",
    "standard_offset_reference_date": "2025-01-15",
    "equation_of_time_applied": false,
    "daylight_saving_applied": false,
    "excludes": "...",
    "dependencies": ["timezonefinder", "zoneinfo (Python 3.9+)", "tzdata"],
    "sorted_by": "absolute solar_noon_shift_minutes, descending",
    "county_count": 3143,
    "skipped": 0
  },
  "counties": [
    {
      "geoid": "...",
      "name": "... County",
      "state": "XX",
      "lat": 0.0,
      "lon": 0.0,
      "timezone": "America/...",
      "standard_offset_minutes": -360.0,
      "solar_noon_shift_minutes": 0.0
    }
  ]
}
```

Counties are sorted by **absolute** shift, largest first.

## Dependencies

* Python 3.9+ (standard-library `zoneinfo`).
* `timezonefinder` — `pip install timezonefinder`.
* `tzdata` — `pip install tzdata` (needed for `zoneinfo` on Windows, which has
  no system IANA database).
* Otherwise standard library only (`urllib`, `zipfile`, `csv`, `json`,
  `datetime`).

## Running

```bash
python scripts/build_solar.py
```

The script downloads the Census file at runtime and writes the JSON. The
generated `public/data/solar_counties_2025.json` is produced by running the
script and is not committed as part of this task.

## Parser robustness

The Gazetteer text file is tab-delimited but pads every cell (including the
header) with spaces. The parser:

* decodes as Latin-1 (`cp1252`), the Census publishing encoding;
* strips a leading BOM and normalises `\r\n` / `\r` line endings;
* sniffs the header to pick `\t` or `|` as the delimiter, defaulting to tab;
* `.strip()`s every header and value;
* tolerates both `INTPTLONG` and `INTPTLON` spellings and pads ragged rows.
