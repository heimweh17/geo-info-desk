# Geo Info Desk

An interactive atlas of public US geographic data with fifteen maps: repeated place names, recent earthquakes, Power Four player hometowns, nearest FBS/Power Four programs by county, weekly 2025 football territory, 2022–2026 college football travel, county solar-noon offset, 2025 tornado reports, a wind turbine grid, FEMA county risk scores, state Interstate coverage, county housing value/income, commute patterns, population change, and adjacent-county election contrasts. The home catalog and side rail link to each view.

## Run locally

This is a static site and requires no npm installation. From the repository root:

```powershell
python -m http.server 8000
```

Open `http://localhost:8000/`. Leaflet and OpenStreetMap tiles need an internet connection, as does the live USGS feed. The other map datasets are checked into `public/data/`.

## Refresh the datasets

```powershell
python scripts/build_places.py
python -m pip install pyarrow pyshp timezonefinder tzdata
python scripts/build_football.py
python scripts/build_territory.py
python scripts/build_solar.py
python scripts/build_travel.py --all
python scripts/build_tornado.py
python scripts/build_wind.py
python scripts/build_nri.py
python scripts/build_interstate_coverage.py
python scripts/build_county_life.py
python scripts/build_population_change.py
python scripts/build_election_borders.py
```

See [data sources and methods](docs/data-sources.md), [territory rules](docs/territory.md), and [solar-noon method](docs/solar.md) for definitions and limitations. Reload the earthquake view to fetch the latest USGS feed. The wind turbine grid is a snapshot of the USGS API at the data file's retrieval time.

`build_interstate_coverage.py` requires `pyshp` (included in the installation command above). `build_nri.py` uses only the Python standard library. The risk source is a public ArcGIS mirror whose layer metadata does not specify the underlying FEMA release vintage; the checked-in file records its retrieval time.

## Next topics to evaluate

- Roster coverage audits and city-level coordinates for non-US hometowns.
- Retail brand grids, data centers, and administrative boundary comparisons after source coverage and licensing are checked.
