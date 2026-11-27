# Geo Info Desk

An interactive atlas of public US geographic data. The first release includes three working views: repeated place names from the 2025 Census Gazetteer, earthquakes from the USGS past-seven-days feed, and 2025 SEC football player hometowns. The overview links to each view; maps and common interaction patterns are shared, while each topic has its own data definition.

## Run locally

This is a static site and requires no npm installation. From the repository root:

```powershell
python -m http.server 8000
```

Open `http://localhost:8000/`. Leaflet and OpenStreetMap tiles need an internet connection, as does the live USGS feed. The Census and SEC datasets are checked into `public/data/`.

## Refresh the datasets

```powershell
python scripts/build_places.py
python -m pip install pyarrow
python scripts/build_football.py
```

See [data sources and methods](docs/data-sources.md) for definitions and limitations. Reload the earthquake view to fetch the latest USGS feed.

## Next topics to evaluate

- More football seasons, roster coverage audits, and ambiguous hometowns.
- Nearest FBS or P4 program, with a defined location and distance method.
- Weekly college football territory transfers, with explicit initial allocation and game-result rules.
- Retail brand grids, data centers, and administrative boundary comparisons after source coverage and licensing are checked.
