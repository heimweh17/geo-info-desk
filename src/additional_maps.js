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
  const travelCache = new Map(); // year -> complete dataset
  let travelLoadId = 0;

  const loadTravelYear = (year) => {
    if (travelCache.has(year)) return Promise.resolve(travelCache.get(year));
    return fetchJson(`./public/data/football_travel_${year}.json`).then(data => {
      travelCache.set(year, data);
      return data;
    });
  };

  const currentTravelTeams = () => [...travelData].sort((a, b) => a.team.localeCompare(b.team));

  const initTravel = () => {
    travelMap = window.GeoCore.createMap($('#travel-map'));
    if (!travelMap) return;
    travelLayer = L.featureGroup().addTo(travelMap);
    const yearSelect = $('#travel-year');
    const teamSelect = $('#travel-team');
    yearSelect.value = '2026';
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
      const loadId = ++travelLoadId;
      $('#travel-eyebrow').textContent = `College football · ${year}`;
      return loadTravelYear(year)
        .then(data => {
          if (loadId !== travelLoadId) return;
          travelData = data.teams || [];
          const fetchedDate = data.as_of_utc ? new Date(data.as_of_utc).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
          $('#travel-note').textContent = `Routes connect each team's home venue to the game venue. Straight-line round trips are estimates, not actual itineraries. ${year === '2026' ? `Season-to-date snapshot: ${fetchedDate}. ` : ''}Only completed regular-season FBS-vs-FBS games with located venues are ranked.`;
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
          if (loadId !== travelLoadId) return;
          $('#travel-team-name').textContent = 'Data could not load';
          $('#travel-routes').textContent = `Could not load travel data: ${err.message}`;
        });
    };
    yearSelect.addEventListener('change', () => loadSeason(yearSelect.value, teamSelect.value));
    loadSeason('2026', 'Florida');
  };

  const renderTravel = (teamName) => {
    const team = (travelData || []).find(t => t.team === teamName);
    if (!team) return;
    // Text updates.
    $('#travel-team-name').textContent = team.team;
    $('#travel-total').textContent = Number(team.season_round_trip_miles).toLocaleString();
    $('#travel-games').textContent = Number(team.away_games).toLocaleString();
    $('#travel-neutral').textContent = Number(team.neutral_games || 0).toLocaleString();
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
      popup.textContent = `${team.team} → ${route.venue || route.opponent} (Week ${route.week}${route.neutral_site ? ', neutral site' : ''})`;
      dMarker.bindPopup(popup);
      markers.push(dMarker);
      // Straight line (connector).
      if (origin) L.polyline([[origin.lat, origin.lon], [dest.lat, dest.lon]], {
        color: '#3474ae',
        weight: 2,
        opacity: 0.6,
      }).addTo(travelLayer);
      // List entry.
      const label = `${route.opponent} (W${route.week})${route.neutral_site ? ' · neutral' : route.site_role === 'relocated_home' ? ' · off-campus home' : ''}`;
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
    const ranked = [...travelData].sort((a, b) => Number(b.season_round_trip_miles) - Number(a.season_round_trip_miles));
    const rank = ranked.findIndex(item => item.team === teamName);
    $('#travel-rank').textContent = rank >= 0 ? `${rank + 1} / ${ranked.length}` : '—';
    const conferenceGroups = new Map();
    travelData.forEach(candidate => {
      if (!candidate.conference) return;
      const group = conferenceGroups.get(candidate.conference) || [];
      group.push(Number(candidate.season_round_trip_miles) || 0);
      conferenceGroups.set(candidate.conference, group);
    });
    const conferenceAverage = values => values.reduce((sum, value) => sum + value, 0) / values.length;
    const selectedConference = conferenceGroups.get(team.conference);
    $('#travel-conference-summary').textContent = selectedConference
      ? `${team.conference} average · ${Math.round(conferenceAverage(selectedConference)).toLocaleString()} mi per team`
      : 'Conference average unavailable';
    const conferenceList = $('#travel-conferences');
    conferenceList.replaceChildren();
    [...conferenceGroups].sort(([a], [b]) => a.localeCompare(b)).forEach(([name, values]) => {
      const row = el('div', { className: `conference-row${name === team.conference ? ' selected' : ''}` });
      row.append(el('span', { text: `${name} · ${values.length} teams` }),
        el('strong', { text: `${Math.round(conferenceAverage(values)).toLocaleString()} mi` }));
      conferenceList.append(row);
    });
    const ranking = $('#travel-ranking');
    ranking.replaceChildren();
    const visible = ranked.slice(0, 10);
    if (rank >= 10) visible.push(ranked[rank]);
    visible.forEach((item, index) => {
      const place = index < 10 ? index + 1 : rank + 1;
      const row = window.GeoCore.makeRow(`${place}. ${item.team}`, `${Math.round(item.season_round_trip_miles).toLocaleString()} mi`, () => {
        $('#travel-search').value = '';
        travelSearch.refresh();
        $('#travel-team').value = item.team;
        renderTravel(item.team);
      });
      if (item.team === teamName) row.classList.add('rank-selected');
      ranking.append(row);
    });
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

  // ---------- Interstate coverage view ----------
  let roadsMap = null;
  let roadsLayer = null;
  let roadsStates = [];
  let roadsSearch = null;
  const roadValue = (state, metric) => Number(metric === 'miles' ? state.route_miles : state.density) || 0;

  const initRoads = () => {
    roadsMap = window.GeoCore.createMap($('#roads-map'), [39, -98], 4, { preferCanvas: true });
    if (!roadsMap) return;
    roadsLayer = L.featureGroup().addTo(roadsMap);
    roadsMap.fitBounds(window.GeoCore.usBounds());
    fetchJson('./public/data/interstate_coverage_2025.json')
      .then(data => {
        roadsStates = data.states || [];
        if (!roadsStates.length) throw new Error('No state records');
        roadsSearch = window.GeoCore.attachSearchableSelect($('#roads-search'), $('#roads-state'), {
          options: [...roadsStates].sort((a, b) => a.name.localeCompare(b.name)),
          labelOf: state => state.name,
          valueOf: state => state.postal,
          emptyEl: $('#roads-state-empty'),
        });
        $('#roads-state').value = 'FL';
        $('#roads-state').addEventListener('change', () => renderRoads(true));
        $('#roads-metric').addEventListener('change', () => renderRoads(false));
        renderRoads(false);
      })
      .catch(err => {
        $('#roads-state-name').textContent = 'Data could not load';
        $('#roads-list').textContent = `Could not load road data: ${err.message}`;
      });
  };

  const renderRoads = (focusState = false) => {
    if (!roadsStates.length) return;
    const metric = $('#roads-metric').value;
    const selectedCode = $('#roads-state').value;
    const selected = roadsStates.find(state => state.postal === selectedCode);
    const ranked = [...roadsStates].sort((a, b) => roadValue(b, metric) - roadValue(a, metric));
    const selectedRank = ranked.findIndex(state => state.postal === selectedCode) + 1;
    const cap = roadValue(ranked[Math.max(0, Math.floor(ranked.length * 0.1))], metric);
    const color = state => {
      const fraction = Math.min(1, roadValue(state, metric) / (cap || 1));
      return `hsl(220 68% ${93 - Math.round(fraction * 47)}%)`;
    };
    $('#roads-state-name').textContent = selected?.name || 'Choose a state';
    $('#roads-density').textContent = selected ? Number(selected.density).toFixed(1) : '—';
    $('#roads-miles').textContent = selected ? Math.round(selected.route_miles).toLocaleString() : '—';
    $('#roads-rank').textContent = selectedRank ? `${selectedRank} / ${ranked.length}` : '—';
    $('#roads-map-label').textContent = metric === 'miles' ? 'Total Interstate route miles' : 'Interstate miles per 1,000 sq mi';

    roadsLayer?.clearLayers();
    let selectedLayer = null;
    roadsStates.forEach(state => {
      if (!state.geometry) return;
      const isSelected = state.postal === selectedCode;
      const layer = L.geoJSON({ type: 'Feature', geometry: state.geometry }, {
        style: { color: isSelected ? '#14265b' : '#8695a4', weight: isSelected ? 2.6 : 0.8, fillColor: color(state), fillOpacity: 0.85 },
      }).addTo(roadsLayer);
      layer.on('click', () => {
        $('#roads-search').value = '';
        roadsSearch.refresh();
        $('#roads-state').value = state.postal;
        renderRoads(true);
      });
      layer.bindPopup(`${state.name} · ${Math.round(state.route_miles).toLocaleString()} Interstate mi · ${Number(state.density).toFixed(1)} mi / 1,000 sq mi`);
      if (isSelected) selectedLayer = layer;
    });
    selectedLayer?.bringToFront();
    if (focusState && selectedLayer) roadsMap.fitBounds(selectedLayer.getBounds().pad(0.12), { maxZoom: 7 });

    const list = $('#roads-list');
    list.replaceChildren();
    ranked.forEach((state, index) => {
      const value = metric === 'miles' ? `${Math.round(state.route_miles).toLocaleString()} mi` : `${Number(state.density).toFixed(1)} mi / 1k sq mi`;
      const row = window.GeoCore.makeRow(`${index + 1}. ${state.name}`, value, () => {
        $('#roads-search').value = '';
        roadsSearch.refresh();
        $('#roads-state').value = state.postal;
        renderRoads(true);
      });
      if (state.postal === selectedCode) row.classList.add('rank-selected');
      list.append(row);
    });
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
