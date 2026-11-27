# College Football Territory (2025)

`scripts/build_territory.py` builds county geometry and a "college football
risk" territory map from official 2025 data, writing two files the browser
reads at runtime.

## Outputs

| Path | Contents |
| --- | --- |
| `public/data/counties_2025.geojson` | County polygons for the 50 states + DC |
| `public/data/football_territory_2025.json` | Team metadata, preseason owners, nearest-P4 tags, and weekly ownership snapshots |

The script writes only these two files and nothing else.

## Data sources

All fixed, official URLs (downloaded over HTTPS at runtime):

- County cartographic boundary shapefile (1:5,000,000):
  `https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_county_5m.zip`
- County gazetteer (representative interior points):
  `https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_counties_national.zip`
- Teams parquet (cfbfastR via sportsdataverse):
  `https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/cfb/cfb_teams/parquet/cfb_teams_2025.parquet`
- Schedules parquet:
  `https://raw.githubusercontent.com/sportsdataverse/cfbfastR-cfb-data/main/cfb/cfb_schedules/parquet/cfb_schedules_2025.parquet`

## Requirements

- Python 3.8+
- `pyarrow` (parquet)
- `pyshp` (`import shapefile`)

No other third-party packages; geometry, haversine distance, and ZIP/TSV
parsing use the standard library.

## Run

From the repository root (so the `public/data/` output paths resolve):

```
python scripts/build_territory.py
```

The script creates `public/data/` if needed, downloads the four sources, and
writes the two outputs. Progress and warnings go to stderr. Re-running
reproduces identical outputs from the same upstream data.

## Field handling

Expected parquet fields are read by name with case-insensitive fallbacks, so
minor upstream renames do not break the build:

- Teams: `team_id`, `school`, `conference_short_name`, `is_fbs`,
  `latitude`, `longitude`.
- Schedules: `home_id`, `away_id`, `home_points`, `away_points`,
  `completed`, `week`, `season_type`, `start_date` (plus `game_id` for
  deterministic ordering).

`is_fbs` accepts a boolean, a 0/1 number, or a classification string
(e.g. `"fbs"`). If a required field is absent the script fails loudly, listing
the columns it did find.

## Algorithm

1. **County geometry.** Read the shapefile, keep counties whose `STATEFP` is one
   of the 50 states or DC (territories such as PR are dropped), and convert each
   shape to a GeoJSON `Polygon`/`MultiPolygon`. Rings are grouped into polygons
   by shoelace orientation: clockwise exterior rings start a polygon, following
   counter-clockwise rings are holes (shapefile convention).

2. **Preseason owners.** For each county's gazetteer representative point
   (`INTPTLAT`, `INTPTLONG`), the owner is the nearest **FBS** team by great-circle
   (haversine) distance. Each county is separately tagged with its nearest
   **Power-4** team, where Power-4 = SEC, ACC, Big Ten, Big 12 (matched on the
   team's conference, case-insensitive). Counties without a gazetteer point are
   skipped and counted in a stderr warning.

3. **Weekly replay.** Completed regular-season games are sorted by
   `(start_date, game_id)` and replayed. The winner takes **every** county
   currently owned by the loser, including when an FCS team beats an FBS team.
   Ties change no ownership. After each schedule week a full ownership snapshot
   is recorded.

Week `0` in the output is the preseason (nearest-FBS) snapshot; subsequent
entries are post-week snapshots in schedule order.

## Output JSON shape

```jsonc
{
  "season": 2025,
  "generated_counties": 3143,
  "teams": [
    { "team_id": 333, "school": "Alabama", "conference": "SEC",
      "is_fbs": true, "is_p4": true, "latitude": 33.2, "longitude": -87.5 }
  ],
  "preseason": {
    "owners":     { "01001": 333 },   // geoid -> nearest FBS team_id
    "nearest_p4": { "01001": 333 }    // geoid -> nearest P4 team_id
  },
  "weeks": [
    { "week": 0, "owners": { "01001": 333 } },  // preseason
    { "week": 1, "owners": { "01001": 2 } }      // after week 1
  ]
}
```

County GeoJSON feature properties: `geoid` (5-digit county FIPS), `statefp`,
`name`, `namelsad`. The `geoid` keys in the territory JSON join to these
features.
