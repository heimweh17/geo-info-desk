# Data sources and methods

## Repeated place names

Source: [US Census Bureau 2025 National Places Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/2025_Gaz_place_national.zip). Run `python scripts/build_places.py` to download the ZIP. The script removes a trailing `city`, `town`, `village`, `borough`, `CDP`, or `municipality` type from `NAME`, then groups places by the remaining name. A group appears on the map only if it occurs in at least two states or territories. The location count is the number of Census place records and can exceed the state count. Multiple locations within one state count separately. The source includes incorporated places and census-designated places. Each coordinate is a representative point, not an administrative boundary or population-weighted center.

The generated `public/data/repeated_places.json` records its source, year, definition, and each location's state abbreviation and coordinates. Check the file structure before updating the script to a newer Gazetteer year.

## Recent earthquakes

Source: [USGS Earthquake GeoJSON feed](https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php), all events in the past seven days. The browser selects epicenters within 18–72°N and 170–60°W. This is a display rectangle, not the US border: it includes some Canadian, Mexican, and offshore events and may omit some US territories. USGS may revise magnitudes and locations. The view does not provide alerts.

## Power Four player hometowns

Sources: sportsdataverse's [2025 roster CSV](https://github.com/sportsdataverse/cfbfastR-data/blob/master/rosters/csv/cfb_rosters_2025.csv), [2025 team Parquet file](https://github.com/sportsdataverse/cfbfastR-cfb-data/blob/main/cfb/cfb_teams/parquet/cfb_teams_2025.parquet), and Natural Earth's public-domain [1:50m country dataset](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_50m_admin_0_countries.geojson). Run `python scripts/build_football.py` with `pyarrow` installed. The roster's `home_city`, `home_state`, and `home_country` fields describe hometowns, not birthplaces or high schools. The script selects 2025 SEC, ACC, Big Ten, and Big 12 FBS members (67 schools in this source; independents such as Notre Dame are outside this definition), deduplicates by team and athlete ID, and groups US athletes with matching city, state, and coordinates into map points. Player names and IDs are omitted from the published frontend data. The destination coordinate is each team's listed home venue. This third-party compilation may differ from official school rosters.

The in-state count uses mapped US players whose `home_state` matches the team's state. Mean and median distances use one great-circle mile value per mapped player. By default, only US city points contribute. The optional non-USA view groups players by roster country or territory and uses Natural Earth's `LABEL_Y`/`LABEL_X` representative point for each group. Those points are **country-level proxies**, not players' hometown locations; the resulting distances are approximate. England and Northern Ireland are grouped under the United Kingdom, and the builder documents other name aliases. Players without a usable US point or resolvable non-USA country are excluded from distance statistics. The current snapshot has 157 mapped non-USA players and no unmatched country labels. The generated file is `public/data/p4_hometowns_2025.json`.

## College football travel

Sources: sportsdataverse's [year-matched team and schedule Parquet files](https://github.com/sportsdataverse/cfbfastR-cfb-data/blob/main/DATASETS.md). Run `python scripts/build_travel.py --all` with `pyarrow` installed, or `--season 2024` for one year. The map offers completed 2022–2025 regular-season FBS-versus-FBS games. Each away team's listed home venue is connected to the scheduled home team's listed venue only when the game venue ID matches that home venue ID. Neutral-site games and unmatched or missing venue IDs are excluded. Route length is great-circle distance doubled for a round-trip estimate. It is not actual flight, road, bus, or itinerary mileage. Each generated yearly file records source URLs, exclusion counts, routes, and totals.

## County natural hazard risk

Source: [FEMA National Risk Index](https://www.fema.gov/flood-maps/products-tools/national-risk-index), retrieved from a [public county FeatureServer layer](https://services.arcgis.com/HdtZMT2FmI4wPzTM/ArcGIS/rest/services/FEMA_National_Risk_Index/FeatureServer/0) with `python scripts/build_nri.py`. The checked-in `public/data/nri_counties.json` contains composite and wildfire, riverine flood, tornado, and hurricane risk scores keyed by five-digit county FIPS. These are relative, model-based scores on a 0–100 scale, **not local forecasts**. A null score is not treated as zero. The layer metadata does not identify its FEMA release vintage, so the map reports retrieval time rather than claiming a year. Scores join to the 2025 Census county geometry by FIPS; the current files match 3,135 of 3,144 county geometries. Unmatched counties are displayed as no data.

## Interstate and US-route network

Source: [US Census Bureau TIGER/Line 2025 national primary roads](https://www2.census.gov/geo/tiger/TIGER2025/PRIMARYROADS/tl_2025_us_primaryroads.zip). Run `python scripts/build_roads.py` with `pyshp` installed. The map retains `RTTYP=I` Interstate and `RTTYP=U` US-route line segments, 9,399 features in the current snapshot. It does not cover every US road, every state route, or traffic volume. Geometry is simplified to keep the browser dataset small. Segment miles, when shown, sum great-circle distances along the original source vertices before simplification; parallel carriageways and overlapping source segments may be counted separately. They are not driving distances.

## Tornado reports

Source: [NOAA NCEI Storm Events details bulk CSV](https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/), 2025 file with 2026-11-19 revision. Run `python scripts/build_tornado.py`. The map includes records with `EVENT_TYPE=Tornado`, a state among the 50 states and DC, and valid start coordinates. End coordinates are used when present. A straight connector between start and end is a visual aid, not the detailed tornado path. `TOR_F_SCALE=EFU` means unknown rating. Counts, injuries, and deaths reflect the published records and may be revised. The frontend file omits narrative and personal fields.

## Wind turbine grid

Source: the USGS [U.S. Wind Turbine Database API](https://energy.usgs.gov/uswtdb/api-doc/). Run `python scripts/build_wind.py`. The script pages through turbine records with coordinates and state tags for the 50 states and DC, then assigns each record to a one-degree latitude-longitude cell using the floored coordinate. Counts represent turbine records, not projects. Grid cells can cross state boundaries. The state selector counts turbines tagged to that state within each cell; the capacity sum is shown only without a state filter because capacity is not partitioned by state in the aggregated frontend data. Capacity adds known `t_cap` values and does not impute missing values. The generated JSON includes a retrieval timestamp; it is a snapshot, not a live feed.

## Topics under evaluation

Retail brand grids, data centers, and administrative boundary comparisons need source coverage and licensing checks before publication.
