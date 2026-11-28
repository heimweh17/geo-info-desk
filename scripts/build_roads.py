#!/usr/bin/env python3
"""Build a compact Interstate and US-route map from 2025 Census TIGER roads.

Requires pyshp at build time. The browser only loads the generated JSON.
RTTYP I and U are retained from the national primary-roads file; local roads,
state routes and unnamed primary roads are outside this map's scope.
"""

import io
import json
import math
import urllib.request
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import shapefile

SOURCE = "https://www2.census.gov/geo/tiger/TIGER2025/PRIMARYROADS/tl_2025_us_primaryroads.zip"
OUTPUT = Path(__file__).resolve().parents[1] / "public/data/primary_roads_2025.json"
TOLERANCE = 0.008  # degrees, roughly 0.5 mile north-south; preserve endpoints
EARTH_MI = 3958.7613


def distance_miles(a, b):
    lon1, lat1 = a
    lon2, lat2 = b
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(((lon2 - lon1 + 540) % 360) - 180)
    h = math.sin(dlat / 2) ** 2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    return 2 * EARTH_MI * math.asin(min(1, math.sqrt(h)))


def simplify(points):
    """Ramer-Douglas-Peucker with longitude scaled for latitude."""
    if len(points) <= 2:
        return points
    scale = max(0.2, math.cos(math.radians(sum(p[1] for p in points) / len(points))))
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        ax, ay = points[first][0] * scale, points[first][1]
        bx, by = points[last][0] * scale, points[last][1]
        dx, dy = bx - ax, by - ay
        denominator = dx * dx + dy * dy
        farthest, max_distance = None, 0.0
        for index in range(first + 1, last):
            px, py = points[index][0] * scale, points[index][1]
            fraction = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / denominator)) if denominator else 0.0
            deviation = math.hypot(px - (ax + fraction * dx), py - (ay + fraction * dy))
            if deviation > max_distance:
                farthest, max_distance = index, deviation
        if farthest is not None and max_distance > TOLERANCE:
            keep.add(farthest)
            stack.extend(((first, farthest), (farthest, last)))
    return [points[i] for i in sorted(keep)]


def build():
    request = urllib.request.Request(SOURCE, headers={"User-Agent": "geo-info-desk-data-builder/1.0"})
    with urllib.request.urlopen(request, timeout=90) as response:
        archive_bytes = response.read()
    archive = zipfile.ZipFile(io.BytesIO(archive_bytes))
    base = next(name[:-4] for name in archive.namelist() if name.lower().endswith(".shp"))
    reader = shapefile.Reader(shp=io.BytesIO(archive.read(base + ".shp")), shx=io.BytesIO(archive.read(base + ".shx")), dbf=io.BytesIO(archive.read(base + ".dbf")))
    fields = {field[0] for field in reader.fields[1:]}
    required = {"LINEARID", "FULLNAME", "RTTYP"}
    if not required.issubset(fields):
        raise RuntimeError(f"Missing TIGER fields: {required - fields}")
    features = []
    counts = Counter()
    full_miles = Counter()
    for shape_record in reader.iterShapeRecords():
        record = shape_record.record.as_dict()
        route_type = record["RTTYP"]
        if route_type not in ("I", "U"):
            continue
        shape = shape_record.shape
        points = shape.points
        boundaries = list(shape.parts) + [len(points)]
        paths = []
        miles = 0.0
        for start, end in zip(boundaries, boundaries[1:]):
            part = points[start:end]
            if len(part) < 2 or any(not (-180 <= lon <= 180 and -90 <= lat <= 90) for lon, lat in part):
                continue
            miles += sum(distance_miles(a, b) for a, b in zip(part, part[1:]))
            short = simplify(part)
            paths.append([[round(lat, 4), round(lon, 4)] for lon, lat in short])
        if not paths:
            continue
        counts[route_type] += 1
        full_miles[route_type] += miles
        features.append({
            "id": record["LINEARID"], "name": record["FULLNAME"] or "Unnamed route",
            "type": route_type, "miles": round(miles, 1), "paths": paths,
        })
    if not features:
        raise RuntimeError("No Interstate or US-route features found")
    return {
        "metadata": {
            "source": SOURCE, "year": 2025,
            "retrieved_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "scope": "RTTYP I (Interstate) and U (US Route) segments from the Census national primary-roads file; not all roads.",
            "distance_method": "Approximate great-circle miles summed along original shape vertices, before geometry simplification. Not driving distance.",
            "simplification_degrees": TOLERANCE,
            "feature_counts": dict(counts),
            "segment_miles": {key: round(value) for key, value in full_miles.items()},
        },
        "features": features,
    }


def main():
    result = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(result['features'])} highway segments to {OUTPUT}")


if __name__ == "__main__":
    main()
