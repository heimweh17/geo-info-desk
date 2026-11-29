#!/usr/bin/env python3
"""Build 2024 presidential-margin contrasts across shared county borders.

The source is MIT Election Data and Science Lab's CC0 county returns (Harvard
Dataverse V20). A pinned, versioned public mirror is used because Dataverse's
download guestbook blocks unattended requests. No unavailable county result is
inferred. The existing 2025 Census county geometry defines adjacency.
"""

from __future__ import annotations

import csv
import io
import json
import urllib.request
from collections import defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
GEOMETRY = ROOT / "public/data/counties_2025.geojson"
OUTPUT = ROOT / "public/data/election_borders_2024.json"
ELECTION_SOURCE = (
    "https://api.electiondata.dev/v1/"
    "county-president@2026-10-26.a942e8daa5/table/2024.csv"
)
SOURCE_DOI = "https://doi.org/10.7910/DVN/VOQCHQ"


def election_margins():
    request = urllib.request.Request(
        ELECTION_SOURCE,
        headers={"User-Agent": "geo-info-desk-data-builder/1.0"},
    )
    with urllib.request.urlopen(request, timeout=90) as response:
        text = response.read().decode("utf-8-sig")
    rows = csv.DictReader(io.StringIO(text))
    votes = defaultdict(dict)
    source_versions = set()
    source_rows = 0
    for row in rows:
        source_rows += 1
        if row["year"] != "2024":
            raise ValueError(f"Unexpected election year {row['year']}")
        source_versions.add(row["version"])
        fips = row["county_fips"].zfill(5) if row["county_fips"] else ""
        if not fips:
            continue
        party = row["party"]
        record = votes[fips]
        total = int(row["totalvotes"])
        if "total" in record and record["total"] != total:
            raise ValueError(f"Inconsistent total votes for {fips}")
        record["total"] = total
        if party in ("DEMOCRAT", "REPUBLICAN"):
            if party in record:
                raise ValueError(f"Duplicate {party} row for {fips}")
            record[party] = int(row["candidatevotes"])
    if source_rows != 12_514 or len(votes) != 3_112:
        raise ValueError(f"Unexpected MIT mirror coverage: {source_rows} rows, {len(votes)} FIPS")
    result = {}
    for fips, record in votes.items():
        if not all(k in record for k in ("DEMOCRAT", "REPUBLICAN", "total")):
            continue
        dem, rep, total = record["DEMOCRAT"], record["REPUBLICAN"], record["total"]
        if total <= 0 or dem < 0 or rep < 0 or dem + rep > total:
            raise ValueError(f"Invalid vote counts for {fips}")
        result[fips] = {
            "margin": round(100 * (dem - rep) / total, 2),
            "dem_votes": dem,
            "rep_votes": rep,
            "total_votes": total,
        }
    return result, source_rows, sorted(source_versions)


def rings(geometry):
    coordinates = geometry["coordinates"]
    polygons = [coordinates] if geometry["type"] == "Polygon" else coordinates
    for polygon in polygons:
        yield from polygon


def adjacent_pairs(features):
    # The shared 2025 Census county layer uses identical vertices along common
    # boundaries. A shared nonzero-length segment represents a real border;
    # counties that only touch at one point do not count as neighbors.
    segment_owners = defaultdict(set)
    for feature in features:
        fips = feature["properties"]["geoid"]
        for ring in rings(feature["geometry"]):
            for a, b in zip(ring, ring[1:]):
                if a == b:
                    continue
                key = tuple(sorted((tuple(a), tuple(b))))
                segment_owners[key].add(fips)
    return {
        tuple(sorted(owners))
        for owners in segment_owners.values()
        if len(owners) == 2
    }


def build():
    election, source_rows, versions = election_margins()
    geometry = json.loads(GEOMETRY.read_text(encoding="utf-8"))
    features = geometry["features"]
    valid_fips = {feature["properties"]["geoid"] for feature in features}
    if len(valid_fips) != 3_144:
        raise ValueError(f"Unexpected county geometry coverage: {len(valid_fips)}")
    counties = {fips: values | {"max_neighbor_gap": None} for fips, values in election.items() if fips in valid_fips}
    if len(counties) != 3_104:
        raise ValueError(f"Unexpected election/geometry join: {len(counties)}")

    all_adjacent = adjacent_pairs(features)
    pairs = []
    for a, b in all_adjacent:
        if a not in counties or b not in counties:
            continue
        gap = round(abs(counties[a]["margin"] - counties[b]["margin"]), 2)
        pairs.append({"a": a, "b": b, "gap": gap})
        for fips in (a, b):
            current = counties[fips]["max_neighbor_gap"]
            if current is None or gap > current:
                counties[fips]["max_neighbor_gap"] = gap
    pairs.sort(key=lambda item: (-item["gap"], item["a"], item["b"]))
    if len(all_adjacent) != 8_803 or len(pairs) != 8_722:
        raise ValueError(f"Unexpected border count: {len(all_adjacent)} all, {len(pairs)} mapped")

    no_data = valid_fips - counties.keys()
    reasons = {
        "Alaska boroughs (election source reports by legislative district)": sum(fips.startswith("02") for fips in no_data),
        "Connecticut planning regions (election source uses legacy county FIPS)": sum(fips.startswith("09") for fips in no_data),
        "Kalawao County, Hawaii": sum(fips == "15005" for fips in no_data),
    }
    if sum(reasons.values()) != len(no_data) or sorted(reasons.values()) != [1, 9, 30]:
        raise ValueError(f"Unexpected no-data geography: {reasons}")

    output = {
        "metadata": {
            "year": 2024,
            "source": "MIT Election Data and Science Lab, County Presidential Election Returns 2000-2024, Harvard Dataverse V20",
            "doi": SOURCE_DOI,
            "download_mirror": ELECTION_SOURCE,
            "license": "CC0 1.0",
            "source_versions": versions,
            "geometry": "public/data/counties_2025.geojson (2025 Census county boundaries)",
            "margin_definition": "100 * (Democratic votes - Republican votes) / total presidential votes; percentage points. Other candidates remain in the denominator.",
            "gap_definition": "Absolute difference between two counties' margins, in percentage points. Neighbors must share a nonzero-length boundary segment in the 2025 Census geometry; point-only contacts do not count.",
            "scope": "2024 county-level results with five-digit FIPS matching the 2025 county geometry. No unavailable returns are inferred.",
            "source_row_count": source_rows,
            "geometry_count": len(valid_fips),
            "mapped_counties": len(counties),
            "no_data_counties": len(no_data),
            "no_data_reasons": reasons,
            "adjacent_pairs_all_geometry": len(all_adjacent),
            "adjacent_pairs_with_results": len(pairs),
        },
        "counties": dict(sorted(counties.items())),
        "pairs": pairs,
    }
    OUTPUT.write_text(json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(counties)} county results and {len(pairs)} border contrasts to {OUTPUT}")


if __name__ == "__main__":
    build()
