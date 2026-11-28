#!/usr/bin/env python3
"""Snapshot county scores from the FEMA National Risk Index ArcGIS layer.

The public layer is a mirror of FEMA NRI data. Its metadata does not state a
release vintage, so the output records retrieval time without assigning a year.
Only tabular fields are downloaded; county geometry is already in this repo.
"""

import json
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

LAYER = "https://services.arcgis.com/HdtZMT2FmI4wPzTM/ArcGIS/rest/services/FEMA_National_Risk_Index/FeatureServer/0"
OUTPUT = Path(__file__).resolve().parents[1] / "public/data/nri_counties.json"
FIELDS = ("STCOFIPS", "STATE", "COUNTY", "RISK_SCORE", "RISK_RATNG", "WFIR_RISKS", "RFLD_RISKS", "TRND_RISKS", "HRCN_RISKS")
PAGE_SIZE = 1000


def query(**params):
    params.setdefault("where", "1=1")
    params.setdefault("f", "json")
    url = f"{LAYER}/query?{urllib.parse.urlencode(params)}"
    request = urllib.request.Request(url, headers={"User-Agent": "geo-info-desk-data-builder/1.0"})
    with urllib.request.urlopen(request, timeout=60) as response:
        result = json.load(response)
    if "error" in result:
        raise RuntimeError(f"ArcGIS query failed: {result['error']}")
    return result


def score(value):
    if value is None:
        return None
    number = float(value)
    if not 0 <= number <= 100:
        raise ValueError(f"Risk score outside 0-100: {number}")
    return round(number, 2)


def build():
    expected = int(query(returnCountOnly="true")["count"])
    records = {}
    for offset in range(0, expected, PAGE_SIZE):
        page = query(outFields=",".join(FIELDS), returnGeometry="false", orderByFields="OBJECTID ASC", resultOffset=offset, resultRecordCount=PAGE_SIZE)
        features = page.get("features", [])
        if not features:
            raise RuntimeError(f"Missing page at offset {offset}")
        for feature in features:
            item = feature["attributes"]
            fips = str(item["STCOFIPS"] or "")
            if len(fips) != 5 or not fips.isdigit() or fips in records:
                raise ValueError(f"Invalid or duplicate county FIPS: {fips!r}")
            records[fips] = {
                "state": item["STATE"], "county": item["COUNTY"],
                "risk_score": score(item["RISK_SCORE"]),
                "risk_rating": item["RISK_RATNG"],
                "wildfire": score(item["WFIR_RISKS"]),
                "riverine_flood": score(item["RFLD_RISKS"]),
                "tornado": score(item["TRND_RISKS"]),
                "hurricane": score(item["HRCN_RISKS"]),
            }
    if len(records) != expected:
        raise RuntimeError(f"Expected {expected} distinct counties, got {len(records)}")
    return {
        "metadata": {
            "source": LAYER,
            "original_source": "https://www.fema.gov/flood-maps/products-tools/national-risk-index",
            "retrieved_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "source_record_count": expected,
            "vintage": "Unspecified by the public ArcGIS layer",
            "method": "FEMA National Risk Index relative, model-based scores on a 0-100 scale; not local forecasts. Null indicates no score. County FIPS joins to 2025 Census geometry where available.",
        },
        "data": records,
    }


def main():
    result = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(result['data'])} NRI county records to {OUTPUT}")


if __name__ == "__main__":
    main()
