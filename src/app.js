const $ = (selector) => document.querySelector(selector);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child != null) node.append(child);
  return node;
}

const views = {
  home: $('#home-view'), places: $('#places-view'), quakes: $('#quakes-view'), football: $('#football-view'),
  nearest: $('#nearest-view'), territory: $('#territory-view'), solar: $('#solar-view'),
  travel: $('#travel-view'), tornado: $('#tornado-view'), wind: $('#wind-view'),
  nri: $('#nri-view'), roads: $('#roads-view'),
  housing: $('#housing-view'), commute: $('#commute-view'), population: $('#population-view'), election: $('#election-view'),
};
const titles = {
  home: 'Atlas overview', places: 'Repeated place names', quakes: 'Recent earthquakes', football: 'College football player hometowns',
  nearest: 'Nearest FBS / P4 program', territory: 'Football territory map', solar: 'Solar noon offset',
  travel: 'College football travel', tornado: 'Tornado reports', wind: 'Wind turbine grid',
  nri: 'County risk index', roads: 'Interstate coverage',
  housing: 'Housing value / income', commute: 'Commute patterns', population: 'County population change', election: 'Election border contrasts',
};
const tiles = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
let placesMap, quakesMap, placeLayer, quakeLayer, placeData = [], quakeData = [];
let footballMap, footballLayer, footballData = [];

// Track every created map so a viewport resize can re-measure the active one.
const liveMaps = new Set();

function createMap(element, center = [39, -98], zoom = 4, options = {}) {
  if (!window.L) {
    element.innerHTML = '<p class="map-error">The map library could not load. Check your connection.</p>';
    return null;
  }
  // scrollWheelZoom is on so the wheel zooms the center map rather than scrolling
  // the page; the data pages fix the viewport, so there is nothing to scroll past.
  const map = L.map(element, { zoomControl: false, scrollWheelZoom: true, preferCanvas: !!options.preferCanvas }).setView(center, zoom);
  L.tileLayer(tiles, { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 16 }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  liveMaps.add(map);
  return map;
}

function show(view) {
  const key = views[view] ? view : 'home';
  for (const [name, element] of Object.entries(views)) element.classList.toggle('active', name === key);
  document.querySelectorAll('.nav-item').forEach(button => {
    const active = button.dataset.view === key;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  $('#page-trail').textContent = titles[key];
  history.replaceState(null, '', `#${key}`);
  $('.sidebar').classList.remove('open');
  $('#menu-button').setAttribute('aria-expanded', 'false');
  // Data pages are fixed-viewport workspaces; only the home overview scrolls the body.
  document.body.classList.toggle('on-data-view', key !== 'home');
  window.scrollTo({ top: 0, behavior: 'instant' });
  if (key === 'places') {
    if (!placesMap) initPlaces();
    setTimeout(() => placesMap?.invalidateSize(), 0);
  }
  if (key === 'quakes') {
    if (!quakesMap) initQuakes();
    setTimeout(() => quakesMap?.invalidateSize(), 0);
  }
  if (key === 'football') {
    if (!footballMap) initFootball();
    setTimeout(() => footballMap?.invalidateSize(), 0);
  }
  if (key === 'nearest') {
    if (!nearestMap) initNearest();
    setTimeout(() => nearestMap?.invalidateSize(), 0);
  }
  if (key === 'territory') {
    if (!territoryMap) initTerritory();
    setTimeout(() => territoryMap?.invalidateSize(), 0);
  }
  if (key === 'solar') {
    if (!solarMap) initSolar();
    setTimeout(() => solarMap?.invalidateSize(), 0);
  }
  if (key === 'nri') {
    if (!nriMap) initNri();
    setTimeout(() => nriMap?.invalidateSize(), 0);
  }
  if (['travel', 'tornado', 'wind', 'roads'].includes(key)) window.GeoAdditionalMaps?.show(key);
  if (['housing', 'commute', 'population', 'election'].includes(key)) window.GeoCountyMaps?.show(key);
}

document.querySelectorAll('[data-view], [data-open]').forEach(button => button.addEventListener('click', () => show(button.dataset.view || button.dataset.open)));
// Both the left rail and the home cards open maps; the filter narrows the rail only.
$('#map-search')?.addEventListener('input', event => {
  const query = event.target.value.trim().toLowerCase();
  const items = [...document.querySelectorAll('#topic-nav .nav-item')];
  let visible = 0;
  items.forEach(item => {
    const matches = item.textContent.toLowerCase().includes(query);
    item.hidden = !matches;
    if (matches) visible++;
  });
  $('#map-search-count').textContent = `${visible} ${visible === 1 ? 'map' : 'maps'}`;
  $('#map-search-empty').hidden = visible !== 0;
});
$('#menu-button').addEventListener('click', () => {
  const open = $('.sidebar').classList.toggle('open');
  $('#menu-button').setAttribute('aria-expanded', String(open));
});
window.addEventListener('hashchange', () => show(location.hash.slice(1)));

// Re-measure the active map when the viewport changes so the center fill stays
// exact. orientationchange on phones can fire before the new size settles, so
// we re-measure on both events through the same debounced path.
let resizeTimer;
function remeasureMaps() {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    for (const map of liveMaps) {
      if (map._container && map._container.offsetParent !== null) map.invalidateSize();
    }
  }, 150);
}
window.addEventListener('resize', remeasureMaps);
window.addEventListener('orientationchange', remeasureMaps);

function makeRow(main, detail, onClick) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'location-row';
  const label = document.createElement('span');
  label.textContent = main;
  const small = document.createElement('small');
  small.textContent = detail;
  row.append(label, small);
  row.addEventListener('click', onClick);
  return row;
}

const playerLabel = count => `${count} ${count === 1 ? 'player' : 'players'}`;

// Reusable searchable <select>: a text input filters the native select beneath
// it while the select stays fully usable with mouse and keyboard. The caller
// keeps its own `change` listener on the select; this helper rebuilds the
// option list as the user types, preserves the chosen value when it still
// matches, and dispatches `change` when the filtered selection moves so the
// caller re-renders. Empty matches show the provided feedback element.
function attachSearchableSelect(input, select, config) {
  const { options, labelOf, valueOf, emptyEl } = config;
  const getOptions = typeof options === 'function' ? options : () => options;
  const optionFor = item => {
    const option = document.createElement('option');
    option.value = valueOf(item);
    option.textContent = labelOf(item);
    return option;
  };
  const rebuild = (fromInput) => {
    const query = input.value.trim().toLowerCase();
    const previous = select.value;
    const all = getOptions();
    const matches = query
      ? all.filter(item => labelOf(item).toLowerCase().includes(query))
      : all.slice();
    select.replaceChildren(...matches.map(optionFor));
    if (emptyEl) emptyEl.hidden = matches.length !== 0;
    input.setAttribute('aria-expanded', String(matches.length !== 0));
    if (!matches.length) return;
    const keep = matches.some(item => valueOf(item) === previous);
    const nextValue = keep ? previous : valueOf(matches[0]);
    select.value = nextValue;
    // Only tell the caller to re-render when the search actually changed the
    // selection; a no-op keeps the current map/stats untouched.
    if (fromInput && nextValue !== previous) select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  input.addEventListener('input', () => rebuild(true));
  // ArrowDown from the input hands keyboard focus to the option list.
  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); select.focus(); }
  });
  rebuild(false);
  // Expose a refresh for callers whose option set changes (e.g. travel year).
  return { refresh: () => rebuild(false) };
}

function initPlaces() {
  placesMap = createMap($('#places-map'));
  if (placesMap) placeLayer = L.featureGroup().addTo(placesMap);
  fetch('./public/data/repeated_places.json')
    .then(response => { if (!response.ok) throw Error(`HTTP ${response.status}`); return response.json(); })
    .then(data => {
      placeData = data.places;
      const select = $('#place-select');
      placeData.slice(0, 150).forEach(place => {
        const option = document.createElement('option');
        option.value = place.name;
        option.textContent = `${place.name} (${place.count})`;
        select.append(option);
      });
      select.addEventListener('change', () => renderPlace(placeData.find(place => place.name === select.value)));
      $('#place-search').addEventListener('input', event => {
        const query = event.target.value.trim().toLocaleLowerCase();
        const results = query ? placeData.filter(place => place.name.toLocaleLowerCase().includes(query)).slice(0, 60) : placeData.slice(0, 150);
        select.replaceChildren(...results.map(place => {
          const option = document.createElement('option');
          option.value = place.name;
          option.textContent = `${place.name} (${place.count})`;
          return option;
        }));
        if (results.length) renderPlace(results[0]);
        else { $('#place-name').textContent = 'No matching place names'; $('#place-count').textContent = '0'; $('#place-states').textContent = '0'; $('#place-list').replaceChildren(); placeLayer?.clearLayers(); }
      });
      renderPlace(placeData.find(place => place.name === 'Springfield') || placeData[0]);
    })
    .catch(error => { $('#place-name').textContent = 'Data could not load'; $('#place-list').textContent = `Could not load place-name data: ${error.message}. Open this site through a local web server.`; });
}

function renderPlace(place) {
  if (!place) return;
  $('#place-select').value = place.name;
  $('#place-name').textContent = place.name;
  $('#place-count').textContent = place.count.toLocaleString();
  $('#place-states').textContent = new Set(place.states.map(point => point.state)).size;
  $('#places-map-label').textContent = `${place.name} · ${place.count} places`;
  const list = $('#place-list');
  list.replaceChildren();
  placeLayer?.clearLayers();
  place.states.forEach((point, index) => {
    let marker;
    if (placeLayer) {
      marker = L.circleMarker([point.lat, point.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#168c8b', fillOpacity: .95 }).addTo(placeLayer);
      const popup = document.createElement('span');
      popup.textContent = `${place.name}, ${point.state}`;
      marker.bindPopup(popup);
    }
    list.append(makeRow(`${place.name}, ${point.state}`, `${point.lat.toFixed(2)}°, ${point.lon.toFixed(2)}°`, () => {
      if (placesMap) { placesMap.flyTo([point.lat, point.lon], 8); marker?.openPopup(); }
    }));
  });
  if (placesMap && placeLayer.getLayers().length) placesMap.fitBounds(placeLayer.getBounds().pad(.3), { maxZoom: 6 });
}

function initQuakes() {
  quakesMap = createMap($('#quakes-map'), [40, -101], 4);
  if (quakesMap) quakeLayer = L.featureGroup().addTo(quakesMap);
  $('#magnitude-filter').addEventListener('input', renderQuakes);
  fetch('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_week.geojson')
    .then(response => { if (!response.ok) throw Error(`HTTP ${response.status}`); return response.json(); })
    .then(data => {
      quakeData = data.features.filter(feature => {
        const [lon, lat] = feature.geometry?.coordinates || [];
        return Number.isFinite(lat) && Number.isFinite(lon) && lat >= 18 && lat <= 72 && lon >= -170 && lon <= -60 && Number.isFinite(feature.properties?.mag);
      });
      $('#quake-updated').textContent = `USGS · ${new Date(data.metadata.generated).toLocaleString('en-US')}`;
      renderQuakes();
    })
    .catch(error => { $('#quake-list').textContent = `Could not load USGS data: ${error.message}. Try again later.`; });
}

function renderQuakes() {
  const min = Number($('#magnitude-filter').value);
  $('#magnitude-value').textContent = min.toFixed(1);
  const filtered = quakeData.filter(feature => feature.properties.mag >= min).sort((a, b) => b.properties.time - a.properties.time);
  $('#quake-count').textContent = filtered.length.toLocaleString();
  $('#quake-max').textContent = filtered.length ? Math.max(...filtered.map(feature => feature.properties.mag)).toFixed(1) : '—';
  quakeLayer?.clearLayers();
  const markers = new Map();
  filtered.forEach(feature => {
    if (!quakeLayer) return;
    const [lon, lat] = feature.geometry.coordinates;
    const mag = feature.properties.mag;
    const marker = L.circleMarker([lat, lon], { radius: Math.max(4, Math.min(18, 3 + mag * 2)), color: '#fff', weight: 1, fillColor: mag >= 5 ? '#bd543b' : '#df8753', fillOpacity: .75 }).addTo(quakeLayer);
    const popup = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = feature.properties.place || 'Unnamed event';
    const detail = document.createElement('div');
    detail.textContent = `M ${mag.toFixed(1)} · ${new Date(feature.properties.time).toLocaleString('en-US')}`;
    popup.append(title, detail);
    marker.bindPopup(popup);
    markers.set(feature.id, marker);
  });
  const list = $('#quake-list');
  list.replaceChildren();
  filtered.slice(0, 35).forEach(feature => {
    const [lon, lat] = feature.geometry.coordinates;
    list.append(makeRow(feature.properties.place || 'Unnamed event', `M ${feature.properties.mag.toFixed(1)}`, () => {
      if (quakesMap) { quakesMap.flyTo([lat, lon], 7); markers.get(feature.id)?.openPopup(); }
    }));
  });
  if (!filtered.length) list.textContent = 'No events meet this magnitude threshold.';
}

function distanceMiles(lat1, lon1, lat2, lon2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  let lonDelta = lon2 - lon1;
  // Wrap the longitude difference into [-180, 180] so points near the
  // antimeridian (e.g. the western Aleutians at +179°) measure correctly.
  lonDelta = ((lonDelta + 540) % 360) - 180;
  const dLon = radians(lonDelta);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function initFootball() {
  footballMap = createMap($('#football-map'));
  if (footballMap) footballLayer = L.featureGroup().addTo(footballMap);
  fetch('./public/data/p4_hometowns_2025.json')
    .then(response => { if (!response.ok) throw Error(`HTTP ${response.status}`); return response.json(); })
    .then(data => {
      footballData = data.teams;
      const select = $('#team-select');
      const sorted = [...footballData].sort((a, b) => a.school.localeCompare(b.school));
      attachSearchableSelect($('#team-search'), select, {
        options: sorted,
        labelOf: team => team.school,
        valueOf: team => team.school,
        emptyEl: $('#team-select-empty'),
      });
      select.addEventListener('change', renderFootball);
      $('#include-international').addEventListener('change', renderFootball);
      if (footballData.some(team => team.school === 'Florida')) select.value = 'Florida';
      renderFootball();
    })
    .catch(error => { $('#team-name').textContent = 'Data could not load'; $('#team-list').textContent = `Could not load roster data: ${error.message}. Open this site through a local web server.`; });
}

function renderFootball() {
  const team = footballData.find(item => item.school === $('#team-select').value);
  if (!team) return;
  const includeInternational = $('#include-international').checked;
  // USA hometowns always contribute; international country points only when the
  // toggle is on. Each international entry is one approximate country label
  // point shared by that country's players.
  const usaLocations = team.locations.filter(item => item.country === 'USA');
  const intlLocations = includeInternational ? (team.international_locations || []) : [];
  const usaMapped = usaLocations.reduce((total, item) => total + item.players, 0);
  const intlMapped = intlLocations.reduce((total, item) => total + item.players, 0);
  const mapped = usaMapped + intlMapped;
  // In-state stays USA-only by definition.
  const inState = usaLocations.filter(item => item.state === team.state).reduce((total, item) => total + item.players, 0);
  // One distance per player: USA to hometown point, international to the
  // approximate country representative point.
  const distances = [
    ...usaLocations.flatMap(item => Array(item.players).fill(distanceMiles(team.lat, team.lon, item.lat, item.lon))),
    ...intlLocations.flatMap(item => Array(item.players).fill(distanceMiles(team.lat, team.lon, item.lat, item.lon))),
  ].sort((a, b) => a - b);
  const average = distances.length ? distances.reduce((sum, value) => sum + value, 0) / distances.length : 0;
  const middle = Math.floor(distances.length / 2);
  const median = distances.length ? (distances[middle] + distances[Math.floor((distances.length - 1) / 2)]) / 2 : 0;
  $('#team-name').textContent = `${team.school} (${includeInternational ? 'including non-USA' : 'USA hometowns'})`;
  $('#team-mapped').textContent = mapped;
  $('#team-mapped-label').textContent = includeInternational ? 'Players mapped · incl. non-USA' : 'Players mapped · USA';
  $('#team-instate').textContent = inState;
  $('#team-average').textContent = distances.length ? Math.round(average).toLocaleString() : '—';
  $('#team-median').textContent = distances.length ? Math.round(median).toLocaleString() : '—';
  $('#football-map-label').textContent = `${team.school} · ${mapped} players`;
  const intlTotal = (team.international_locations || []).reduce((total, item) => total + item.players, 0);
  const unmapped = team.missing_coordinates + team.non_us_unmapped;
  $('#team-note').textContent = `${mapped} of ${team.roster} roster players mapped${includeInternational && intlMapped ? `, including ${intlMapped} at approximate country points` : ''}. ${unmapped} could not be located; ${intlTotal} non-USA players have country points. Distances use great-circle miles to ${team.venue}.`;
  footballLayer?.clearLayers();
  const stadium = footballMap ? L.circleMarker([team.lat, team.lon], { radius: 10, color: '#fff', weight: 3, fillColor: '#162e65', fillOpacity: 1 }).addTo(footballLayer).bindPopup(`${team.school} · ${team.venue}`) : null;
  const list = $('#team-list');
  list.replaceChildren();
  // USA hometown markers.
  usaLocations.forEach(item => {
    let marker;
    if (footballLayer) {
      marker = L.circleMarker([item.lat, item.lon], { radius: Math.min(17, 5 + Math.sqrt(item.players) * 2), color: '#fff', weight: 1.5, fillColor: '#2855bf', fillOpacity: .82 }).addTo(footballLayer);
      const popup = document.createElement('div');
      const heading = document.createElement('strong');
      heading.textContent = `${item.city}, ${item.state}`;
      const detail = document.createElement('div');
      detail.textContent = `${playerLabel(item.players)} · about ${Math.round(distanceMiles(team.lat, team.lon, item.lat, item.lon))} miles`;
      popup.append(heading, detail);
      marker.bindPopup(popup);
    }
    if (list.childElementCount < 30) list.append(makeRow(`${item.city}, ${item.state}`, playerLabel(item.players), () => {
      if (footballMap) { footballMap.flyTo([item.lat, item.lon], 7); marker?.openPopup(); }
    }));
  });
  // Visibly distinct international markers with a permanent country label.
  intlLocations.forEach(item => {
    let marker;
    if (footballLayer) {
      marker = L.circleMarker([item.lat, item.lon], { radius: Math.min(17, 6 + Math.sqrt(item.players) * 2), color: '#7a2f12', weight: 2, fillColor: '#e08a3c', fillOpacity: .9, dashArray: '3 2' }).addTo(footballLayer);
      marker.bindTooltip(item.country, { permanent: true, direction: 'top', className: 'intl-label' });
      const popup = document.createElement('div');
      const heading = document.createElement('strong');
      heading.textContent = `${item.country} (approximate)`;
      const detail = document.createElement('div');
      detail.textContent = `${playerLabel(item.players)} · country label point, not a hometown`;
      popup.append(heading, detail);
      marker.bindPopup(popup);
    }
    if (list.childElementCount < 40) list.append(makeRow(`${item.country} · non-USA`, playerLabel(item.players), () => {
      if (footballMap) { footballMap.flyTo([item.lat, item.lon], 4); marker?.openPopup(); }
    }));
  });
  if (footballMap) {
    // With international markers on, fit all points so overseas labels show;
    // otherwise keep the readable contiguous-US view.
    if (includeInternational && intlLocations.length && footballLayer.getLayers().length) {
      footballMap.fitBounds(footballLayer.getBounds().pad(0.15));
    } else {
      footballMap.setView([38, -96], 4);
    }
    stadium?.bringToFront();
  }

  const meanFor = candidate => {
    const locations = [
      ...candidate.locations.filter(item => item.country === 'USA'),
      ...(includeInternational ? (candidate.international_locations || []) : []),
    ];
    const count = locations.reduce((sum, item) => sum + item.players, 0);
    if (!count) return null;
    const total = locations.reduce((sum, item) => sum + item.players * distanceMiles(candidate.lat, candidate.lon, item.lat, item.lon), 0);
    return total / count;
  };
  const ranked = footballData.map(candidate => ({ school: candidate.school, mean: meanFor(candidate) }))
    .filter(item => item.mean !== null)
    .sort((a, b) => b.mean - a.mean);
  const rank = ranked.findIndex(item => item.school === team.school);
  $('#team-rank').textContent = rank >= 0 ? `${rank + 1} / ${ranked.length}` : '—';
  const conferenceGroups = new Map();
  footballData.forEach(candidate => {
    const value = meanFor(candidate);
    if (value === null || !candidate.conference) return;
    const group = conferenceGroups.get(candidate.conference) || [];
    group.push(value);
    conferenceGroups.set(candidate.conference, group);
  });
  const conferenceAverage = values => values.reduce((sum, value) => sum + value, 0) / values.length;
  const selectedConference = conferenceGroups.get(team.conference);
  $('#team-conference-summary').textContent = selectedConference
    ? `${team.conference} average · ${Math.round(conferenceAverage(selectedConference)).toLocaleString()} mi per team`
    : 'Conference average unavailable';
  const conferenceList = $('#team-conferences');
  conferenceList.replaceChildren();
  [...conferenceGroups].sort(([a], [b]) => a.localeCompare(b)).forEach(([name, values]) => {
    const row = el('div', { class: `conference-row${name === team.conference ? ' selected' : ''}` });
    row.append(el('span', { text: `${name} · ${values.length} teams` }),
      el('strong', { text: `${Math.round(conferenceAverage(values)).toLocaleString()} mi` }));
    conferenceList.append(row);
  });
  const ranking = $('#team-ranking');
  ranking.replaceChildren();
  const visible = ranked.slice(0, 10);
  if (rank >= 10) visible.push(ranked[rank]);
  visible.forEach((item, index) => {
    const place = index < 10 ? index + 1 : rank + 1;
    const row = makeRow(`${place}. ${item.school}`, `${Math.round(item.mean).toLocaleString()} mi`, () => {
      $('#team-search').value = '';
      $('#team-search').dispatchEvent(new Event('input', { bubbles: true }));
      $('#team-select').value = item.school;
      renderFootball();
    });
    if (item.school === team.school) row.classList.add('rank-selected');
    ranking.append(row);
  });
}

// ===========================================================================
// Shared county-polygon views: nearest-program, weekly territory, solar shift.
// ===========================================================================

// Start on the contiguous US so county patterns are readable at desktop size.
// Alaska and Hawaii remain in the data and can be reached by panning.
function usBounds() {
  return L.latLngBounds([[24, -125], [50, -66]]);
}

// Lazily-loaded, cached shared datasets. County geometry and the territory file
// are shared by the nearest and territory views; the solar file is separate.
let countyGeoPromise = null;
let territoryPromise = null;
let solarPromise = null;

function fetchJson(url) {
  return fetch(url).then(response => {
    if (!response.ok) throw Error(`HTTP ${response.status}`);
    return response.json();
  });
}

function loadCountyGeo() {
  if (!countyGeoPromise) countyGeoPromise = fetchJson('./public/data/counties_2025.geojson');
  return countyGeoPromise;
}
function loadTerritory() {
  if (!territoryPromise) territoryPromise = fetchJson('./public/data/football_territory_2025.json');
  return territoryPromise;
}
function loadSolar() {
  if (!solarPromise) solarPromise = fetchJson('./public/data/solar_counties_2025.json');
  return solarPromise;
}

// Deterministic, readable palette for categorical (team) coloring.
function teamColor(teamId) {
  if (teamId == null) return '#cfd8dc';
  const hue = (Number(teamId) * 47) % 360;
  return `hsl(${hue}, 62%, 52%)`;
}

// Diverging blue (earlier) / amber (later) scale for signed solar shift.
function solarColor(shift) {
  const clamp = Math.max(-120, Math.min(120, shift));
  const t = Math.min(1, Math.abs(clamp) / 120);
  if (clamp < 0) {
    // blue, deeper as magnitude grows
    const light = 86 - t * 46;
    return `hsl(210, 70%, ${light}%)`;
  }
  // amber, deeper as magnitude grows
  const light = 86 - t * 46;
  return `hsl(36, 85%, ${light}%)`;
}

function showDetailMessage(containerId, message) {
  const container = $(`#${containerId}`);
  if (container) container.replaceChildren(el('p', { class: 'panel-note', text: message }));
}

// -------------------------------- Nearest view --------------------------------
let nearestMap, nearestLayer, nearestSearch;
let nearestReady = false;
const nearestState = { geo: null, teams: null, polysByGeoid: new Map(), assignment: new Map() };

function initNearest() {
  nearestMap = createMap($('#nearest-map'), [39, -98], 4, { preferCanvas: true });
  if (nearestMap) {
    nearestLayer = L.featureGroup().addTo(nearestMap);
    nearestMap.fitBounds(usBounds());
  }
  Promise.all([loadCountyGeo(), loadTerritory()])
    .then(([geo, territory]) => {
      nearestState.geo = geo;
      nearestState.teams = territory.teams.filter(t => Number.isFinite(t.latitude) && Number.isFinite(t.longitude));
      nearestState.preseason = territory.preseason;
      buildNearestPolygons();
      nearestSearch = attachSearchableSelect($('#nearest-search'), $('#nearest-team'), {
        options: () => [{ team_id: '', school: 'All programs' }, ...nearestTeamPool($('#nearest-mode').value).sort((a, b) => a.school.localeCompare(b.school))],
        labelOf: team => team.school,
        valueOf: team => String(team.team_id),
        emptyEl: $('#nearest-team-empty'),
      });
      $('#nearest-mode').addEventListener('change', recomputeNearest);
      $('#nearest-team').addEventListener('change', renderNearest);
      nearestReady = true;
      recomputeNearest();
    })
    .catch(error => showDetailMessage('nearest-detail', `Could not load county or program data: ${error.message}. Open this site through a local web server.`));
}

function buildNearestPolygons() {
  if (!nearestLayer) return;
  nearestLayer.clearLayers();
  nearestState.polysByGeoid.clear();
  nearestState.geo.features.forEach(feature => {
    const geoid = feature.properties?.geoid;
    if (!geoid) return;
    const poly = L.geoJSON(feature, {
      style: { weight: 0.4, color: '#ffffff', fillColor: '#cfd8dc', fillOpacity: 0.85 },
    }).addTo(nearestLayer);
    poly.on('click', () => selectNearestCounty(geoid));
    nearestState.polysByGeoid.set(geoid, { layer: poly, props: feature.properties });
  });
}

function nearestTeamPool(mode) {
  return nearestState.teams.filter(t => mode === 'p4' ? t.is_p4 : t.is_fbs);
}

function recomputeNearest() {
  if (!nearestReady) return;
  const mode = $('#nearest-mode').value === 'p4' ? 'p4' : 'fbs';
  const pool = nearestTeamPool(mode);
  const teamById = new Map(pool.map(t => [t.team_id, t]));
  nearestState.assignment.clear();
  // Use the data builder's Census representative-point assignments. A polygon
  // bounding-box center can fall far from its representative point, especially
  // for irregular or multipart counties.
  const owners = mode === 'p4' ? nearestState.preseason.nearest_p4 : nearestState.preseason.owners;
  for (const [geoid, teamId] of Object.entries(owners)) {
    nearestState.assignment.set(geoid, { teamId });
  }
  nearestState.teamById = teamById;
  // The search helper refreshes its list against the active FBS/P4 pool.
  $('#nearest-search').value = '';
  nearestSearch.refresh();
  renderNearest();
}

function renderNearest() {
  if (!nearestReady) return;
  const focus = $('#nearest-team').value;
  const focusId = focus ? Number(focus) : null;
  const shownTeams = new Set();
  let shownCount = 0;
  for (const [geoid, entry] of nearestState.polysByGeoid) {
    const assigned = nearestState.assignment.get(geoid);
    if (!assigned) { entry.layer.setStyle({ fillColor: '#eceff1', fillOpacity: 0.4 }); continue; }
    const isFocus = focusId == null || assigned.teamId === focusId;
    entry.layer.setStyle({ fillColor: teamColor(assigned.teamId), fillOpacity: isFocus ? 0.85 : 0.12, weight: 0.4 });
    if (isFocus) { shownCount++; shownTeams.add(assigned.teamId); }
  }
  $('#nearest-count').textContent = shownCount.toLocaleString();
  $('#nearest-programs').textContent = shownTeams.size.toLocaleString();
  const label = focusId != null ? nearestState.teamById.get(focusId)?.school : null;
  $('#nearest-map-label').textContent = label ? `Nearest program · ${label}` : `Nearest ${$('#nearest-mode').value === 'p4' ? 'Power Four' : 'FBS'} program`;
  const list = $('#nearest-list');
  if (list) {
    const counts = new Map();
    for (const assigned of nearestState.assignment.values()) counts.set(assigned.teamId, (counts.get(assigned.teamId) || 0) + 1);
    if (focusId == null) {
      list.previousElementSibling.textContent = 'Programs with the most counties';
      const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 20);
      list.replaceChildren(...top.map(([id, count]) => makeRow(nearestState.teamById.get(id)?.school || `Team ${id}`, `${count} counties`, () => {
        $('#nearest-team').value = String(id);
        renderNearest();
      })));
    } else {
      list.previousElementSibling.textContent = 'Counties nearest this team';
      const counties = [...nearestState.assignment].filter(([, a]) => a.teamId === focusId).slice(0, 30);
      list.replaceChildren(...counties.map(([geoid]) => makeRow(nearestState.polysByGeoid.get(geoid)?.props.namelsad || geoid, geoid, () => {
        selectNearestCounty(geoid);
        nearestMap?.flyToBounds(nearestState.polysByGeoid.get(geoid).layer.getBounds(), { maxZoom: 7 });
      })));
      if (!counties.length) list.textContent = 'No counties are nearest this program.';
    }
  }
  const selected = $('#nearest-detail').dataset.selected;
  if (selected) selectNearestCounty(selected);
  else showDetailMessage('nearest-detail', 'Click a county to see its nearest program.');
}

function selectNearestCounty(geoid) {
  const entry = nearestState.polysByGeoid.get(geoid);
  const assigned = nearestState.assignment.get(geoid);
  if (!entry) return;
  const team = assigned ? nearestState.teamById.get(assigned.teamId) : null;
  const detail = $('#nearest-detail');
  detail.dataset.selected = geoid;
  detail.replaceChildren(
    el('div', { class: 'location-row' }, [
      el('span', { text: entry.props.namelsad || entry.props.name || geoid }),
      el('small', { text: team ? `${team.school}${team.conference ? ` · ${team.conference}` : ''}` : 'No program in range' }),
    ]),
  );
  entry.layer.bindPopup(buildCountyPopup(entry.props.namelsad || entry.props.name || geoid, team ? `Nearest: ${team.school}${team.conference ? ` (${team.conference})` : ''}` : 'No program in range')).openPopup();
}

function buildCountyPopup(title, detail) {
  const node = document.createElement('div');
  node.append(el('strong', { text: title }), el('div', { text: detail }));
  return node;
}

// -------------------------------- Territory view --------------------------------
let territoryMap, territoryLayer, territorySearch;
let territoryReady = false;
const territoryState = { geo: null, data: null, polysByGeoid: new Map(), teamById: new Map(), ownersByWeek: new Map() };

function initTerritory() {
  territoryMap = createMap($('#territory-map'), [39, -98], 4, { preferCanvas: true });
  if (territoryMap) {
    territoryLayer = L.featureGroup().addTo(territoryMap);
    territoryMap.fitBounds(usBounds());
  }
  Promise.all([loadCountyGeo(), loadTerritory()])
    .then(([geo, data]) => {
      territoryState.geo = geo;
      territoryState.data = data;
      territoryState.teamById = new Map(data.teams.map(t => [t.team_id, t]));
      prepareTerritoryWeeks();
      buildTerritoryPolygons();
      populateTerritoryControls();
      territorySearch = attachSearchableSelect($('#territory-search'), $('#territory-team'), {
        options: territoryTeamOptions,
        labelOf: team => team.school,
        valueOf: team => String(team.team_id),
        emptyEl: $('#territory-team-empty'),
      });
      $('#territory-week').addEventListener('change', () => {
        $('#territory-search').value = '';
        territorySearch.refresh();
        renderTerritory();
      });
      $('#territory-team').addEventListener('change', renderTerritory);
      territoryReady = true;
      renderTerritory();
    })
    .catch(error => showDetailMessage('territory-detail', `Could not load territory data: ${error.message}. Open this site through a local web server.`));
}

// Build an owners map per week. Week 0 is the preseason owners map; each later
// week in the dataset provides a (possibly partial) owners map. Weeks are
// applied cumulatively so a week with only transfers still carries prior owners.
function prepareTerritoryWeeks() {
  const data = territoryState.data;
  const preseason = (data.preseason && data.preseason.owners) || {};
  territoryState.ownersByWeek.clear();
  let running = { ...preseason };
  territoryState.ownersByWeek.set(0, { ...running });
  const weeks = Array.isArray(data.weeks) ? [...data.weeks].sort((a, b) => a.week - b.week) : [];
  for (const wk of weeks) {
    if (wk.owners) running = { ...running, ...wk.owners };
    territoryState.ownersByWeek.set(wk.week, { ...running });
  }
  territoryState.weekKeys = [...territoryState.ownersByWeek.keys()].sort((a, b) => a - b);
}

function buildTerritoryPolygons() {
  if (!territoryLayer) return;
  territoryLayer.clearLayers();
  territoryState.polysByGeoid.clear();
  territoryState.geo.features.forEach(feature => {
    const geoid = feature.properties?.geoid;
    if (!geoid) return;
    const poly = L.geoJSON(feature, { style: { weight: 0.4, color: '#ffffff', fillColor: '#cfd8dc', fillOpacity: 0.85 } }).addTo(territoryLayer);
    poly.on('click', () => selectTerritoryCounty(geoid));
    territoryState.polysByGeoid.set(geoid, { layer: poly, props: feature.properties });
  });
}

function populateTerritoryControls() {
  const weekSelect = $('#territory-week');
  weekSelect.replaceChildren(...territoryState.weekKeys.map(w => el('option', { value: String(w), text: w === 0 ? 'Week 0 · preseason' : `Week ${w}` })));
  weekSelect.value = String(territoryState.weekKeys[0] ?? 0);
}

function currentTerritoryOwners() {
  const week = Number($('#territory-week').value);
  return territoryState.ownersByWeek.get(week) || territoryState.ownersByWeek.get(0) || {};
}

function territoryTeamOptions() {
  const activeIds = [...new Set(Object.values(currentTerritoryOwners()))];
  const activeTeams = activeIds.map(id => territoryState.teamById.get(id)).filter(Boolean)
    .sort((a, b) => a.school.localeCompare(b.school));
  return [{ team_id: '', school: 'All teams holding land' }, ...activeTeams];
}

function renderTerritory() {
  if (!territoryReady) return;
  const owners = currentTerritoryOwners();
  const teamSelect = $('#territory-team');
  const focus = $('#territory-team').value;
  const focusId = focus ? Number(focus) : null;
  const holders = new Set();
  let shownCount = 0;
  for (const [geoid, entry] of territoryState.polysByGeoid) {
    const teamId = owners[geoid];
    if (teamId == null) { entry.layer.setStyle({ fillColor: '#eceff1', fillOpacity: 0.4, weight: 0.4 }); continue; }
    holders.add(teamId);
    const isFocus = focusId == null || teamId === focusId;
    entry.layer.setStyle({ fillColor: teamColor(teamId), fillOpacity: isFocus ? 0.85 : 0.12, weight: 0.4 });
    if (isFocus) shownCount++;
  }
  $('#territory-count').textContent = shownCount.toLocaleString();
  $('#territory-holders').textContent = holders.size.toLocaleString();
  const weekLabel = Number($('#territory-week').value) === 0 ? 'Preseason' : `Week ${$('#territory-week').value}`;
  const focusTeam = focusId != null ? territoryState.teamById.get(focusId)?.school : null;
  $('#territory-map-label').textContent = focusTeam ? `${weekLabel} · ${focusTeam}` : `${weekLabel} · all teams`;
  const list = $('#territory-list');
  if (list) {
    const counts = new Map();
    for (const id of Object.values(owners)) counts.set(id, (counts.get(id) || 0) + 1);
    if (focusId == null) {
      list.previousElementSibling.textContent = 'Largest territories';
      list.replaceChildren(...[...counts].sort((a, b) => b[1] - a[1]).slice(0, 20)
        .map(([id, count]) => makeRow(territoryState.teamById.get(id)?.school || `Team ${id}`, `${count} counties`, () => {
          teamSelect.value = String(id);
          renderTerritory();
        })));
    } else {
      list.previousElementSibling.textContent = 'Counties held by this team';
      const counties = Object.entries(owners).filter(([, id]) => id === focusId).slice(0, 30);
      list.replaceChildren(...counties.map(([geoid]) => makeRow(territoryState.polysByGeoid.get(geoid)?.props.namelsad || geoid, geoid, () => {
        selectTerritoryCounty(geoid);
        territoryMap?.flyToBounds(territoryState.polysByGeoid.get(geoid).layer.getBounds(), { maxZoom: 7 });
      })));
    }
  }
  const selected = $('#territory-detail').dataset.selected;
  if (selected) selectTerritoryCounty(selected);
  else showDetailMessage('territory-detail', 'Click a county to see its current holder.');
}

function selectTerritoryCounty(geoid) {
  const entry = territoryState.polysByGeoid.get(geoid);
  if (!entry) return;
  const owners = currentTerritoryOwners();
  const teamId = owners[geoid];
  const team = teamId != null ? territoryState.teamById.get(teamId) : null;
  const detail = $('#territory-detail');
  detail.dataset.selected = geoid;
  detail.replaceChildren(
    el('div', { class: 'location-row' }, [
      el('span', { text: entry.props.namelsad || entry.props.name || geoid }),
      el('small', { text: team ? `${team.school}${team.conference ? ` · ${team.conference}` : ''}` : 'Unowned' }),
    ]),
  );
  entry.layer.bindPopup(buildCountyPopup(entry.props.namelsad || entry.props.name || geoid, team ? `Held by ${team.school}${team.conference ? ` (${team.conference})` : ''}` : 'Unowned')).openPopup();
}

// -------------------------------- Solar view --------------------------------
let solarMap, solarLayer;
let solarReady = false;
const solarState = { geo: null, byGeoid: new Map(), polysByGeoid: new Map() };

function initSolar() {
  solarMap = createMap($('#solar-map'), [39, -98], 4, { preferCanvas: true });
  if (solarMap) {
    solarLayer = L.featureGroup().addTo(solarMap);
    solarMap.fitBounds(usBounds());
  }
  Promise.all([loadCountyGeo(), loadSolar()])
    .then(([geo, solar]) => {
      solarState.geo = geo;
      solarState.byGeoid = new Map(solar.counties.map(c => [c.geoid, c]));
      buildSolarPolygons();
      populateSolarControls(solar.counties);
      $('#solar-state').addEventListener('change', renderSolar);
      $('#solar-min').addEventListener('input', renderSolar);
      solarReady = true;
      renderSolar();
    })
    .catch(error => showDetailMessage('solar-detail', `Could not load solar data: ${error.message}. Open this site through a local web server.`));
}

function buildSolarPolygons() {
  if (!solarLayer) return;
  solarLayer.clearLayers();
  solarState.polysByGeoid.clear();
  solarState.geo.features.forEach(feature => {
    const geoid = feature.properties?.geoid;
    if (!geoid) return;
    const poly = L.geoJSON(feature, { style: { weight: 0.4, color: '#ffffff', fillColor: '#cfd8dc', fillOpacity: 0.85 } }).addTo(solarLayer);
    poly.on('click', () => selectSolarCounty(geoid));
    solarState.polysByGeoid.set(geoid, { layer: poly, props: feature.properties });
  });
}

function populateSolarControls(counties) {
  const states = [...new Set(counties.map(c => c.state))].sort();
  const select = $('#solar-state');
  select.replaceChildren(el('option', { value: '', text: 'All states' }), ...states.map(s => el('option', { value: s, text: s })));
}

function renderSolar() {
  if (!solarReady) return;
  const stateFilter = $('#solar-state').value;
  const minAbs = Number($('#solar-min').value);
  $('#solar-min-value').textContent = String(minAbs);
  let shownCount = 0, maxAbs = 0;
  for (const [geoid, entry] of solarState.polysByGeoid) {
    const record = solarState.byGeoid.get(geoid);
    const shift = record ? record.solar_noon_shift_minutes : null;
    const passes = record && Math.abs(shift) >= minAbs && (!stateFilter || record.state === stateFilter);
    if (!record) { entry.layer.setStyle({ fillColor: '#eceff1', fillOpacity: 0.3, weight: 0.4 }); continue; }
    if (passes) {
      entry.layer.setStyle({ fillColor: solarColor(shift), fillOpacity: 0.85, weight: 0.4 });
      shownCount++;
      maxAbs = Math.max(maxAbs, Math.abs(shift));
    } else {
      entry.layer.setStyle({ fillColor: '#eceff1', fillOpacity: 0.12, weight: 0.4 });
    }
  }
  $('#solar-count').textContent = shownCount.toLocaleString();
  $('#solar-max').textContent = shownCount ? maxAbs.toFixed(1) : '—';
  $('#solar-map-label').textContent = stateFilter ? `Solar shift · ${stateFilter}` : 'Solar shift · all states';
  const list = $('#solar-list');
  if (list) {
    const matches = [...solarState.byGeoid.values()].filter(r => Math.abs(r.solar_noon_shift_minutes) >= minAbs && (!stateFilter || r.state === stateFilter));
    list.replaceChildren(...matches.slice(0, 30).map(r => makeRow(`${r.name}, ${r.state}`, `${r.solar_noon_shift_minutes > 0 ? '+' : ''}${r.solar_noon_shift_minutes.toFixed(1)} min`, () => {
      selectSolarCounty(r.geoid);
      solarMap?.flyTo([r.lat, r.lon], 7);
    })));
    if (!matches.length) list.textContent = 'No counties match these filters.';
  }
  const selected = $('#solar-detail').dataset.selected;
  if (selected && shownCount) selectSolarCounty(selected);
  else showDetailMessage('solar-detail', shownCount ? 'Click a county to see its signed shift and time zone.' : 'No counties match these filters. Lower the minimum shift or choose another state.');
}

function selectSolarCounty(geoid) {
  const entry = solarState.polysByGeoid.get(geoid);
  const record = solarState.byGeoid.get(geoid);
  if (!entry) return;
  const detail = $('#solar-detail');
  detail.dataset.selected = geoid;
  if (!record) {
    detail.replaceChildren(el('div', { class: 'location-row' }, [
      el('span', { text: entry.props.namelsad || entry.props.name || geoid }),
      el('small', { text: 'No solar data for this county' }),
    ]));
    return;
  }
  const signed = (record.solar_noon_shift_minutes >= 0 ? '+' : '') + record.solar_noon_shift_minutes.toFixed(1);
  detail.replaceChildren(el('div', { class: 'location-row' }, [
    el('span', { text: `${record.name}, ${record.state}` }),
    el('small', { text: `${signed} min · ${record.timezone}` }),
  ]));
  entry.layer.bindPopup(buildCountyPopup(`${record.name}, ${record.state}`, `${signed} min from 12:00 · ${record.timezone}`)).openPopup();
}

// -------------------------------- County risk index (FEMA NRI) --------------------------------
let nriMap, nriLayer;
let nriReady = false;
let nriPromise = null;
const nriState = { geo: null, data: null, meta: null, polysByGeoid: new Map(), stateByCode: new Map() };
const NRI_METRIC_LABELS = {
  risk_score: 'Composite risk', wildfire: 'Wildfire', riverine_flood: 'Riverine flooding',
  tornado: 'Tornado', hurricane: 'Hurricane',
};

function loadNri() {
  if (!nriPromise) nriPromise = fetchJson('./public/data/nri_counties.json');
  return nriPromise;
}

// Sequential yellow→red scale for a 0–100 relative score; null is handled by
// the caller as no-data gray.
function nriColor(score) {
  const t = Math.max(0, Math.min(100, score)) / 100;
  const light = 92 - t * 52;
  const sat = 70 + t * 20;
  const hue = 48 - t * 48;
  return `hsl(${hue}, ${sat}%, ${light}%)`;
}

function initNri() {
  nriMap = createMap($('#nri-map'), [39, -98], 4, { preferCanvas: true });
  if (nriMap) {
    nriLayer = L.featureGroup().addTo(nriMap);
    nriMap.fitBounds(usBounds());
  }
  Promise.all([loadCountyGeo(), loadNri()])
    .then(([geo, nri]) => {
      nriState.geo = geo;
      nriState.data = nri.data || {};
      nriState.meta = nri.metadata || {};
      buildNriPolygons();
      populateNriControls();
      $('#nri-metric').addEventListener('change', renderNri);
      $('#nri-state').addEventListener('change', renderNri);
      nriReady = true;
      renderNri();
    })
    .catch(error => showDetailMessage('nri-detail', `Could not load risk or county data: ${error.message}. Open this site through a local web server.`));
}

function buildNriPolygons() {
  if (!nriLayer) return;
  nriLayer.clearLayers();
  nriState.polysByGeoid.clear();
  nriState.geo.features.forEach(feature => {
    const geoid = feature.properties?.geoid;
    if (!geoid) return;
    const poly = L.geoJSON(feature, { style: { weight: 0.4, color: '#ffffff', fillColor: '#cfd8dc', fillOpacity: 0.85 } }).addTo(nriLayer);
    poly.on('click', () => selectNriCounty(geoid));
    nriState.polysByGeoid.set(geoid, { layer: poly, props: feature.properties });
  });
}

function populateNriControls() {
  nriState.stateByCode.clear();
  for (const [fips, record] of Object.entries(nriState.data)) {
    if (record.state) nriState.stateByCode.set(fips.slice(0, 2), record.state);
  }
  const states = [...new Set([...nriState.polysByGeoid.keys()].map(fips => nriState.data[fips]?.state))].filter(Boolean).sort();
  const select = $('#nri-state');
  select.replaceChildren(el('option', { value: '', text: 'All states' }), ...states.map(s => el('option', { value: s, text: s })));
}

function renderNri() {
  if (!nriReady) return;
  const metric = $('#nri-metric').value;
  const stateFilter = $('#nri-state').value;
  let scored = 0, noData = 0;
  for (const [geoid, entry] of nriState.polysByGeoid) {
    const record = nriState.data[geoid];
    const inState = !stateFilter || nriState.stateByCode.get(geoid.slice(0, 2)) === stateFilter;
    if (!inState) {
      entry.layer.setStyle({ fillColor: '#eceff1', fillOpacity: 0.08, weight: 0.4 });
      continue;
    }
    if (!record) {
      entry.layer.setStyle({ fillColor: '#cfd8dc', fillOpacity: 0.5, weight: 0.4 });
      noData++;
      continue;
    }
    const value = record[metric];
    if (value == null) {
      entry.layer.setStyle({ fillColor: '#cfd8dc', fillOpacity: 0.5, weight: 0.4 });
      noData++;
    } else {
      entry.layer.setStyle({ fillColor: nriColor(value), fillOpacity: 0.85, weight: 0.4 });
      scored++;
    }
  }
  $('#nri-count').textContent = scored.toLocaleString();
  $('#nri-nodata').textContent = noData.toLocaleString();
  const metricLabel = NRI_METRIC_LABELS[metric] || 'Risk';
  $('#nri-map-label').textContent = stateFilter ? `${metricLabel} · ${stateFilter}` : `${metricLabel} · all states`;
  const list = $('#nri-list');
  if (list) {
    const rows = Object.entries(nriState.data)
      .filter(([geoid, r]) => nriState.polysByGeoid.has(geoid) && r[metric] != null && (!stateFilter || r.state === stateFilter))
      .sort((a, b) => b[1][metric] - a[1][metric])
      .slice(0, 30);
    list.previousElementSibling.textContent = `Highest-scoring counties · ${metricLabel}`;
    list.replaceChildren(...rows.map(([geoid, r]) => makeRow(`${r.county}, ${r.state}`, `${r[metric].toFixed(1)}`, () => {
      selectNriCounty(geoid);
      nriMap?.flyToBounds(nriState.polysByGeoid.get(geoid).layer.getBounds(), { maxZoom: 7 });
    })));
    if (!rows.length) list.textContent = 'No scored counties match this filter.';
  }
  const selected = $('#nri-detail').dataset.selected;
  if (selected) selectNriCounty(selected);
  else showDetailMessage('nri-detail', 'Click a county to see its risk scores.');
}

function selectNriCounty(geoid) {
  const entry = nriState.polysByGeoid.get(geoid);
  if (!entry) return;
  const record = nriState.data[geoid];
  const metric = $('#nri-metric').value;
  const metricLabel = NRI_METRIC_LABELS[metric] || 'Risk';
  const detail = $('#nri-detail');
  detail.dataset.selected = geoid;
  if (!record) {
    detail.replaceChildren(el('div', { class: 'location-row' }, [
      el('span', { text: entry.props.namelsad || entry.props.name || geoid }),
      el('small', { text: 'No published risk score' }),
    ]));
    return;
  }
  const value = record[metric];
  const scoreText = value == null ? 'No data' : `${value.toFixed(1)} / 100`;
  detail.replaceChildren(el('div', { class: 'location-row' }, [
    el('span', { text: `${record.county}, ${record.state}` }),
    el('small', { text: `${metricLabel}: ${scoreText}` }),
  ]));
  const popupDetail = record.risk_score == null
    ? `${metricLabel}: ${scoreText}`
    : `${metricLabel}: ${scoreText} · overall rating ${record.risk_rating || 'n/a'}`;
  entry.layer.bindPopup(buildCountyPopup(`${record.county}, ${record.state}`, popupDetail)).openPopup();
}

window.GeoCore = { createMap, makeRow, attachSearchableSelect, fetchJson, usBounds };
show(location.hash.slice(1) || 'home');
