# Geo Info Desk

An interactive atlas of public US geographic data with nine maps: repeated place names, recent earthquakes, SEC player hometowns, nearest FBS/Power Four programs by county, weekly 2025 football territory, college football travel, county solar-noon offset, 2025 tornado reports, and a wind turbine grid. The compact catalog links to each view; shared map and control components support different data definitions.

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
python scripts/build_travel.py
python scripts/build_tornado.py
python scripts/build_wind.py
```

See [data sources and methods](docs/data-sources.md), [territory rules](docs/territory.md), and [solar-noon method](docs/solar.md) for definitions and limitations. Reload the earthquake view to fetch the latest USGS feed. The wind turbine grid is a snapshot of the USGS API at the data file's retrieval time.

## Next topics to evaluate

- More football seasons, roster coverage audits, and ambiguous hometowns.
- Retail brand grids, data centers, and administrative boundary comparisons after source coverage and licensing are checked.
