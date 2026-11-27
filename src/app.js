const $ = (selector) => document.querySelector(selector);
const views = { home: $('#home-view'), places: $('#places-view'), quakes: $('#quakes-view'), football: $('#football-view') };
const titles = { home: '总览', places: '重名城市', quakes: '近期地震', football: 'SEC 球员家乡' };
const tiles = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
let placesMap, quakesMap, placeLayer, quakeLayer, placeData = [], quakeData = [];
let footballMap, footballLayer, footballData = [];

function createMap(element, center = [39, -98], zoom = 4) {
  if (!window.L) {
    element.innerHTML = '<p class="map-error">地图组件未能载入，请检查网络连接。</p>';
    return null;
  }
  const map = L.map(element, { zoomControl: false, scrollWheelZoom: false }).setView(center, zoom);
  L.tileLayer(tiles, { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 16 }).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  return map;
}

function show(view) {
  const key = views[view] ? view : 'home';
  for (const [name, element] of Object.entries(views)) element.classList.toggle('active', name === key);
  document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === key));
  $('#page-trail').textContent = titles[key];
  history.replaceState(null, '', `#${key}`);
  $('.sidebar').classList.remove('open');
  $('#menu-button').setAttribute('aria-expanded', 'false');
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
}

document.querySelectorAll('[data-view], [data-open]').forEach(button => button.addEventListener('click', () => show(button.dataset.view || button.dataset.open)));
$('#menu-button').addEventListener('click', () => {
  const open = $('.sidebar').classList.toggle('open');
  $('#menu-button').setAttribute('aria-expanded', String(open));
});
window.addEventListener('hashchange', () => show(location.hash.slice(1)));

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
        else { $('#place-name').textContent = '没有找到地名'; $('#place-count').textContent = '0'; $('#place-states').textContent = '0'; $('#place-list').replaceChildren(); placeLayer?.clearLayers(); }
      });
      renderPlace(placeData.find(place => place.name === 'Springfield') || placeData[0]);
    })
    .catch(error => { $('#place-name').textContent = '数据载入失败'; $('#place-list').textContent = `无法读取地名数据：${error.message}。请通过本地服务器打开页面。`; });
}

function renderPlace(place) {
  if (!place) return;
  $('#place-select').value = place.name;
  $('#place-name').textContent = place.name;
  $('#place-count').textContent = place.count.toLocaleString();
  $('#place-states').textContent = new Set(place.states.map(point => point.state)).size;
  $('#places-map-label').textContent = `${place.name} · ${place.count} 处`;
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
      $('#quake-updated').textContent = `USGS · ${new Date(data.metadata.generated).toLocaleString('zh-CN')}`;
      renderQuakes();
    })
    .catch(error => { $('#quake-list').textContent = `无法读取 USGS 数据：${error.message}。请稍后重试。`; });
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
    title.textContent = feature.properties.place || '未命名事件';
    const detail = document.createElement('div');
    detail.textContent = `M ${mag.toFixed(1)} · ${new Date(feature.properties.time).toLocaleString('zh-CN')}`;
    popup.append(title, detail);
    marker.bindPopup(popup);
    markers.set(feature.id, marker);
  });
  const list = $('#quake-list');
  list.replaceChildren();
  filtered.slice(0, 35).forEach(feature => {
    const [lon, lat] = feature.geometry.coordinates;
    list.append(makeRow(feature.properties.place || '未命名事件', `M ${feature.properties.mag.toFixed(1)}`, () => {
      if (quakesMap) { quakesMap.flyTo([lat, lon], 7); markers.get(feature.id)?.openPopup(); }
    }));
  });
  if (!filtered.length) list.textContent = '此震级范围内暂无事件。';
}

function distanceMiles(lat1, lon1, lat2, lon2) {
  const radians = value => value * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 3958.8 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function initFootball() {
  footballMap = createMap($('#football-map'));
  if (footballMap) footballLayer = L.featureGroup().addTo(footballMap);
  fetch('./public/data/sec_hometowns_2025.json')
    .then(response => { if (!response.ok) throw Error(`HTTP ${response.status}`); return response.json(); })
    .then(data => {
      footballData = data.teams;
      const select = $('#team-select');
      footballData.forEach(team => {
        const option = document.createElement('option');
        option.value = team.school;
        option.textContent = team.school;
        select.append(option);
      });
      select.addEventListener('change', renderFootball);
      $('#include-international').addEventListener('change', renderFootball);
      select.value = 'Florida';
      renderFootball();
    })
    .catch(error => { $('#team-name').textContent = '数据载入失败'; $('#team-list').textContent = `无法读取球员数据：${error.message}。`; });
}

function renderFootball() {
  const team = footballData.find(item => item.school === $('#team-select').value);
  if (!team) return;
  const includeInternational = $('#include-international').checked;
  const locations = team.locations.filter(item => includeInternational || item.country === 'USA');
  const mapped = locations.reduce((total, item) => total + item.players, 0);
  const inState = team.locations.filter(item => item.country === 'USA' && item.state === team.state).reduce((total, item) => total + item.players, 0);
  const distances = locations.flatMap(item => Array(item.players).fill(distanceMiles(team.lat, team.lon, item.lat, item.lon))).sort((a, b) => a - b);
  const average = distances.length ? distances.reduce((sum, value) => sum + value, 0) / distances.length : 0;
  const middle = Math.floor(distances.length / 2);
  const median = distances.length ? (distances[middle] + distances[Math.floor((distances.length - 1) / 2)]) / 2 : 0;
  $('#team-name').textContent = team.school;
  $('#team-mapped').textContent = mapped;
  $('#team-instate').textContent = inState;
  $('#team-average').textContent = distances.length ? Math.round(average).toLocaleString() : '—';
  $('#team-median').textContent = distances.length ? Math.round(median).toLocaleString() : '—';
  $('#football-map-label').textContent = `${team.school} · ${mapped} 位球员`;
  $('#team-note').textContent = `名单共 ${team.roster} 人；${team.missing_coordinates} 人缺少可用家乡坐标，其中 ${team.non_us_unmapped} 人的家乡国家/地区字段非 USA。距离统计覆盖 ${mapped} 人，按球面最短距离到 ${team.venue} 估算。`;
  footballLayer?.clearLayers();
  const stadium = footballMap ? L.circleMarker([team.lat, team.lon], { radius: 10, color: '#fff', weight: 3, fillColor: '#164b5a', fillOpacity: 1 }).addTo(footballLayer).bindPopup(`${team.school} · ${team.venue}`) : null;
  const list = $('#team-list');
  list.replaceChildren();
  locations.forEach(item => {
    let marker;
    if (footballLayer) {
      marker = L.circleMarker([item.lat, item.lon], { radius: Math.min(17, 5 + Math.sqrt(item.players) * 2), color: '#fff', weight: 1.5, fillColor: '#d4894c', fillOpacity: .82 }).addTo(footballLayer);
      const popup = document.createElement('div');
      const heading = document.createElement('strong');
      heading.textContent = `${item.city}, ${item.state || item.country}`;
      const detail = document.createElement('div');
      detail.textContent = `${item.players} 位球员 · 约 ${Math.round(distanceMiles(team.lat, team.lon, item.lat, item.lon))} 英里`;
      popup.append(heading, detail);
      marker.bindPopup(popup);
    }
    if (list.childElementCount < 30) list.append(makeRow(`${item.city}, ${item.state || item.country}`, `${item.players} 人`, () => {
      if (footballMap) { footballMap.flyTo([item.lat, item.lon], 7); marker?.openPopup(); }
    }));
  });
  if (footballMap) {
    footballMap.setView([38, -96], 4);
    stadium?.bringToFront();
  }
}

show(location.hash.slice(1) || 'home');
