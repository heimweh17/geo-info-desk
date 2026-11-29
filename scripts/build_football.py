#!/usr/bin/env python3
"""Build a compact 2025 Power Four hometown map from public sportsdataverse files.

The script downloads roster CSV, team parquet, and Natural Earth country GeoJSON to
assign approximate coordinates for non‑USA hometowns. It outputs
``public/data/p4_hometowns_2025.json``.

Requirements: only the standard library and pyarrow (for parquet). No external
geocoding services are used.
"""

import csv
import io
import json
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import pyarrow.parquet as parquet

# ---------------------------------------------------------------------------
# Sources
# ---------------------------------------------------------------------------
ROSTERS_URL = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-data/master/rosters/csv/cfb_rosters_2025.csv"
)
TEAMS_URL = (
    "https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/cfb/cfb_teams/parquet/cfb_teams_2025.parquet"
)
# Natural Earth 1:50m admin 0 countries – used for approximate country centroids.
COUNTRIES_GEO_URL = (
    "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson"
)

OUTPUT = Path(__file__).resolve().parents[1] / "public/data/p4_hometowns_2025.json"

# Power‑Four conference names (lower‑case for matching)
P4_CONFERENCES = {"sec", "acc", "big ten", "big 12"}

# ---------------------------------------------------------------------------
# Helper utilities
# ---------------------------------------------------------------------------

def get(url: str) -> bytes:
    """Download *url* with a helpful User‑Agent header and return the raw bytes."""
    request = urllib.request.Request(url, headers={"User-Agent": "geo-info-desk-data-builder"})
    with urllib.request.urlopen(request, timeout=60) as response:
        return response.read()


def coordinate(value: str):
    """Convert a latitude/longitude string to ``float`` or ``None`` if invalid."""
    try:
        number = float(value)
        return number if -180 <= number <= 180 else None
    except (TypeError, ValueError):
        return None


def load_country_points() -> dict:
    """Return a mapping ``{standard_name: (lat, lon)}`` from the Natural Earth GeoJSON.

    The GeoJSON uses ``LABEL_Y`` (latitude) and ``LABEL_X`` (longitude) for a
    representative point. The primary name is taken from the ``ADMIN`` property
    when present, otherwise ``NAME``.
    """
    raw = get(COUNTRIES_GEO_URL)
    data = json.loads(raw.decode("utf-8"))
    mapping = {}
    for feat in data.get("features", []):
        props = feat.get("properties", {})
        name = props.get("ADMIN") or props.get("NAME")
        if not name:
            continue
        lat = props.get("LABEL_Y")
        lon = props.get("LABEL_X")
        if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
            mapping[name.lower()] = (float(lat), float(lon))
    return mapping

# Alias handling for country names that appear in rosters but differ from Natural Earth naming.
COUNTRY_ALIASES = {
    # United Kingdom variants
    "england": "united kingdom",
    "northern ireland": "united kingdom",
    "uk": "united kingdom",
    "can": "canada",
    "bahamas": "the bahamas",
    "northern marianas": "northern mariana islands",
    # Natural Earth distinguishes the two Congos by full admin name.
    "congo": "republic of the congo",
    "democratic republic of congo": "democratic republic of the congo",
    "democratic republic of the congo": "democratic republic of the congo",
    "republic of the congo": "republic of the congo",
}


def normalise_country(raw: str) -> str:
    """Lower‑case and apply simple alias mapping to a country label."""
    key = raw.strip().lower()
    return COUNTRY_ALIASES.get(key, key)

# ---------------------------------------------------------------------------
# Main builder
# ---------------------------------------------------------------------------

def build():
    # -----------------------------------------------------------------------
    # Load team metadata – keep only Power‑Four, FBS, and with valid venue coords.
    # -----------------------------------------------------------------------
    teams_table = parquet.read_table(io.BytesIO(get(TEAMS_URL)))
    teams_rows = teams_table.to_pylist()
    teams = {}
    for team in teams_rows:
        conf_raw = (team.get("conference_short_name") or team.get("conference") or "").strip()
        if conf_raw.lower() not in P4_CONFERENCES:
            continue
        if not team.get("is_fbs"):
            continue
        if team.get("latitude") is None or team.get("longitude") is None:
            continue
        school = team["school"]
        teams[school] = team

    # -----------------------------------------------------------------------
    # Load rosters and aggregate locations.
    # -----------------------------------------------------------------------
    rosters = csv.DictReader(io.StringIO(get(ROSTERS_URL).decode("utf-8-sig")))
    # Data structures per school.
    grouped_us = defaultdict(lambda: defaultdict(int))  # school -> {(city,state,country,lat,lon): count}
    grouped_intl = defaultdict(lambda: defaultdict(int))  # school -> {country: count}
    totals = Counter()
    missing = Counter()  # for USA entries lacking lat/lon or city
    non_us_unmapped = Counter()  # per school count of international labels we could not map
    unmatched_labels = Counter()  # global tally of unmapped country strings
    seen = set()

    for player in rosters:
        school = player["team"].strip()
        if school not in teams:
            continue
        identity = (school, player["athlete_id"])  # deduplicate
        if identity in seen:
            continue
        seen.add(identity)
        totals[school] += 1

        # Extract fields – .strip() to normalise empty strings.
        city = player["home_city"].strip()
        state = player["home_state"].strip()
        country_raw = player["home_country"].strip()
        lat = coordinate(player["home_latitude"])
        lon = coordinate(player["home_longitude"])

        # USA handling – require coordinates and city.
        if country_raw in ("", "USA", "US", "NA"):
            if lat is None or lon is None or not city:
                missing[school] += 1
                continue
            key = (city, state, "USA", round(lat, 5), round(lon, 5))
            grouped_us[school][key] += 1
            continue

        # Non‑USA handling – country may be blank; if blank treat as missing.
        if not country_raw:
            missing[school] += 1
            continue
        country_norm = normalise_country(country_raw)
        # Record count for this country regardless of coordinate availability.
        grouped_intl[school][country_norm] += 1
        # Try to map to a country point later; count unmapped now.
        # (We'll resolve after loading country points.)
        # No break here – continue to next player.
        # Missing coordinate data for international players is expected.
        # Increment non_us_unmapped only if we later cannot resolve.
        # We'll handle that after loading country points.
        # (No action needed now.)
        # -------------------------------------------------------------------

    # -----------------------------------------------------------------------
    # Resolve country points using Natural Earth data.
    # -----------------------------------------------------------------------
    country_points = load_country_points()
    # Build a set of all country names we have in the mapping (lowercase).
    available_countries = set(country_points.keys())

    # Prepare final output structure.
    output = []
    for school, team in sorted(teams.items()):
        # USA locations
        locations = [
            {
                "city": city,
                "state": state,
                "country": country,
                "lat": lat,
                "lon": lon,
                "players": count,
            }
            for (city, state, country, lat, lon), count in grouped_us[school].items()
        ]
        locations.sort(key=lambda l: (-l["players"], l["city"], l["state"]))

        # International locations – approximate points.
        intl_locations = []
        for country_key, count in grouped_intl[school].items():
            # Resolve to a standard name present in the GeoJSON.
            if country_key in available_countries:
                std_name = country_key
                lat, lon = country_points[std_name]
                label = std_name.title()
                unmapped = False
            else:
                # Unable to locate – record as unmapped.
                non_us_unmapped[school] += count
                unmatched_labels[country_key] += count
                continue
            intl_locations.append(
                {
                    "country": label,
                    "lat": lat,
                    "lon": lon,
                    "players": count,
                    "approximate": True,
                }
            )
        intl_locations.sort(key=lambda l: (-l["players"], l["country"]))

        output.append(
            {
                "school": school,
                "conference": team.get("conference_short_name") or team.get("conference"),
                "state": team["state"],
                "venue": team["venue_name"],
                "lat": team["latitude"],
                "lon": team["longitude"],
                "roster": totals[school],
                "missing_coordinates": missing[school],
                "non_us_unmapped": non_us_unmapped[school],
                "locations": locations,
                "international_locations": intl_locations,
            }
        )

    metadata = {
        "season": 2025,
        "rosters_source": ROSTERS_URL,
        "teams_source": TEAMS_URL,
        "countries_source": COUNTRIES_GEO_URL,
        "unmatched_country_labels": dict(unmatched_labels),
        "teams": output,
    }
    return metadata


def main():
    data = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(data['teams'])} Power Four teams to {OUTPUT}")


if __name__ == "__main__":
    main()
