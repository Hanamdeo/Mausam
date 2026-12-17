const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const TIMEZONE_FALLBACKS = {
  'Asia/Kolkata': { name: 'New Delhi, India', latitude: 28.6139, longitude: 77.209 },
  'Asia/Calcutta': { name: 'Kolkata, India', latitude: 22.5726, longitude: 88.3639 },
  'Asia/Dubai': { name: 'Dubai, United Arab Emirates', latitude: 25.2048, longitude: 55.2708 },
  'Asia/Singapore': { name: 'Singapore', latitude: 1.3521, longitude: 103.8198 },
  'Asia/Tokyo': { name: 'Tokyo, Japan', latitude: 35.6762, longitude: 139.6503 },
  'Europe/London': { name: 'London, United Kingdom', latitude: 51.5072, longitude: -0.1276 },
  'Europe/Paris': { name: 'Paris, France', latitude: 48.8566, longitude: 2.3522 },
  'Europe/Berlin': { name: 'Berlin, Germany', latitude: 52.52, longitude: 13.405 },
  'Europe/Zurich': { name: 'Zurich, Switzerland', latitude: 47.3769, longitude: 8.5417 },
  'America/New_York': { name: 'New York, United States', latitude: 40.7128, longitude: -74.006 },
  'America/Chicago': { name: 'Chicago, United States', latitude: 41.8781, longitude: -87.6298 },
  'America/Denver': { name: 'Denver, United States', latitude: 39.7392, longitude: -104.9903 },
  'America/Los_Angeles': { name: 'Los Angeles, United States', latitude: 34.0522, longitude: -118.2437 },
  'Australia/Sydney': { name: 'Sydney, Australia', latitude: -33.8688, longitude: 151.2093 },
};

const state = {
  celsius: false,
  place: null,
  weather: null,
  requestSeq: 0,
  locationSeq: 0,
  abortController: null,
  userSelectedPlace: false,
  placePriority: 0,
  placeAccuracy: Infinity,
  activeAiQuery: 'local conditions',
};

const radarState = {
  metadata: null,
  frames: [],
  index: 0,
  maps: new Map(),
  layers: new Map(),
  playing: false,
  timer: null,
  fetchedAt: 0,
};

const SKY_ASSETS = {
  dawn: { src: 'assets/sky-01.jpg', alt: 'Crisp valley mist over calm alpine lake at dawn' },
  morning: { src: 'assets/sky-02.jpg', alt: 'Bright clear morning sun over lakeside valley' },
  golden: { src: 'assets/sky-03.jpg', alt: 'Warm golden hour light over mountain valley and lake' },
  noon: { src: 'assets/sky-04.jpg', alt: 'Clear midday sunshine over mountain lake' },
  night: { src: 'assets/sky-05.jpg', alt: 'Clear starry night sky over mountain lake' },
  overcast: { src: 'assets/sky-06.jpg', alt: 'Silver overcast clouds drifting over mountain ridges' },
  rain: { src: 'assets/sky-07.jpg', alt: 'Passing rain showers over wet lakeside promenade' },
};

const units = () => (state.celsius ? '°C' : '°F');
const toF = (c) => (c * 9) / 5 + 32;
const tempValue = (c) => Math.round(state.celsius ? c : toF(c));
const fmtTemp = (c) => `${tempValue(c)}${units()}`;
const dir = (degrees = 0) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8];
const wallClock = (iso) => (typeof iso === 'string' && iso.length >= 16 ? iso.slice(11, 16) : '--:--');

function dedupLocationName(parts) {
  return parts.filter((v, i, arr) => v && arr.indexOf(v) === i).join(', ');
}

function condition(code) {
  if (code === 0) return ['Clear sky', 'clear_day'];
  if (code <= 2) return ['Partly cloudy', 'partly_cloudy_day'];
  if (code === 3) return ['Overcast', 'cloud'];
  if ([45, 48].includes(code)) return ['Foggy', 'foggy'];
  if ([51, 53, 55, 56, 57].includes(code)) return ['Drizzle', 'rainy'];
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return ['Rain showers', 'rainy'];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ['Snow', 'weather_snowy'];
  if ([95, 96, 99].includes(code)) return ['Thunderstorms', 'thunderstorm'];
  return ['Changeable', 'partly_cloudy_day'];
}

function skyAssetFor(code, hour = 12) {
  if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code)) {
    return SKY_ASSETS.rain;
  }
  if ([71, 73, 75, 77, 85, 86].includes(code)) {
    return SKY_ASSETS.dawn;
  }
  if ([3, 45, 48].includes(code)) {
    return SKY_ASSETS.overcast;
  }
  if (hour < 5 || hour >= 20) return SKY_ASSETS.night;
  if (hour < 8) return SKY_ASSETS.dawn;
  if (hour < 12) return SKY_ASSETS.morning;
  if (hour < 16) return SKY_ASSETS.noon;
  return SKY_ASSETS.golden;
}

function applySliceImage(card, code, hour) {
  const img = $('img', card);
  if (!img) return;
  const asset = skyAssetFor(code, hour);
  if (img.getAttribute('src') !== asset.src) {
    img.setAttribute('src', asset.src);
  }
  img.setAttribute('alt', asset.alt);
}

function setTemp(node, celsius) {
  const num = Number(celsius);
  if (!node || !Number.isFinite(num)) return;
  node.dataset.tempC = String(num);
  node.dataset.tempF = String(Math.round(toF(num)));
  node.textContent = fmtTemp(num);
}

function setLiveStatus(text) {
  window.__aetherLiveStatus = text;
  const status = $('#agent-status-text');
  if (status) status.textContent = text;
}

function formatCoords(lat, lon) {
  const latStr = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'}`;
  const lonStr = `${Math.abs(lon).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
  return `${latStr} ${lonStr}`;
}

function updateHeader(place) {
  const label = $('#location-label');
  if (label) label.textContent = `${place.name.toUpperCase()} · ${formatCoords(place.latitude, place.longitude)}`;
  document.title = `Aether — ${place.name} Weather`;
}

function updateHero(place, data) {
  const c = data.current;
  const [desc, icon] = condition(c.weather_code);
  const hero = $('[data-component-id="card-hero"]');
  if (!hero) return;

  setTemp($('h1', hero), c.temperature_2m);
  const condNode = $('.text-headline-md.text-dark-primary', hero);
  if (condNode) condNode.textContent = desc;

  const badge = $('[data-component-id="chip-with-icon"] span:last-child', hero);
  if (badge) badge.textContent = c.precipitation > 0.2 ? 'Rain nearby' : 'Forecast live';

  const badgeIcon = $('[data-component-id="chip-with-icon"] .material-symbols-outlined', hero);
  if (badgeIcon) badgeIcon.textContent = icon;

  const breeze = $('[data-component-id="chip-action"] span', hero);
  if (breeze) breeze.textContent = `${Math.round(c.wind_speed_10m)} km/h ${dir(c.wind_direction_10m)} wind`;

  const metrics = $$('.pt-gutter-sm > div > span:last-child', hero);
  setTemp(metrics[0], c.apparent_temperature);
  const today = data.daily;
  if (metrics[1]) {
    metrics[1].innerHTML = `<span data-live-c="${today.temperature_2m_max[0]}"></span> / <span data-live-c="${today.temperature_2m_min[0]}"></span>`;
    $$('[data-live-c]', metrics[1]).forEach((el) => setTemp(el, Number(el.dataset.liveC)));
  }
  if (metrics[2]) {
    metrics[2].textContent = `${wallClock(today.sunrise[0])} / ${wallClock(today.sunset[0])}`;
  }
  updateHeader(place);
}

function cardsFor(track) {
  return track ? $$('.accordion-slice', track) : [];
}

function updateDaily(data) {
  const cards = cardsFor($('#accordion-days'));
  const d = data.daily;
  cards.forEach((card, i) => {
    if (i >= d.time.length) return;
    const date = new Date(`${d.time[i]}T12:00:00`);
    const dateLabel = date.toLocaleDateString(undefined, { month: 'short', day: '2-digit' }).toUpperCase();
    const dayShort = date.toLocaleDateString(undefined, { weekday: 'short' });
    const dayUpper = dayShort.toUpperCase();
    const code = d.weather_code[i];
    const [desc] = condition(code);
    const rainChance = d.precipitation_probability_max[i] ?? 0;

    applySliceImage(card, code, code <= 1 ? 13 : 10);

    const compactSpans = $$('.slice-compact > span', card);
    if (compactSpans[0]) compactSpans[0].textContent = dateLabel;
    if (compactSpans[1]) compactSpans[1].textContent = dayShort;
    setTemp(compactSpans[2], d.temperature_2m_max[i]);

    const details = $('.slice-details', card);
    if (!details) return;
    const badge = $('span', details);
    if (badge) badge.textContent = `${i === 0 ? 'TODAY' : dayUpper} · ${dateLabel}`;

    const title = $('h3', details);
    if (title) title.textContent = `${dayShort} · ${desc}`;

    const summary = $('p', details);
    if (summary) {
      summary.textContent = `${fmtTemp(d.temperature_2m_min[i])} to ${fmtTemp(d.temperature_2m_max[i])}; ${rainChance}% chance of precipitation.`;
    }

    const detailTemps = $$('[data-temp-f]', details);
    setTemp(detailTemps[0], d.temperature_2m_max[i]);
    setTemp(detailTemps[1], d.temperature_2m_min[i]);

    const rainLabel = details.querySelector('div > span:last-child');
    if (rainLabel) rainLabel.textContent = `${rainChance}% Rain`;
  });
}

function updateHourly(data) {
  const cards = cardsFor($('#accordion-hourly'));
  const h = data.hourly;
  const tz = data.timezone_abbreviation || '';
  const nowStamp = data.current.time;
  let start = h.time.findIndex((stamp) => stamp >= nowStamp.slice(0, 13));
  if (start < 0) start = 0;

  cards.forEach((card, i) => {
    const idx = Math.min(start + i * 2, h.time.length - 1);
    const stamp = h.time[idx];
    const timeLabel = wallClock(stamp);
    const hour = Number(stamp.slice(11, 13));
    const code = h.weather_code[idx];
    const [desc] = condition(code);
    const rainChance = h.precipitation_probability[idx] ?? 0;
    const windText = `${Math.round(h.wind_speed_10m[idx])} km/h ${dir(h.wind_direction_10m[idx])}`;

    applySliceImage(card, code, hour);

    const compactSpans = $$('.slice-compact > span', card);
    if (compactSpans[0]) compactSpans[0].textContent = timeLabel;
    setTemp(compactSpans[1], h.temperature_2m[idx]);

    const details = $('.slice-details', card);
    if (!details) return;
    const badge = $('span', details);
    if (badge) badge.textContent = tz ? `${timeLabel} ${tz}` : timeLabel;

    const title = $('h3', details);
    if (title) title.textContent = `${timeLabel} · ${desc}`;

    const summary = $('p', details);
    if (summary) summary.textContent = `${windText} wind · ${rainChance}% precipitation chance.`;

    setTemp($('[data-temp-f]', details), h.temperature_2m[idx]);
    const footerSpans = $$('div > span', details);
    if (footerSpans[1]) footerSpans[1].textContent = windText;
    if (footerSpans[2]) footerSpans[2].textContent = `${rainChance}% Rain`;
  });
}

function nearestHourInDay(hourly, wanted) {
  const limit = Math.min(hourly.time.length, 24);
  for (let i = 0; i < limit; i++) {
    if (Number(hourly.time[i].slice(11, 13)) >= wanted) return i;
  }
  return Math.max(0, limit - 1);
}

function updatePhases(data) {
  const cards = cardsFor($('#accordion-phases'));
  const h = data.hourly;
  const tz = data.timezone_abbreviation || '';
  const phases = [
    { hour: 6, label: 'Dawn' },
    { hour: 9, label: 'Morning' },
    { hour: 13, label: 'Solar Noon' },
    { hour: 17, label: 'Golden Hour' },
    { hour: 21, label: 'Night' },
  ];

  cards.forEach((card, i) => {
    const phase = phases[i];
    if (!phase) return;
    const idx = nearestHourInDay(h, phase.hour);
    const stamp = h.time[idx];
    const timeLabel = wallClock(stamp);
    const code = h.weather_code[idx];
    const [desc, icon] = condition(code);
    const rainChance = h.precipitation_probability[idx] ?? 0;
    const windText = `${Math.round(h.wind_speed_10m[idx])} km/h ${dir(h.wind_direction_10m[idx])}`;

    applySliceImage(card, code, phase.hour);

    const compactSpans = $$('.slice-compact > span', card);
    if (compactSpans[0]) compactSpans[0].textContent = timeLabel;
    if (compactSpans[1]) compactSpans[1].textContent = phase.label;
    setTemp(compactSpans[2], h.temperature_2m[idx]);

    const details = $('.slice-details', card);
    if (!details) return;
    const headerRow = $('div:first-child', details);
    const badge = $('span:first-child', headerRow);
    if (badge) {
      const suffix = i === 2 ? ' · PEAK' : '';
      badge.textContent = `${timeLabel}${tz ? ` ${tz}` : ''}${suffix}`;
    }
    const iconEl = $('.material-symbols-outlined', headerRow);
    if (iconEl) iconEl.textContent = icon;

    const title = $('h3', details);
    if (title) title.textContent = `${phase.label} · ${desc}`;

    const summary = $('p', details);
    if (summary) summary.textContent = `${windText} wind · ${rainChance}% precipitation chance.`;

    const footerSpans = $$('div:last-child > span', details);
    setTemp(footerSpans[0], h.temperature_2m[idx]);
    if (footerSpans[1]) footerSpans[1].textContent = `Wind ${windText}`;
    if (footerSpans[2]) footerSpans[2].textContent = `${rainChance}% Precip`;
  });
}

function bestOutdoorWindow(hourly) {
  let bestStart = null;
  let bestLen = 0;
  let runStart = null;
  let runLen = 0;
  const limit = Math.min(hourly.time.length, 24);

  for (let i = 0; i < limit; i++) {
    const hr = Number(hourly.time[i].slice(11, 13));
    const dry = (hourly.precipitation_probability[i] ?? 0) < 35;
    if (hr >= 7 && hr <= 20 && dry) {
      if (runStart === null) runStart = i;
      runLen += 1;
      if (runLen > bestLen) {
        bestLen = runLen;
        bestStart = runStart;
      }
    } else {
      runStart = null;
      runLen = 0;
    }
  }

  if (bestStart === null) return 'INDOOR / WET GEAR ADVISED';
  const endIdx = Math.min(bestStart + bestLen - 1, limit - 1);
  return `${wallClock(hourly.time[bestStart])} – ${wallClock(hourly.time[endIdx])}`;
}

function updateBriefing(data, place) {
  const card = $('[data-component-id="card-action"]');
  if (!card) return;
  const current = data.current;
  const rain = data.daily.precipitation_probability_max[0] ?? 0;
  const wind = Math.round(current.wind_speed_10m);

  const p = $('p', card);
  if (p) {
    const idea = rain >= 40
      ? `Expect a ${rain}% precipitation chance today; carry rain gear.`
      : 'Conditions look mostly dry today.';
    p.textContent = `${idea} In ${place.name}, it is ${fmtTemp(current.temperature_2m)} with ${wind} km/h winds from the ${dir(current.wind_direction_10m)}. Feels like ${fmtTemp(current.apparent_temperature)}.`;
  }

  const stamp = $('#briefing-updated');
  if (stamp) stamp.textContent = `UPDATED ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  const windowEl = $('#briefing-window');
  if (windowEl) windowEl.textContent = `BEST OUTDOOR WINDOW: ${bestOutdoorWindow(data.hourly)}`;

  const precip = $('#briefing-precip');
  if (precip) precip.textContent = `${rain}% Precip`;
}

function currentHourIndex(data) {
  const stamp = (data.current.time || '').slice(0, 13);
  const idx = data.hourly.time.findIndex((t) => t.startsWith(stamp));
  return idx >= 0 ? idx : 0;
}

function updateTelemetryStrip(data) {
  const c = data.current;
  const hIdx = currentHourIndex(data);
  const windSpeed = Math.round(c.wind_speed_10m);
  const windDir = dir(c.wind_direction_10m);
  const pressure = Math.round(c.pressure_msl);
  const uv = Math.round(data.hourly.uv_index?.[hIdx] ?? 0);
  const visKm = Math.round((data.hourly.visibility?.[hIdx] ?? 10000) / 1000);
  const humidity = Math.round(c.relative_humidity_2m ?? 0);
  const dewC = Number.isFinite(Number(c.dew_point_2m)) ? c.dew_point_2m : c.temperature_2m - ((100 - humidity) / 5);

  const windVal = $('#telemetry-wind-value');
  const windNote = $('#telemetry-wind-note');
  if (windVal) windVal.textContent = `${windSpeed} km/h ${windDir}`;
  if (windNote) {
    windNote.textContent = windSpeed < 10 ? 'Calm to light breeze' : windSpeed < 25 ? 'Moderate steady breeze' : 'Brisk, gusty winds';
  }

  const pressVal = $('#telemetry-pressure-value');
  const pressNote = $('#telemetry-pressure-note');
  if (pressVal) pressVal.textContent = `${pressure} hPa`;
  if (pressNote) {
    pressNote.textContent = pressure >= 1018 ? 'High-pressure stability' : pressure >= 1008 ? 'Normal surface pressure' : 'Low-pressure trough nearby';
  }

  const uvVal = $('#telemetry-uv-value');
  const uvNote = $('#telemetry-uv-note');
  if (uvVal) uvVal.textContent = `UV ${uv} · ${visKm} km`;
  if (uvNote) {
    uvNote.textContent = uv >= 6 ? 'High UV; sun protection advised' : uv >= 3 ? 'Moderate UV; sunglasses helpful' : 'Low UV index right now';
  }

  const humPct = $('#telemetry-humidity-pct');
  const dewTemp = $('#telemetry-dew-temp');
  const humNote = $('#telemetry-humidity-note');
  if (humPct) humPct.textContent = `${humidity}%`;
  setTemp(dewTemp, dewC);
  if (humNote) {
    humNote.textContent = humidity >= 80 ? 'Humid air; damp surfaces likely' : humidity >= 45 ? 'Comfortable ambient moisture' : 'Dry, crisp air mass';
  }
}

function updateRadarTelemetry(data, place) {
  const c = data.current;
  window.__aetherTelemetry = {
    latitude: place.latitude,
    longitude: place.longitude,
    tempC: c.temperature_2m,
    pressure: c.pressure_msl,
    windSpeed: c.wind_speed_10m,
    celsius: state.celsius,
  };

  $$('.weather-radar-location').forEach((label) => {
    label.textContent = `${place.name.toUpperCase()} · ${fmtTemp(c.temperature_2m)}`;
  });

  const title = $('#radar-modal-title');
  if (title) title.textContent = `${place.name} · Weather Radar`;

  const readout = $('#radar-cursor-readout');
  if (readout) {
    readout.textContent = `LENS: ${formatCoords(place.latitude, place.longitude)} · SURFACE ${fmtTemp(c.temperature_2m)} · ${Math.round(c.pressure_msl)} hPa`;
  }
}

function updateSignals(data, place) {
  const c = data.current;
  const d = data.daily;
  const rainToday = d.precipitation_probability_max[0] ?? 0;

  const subtitle = $('#ai-subtitle');
  if (subtitle) subtitle.textContent = `Ask micro-climate, rain risk, or commute questions grounded in ${place.name} telemetry.`;

  const dateEl = $('#ai-telemetry-date');
  if (dateEl && d.time[0]) {
    dateEl.textContent = new Date(`${d.time[0]}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: '2-digit' }).toUpperCase();
  }

  const cloudEl = $('#ai-signal-cloud');
  if (cloudEl) cloudEl.textContent = `${Math.round(c.cloud_cover ?? 0)}%`;

  const precipEl = $('#ai-signal-precip');
  if (precipEl) precipEl.textContent = `${(d.precipitation_sum?.[0] ?? 0).toFixed(1)} mm`;

  const confEl = $('#ai-signal-confidence');
  if (confEl) confEl.textContent = `${Math.max(0, 100 - rainToday)}% today`;

  const badgeMeta = $('#ai-badge-meta');
  if (badgeMeta) badgeMeta.textContent = `${Math.round(c.pressure_msl)} hPa · ${rainToday}% PRECIP`;
}

function buildAssistantReply(data, place, query) {
  const c = data.current;
  const d = data.daily;
  const key = query.toLowerCase();
  const rainToday = d.precipitation_probability_max[0] ?? 0;
  const windStr = `${Math.round(c.wind_speed_10m)} km/h ${dir(c.wind_direction_10m)}`;

  if (key === 'commute' || key.includes('commute') || key.includes('bike') || key.includes('ride')) {
    return {
      label: 'QUERY: BIKE COMMUTE WINDOW',
      text: `${place.name} best outdoor window is ${bestOutdoorWindow(data.hourly)}. Currently ${fmtTemp(c.temperature_2m)} (feels like ${fmtTemp(c.apparent_temperature)}) with ${windStr} wind and ${rainToday}% precipitation risk today.`,
    };
  }
  if (key === 'rain' || key.includes('rain') || key.includes('umbrella') || key.includes('weekend') || key.includes('precip')) {
    const wetDays = d.time
      .map((t, i) => ({
        day: new Date(`${t}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' }),
        prob: d.precipitation_probability_max[i] ?? 0,
      }))
      .filter((item) => item.prob >= 30);
    const outlook = wetDays.length
      ? `Higher rain chances on ${wetDays.map((x) => `${x.day} (${x.prob}%)`).join(', ')}.`
      : 'No significant rain (>30%) is forecast over the next 7 days.';
    return {
      label: key === 'rain' ? 'QUERY: WEEKEND RAIN RISK' : `LIVE QUERY: ${query.toUpperCase().slice(0, 42)}`,
      text: `${place.name}: Today's precipitation probability is ${rainToday}% (${(d.precipitation_sum?.[0] ?? 0).toFixed(1)} mm expected). ${outlook}`,
    };
  }
  if (key === 'thermal' || key.includes('uv') || key.includes('temp') || key.includes('thermal')) {
    const peakUv = Math.round(d.uv_index_max?.[0] ?? 0);
    return {
      label: 'QUERY: THERMAL & UV TREND',
      text: `${place.name} is ${fmtTemp(c.temperature_2m)} with a daily range of ${fmtTemp(d.temperature_2m_min[0])} to ${fmtTemp(d.temperature_2m_max[0])}. Peak UV today reaches ${peakUv}, with ${Math.round(c.relative_humidity_2m)}% humidity and ${Math.round(c.cloud_cover ?? 0)}% cloud cover.`,
    };
  }
  return {
    label: `LIVE QUERY: ${query.toUpperCase().slice(0, 42)}`,
    text: `${place.name}: ${fmtTemp(c.temperature_2m)} now (${condition(c.weather_code)[0].toLowerCase()}), feels like ${fmtTemp(c.apparent_temperature)}, ${windStr} winds, ${Math.round(c.pressure_msl)} hPa. Today's high is ${fmtTemp(d.temperature_2m_max[0])} with ${rainToday}% precipitation probability.`,
  };
}

function updateAssistant(data, place, query = state.activeAiQuery) {
  state.activeAiQuery = query;
  const label = $('#ai-query-label');
  const answer = $('#ai-response-text');
  if (!answer) return;
  const reply = buildAssistantReply(data, place, query);
  if (label) label.textContent = reply.label;
  answer.textContent = reply.text;
}

function renderAll(place, data) {
  updateHero(place, data);
  updateDaily(data);
  updateHourly(data);
  updatePhases(data);
  updateBriefing(data, place);
  updateTelemetryStrip(data);
  updateRadarTelemetry(data, place);
  updateSignals(data, place);
  updateAssistant(data, place);
}

function radarTileUrl(frame) {
  return `${radarState.metadata.host}${frame.path}/256/{z}/{x}/{y}/2/1_1.png`;
}

function ensureRadarMap(mapId, place) {
  if (!window.L) return null;
  let map = radarState.maps.get(mapId);
  if (!map) {
    const element = document.getElementById(mapId);
    if (!element) return null;
    map = L.map(element, { center: [place.latitude, place.longitude], zoom: 7, minZoom: 2, maxZoom: 7, zoomControl: true, scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 7,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);
    map.attributionControl.addAttribution('<a href="https://www.rainviewer.com/">RainViewer radar</a>');
    radarState.maps.set(mapId, map);
  } else {
    map.setView([place.latitude, place.longitude], map.getZoom(), { animate: false });
  }
  return map;
}

function displayRadarFrame(index) {
  if (!radarState.frames.length) return;
  radarState.index = Math.max(0, Math.min(radarState.frames.length - 1, index));
  const frame = radarState.frames[radarState.index];
  const url = radarTileUrl(frame);
  for (const [mapId, map] of radarState.maps) {
    let layer = radarState.layers.get(mapId);
    if (!layer) {
      layer = L.tileLayer(url, {
        tileSize: 256,
        minZoom: 2,
        maxZoom: 7,
        maxNativeZoom: 7,
        opacity: 0.8,
        attribution: '',
      }).addTo(map);
      radarState.layers.set(mapId, layer);
    } else {
      layer.setUrl(url);
    }
  }
  const slider = $('#radar-frame-slider');
  if (slider) {
    slider.max = String(radarState.frames.length - 1);
    slider.value = String(radarState.index);
  }
  const time = $('#radar-frame-time');
  if (time) {
    const mins = Math.max(0, Math.round((Date.now() / 1000 - frame.time) / 60));
    time.textContent = `${new Date(frame.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${mins} min ago`;
    time.dateTime = new Date(frame.time * 1000).toISOString();
  }
}

async function loadRainViewer(place, force = false) {
  if (!window.L) {
    const time = $('#radar-frame-time');
    if (time) time.textContent = 'Map library unavailable';
    return;
  }
  try {
    const now = Date.now();
    if (!radarState.metadata || force || now - radarState.fetchedAt > 5 * 60 * 1000) {
      const response = await fetch('https://api.rainviewer.com/public/weather-maps.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`RainViewer returned ${response.status}`);
      const metadata = await response.json();
      const frames = metadata?.radar?.past;
      if (!Array.isArray(frames) || !frames.length) throw new Error('No radar frames are available right now.');
      radarState.metadata = metadata;
      radarState.frames = frames;
      radarState.fetchedAt = now;
      radarState.index = frames.length - 1;
    }
    ensureRadarMap('inline-radar-viewport-map', place);
    const dialog = $('#radar-overlay-modal');
    if (dialog && !dialog.hasAttribute('hidden')) ensureRadarMap('modal-radar-viewport-map', place);
    displayRadarFrame(radarState.index);
  } catch (error) {
    const time = $('#radar-frame-time');
    if (time) time.textContent = `Radar unavailable · ${error.message}`;
  }
}

function highlightRadarMode(activeMode) {
  $$('[data-radar-mode]').forEach((btn) => {
    const isActive = btn.dataset.radarMode === activeMode;
    btn.classList.toggle('bg-dark-primary', isActive);
    btn.classList.toggle('text-dark-on-primary', isActive);
    btn.classList.toggle('text-dark-on-surface-variant', !isActive);
  });
}

function setRadarPlayback(playing) {
  radarState.playing = playing;
  clearInterval(radarState.timer);
  radarState.timer = null;
  highlightRadarMode(playing ? 'liquid' : 'thermal');
  if (!playing || radarState.frames.length < 2) return;
  radarState.timer = setInterval(() => {
    if (radarState.index >= radarState.frames.length - 1) {
      setRadarPlayback(false);
      return;
    }
    displayRadarFrame(radarState.index + 1);
  }, 700);
}

function setupRainViewerControls() {
  highlightRadarMode('precip');
  $('#radar-frame-slider')?.addEventListener('input', (event) => {
    setRadarPlayback(false);
    displayRadarFrame(Number(event.currentTarget.value));
  });
  $('#radar-back')?.addEventListener('click', () => {
    setRadarPlayback(false);
    displayRadarFrame(radarState.index - 1);
  });
  $('#radar-forward')?.addEventListener('click', () => {
    setRadarPlayback(false);
    displayRadarFrame(radarState.index + 1);
  });
  $$('[data-radar-mode="liquid"]').forEach((button) => {
    button.addEventListener('click', () => setRadarPlayback(!radarState.playing));
  });
  $$('[data-radar-mode="thermal"]').forEach((button) => {
    button.addEventListener('click', () => setRadarPlayback(false));
  });
  $$('[data-radar-mode="precip"]').forEach((button) => {
    button.addEventListener('click', () => {
      setRadarPlayback(false);
      highlightRadarMode('precip');
      displayRadarFrame(radarState.frames.length - 1);
    });
  });
  $('#open-radar-overlay')?.addEventListener('click', () => {
    if (!state.place) return;
    window.setTimeout(() => {
      const map = ensureRadarMap('modal-radar-viewport-map', state.place);
      map?.invalidateSize();
      displayRadarFrame(radarState.index);
    }, 120);
  });
  window.setInterval(() => {
    if (state.place) loadRainViewer(state.place, true);
  }, 5 * 60 * 1000);
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000, signal = undefined) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Request returned ${response.status}`);
    return await response.json();
  } finally {
    window.clearTimeout(timer);
  }
}

function shouldReplacePlace(place, priority) {
  if (priority > state.placePriority) return true;
  if (priority < state.placePriority) return false;
  if (priority === 5) return true;
  const nextAcc = Number(place?.accuracy);
  return Number.isFinite(nextAcc) && nextAcc < state.placeAccuracy;
}

async function loadPlace(place, statusNote = '', priority = 5) {
  if (!shouldReplacePlace(place, priority)) return;
  state.placePriority = priority;
  state.placeAccuracy = Number.isFinite(Number(place?.accuracy)) ? Number(place.accuracy) : Infinity;
  const reqId = ++state.requestSeq;
  state.abortController?.abort();
  state.abortController = new AbortController();
  setLiveStatus(`Loading live weather for ${place.name}…`);

  try {
    const params = new URLSearchParams({
      latitude: place.latitude,
      longitude: place.longitude,
      timezone: 'auto',
      forecast_days: '7',
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m',
      hourly: 'temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_direction_10m,uv_index,visibility,weather_code',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,precipitation_sum,uv_index_max',
    });
    const data = await fetchJsonWithTimeout(
      `https://api.open-meteo.com/v1/forecast?${params}`,
      10000,
      state.abortController.signal,
    );
    if (reqId !== state.requestSeq) return;

    state.place = place;
    state.weather = data;
    renderAll(place, data);
    loadRainViewer(place);

    try {
      if (place.pinned) {
        localStorage.setItem('aether-place', JSON.stringify(place));
      }
    } catch {
      // Ignore storage quota / privacy errors.
    }

    const tzName = (data.timezone || '').replaceAll('_', ' ');
    setLiveStatus(`Live weather · ${tzName} · Open-Meteo${statusNote ? ` · ${statusNote}` : ''}`);
  } catch (error) {
    if (error?.name === 'AbortError' || reqId !== state.requestSeq) return;
    state.placePriority = 0;
    state.placeAccuracy = Infinity;
    setLiveStatus(`Weather unavailable · ${error.message}`);
  }
}

async function searchPlace(query) {
  const { results } = await fetchJsonWithTimeout(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(query)}&count=1&language=en&format=json`,
    8000,
  );
  if (!results?.length) throw new Error('No matching place found.');
  const p = results[0];
  return {
    name: dedupLocationName([p.name, p.admin1, p.country]),
    latitude: p.latitude,
    longitude: p.longitude,
    pinned: true,
  };
}

async function reverseGeocode(latitude, longitude) {
  const endpoints = [
    `/api/reverse-geocode?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`,
    `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`,
  ];
  for (const url of endpoints) {
    try {
      const data = await fetchJsonWithTimeout(url, 4000);
      const name = data.name || dedupLocationName([data.city || data.locality, data.principalSubdivision, data.countryName]);
      if (name) return name;
    } catch {
      // Try next reverse geocoding endpoint.
    }
  }
  return 'Current location';
}

async function getDevicePlace() {
  try {
    const d = await fetchJsonWithTimeout('/api/device-location', 10500);
    if (!d?.available || !d.name || !Number.isFinite(Number(d.latitude)) || !Number.isFinite(Number(d.longitude))) {
      return null;
    }
    return {
      name: d.name,
      latitude: Number(d.latitude),
      longitude: Number(d.longitude),
      accuracy: Number(d.accuracy) || 500,
      source: d.source || 'WiFi',
      pinned: false,
    };
  } catch {
    return null;
  }
}

async function getIpPlace() {
  const queryProvider = async (fn) => {
    const result = await fn();
    if (!result.name || !Number.isFinite(result.latitude) || !Number.isFinite(result.longitude)) {
      throw new Error('Invalid IP location response');
    }
    return { ...result, pinned: false };
  };

  try {
    return await Promise.any([
      queryProvider(async () => {
        const d = await fetchJsonWithTimeout('/api/ip-location', 5500);
        return { name: d.name, latitude: Number(d.latitude), longitude: Number(d.longitude) };
      }),
      queryProvider(async () => {
        const d = await fetchJsonWithTimeout('https://get.geojs.io/v1/ip/geo.json', 5000);
        return {
          name: dedupLocationName([d.city, d.region, d.country]),
          latitude: Number(d.latitude),
          longitude: Number(d.longitude),
        };
      }),
      queryProvider(async () => {
        const d = await fetchJsonWithTimeout('https://ipwho.is/', 5000);
        if (d.success === false) throw new Error(d.message || 'IP lookup failed');
        return {
          name: dedupLocationName([d.city, d.region, d.country]),
          latitude: Number(d.latitude),
          longitude: Number(d.longitude),
        };
      }),
    ]);
  } catch {
    throw new Error('Approximate location unavailable');
  }
}

async function getTimezonePlace() {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    if (TIMEZONE_FALLBACKS[tz]) {
      return { ...TIMEZONE_FALLBACKS[tz], pinned: false };
    }
    const cityPart = tz.split('/').pop()?.replaceAll('_', ' ');
    if (!cityPart || cityPart === 'UTC' || cityPart === 'GMT') return null;
    const match = await searchPlace(cityPart);
    return { ...match, pinned: false };
  } catch {
    return null;
  }
}

function getBrowserPlace(timeoutMs = 15000, fresh = false) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location is not supported by this browser.'));
      return;
    }
    let settled = false;
    const hardTimer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Location request timed out'));
    }, timeoutMs + 500);

    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(hardTimer);
        const name = await reverseGeocode(coords.latitude, coords.longitude);
        const accuracy = Number.isFinite(Number(coords.accuracy)) ? Number(coords.accuracy) : 50000;
        resolve({ name, latitude: coords.latitude, longitude: coords.longitude, accuracy, pinned: false });
      },
      (error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(hardTimer);
        reject(error);
      },
      { enableHighAccuracy: true, maximumAge: fresh ? 0 : 60000, timeout: timeoutMs },
    );
  });
}

function locationErrorMessage(error) {
  if (error?.code === 1) return 'Location permission denied';
  if (error?.code === 2) return 'Location unavailable';
  if (error?.code === 3) return 'Location request timed out';
  return error?.message || 'Location unavailable';
}

function getPinnedPlace() {
  try {
    const saved = JSON.parse(localStorage.getItem('aether-place') || 'null');
    if (saved?.pinned === true && Number.isFinite(Number(saved.latitude)) && Number.isFinite(Number(saved.longitude))) {
      return { ...saved, latitude: Number(saved.latitude), longitude: Number(saved.longitude) };
    }
  } catch {
    // Ignore invalid storage payload.
  }
  return null;
}

function setupLocation() {
  const form = $('#location-form');
  const input = $('#location-input');
  const geo = $('#use-location');

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    setLiveStatus(`Searching for "${query}"…`);
    try {
      const place = await searchPlace(query);
      state.locationSeq += 1;
      state.userSelectedPlace = true;
      input.value = '';
      await loadPlace(place, 'Selected city', 5);
    } catch (error) {
      setLiveStatus(error.message);
    }
  });

  geo?.addEventListener('click', async () => {
    try {
      localStorage.removeItem('aether-place');
    } catch {
      // Ignore storage errors.
    }
    state.userSelectedPlace = false;
    state.placePriority = 0;
    state.placeAccuracy = Infinity;
    state.place = null;
    await detectCurrentPlace(true);
  });
}

function setupUnits() {
  const btn = $('#unit-toggle');
  const label = $('#unit-toggle-label');
  btn?.addEventListener('click', () => {
    state.celsius = !state.celsius;
    if (label) label.textContent = state.celsius ? '°C / °F' : '°F / °C';
    if (!state.weather || !state.place) {
      $$('[data-temp-f]').forEach((el) => {
        if (el.textContent.includes('--')) return;
        const f = Number(el.dataset.tempF);
        if (Number.isFinite(f)) el.textContent = state.celsius ? `${Math.round(((f - 32) * 5) / 9)}°C` : `${Math.round(f)}°F`;
      });
      return;
    }
    renderAll(state.place, state.weather);
  });
}

function setActivePromptChip(activeBtn) {
  $$('[data-ai-prompt]').forEach((b) => {
    const active = b === activeBtn;
    b.classList.toggle('bg-dark-primary', active);
    b.classList.toggle('text-dark-on-primary', active);
    b.classList.toggle('bg-dark-surface-container', !active);
    b.classList.toggle('text-dark-on-surface', !active);
    b.classList.toggle('border', !active);
    b.classList.toggle('border-dark-outline-variant', !active);
  });
}

function setupAssistant() {
  $('#ai-climate-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('#ai-climate-input');
    const query = input?.value.trim();
    if (!query) return;
    input.value = '';
    setActivePromptChip(null);
    if (state.weather && state.place) {
      updateAssistant(state.weather, state.place, query);
    }
  });

  $$('[data-ai-prompt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActivePromptChip(btn);
      if (state.weather && state.place) {
        updateAssistant(state.weather, state.place, btn.dataset.aiPrompt);
      }
    });
  });
}

async function detectCurrentPlace(fresh = false) {
  const sessionSeq = ++state.locationSeq;
  setLiveStatus('Detecting your location…');

  const applyCandidate = (candidate) => {
    if (!candidate || sessionSeq !== state.locationSeq || state.userSelectedPlace) return null;
    return loadPlace(candidate.place, candidate.note, candidate.priority);
  };

  let preciseSettledCount = 0;
  let browserError = null;
  let coarseBrowserCandidate = null;
  let waitCompleted = false;
  let resolvePreciseWait;
  const preciseWait = new Promise((resolve) => {
    resolvePreciseWait = resolve;
  });

  const maybeFinishPreciseWait = (winner = null) => {
    if (winner) {
      resolvePreciseWait(winner);
      return;
    }
    preciseSettledCount += 1;
    if (preciseSettledCount >= 2) resolvePreciseWait(null);
  };

  const devicePromise = getDevicePlace().then((place) => {
    if (!place) {
      maybeFinishPreciseWait(null);
      return null;
    }
    const candidate = { place, note: `Device ${place.source || 'Wi-Fi'} location`, priority: 4 };
    if (waitCompleted) {
      applyCandidate(candidate);
    } else {
      maybeFinishPreciseWait(candidate);
    }
    return candidate;
  });

  const browserPromise = getBrowserPlace(15000, fresh)
    .then((place) => {
      const isPrecise = Number.isFinite(place.accuracy) && place.accuracy <= 5000;
      const candidate = {
        place,
        note: isPrecise ? 'Browser location' : 'Browser network estimate',
        priority: isPrecise ? 4 : 2,
      };
      if (isPrecise) {
        if (waitCompleted) {
          applyCandidate(candidate);
        } else {
          maybeFinishPreciseWait(candidate);
        }
      } else {
        coarseBrowserCandidate = candidate;
        maybeFinishPreciseWait(null);
      }
      return candidate;
    })
    .catch((err) => {
      browserError = err;
      maybeFinishPreciseWait(null);
      return null;
    });

  const ipPromise = getIpPlace()
    .then((place) => ({
      place,
      note: 'ISP IP estimate (allow location or search your city)',
      priority: 2,
    }))
    .catch(() => null);

  const timeoutPromise = new Promise((resolve) => {
    window.setTimeout(() => resolve('timeout'), 8000);
  });

  const firstPrecise = await Promise.race([preciseWait, timeoutPromise]);
  waitCompleted = true;
  if (sessionSeq !== state.locationSeq || state.userSelectedPlace) return;

  if (firstPrecise && firstPrecise !== 'timeout') {
    await applyCandidate(firstPrecise);
    return;
  }

  // Wait briefly for IP/coarse fallback if precise fix did not arrive inside 4.2s.
  const ipCandidate = await ipPromise;
  if (sessionSeq !== state.locationSeq || state.userSelectedPlace || state.placePriority >= 4) return;

  if (coarseBrowserCandidate) {
    await applyCandidate(coarseBrowserCandidate);
    return;
  }

  if (ipCandidate) {
    const errNote = browserError ? `${locationErrorMessage(browserError)} · ` : '';
    await applyCandidate({
      ...ipCandidate,
      note: `${errNote}ISP IP estimate (search your city if inaccurate)`,
    });
    return;
  }

  await Promise.allSettled([devicePromise, browserPromise]);
  if (sessionSeq !== state.locationSeq || state.userSelectedPlace || state.place) return;

  const tzPlace = await getTimezonePlace();
  if (tzPlace) {
    await applyCandidate({
      place: tzPlace,
      note: `${browserError ? `${locationErrorMessage(browserError)}; ` : ''}timezone estimate`,
      priority: 1,
    });
  } else {
    const label = $('#location-label');
    if (label) label.textContent = 'SEARCH FOR A CITY';
    setLiveStatus(`${browserError ? locationErrorMessage(browserError) : 'Location unavailable'}. Search for your city above.`);
  }
}

async function detectAndLoadInitialPlace() {
  const pinned = getPinnedPlace();
  if (pinned) {
    await loadPlace(pinned, 'Saved city', 5);
    return;
  }
  await detectCurrentPlace(false);
}

setupLocation();
setupUnits();
setupAssistant();
setupRainViewerControls();
detectAndLoadInitialPlace();
