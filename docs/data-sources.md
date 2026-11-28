# Data sources and methods

## Repeated place names

Source: [US Census Bureau 2025 National Places Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip). Run `python scripts/build_places.py` to download the ZIP. The script removes a trailing `city`, `town`, `village`, `borough`, `CDP`, or `municipality` type from `NAME`, then groups places by the remaining name. A group appears on the map only if it occurs in at least two states or territories. The location count is the number of Census place records and can exceed the state count. Multiple locations within one state count separately. The source includes incorporated places and census-designated places. Each coordinate is a representative point, not an administrative boundary or population-weighted center.

The generated `public/data/repeated_places.json` records its source, year, definition, and each location's state abbreviation and coordinates. Check the file structure before updating the script to a newer Gazetteer year.

## Recent earthquakes

Source: [USGS Earthquake GeoJSON feed](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php), all events in the past seven days. The browser selects epicenters within 18–72°N and 170–60°W. This is a display rectangle, not the US border: it includes some Canadian, Mexican, and offshore events and may omit some US territories. USGS may revise magnitudes and locations. The view does not provide alerts.

## SEC player hometowns

Sources: sportsdataverse's [2025 roster CSV](https://github.com/sportsdataverse/cfbfastR-data/blob/master/rosters/csv/cfb_rosters_2025.csv) and [2025 team Parquet file](https://github.com/sportsdataverse/cfbfastR-cfb-data/blob/main/cfb/cfb_teams/parquet/cfb_teams_2025.parquet). Run `python scripts/build_football.py` with `pyarrow` installed. The roster's `home_city`, `home_state`, and `home_country` fields describe hometowns, not birthplaces or high school locations. The script selects 2025 SEC teams, deduplicates by team and athlete ID, and groups athletes with matching city, state, country, and coordinates into map points. Player names are omitted from the published frontend data. The destination coordinate comes from each team's listed home venue. This third-party compilation may differ from official school rosters in coverage or coordinate quality.

The in-state count includes players with coordinates, `home_country=USA`, and a `home_state` equal to the team's state. Mean and median distances use one value per mapped player and the great-circle distance in miles from hometown point to home venue. They are not travel distances. Players without a usable hometown coordinate are excluded from distance statistics and counted in the interface. All non-`USA` hometown records in this source lack usable coordinates, so the non-USA toggle is disabled. This does not imply that a team has no such players. `non_us_unmapped` counts missing-coordinate records whose country or territory field is neither `USA`, blank, nor `NA`; it can include US territories. The generated file is `public/data/sec_hometowns_2025.json`.

## College football travel

Sources: sportsdataverse's [2025 team and schedule Parquet files](https://github.com/sportsdataverse/cfbfastR-cfb-data). Run `python scripts/build_travel.py` with `pyarrow` installed. The map includes completed 2025 regular-season FBS-versus-FBS games only. Each away team's listed home venue is connected to the scheduled home team's listed venue only when the game venue ID matches that home venue ID. Neutral-site games and unmatched or missing venue IDs are excluded. Route length is great-circle distance, doubled for the displayed round-trip estimate. It is not an actual flight or bus itinerary. The generated file records exclusion counts and per-team routes and totals.

## Tornado reports

Source: [NOAA NCEI Storm Events details bulk CSV](https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/), 2025 file with 2026-11-19 revision. Run `python scripts/build_tornado.py`. The map includes records with `EVENT_TYPE=Tornado`, a state among the 50 states and DC, and valid start coordinates. End coordinates are used when present. A straight connector between start and end is a visual aid, not the detailed tornado path. `TOR_F_SCALE=EFU` means unknown rating. Counts, injuries, and deaths reflect the published records and may be revised. The frontend file omits narrative and personal fields.

## Wind turbine grid

Source: the USGS [U.S. Wind Turbine Database API](https://energy.usgs.gov/uswtdb/api-doc/). Run `python scripts/build_wind.py`. The script pages through turbine records with coordinates and state tags for the 50 states and DC, then assigns each record to a one-degree latitude-longitude cell using the floored coordinate. Counts represent turbine records, not projects. Grid cells can cross state boundaries. The state selector counts turbines tagged to that state within each cell; the capacity sum is shown only without a state filter because capacity is not partitioned by state in the aggregated frontend data. Capacity adds known `t_cap` values and does not impute missing values. The generated JSON includes a retrieval timestamp; it is a snapshot, not a live feed.

## Topics under evaluation

Retail brand grids, data centers, and administrative boundary comparisons need source coverage and licensing checks before publication.
