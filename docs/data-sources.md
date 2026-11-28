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

Sources: sportsdataverse's [year-matched team and schedule Parquet files](https://github.com/sportsdataverse/cfbfastR-cfb-data/blob/main/DATASETS.md), plus a [reviewed venue-coordinate cache](../scripts/football_venue_coordinates.json) based on [OpenStreetMap](https://www.openstreetmap.org/copyright) for stadiums absent from the team files. Run `python scripts/build_travel.py --all` with `pyarrow` installed, or `--season 2026` for one year. The map covers completed 2022–2026 regular-season FBS-versus-FBS games. The 2026 file is a **season-to-date snapshot**, dated in the UI; its national ranking should not be compared directly with completed seasons. Games against FCS opponents and postseason games are outside this map's scope.

Each team's origin is its most frequently listed completed non-neutral home venue for that season, correcting stale venue IDs in the team file. The game destination is the schedule's actual venue ID, joined to a team venue or the reviewed cache. A road game adds a route for the visiting team. A neutral-site game adds a route for **both** teams. A designated home team's trip to an off-campus non-neutral venue is also included when it exceeds one mile. Each trip is modeled as the great-circle distance from home venue to game venue doubled for a round trip. These estimates are not actual flight, road, bus, or itinerary miles. Teams with usable home coordinates are included in the ranking even if they have zero qualifying trips. The yearly JSON records source URLs, retrieval time, exclusions, game counts, routes, and totals.

The Florida–Georgia game demonstrates the venue join: the 2025 game is mapped to EverBank Stadium in Jacksonville; the [2026 game was played at Mercedes-Benz Stadium in Atlanta](https://floridagators.com/news/2026/10/27/football-broadcast-information-florida-vs-georgia).

## County natural hazard risk

Source: [FEMA National Risk Index](https://www.fema.gov/flood-maps/products-tools/national-risk-index), retrieved from a [public county FeatureServer layer](https://services.arcgis.com/HdtZMT2FmI4wPzTM/ArcGIS/rest/services/FEMA_National_Risk_Index/FeatureServer/0) with `python scripts/build_nri.py`. The checked-in `public/data/nri_counties.json` contains composite and wildfire, riverine flood, tornado, and hurricane risk scores keyed by five-digit county FIPS. These are relative, model-based scores on a 0–100 scale, **not local forecasts**. A null score is not treated as zero. The layer metadata does not identify its FEMA release vintage, so the map reports retrieval time rather than claiming a year. Scores join to the 2025 Census county geometry by FIPS; the current files match 3,135 of 3,144 county geometries. Unmatched counties are displayed as no data.

## Interstate coverage by state

Sources: [FHWA Highway Statistics HM-20](https://datahub.transportation.gov/Roadways-and-Bridges/Public-Road-Length-by-Functional-System-and-State-/3hqe-sh4k) and [Census 2025 cartographic state boundaries](https://www2.census.gov/geo/tiger/GENZ2025/shp/cb_2025_us_state_5m.zip). Run `python scripts/build_interstate_coverage.py` with `pyshp` installed. The builder sums FHWA's 2025 rural and urban Interstate **route miles** for each of the 50 states and DC, then divides by Census land area in square miles and multiplies by 1,000. The map can color states by density or total miles; the sidebar ranks the same measure. DC's small land area makes its density unusually high. These are reported route miles, not lane miles, the sum of TIGER line segments, travel distance, traffic volume, or road accessibility. Boundaries are generalized for display. The generated file is `public/data/interstate_coverage_2025.json`.

## Tornado reports

Source: [NOAA NCEI Storm Events details bulk CSV](https://www.ncei.noaa.gov/pub/data/swdi/stormevents/csvfiles/), 2025 file with 2026-11-19 revision. Run `python scripts/build_tornado.py`. The map includes records with `EVENT_TYPE=Tornado`, a state among the 50 states and DC, and valid start coordinates. End coordinates are used when present. A straight connector between start and end is a visual aid, not the detailed tornado path. `TOR_F_SCALE=EFU` means unknown rating. Counts, injuries, and deaths reflect the published records and may be revised. The frontend file omits narrative and personal fields.

## Wind turbine grid

Source: the USGS [U.S. Wind Turbine Database API](https://energy.usgs.gov/uswtdb/api-doc/). Run `python scripts/build_wind.py`. The script pages through turbine records with coordinates and state tags for the 50 states and DC, then assigns each record to a one-degree latitude-longitude cell using the floored coordinate. Counts represent turbine records, not projects. Grid cells can cross state boundaries. The state selector counts turbines tagged to that state within each cell; the capacity sum is shown only without a state filter because capacity is not partitioned by state in the aggregated frontend data. Capacity adds known `t_cap` values and does not impute missing values. The generated JSON includes a retrieval timestamp; it is a snapshot, not a live feed.

## Topics under evaluation

Retail brand grids, data centers, and administrative boundary comparisons need source coverage and licensing checks before publication.
