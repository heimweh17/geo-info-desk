// County-level Census and election views. Data is loaded only when a view opens.
(() => {
  const $ = selector => document.querySelector(selector);
  const fetchJson = url => window.GeoCore.fetchJson(url);
  const MAPS = {
    housing: './public/data/county_life_2024.json',
    commute: './public/data/county_life_2024.json',
    population: './public/data/county_population_change_2025.json',
    election: './public/data/election_borders_2024.json',
  };
  const STATES = {
    '01':['Alabama','AL'], '02':['Alaska','AK'], '04':['Arizona','AZ'], '05':['Arkansas','AR'],
    '06':['California','CA'], '08':['Colorado','CO'], '09':['Connecticut','CT'], '10':['Delaware','DE'],
    '11':['District of Columbia','DC'], '12':['Florida','FL'], '13':['Georgia','GA'], '15':['Hawaii','HI'],
    '16':['Idaho','ID'], '17':['Illinois','IL'], '18':['Indiana','IN'], '19':['Iowa','IA'],
    '20':['Kansas','KS'], '21':['Kentucky','KY'], '22':['Louisiana','LA'], '23':['Maine','ME'],
    '24':['Maryland','MD'], '25':['Massachusetts','MA'], '26':['Michigan','MI'], '27':['Minnesota','MN'],
    '28':['Mississippi','MS'], '29':['Missouri','MO'], '30':['Montana','MT'], '31':['Nebraska','NE'],
    '32':['Nevada','NV'], '33':['New Hampshire','NH'], '34':['New Jersey','NJ'], '35':['New Mexico','NM'],
    '36':['New York','NY'], '37':['North Carolina','NC'], '38':['North Dakota','ND'], '39':['Ohio','OH'],
    '40':['Oklahoma','OK'], '41':['Oregon','OR'], '42':['Pennsylvania','PA'], '44':['Rhode Island','RI'],
    '45':['South Carolina','SC'], '46':['South Dakota','SD'], '47':['Tennessee','TN'], '48':['Texas','TX'],
    '49':['Utah','UT'], '50':['Vermont','VT'], '51':['Virginia','VA'], '53':['Washington','WA'],
    '54':['West Virginia','WV'], '55':['Wisconsin','WI'], '56':['Wyoming','WY'],
  };
  const metricNames = {
    value_income_ratio: 'Home value / income',
    home_value: 'Median home value',
    household_income: 'Median household income',
    commute_45_plus_pct: '45+ minute commute share',
    work_from_home_pct: 'Work-from-home share',
    change_pct: 'Population change',
    change: 'Population change',
    max_neighbor_gap: 'Largest neighboring vote gap',
  };
  const states = new Map();
  let geoPromise;
  const dataPromises = new Map();
  const getGeo = () => geoPromise ||= fetchJson('./public/data/counties_2025.geojson');
  const getData = view => {
    const url = MAPS[view];
    if (!dataPromises.has(url)) dataPromises.set(url, fetchJson(url));
    return dataPromises.get(url);
  };
  const text = (id, value) => { const node = $('#' + id); if (node) node.textContent = value; };
  const finite = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
  const money = value => value == null ? '—' : '$' + Math.round(value).toLocaleString();
  const number = value => value == null ? '—' : Math.round(value).toLocaleString();
  const percent = value => value == null ? '—' : value.toFixed(1) + '%';
  const countyName = (feature, includeState = true) => {
    if (!feature) return 'Unknown county';
    const name = feature.properties.namelsad || feature.properties.name || feature.properties.geoid;
    const abbrev = STATES[feature.properties.statefp]?.[1] || '';
    return includeState && abbrev ? name + ', ' + abbrev : name;
  };
  const currentMetric = view => {
    if (view === 'housing' || view === 'commute') return $('#' + view + '-metric').value;
    if (view === 'population') return $('#population-metric').value;
    return 'max_neighbor_gap';
  };
  const currentYear = () => Number($('#population-year')?.value || 2025);
  const valueFor = (view, record, metric) => {
    if (!record) return null;
    if (view === 'population') {
      const base = finite(record.population?.[0]);
      const current = finite(record.population?.[currentYear() - 2020]);
      if (base == null || current == null || base <= 0) return null;
      return metric === 'change_pct' ? 100 * (current - base) / base : current - base;
    }
    return finite(record[metric]);
  };
  const formatValue = (metric, value) => {
    if (value == null) return 'No data';
    if (metric === 'home_value' || metric === 'household_income') return money(value);
    if (metric === 'value_income_ratio') return value.toFixed(2) + '×';
    if (metric === 'change') return (value > 0 ? '+' : '') + number(value);
    if (metric === 'change_pct') return (value > 0 ? '+' : '') + percent(value);
    if (metric === 'max_neighbor_gap') return value.toFixed(1) + ' pp';
    return percent(value);
  };
  const colorFor = (view, metric, value) => {
    if (value == null) return '#cfd8dc';
    if (view === 'population') {
      const magnitude = Math.min(1, Math.abs(value) / (metric === 'change_pct' ? 20 : 120000));
      return value < 0
        ? 'hsl(15 70% ' + (94 - 48 * Math.sqrt(magnitude)) + '%)'
        : 'hsl(210 70% ' + (94 - 48 * Math.sqrt(magnitude)) + '%)';
    }
    // Census and election values are concentrated in a much narrower band
    // than their theoretical range. These rounded p5/p95 domains preserve the
    // spatial pattern while letting exceptional counties saturate at either end.
    const [floor, cap] = {
      value_income_ratio: [1.7, 5.6],
      home_value: [95000, 477000],
      household_income: [44000, 102000],
      commute_45_plus_pct: [5.5, 31],
      work_from_home_pct: [3.3, 19.4],
      max_neighbor_gap: [12, 80],
    }[metric] || [0, 100];
    const fraction = Math.min(1, Math.max(0, (value - floor) / (cap - floor)));
    const hue = view === 'housing' ? 26 : view === 'commute' ? 202 : 287;
    return 'hsl(' + hue + ' 72% ' + (94 - 49 * Math.pow(fraction, 0.85)) + '%)';
  };
  const makePopup = (title, detail) => {
    const node = document.createElement('div');
    const heading = document.createElement('strong');
    const copy = document.createElement('div');
    heading.textContent = title;
    copy.textContent = detail;
    node.append(heading, copy);
    return node;
  };
  const init = view => {
    const map = window.GeoCore.createMap($('#' + view + '-map'), [39, -98], 4, { preferCanvas: true });
    if (!map) { text(view + '-detail', 'Map library could not load'); return; }
    map.fitBounds(window.GeoCore.usBounds());
    const state = { view, map, polygons: new Map(), data: null, geo: null, selected: null, selectedPair: null, ready: false };
    states.set(view, state);
    Promise.all([getGeo(), getData(view)]).then(([geo, data]) => {
      state.geo = geo;
      state.data = data;
      populateStates(state);
      const controls = ['-metric', '-year', '-direction'];
      controls.forEach(suffix => $('#' + view + suffix)?.addEventListener('change', () => render(state)));
      $('#' + view + '-state').addEventListener('change', () => {
        state.selected = null;
        state.selectedPair = null;
        state.map.closePopup();
        render(state);
        fitState(state);
      });
      geo.features.forEach(feature => {
        const geoid = feature.properties?.geoid;
        if (!geoid) return;
        const layer = L.geoJSON(feature, {
          style: { color: '#fff', weight: 0.4, fillColor: '#cfd8dc', fillOpacity: 0.85 },
        }).addTo(map);
        layer.on('click', () => selectCounty(state, geoid, true));
        state.polygons.set(geoid, { layer, feature });
      });
      state.ready = true;
      render(state);
    }).catch(error => {
      text(view + '-detail', 'Data could not load');
      text(view + '-list', 'Could not load county data: ' + error.message);
    });
  };
  const populateStates = state => {
    const view = state.view;
    const select = $('#' + view + '-state');
    const options = [{ code: '', label: 'All states' }, ...Object.entries(STATES)
      .sort((a, b) => a[1][0].localeCompare(b[1][0]))
      .map(([code, names]) => ({ code, label: names[0] }))];
    const input = $('#' + view + '-state-search');
    if (input) {
      window.GeoCore.attachSearchableSelect(input, select, {
        options, labelOf: item => item.label, valueOf: item => item.code,
        emptyEl: $('#' + view + '-state-empty'),
      });
    } else {
      select.replaceChildren(...options.map(item => {
        const option = document.createElement('option');
        option.value = item.code;
        option.textContent = item.label;
        return option;
      }));
    }
    select.value = '';
  };
  const fitState = state => {
    const code = $('#' + state.view + '-state').value;
    if (!code) { state.map.fitBounds(window.GeoCore.usBounds()); return; }
    const bounds = L.latLngBounds([]);
    for (const { layer, feature } of state.polygons.values()) {
      if (feature.properties.statefp === code) bounds.extend(layer.getBounds());
    }
    if (bounds.isValid()) state.map.fitBounds(bounds.pad(0.12), { maxZoom: 8 });
  };
  const styleCounty = (state, geoid, entry, metric) => {
    const code = $('#' + state.view + '-state').value;
    const inState = !code || entry.feature.properties.statefp === code;
    const record = state.data.counties?.[geoid];
    const value = valueFor(state.view, record, metric);
    const highlighted = geoid === state.selected || state.selectedPair?.includes(geoid);
    entry.layer.setStyle({
      color: highlighted ? '#122a60' : '#fff',
      weight: highlighted ? 2.3 : 0.4,
      fillColor: colorFor(state.view, metric, value),
      fillOpacity: inState ? 0.86 : 0.08,
    });
    if (highlighted) entry.layer.eachLayer(layer => layer.bringToFront());
  };
  const render = state => {
    if (!state.ready) return;
    const view = state.view;
    const metric = currentMetric(view);
    const code = $('#' + view + '-state').value;
    const scored = [];
    let noData = 0;
    for (const [geoid, entry] of state.polygons) {
      const inState = !code || entry.feature.properties.statefp === code;
      const value = valueFor(view, state.data.counties?.[geoid], metric);
      if (inState) {
        if (value == null) noData++;
        else scored.push({ geoid, value, entry });
      }
      styleCounty(state, geoid, entry, metric);
    }
    text(view + '-count', scored.length.toLocaleString());
    text(view + '-nodata', noData.toLocaleString());
    text(view + '-map-label', view === 'population'
      ? metricNames[metric] + ' · ' + currentYear() + ' · coral decline / blue growth'
      : metricNames[metric] + ' · darker = higher');
    const list = $('#' + view + '-list');
    if (view === 'election') renderElectionPairs(state, list, code);
    else {
      const direction = view === 'population' ? $('#population-direction').value : 'growth';
      const ranking = view === 'population' && direction === 'decline'
        ? scored.filter(item => item.value < 0).sort((a, b) => a.value - b.value)
        : view === 'population'
          ? scored.filter(item => item.value > 0).sort((a, b) => b.value - a.value)
          : scored.sort((a, b) => b.value - a.value);
      if (view === 'population') text('population-list-heading', direction === 'decline' ? 'Largest declines' : 'Largest gains');
      list.replaceChildren(...ranking.slice(0, 25).map((item, index) => {
        const row = window.GeoCore.makeRow(
          (index + 1) + '. ' + countyName(item.entry.feature),
          formatValue(metric, item.value),
          () => selectCounty(state, item.geoid, true),
        );
        if (item.geoid === state.selected) row.classList.add('rank-selected');
        return row;
      }));
      if (!ranking.length) list.textContent = 'No counties meet this selection.';
    }
    if (state.selected) updateDetail(state, state.selected);
    else {
      text(view + '-detail', 'Select a county');
      clearStats(view);
    }
  };
  const clearStats = view => {
    const ids = {
      housing: ['ratio','value','income'], commute: ['long','wfh','workers'],
      population: ['start','end','change'], election: ['gap','margin'],
    }[view];
    ids.forEach(id => text(view + '-' + id, '—'));
    if (view === 'population') $('#population-timeline')?.replaceChildren();
  };
  const updateDetail = (state, geoid) => {
    const view = state.view;
    const entry = state.polygons.get(geoid);
    const record = state.data.counties?.[geoid];
    if (!entry) return;
    text(view + '-detail', countyName(entry.feature));
    if (view === 'housing') {
      text('housing-ratio', record?.value_income_ratio == null ? '—' : record.value_income_ratio.toFixed(2) + '×');
      text('housing-value', money(record?.home_value));
      text('housing-income', money(record?.household_income));
    } else if (view === 'commute') {
      text('commute-long', percent(record?.commute_45_plus_pct));
      text('commute-wfh', percent(record?.work_from_home_pct));
      text('commute-workers', number(record?.workers));
    } else if (view === 'population') {
      const last = currentYear() - 2020;
      const start = record?.population?.[0];
      const end = record?.population?.[last];
      const delta = start != null && end != null ? end - start : null;
      text('population-start', number(start));
      text('population-end', number(end));
      text('population-change', delta == null ? '—' : (delta > 0 ? '+' : '') + number(delta));
      const timeline = $('#population-timeline');
      timeline.replaceChildren();
      if (record?.population) {
        record.population.forEach((population, index) => {
          const row = document.createElement('div');
          row.className = 'population-year-row' + (index === last ? ' selected' : '');
          const year = document.createElement('span');
          const value = document.createElement('strong');
          year.textContent = String(2020 + index);
          value.textContent = number(population);
          row.append(year, value);
          timeline.append(row);
        });
      }
    } else {
      text('election-gap', record?.max_neighbor_gap == null ? '—' : record.max_neighbor_gap.toFixed(1) + ' pp');
      const margin = record?.margin;
      text('election-margin', margin == null ? '—' : (margin >= 0 ? 'D+' : 'R+') + Math.abs(margin).toFixed(1) + ' pp');
    }
  };
  const selectCounty = (state, geoid, zoom) => {
    if (!state.polygons.has(geoid)) return;
    state.selected = geoid;
    state.selectedPair = null;
    render(state);
    const entry = state.polygons.get(geoid);
    const metric = currentMetric(state.view);
    const value = valueFor(state.view, state.data.counties?.[geoid], metric);
    entry.layer.bindPopup(makePopup(countyName(entry.feature), metricNames[metric] + ': ' + formatValue(metric, value))).openPopup();
    if (zoom) state.map.fitBounds(entry.layer.getBounds().pad(0.35), { maxZoom: 8 });
  };
  const renderElectionPairs = (state, list, code) => {
    const pairs = (state.data.pairs || []).filter(pair => {
      if (!code) return true;
      return state.polygons.get(pair.a)?.feature.properties.statefp === code
        || state.polygons.get(pair.b)?.feature.properties.statefp === code;
    }).sort((a, b) => b.gap - a.gap);
    list.replaceChildren(...pairs.slice(0, 30).map((pair, index) => {
      const a = state.polygons.get(pair.a);
      const b = state.polygons.get(pair.b);
      return window.GeoCore.makeRow(
        (index + 1) + '. ' + countyName(a?.feature) + ' ↔ ' + countyName(b?.feature),
        pair.gap.toFixed(1) + ' pp',
        () => {
          state.selected = pair.a;
          state.selectedPair = [pair.a, pair.b];
          render(state);
          const bounds = L.latLngBounds(a.layer.getBounds()).extend(b.layer.getBounds());
          state.map.fitBounds(bounds.pad(0.3), { maxZoom: 8 });
          a.layer.bindPopup(makePopup(countyName(a.feature) + ' ↔ ' + countyName(b.feature),
            'Vote-margin difference: ' + pair.gap.toFixed(1) + ' percentage points')).openPopup();
        },
      );
    }));
    if (!pairs.length) list.textContent = 'No adjacent counties have reported margins in this selection.';
  };
  window.GeoCountyMaps = {
    show(view) {
      if (!MAPS[view]) return;
      if (!states.has(view)) init(view);
      const state = states.get(view);
      setTimeout(() => state?.map.invalidateSize(), 0);
    },
  };
  const initial = location.hash.slice(1);
  if (MAPS[initial]) window.GeoCountyMaps.show(initial);
})();
