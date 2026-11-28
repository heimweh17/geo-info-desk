// Additional map views: travel, tornado, wind
// This script is loaded after src/app.js and exposed as window.GeoAdditionalMaps.
// It follows the same coding style as the core app: lazy initialization, safe DOM updates, no innerHTML.

(() => {
  const $ = selector => document.querySelector(selector);
  const el = (tag, props) => {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
      if (key === 'text') node.textContent = value;
      else node[key] = value;
    }
    return node;
  };
  // Helper to fetch JSON with error handling.
  const fetchJson = (url) => fetch(url).then(r => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });

  // ---------- Travel view ----------
  let travelMap = null;
  let travelLayer = null;
  let travelData = [];     // teams array for the current season
  let travelSearch = null; // searchable-select controller
  const travelCache = new Map(); // year -> teams array

  const loadTravelYear = (year) => {
    if (travelCache.has(year)) return Promise.resolve(travelCache.get(year));
    return fetchJson(`./public/data/football_travel_${year}.json`).then(data => {
      const teams = data.teams || [];
      travelCache.set(year, teams);
      return teams;
    });
  };

  const currentTravelTeams = () => [...travelData].sort((a, b) => a.team.localeCompare(b.team));

  const initTravel = () => {
    travelMap = window.GeoCore.createMap($('#travel-map'));
    if (!travelMap) return;
    travelLayer = L.featureGroup().addTo(travelMap);
    const yearSelect = $('#travel-year');
    const teamSelect = $('#travel-team');
    yearSelect.value = '2025';
    // Attach the searchable select once; it reads the live season list through
    // the getter, so a new season just needs a refresh.
    travelSearch = window.GeoCore.attachSearchableSelect($('#travel-search'), teamSelect, {
      options: currentTravelTeams,
      labelOf: t => t.team,
      valueOf: t => t.team,
      emptyEl: $('#travel-team-empty'),
    });
    teamSelect.addEventListener('change', () => renderTravel(teamSelect.value));

    const loadSeason = (year, preferredTeam) => {
      $('#travel-eyebrow').textContent = `College football · ${year}`;
      return loadTravelYear(year)
        .then(teams => {
          travelData = teams;
          $('#travel-search').value = '';
          travelSearch.refresh();
          const list = currentTravelTeams();
          // Remember the chosen school when it still has away games this season,
          // otherwise fall back to Florida, then the first team.
          const want = (preferredTeam && list.some(t => t.team === preferredTeam)) ? preferredTeam
            : (list.some(t => t.team === 'Florida') ? 'Florida' : (list[0] && list[0].team));
          if (want) { teamSelect.value = want; renderTravel(want); }
        })
        .catch(err => {
          $('#travel-team-name').textContent = 'Data could not load';
          $('#travel-routes').textContent = `Could not load travel data: ${err.message}`;
        });
    };
    yearSelect.addEventListener('change', () => loadSeason(yearSelect.value, teamSelect.value));
    loadSeason('2025', 'Florida');
  };

  const renderTravel = (teamName) => {
    const team = (travelData || []).find(t => t.team === teamName);
    if (!team) return;
    // Text updates.
    $('#travel-team-name').textContent = team.team;
    $('#travel-total').textContent = Number(team.season_round_trip_miles).toLocaleString();
    $('#travel-games').textContent = Number(team.away_games).toLocaleString();
    $('#travel-map-label').textContent = `${team.team} · ${Number(team.season_round_trip_miles).toLocaleString()} mi`;

    // List of routes.
    const list = $('#travel-routes');
    list.replaceChildren();
    const origin = team.origin;
    const markers = [];
    travelLayer?.clearLayers();
    // Origin marker.
    if (origin && travelLayer) {
      const oMarker = L.circleMarker([origin.lat, origin.lon], {
        radius: 8,
        color: '#fff',
        weight: 2,
        fillColor: '#2467a5',
        fillOpacity: 0.9,
      }).addTo(travelLayer);
      const popup = document.createElement('span');
      popup.textContent = `${team.team} (origin)`;
      oMarker.bindPopup(popup);
      markers.push(oMarker);
    }
    (team.routes || []).forEach(route => {
      const dest = route.destination;
      if (!dest) return;
      // Destination marker.
      const dMarker = L.circleMarker([dest.lat, dest.lon], {
        radius: 6,
        color: '#fff',
        weight: 1,
        fillColor: '#ec8e5f',
        fillOpacity: 0.85,
      }).addTo(travelLayer);
      const popup = document.createElement('span');
      popup.textContent = `${team.team} → ${route.opponent} (Week ${route.week})`;
      dMarker.bindPopup(popup);
      markers.push(dMarker);
      // Straight line (connector).
      if (origin) L.polyline([[origin.lat, origin.lon], [dest.lat, dest.lon]], {
        color: '#3474ae',
        weight: 2,
        opacity: 0.6,
      }).addTo(travelLayer);
      // List entry.
      const label = `${route.opponent} (W${route.week})`;
      const detail = `${route.result?.outcome || '—'} · ${route.round_trip_miles.toLocaleString()} mi round trip`;
      list.append(window.GeoCore.makeRow(label, detail, () => {
        if (travelMap) travelMap.flyTo([dest.lat, dest.lon], 7);
        dMarker.openPopup();
      }));
    });
    if (!(team.routes || []).length) list.textContent = 'No qualifying away games this season.';
    // Fit map to all markers.
    if (travelMap && markers.length) {
      const group = L.featureGroup(markers);
      travelMap.fitBounds(group.getBounds().pad(0.2), { maxZoom: 6 });
    }
  };

  // ---------- Tornado view ----------
  let tornadoMap = null;
  let tornadoLayer = null;
  let tornadoData = null;

  const initTornado = () => {
    tornadoMap = window.GeoCore.createMap($('#tornado-map'), [39, -98], 4, { preferCanvas: true });
    if (!tornadoMap) return;
    if (tornadoMap) tornadoLayer = L.featureGroup().addTo(tornadoMap);
    fetchJson('./public/data/tornado_2025.json')
      .then(data => {
        tornadoData = data.records || [];
        // Populate selectors.
        const stateSel = $('#tornado-state');
        const efSel = $('#tornado-ef');
        const monthSel = $('#tornado-month');
        const uniq = (arr) => [...new Set(arr)].sort();
        stateSel.replaceChildren(el('option', { value: '', text: 'All states' }), ...uniq(tornadoData.map(r => r.state)).map(v => el('option', { value: v, text: v })));
        efSel.replaceChildren(el('option', { value: '', text: 'All ratings' }), ...uniq(tornadoData.map(r => r.tor_f_scale)).map(v => el('option', { value: v, text: v })));
        const months = ['January','February','March','April','May','June','July','August','September','October','November','December'];
        monthSel.replaceChildren(el('option', { value: '', text: 'All months' }), ...months.filter(v => tornadoData.some(r => r.month === v)).map(v => el('option', { value: v, text: v })));
        // Attach change listeners.
        const onChange = () => renderTornado();
        stateSel.addEventListener('change', onChange);
        efSel.addEventListener('change', onChange);
        monthSel.addEventListener('change', onChange);
        // Initial render.
        renderTornado();
      })
      .catch(err => {
        $('#tornado-list').textContent = `Could not load tornado data: ${err.message}`;
      });
  };

  const renderTornado = () => {
    if (!tornadoData) return;
    const state = $('#tornado-state').value;
    const ef = $('#tornado-ef').value;
    const month = $('#tornado-month').value;
    const filtered = tornadoData.filter(r => {
      return (state === '' || r.state === state) &&
        (ef === '' || String(r.tor_f_scale) === ef) &&
        (month === '' || String(r.month) === month);
    });
    // Metrics.
    $('#tornado-count').textContent = filtered.length.toLocaleString();
    const inj = filtered.reduce((a, r) => a + (Number(r.injuries_direct) || 0), 0);
    const fat = filtered.reduce((a, r) => a + (Number(r.deaths_direct) || 0), 0);
    $('#tornado-injuries').textContent = inj.toLocaleString();
    $('#tornado-fatalities').textContent = fat.toLocaleString();
    $('#tornado-map-label').textContent = `${filtered.length} events`;

    // List.
    const list = $('#tornado-list');
    list.replaceChildren();
    const markers = [];
    tornadoLayer?.clearLayers();
    filtered.slice().reverse().forEach(rec => {
      const start = [rec.begin_lat, rec.begin_lon];
      const end = rec.end_lat != null && rec.end_lon != null ? [rec.end_lat, rec.end_lon] : null;
      // Marker at start.
      const sMarker = L.circleMarker(start, {
        radius: 5,
        color: '#fff',
        weight: 1,
        fillColor: '#d65f48',
        fillOpacity: 0.9,
      }).addTo(tornadoLayer);
      const popup = document.createElement('span');
      popup.textContent = `${rec.state} · ${rec.tor_f_scale} · ${rec.begin_date_time}`;
      sMarker.bindPopup(popup);
      markers.push(sMarker);
      // If end point exists, draw a thin line.
      if (end) {
        L.polyline([start, end], { color: '#c75b45', weight: 1, opacity: 0.5 }).addTo(tornadoLayer);
        const eMarker = L.circleMarker(end, {
          radius: 4,
          color: '#fff',
          weight: 1,
          fillColor: '#6f8da8',
          fillOpacity: 0.8,
        }).addTo(tornadoLayer);
        markers.push(eMarker);
      }
      // List entry.
      const main = `${rec.state} · ${rec.tor_f_scale}`;
      const detail = `${rec.month} · ${rec.tor_length ?? '—'} mi`;
      if (list.childElementCount < 60) list.append(window.GeoCore.makeRow(main, detail, () => {
        if (tornadoMap) tornadoMap.flyTo(start, 8);
        sMarker.openPopup();
      }));
    });
    // Fit bounds.
    if (tornadoMap && markers.length) {
      const group = L.featureGroup(markers);
      if (state || filtered.length < 30) tornadoMap.fitBounds(group.getBounds().pad(0.2), { maxZoom: 8 });
      else tornadoMap.fitBounds([[24, -125], [50, -66]]);
    }
    if (!filtered.length) list.textContent = 'No tornado reports match these filters.';
  };

  // ---------- Wind view ----------
  let windMap = null;
  let windLayer = null;
  let windData = null;

  const initWind = () => {
    windMap = window.GeoCore.createMap($('#wind-map'));
    if (!windMap) return;
    if (windMap) windLayer = L.featureGroup().addTo(windMap);
    fetchJson('./public/data/wind_grid_2026.json')
      .then(data => {
        windData = data.cells || [];
        const stateSel = $('#wind-state');
        const minCount = $('#wind-min');
        const uniqStates = [...new Set(windData.flatMap(c => Object.keys(c.state_counts || {})))].sort();
        stateSel.replaceChildren(el('option', { value: '', text: 'All states' }), ...uniqStates.map(v => el('option', { value: v, text: v })));
        const onChange = () => renderWind();
        stateSel.addEventListener('change', onChange);
        minCount.addEventListener('input', onChange);
        renderWind();
      })
      .catch(err => {
        $('#wind-list').textContent = `Could not load wind data: ${err.message}`;
      });
  };

  const renderWind = () => {
    if (!windData) return;
    const state = $('#wind-state').value;
    const minimum = Number($('#wind-min').value);
    $('#wind-min-value').textContent = minimum.toLocaleString();
    const filtered = windData.filter(c => {
      const count = state ? (c.state_counts?.[state] || 0) : c.turbine_count;
      return count >= minimum && count > 0;
    });
    // Metrics.
    $('#wind-count').textContent = filtered.length.toLocaleString();
    const turbines = filtered.reduce((a, c) => a + (state ? (c.state_counts?.[state] || 0) : c.turbine_count), 0);
    const capacity = filtered.reduce((a, c) => a + (Number(c.total_capacity_kw) || 0), 0);
    $('#wind-turbines').textContent = turbines.toLocaleString();
    $('#wind-capacity').textContent = state ? '—' : Math.round(capacity).toLocaleString();
    $('#wind-map-label').textContent = `${filtered.length} cells`;

    // Populate list (simple).
    const list = $('#wind-list');
    list.replaceChildren();
    windLayer?.clearLayers();
    const markers = [];
    const ranked = [...filtered].sort((a, b) =>
      (state ? b.state_counts[state] - a.state_counts[state] : b.turbine_count - a.turbine_count)
      || a.lat - b.lat || a.lon - b.lon);
    filtered.forEach(cell => {
      const sw = [cell.lat, cell.lon]; // southwest corner
      const ne = [cell.lat + 1, cell.lon + 1]; // assume 1° grid
      const count = state ? cell.state_counts[state] : cell.turbine_count;
      const intensity = Math.min(1, Math.log1p(count) / Math.log1p(1500));
      const rect = L.rectangle([sw, ne], {
        color: '#fff',
        weight: 0.7,
        fillColor: intensity > 0.66 ? '#22558e' : intensity > 0.33 ? '#568dc2' : '#a8cbe7',
        fillOpacity: 0.72,
      }).addTo(windLayer);
      const popup = document.createElement('span');
      popup.textContent = `${count.toLocaleString()} ${count === 1 ? 'turbine' : 'turbines'} · cell ${cell.lat}°, ${cell.lon}°`;
      rect.bindPopup(popup);
      markers.push(rect);
    });
    ranked.slice(0, 60).forEach(cell => {
      const count = state ? cell.state_counts[state] : cell.turbine_count;
      const main = `Cell ${cell.lat}°, ${cell.lon}°`;
      const detail = `${count.toLocaleString()} ${count === 1 ? 'turbine' : 'turbines'}`;
      list.append(window.GeoCore.makeRow(main, detail, () => {
        if (windMap) windMap.fitBounds([[cell.lat, cell.lon], [cell.lat + 1, cell.lon + 1]], { maxZoom: 9 });
      }));
    });
    if (windMap && markers.length) {
      const group = L.featureGroup(markers);
      if (state) windMap.fitBounds(group.getBounds().pad(0.2), { maxZoom: 7 });
      else windMap.fitBounds([[24, -125], [50, -66]]);
    }
    if (!filtered.length) list.textContent = 'No grid cells match these filters.';
  };

  // ---------- Roads view ----------
  let roadsMap = null;
  let roadsLayer = null;
  let roadsData = null;   // features array
  let roadsMeta = null;
  let roadsRenderTimer = null;

  const initRoads = () => {
    roadsMap = window.GeoCore.createMap($('#roads-map'), [39, -98], 4, { preferCanvas: true });
    if (!roadsMap) return;
    roadsLayer = L.featureGroup().addTo(roadsMap);
    roadsMap.fitBounds(window.GeoCore.usBounds());
    fetchJson('./public/data/primary_roads_2025.json')
      .then(data => {
        roadsData = data.features || [];
        roadsMeta = data.metadata || {};
        $('#roads-type').addEventListener('change', renderRoads);
        // Debounce the text search so each keystroke does not redraw thousands
        // of polylines on the canvas.
        $('#roads-search').addEventListener('input', () => {
          clearTimeout(roadsRenderTimer);
          roadsRenderTimer = setTimeout(renderRoads, 180);
        });
        renderRoads();
      })
      .catch(err => {
        $('#roads-list').textContent = `Could not load road data: ${err.message}`;
      });
  };

  const renderRoads = () => {
    if (!roadsData) return;
    const type = $('#roads-type').value;
    // TIGER names contain spacing such as "I- 95". Match common input "I-95"
    // and "I 95" to the same route without altering the published source name.
    const normaliseRoute = name => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const query = normaliseRoute($('#roads-search').value);
    const filtered = roadsData.filter(f =>
      (type === '' || f.type === type) &&
      (query === '' || normaliseRoute(f.name).includes(query)));
    // Metrics.
    $('#roads-segments').textContent = filtered.length.toLocaleString();
    const miles = filtered.reduce((a, f) => a + (Number(f.miles) || 0), 0);
    $('#roads-miles').textContent = Math.round(miles).toLocaleString();
    $('#roads-map-label').textContent = `${filtered.length.toLocaleString()} segments`;

    // Draw every matching segment so the map and the displayed count have the
    // same coverage. Canvas handles the static, simplified route geometry.
    roadsLayer?.clearLayers();
    const byLength = [...filtered].sort((a, b) => (b.miles || 0) - (a.miles || 0));
    byLength.forEach(f => {
      const color = f.type === 'I' ? '#1a44d6' : '#c8603f';
      (f.paths || []).forEach(path => {
        if (!path || path.length < 2) return;
        const line = L.polyline(path, { color, weight: 1.4, opacity: 0.75 }).addTo(roadsLayer);
        line.on('click', () => line.bindPopup(`${f.name || 'Unnamed route'} · ${f.type === 'I' ? 'Interstate' : 'US route'} · ${f.miles} mi (approx.)`).openPopup());
      });
    });

    // List: longest matching segments only, no giant DOM.
    const list = $('#roads-list');
    list.replaceChildren();
    byLength.slice(0, 80).forEach(f => {
      const first = f.paths && f.paths[0] && f.paths[0][0];
      const main = `${f.name || 'Unnamed route'}`;
      const detail = `${f.type === 'I' ? 'I' : 'US'} · ${Number(f.miles).toLocaleString()} mi`;
      list.append(window.GeoCore.makeRow(main, detail, () => {
        if (roadsMap && first) roadsMap.flyTo(first, 8);
      }));
    });
    if (!filtered.length) list.textContent = 'No route segments match these filters.';
  };

  // Public API
  window.GeoAdditionalMaps = {
    show(view) {
      // Called by the main app when a view becomes active.
      // Lazily initialize the corresponding map if needed and invalidate size.
      if (view === 'travel') {
        if (!travelMap) initTravel();
        setTimeout(() => travelMap?.invalidateSize(), 0);
      } else if (view === 'tornado') {
        if (!tornadoMap) initTornado();
        setTimeout(() => tornadoMap?.invalidateSize(), 0);
      } else if (view === 'wind') {
        if (!windMap) initWind();
        setTimeout(() => windMap?.invalidateSize(), 0);
      } else if (view === 'roads') {
        if (!roadsMap) initRoads();
        setTimeout(() => roadsMap?.invalidateSize(), 0);
      }
    },
  };
  const initialView = location.hash.slice(1);
  if (['travel', 'tornado', 'wind', 'roads'].includes(initialView)) window.GeoAdditionalMaps.show(initialView);
})();
