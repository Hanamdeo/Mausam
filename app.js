import { renderQrToCanvas } from './qr.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const IS_LOOPBACK_HOST = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
const IS_STATIC_PAGES = window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:';
const GITHUB_PAGES_URL = 'https://hanamdeo.github.io/Mausam/';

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
  markers: new Map(),
  playing: false,
  timer: null,
  fetchedAt: 0,
};

const layerState = {
  activeLayer: 'thermal',
  forecastIndex: 0,
  nowIndex: 0,
  playing: false,
  timer: null,
  grid: null,
  gridRequestSeq: 0,
  gridAbort: null,
  gridDebounce: null,
  canvases: new Map(),
  hoverLatLng: null,
};

const LAYER_META = {
  thermal: {
    subtitle: 'Live Open-Meteo surface thermal field & 2°C isotherms — hover anywhere to inspect local readings.',
    gradient: 'linear-gradient(90deg, #0ea5e9 0%, #14b8a6 28%, #eab308 55%, #f97316 78%, #ef4444 100%)',
  },
  wind: {
    subtitle: 'Live Open-Meteo 10 m wind streamlines, speeds, gusts & directional vectors.',
    gradient: 'linear-gradient(90deg, #0e7490 0%, #22d3ee 35%, #facc15 68%, #f43f5e 100%)',
  },
  radar: {
    subtitle: 'RainViewer precipitation radar over the last two hours — scrub timeline or press Play.',
    gradient: 'linear-gradient(90deg, #0284c7 0%, #22d3ee 35%, #facc15 70%, #ec4899 100%)',
  },
  clouds: {
    subtitle: 'Live Open-Meteo total cloud cover percentage across the surrounding region.',
    gradient: 'linear-gradient(90deg, rgba(15,23,42,0.7) 0%, #64748b 50%, #e2e8f0 100%)',
  },
  pressure: {
    subtitle: 'Live Open-Meteo mean sea-level pressure field with 2 hPa isobar contours.',
    gradient: 'linear-gradient(90deg, #6366f1 0%, #22d3ee 50%, #f59e0b 100%)',
  },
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
  window.__mausamLiveStatus = text;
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
  document.title = `Mausam — ${place.name} Weather`;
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
  const windGust = Math.round(c.wind_gusts_10m ?? c.wind_speed_10m);
  const windDir = dir(c.wind_direction_10m);
  const pressure = Math.round(c.pressure_msl);
  const prevIdx = Math.max(0, hIdx - 3);
  const prevPressure = data.hourly.pressure_msl?.[prevIdx];
  const pressureDelta = Number.isFinite(Number(prevPressure)) ? c.pressure_msl - Number(prevPressure) : 0;
  const uv = Math.round(data.hourly.uv_index?.[hIdx] ?? 0);
  const visKm = Math.round((data.hourly.visibility?.[hIdx] ?? 10000) / 1000);
  const humidity = Math.round(c.relative_humidity_2m ?? 0);
  const dewC = Number.isFinite(Number(c.dew_point_2m)) ? c.dew_point_2m : c.temperature_2m - ((100 - humidity) / 5);

  const windVal = $('#telemetry-wind-value');
  const windNote = $('#telemetry-wind-note');
  if (windVal) windVal.textContent = `${windSpeed} km/h ${windDir}`;
  if (windNote) {
    const speedDesc = windSpeed < 10 ? 'Light breeze' : windSpeed < 25 ? 'Moderate breeze' : 'Brisk winds';
    windNote.textContent = `Gusts ${windGust} km/h · ${speedDesc}`;
  }

  const pressVal = $('#telemetry-pressure-value');
  const pressNote = $('#telemetry-pressure-note');
  if (pressVal) pressVal.textContent = `${pressure} hPa`;
  if (pressNote) {
    const trendWord = Math.abs(pressureDelta) < 0.6 ? 'Steady' : pressureDelta > 0 ? `Rising +${pressureDelta.toFixed(1)}` : `Falling ${pressureDelta.toFixed(1)}`;
    const levelDesc = pressure >= 1018 ? 'High-pressure stability' : pressure >= 1008 ? 'Normal surface pressure' : 'Low-pressure trough';
    pressNote.textContent = `${trendWord} hPa/3h · ${levelDesc}`;
  }

  const uvVal = $('#telemetry-uv-value');
  const uvNote = $('#telemetry-uv-note');
  if (uvVal) uvVal.textContent = `UV ${uv} · ${visKm} km`;
  if (uvNote) {
    uvNote.textContent = uv >= 6 ? 'High UV; sun protection advised' : uv >= 3 ? 'Moderate UV; sunglasses helpful' : 'Low UV index · clear sight';
  }

  const humPct = $('#telemetry-humidity-pct');
  const dewTemp = $('#telemetry-dew-temp');
  const humNote = $('#telemetry-humidity-note');
  if (humPct) humPct.textContent = `${humidity}%`;
  setTemp(dewTemp, dewC);
  if (humNote) {
    const spread = Math.round(c.temperature_2m - dewC);
    humNote.textContent = humidity >= 80
      ? `Dew spread ${spread}°C · Humid air`
      : humidity >= 45
        ? `Dew spread ${spread}°C · Comfortable`
        : `Dew spread ${spread}°C · Dry crisp air`;
  }
}

function updateRadarTelemetry(data, place) {
  const c = data.current;
  window.__mausamTelemetry = {
    latitude: place.latitude,
    longitude: place.longitude,
    tempC: c.temperature_2m,
    apparentC: c.apparent_temperature,
    pressure: c.pressure_msl,
    windSpeed: c.wind_speed_10m,
    windDeg: c.wind_direction_10m,
    windGusts: c.wind_gusts_10m ?? c.wind_speed_10m,
    cloudCover: c.cloud_cover ?? 0,
    humidity: c.relative_humidity_2m ?? 0,
    celsius: state.celsius,
  };

  $$('.weather-radar-location').forEach((label) => {
    label.textContent = `${place.name.toUpperCase()} · ${fmtTemp(c.temperature_2m)}`;
  });

  const title = $('#radar-modal-title');
  if (title) title.textContent = `${place.name} · Atmospheric Map`;

  updateCursorReadout();
  renderAllMapLayers();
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

function mercY(lat) {
  const clamped = Math.max(-85, Math.min(85, lat));
  return Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
}

function mercYToLat(y) {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);
}

function windComponents(speed, degrees) {
  const rad = ((degrees || 0) * Math.PI) / 180;
  return {
    u: -speed * Math.sin(rad),
    v: -speed * Math.cos(rad),
  };
}

function lerpColorStops(t, stops) {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped <= b[0] || i === stops.length - 2) {
      const span = b[0] - a[0] || 1;
      const f = Math.max(0, Math.min(1, (clamped - a[0]) / span));
      return [
        Math.round(a[1] + (b[1] - a[1]) * f),
        Math.round(a[2] + (b[2] - a[2]) * f),
        Math.round(a[3] + (b[3] - a[3]) * f),
        Math.round(a[4] + (b[4] - a[4]) * f),
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3], last[4]];
}

const COLOR_STOPS = {
  thermal: [
    [0.0, 14, 165, 233, 118],
    [0.28, 20, 184, 166, 112],
    [0.55, 234, 179, 8, 118],
    [0.78, 249, 115, 22, 128],
    [1.0, 239, 68, 68, 142],
  ],
  wind: [
    [0.0, 14, 116, 144, 48],
    [0.35, 34, 211, 238, 86],
    [0.68, 250, 204, 21, 112],
    [1.0, 244, 63, 94, 138],
  ],
  clouds: [
    [0.0, 15, 23, 42, 0],
    [0.35, 100, 116, 139, 72],
    [0.75, 148, 163, 184, 118],
    [1.0, 226, 232, 240, 156],
  ],
  pressure: [
    [0.0, 99, 102, 241, 120],
    [0.5, 34, 211, 238, 72],
    [1.0, 245, 158, 11, 122],
  ],
};

function findIndexFractional(arr, val) {
  const maxIdx = arr.length - 1;
  if (val <= arr[0]) return [0, 0, 0];
  if (val >= arr[maxIdx]) return [maxIdx, maxIdx, 0];
  for (let i = 0; i < maxIdx; i++) {
    if (val >= arr[i] && val <= arr[i + 1]) {
      const span = arr[i + 1] - arr[i] || 1;
      return [i, i + 1, (val - arr[i]) / span];
    }
  }
  return [0, 0, 0];
}

function sampleGridAt(lat, lon, hourIdx = layerState.forecastIndex) {
  const g = layerState.grid;
  if (!g || !g.points.length) return null;
  const tIdx = Math.max(0, Math.min(g.times.length - 1, hourIdx));
  const [r0, r1, rf] = findIndexFractional(g.lats, lat);
  const [c0, c1, cf] = findIndexFractional(g.lons, lon);

  const p00 = g.points[r0 * g.cols + c0];
  const p01 = g.points[r0 * g.cols + c1];
  const p10 = g.points[r1 * g.cols + c0];
  const p11 = g.points[r1 * g.cols + c1];

  const bilerp = (field) => {
    const v00 = p00[field][tIdx];
    const v01 = p01[field][tIdx];
    const v10 = p10[field][tIdx];
    const v11 = p11[field][tIdx];
    const top = v00 + (v01 - v00) * cf;
    const bot = v10 + (v11 - v10) * cf;
    return top + (bot - top) * rf;
  };

  const wU = bilerp('windU');
  const wV = bilerp('windV');
  const windSpeed = Math.hypot(wU, wV);
  const windDeg = ((Math.atan2(-wU, -wV) * 180) / Math.PI + 360) % 360;

  return {
    tempC: bilerp('tempC'),
    apparentC: bilerp('apparentC'),
    windSpeed,
    windDeg,
    windU: wU,
    windV: wV,
    windGusts: bilerp('windGusts'),
    pressure: bilerp('pressure'),
    cloudCover: bilerp('cloudCover'),
    humidity: bilerp('humidity'),
  };
}

function getLayerMetricValue(sample, layer) {
  if (!sample) return 0;
  if (layer === 'thermal') return sample.tempC;
  if (layer === 'wind') return sample.windSpeed;
  if (layer === 'clouds') return sample.cloudCover;
  if (layer === 'pressure') return sample.pressure;
  return 0;
}

function computeLayerRange(layer, hourIdx) {
  if (layer === 'clouds') return [0, 100];
  const g = layerState.grid;
  if (!g || !g.points.length) {
    if (layer === 'thermal') return [5, 30];
    if (layer === 'wind') return [0, 35];
    if (layer === 'pressure') return [1006, 1022];
    return [0, 1];
  }

  const tIdx = Math.max(0, Math.min(g.times.length - 1, hourIdx));
  const field = layer === 'thermal' ? 'tempC' : layer === 'wind' ? 'windSpeed' : 'pressure';
  let min = Infinity;
  let max = -Infinity;
  for (const pt of g.points) {
    const val = pt[field][tIdx];
    if (val < min) min = val;
    if (val > max) max = val;
  }

  if (layer === 'wind') {
    return [0, Math.max(25, Math.ceil(max / 5) * 5)];
  }
  if (layer === 'thermal') {
    const pad = Math.max(2, (6 - (max - min)) / 2);
    return [Math.floor(min - pad), Math.ceil(max + pad)];
  }
  if (layer === 'pressure') {
    const pad = Math.max(2, (6 - (max - min)) / 2);
    return [Math.floor(min - pad), Math.ceil(max + pad)];
  }
  return [min, max];
}

function formatLegendBounds(layer, range) {
  if (layer === 'thermal') return [fmtTemp(range[0]), fmtTemp(range[1])];
  if (layer === 'wind') return [`${Math.round(range[0])} km/h`, `${Math.round(range[1])} km/h`];
  if (layer === 'clouds') return ['0% Clear', '100% Cloud'];
  if (layer === 'pressure') return [`${Math.round(range[0])} hPa`, `${Math.round(range[1])} hPa`];
  return ['Light', 'Heavy'];
}

function updateLegend(rangeOverride = null) {
  const layer = layerState.activeLayer;
  const meta = LAYER_META[layer] || LAYER_META.thermal;
  const range = rangeOverride || computeLayerRange(layer, layerState.forecastIndex);
  const [minText, maxText] = formatLegendBounds(layer, range);

  $$('[data-legend-min]').forEach((el) => { el.textContent = minText; });
  $$('[data-legend-max]').forEach((el) => { el.textContent = maxText; });
  $$('[data-legend-bar]').forEach((el) => { el.style.background = meta.gradient; });
}

function formatLayerReadout(lat, lon, sample) {
  const coords = formatCoords(lat, lon);
  if (!sample) return `LENS: ${coords}`;
  const layer = layerState.activeLayer;
  if (layer === 'wind') {
    return `LENS: ${coords} · WIND ${Math.round(sample.windSpeed)} km/h ${dir(sample.windDeg)} · GUSTS ${Math.round(sample.windGusts)} km/h · ${fmtTemp(sample.tempC)}`;
  }
  if (layer === 'clouds') {
    return `LENS: ${coords} · CLOUD ${Math.round(sample.cloudCover)}% · HUMIDITY ${Math.round(sample.humidity)}% · ${fmtTemp(sample.tempC)}`;
  }
  if (layer === 'pressure') {
    return `LENS: ${coords} · ${sample.pressure.toFixed(1)} hPa · WIND ${Math.round(sample.windSpeed)} km/h ${dir(sample.windDeg)} · ${fmtTemp(sample.tempC)}`;
  }
  return `LENS: ${coords} · ${fmtTemp(sample.tempC)} (FEELS ${fmtTemp(sample.apparentC)}) · ${Math.round(sample.windSpeed)} km/h ${dir(sample.windDeg)} · ${Math.round(sample.pressure)} hPa`;
}

function updateCursorReadout() {
  let lat = state.place?.latitude;
  let lon = state.place?.longitude;
  let sample = null;

  if (layerState.hoverLatLng && layerState.grid) {
    lat = layerState.hoverLatLng.lat;
    lon = layerState.hoverLatLng.lng;
    sample = sampleGridAt(lat, lon, layerState.forecastIndex);
  } else if (layerState.grid && Number.isFinite(lat) && Number.isFinite(lon)) {
    sample = sampleGridAt(lat, lon, layerState.forecastIndex);
  } else if (window.__mausamTelemetry) {
    const t = window.__mausamTelemetry;
    sample = {
      tempC: t.tempC,
      apparentC: t.apparentC ?? t.tempC,
      windSpeed: t.windSpeed,
      windDeg: t.windDeg ?? 0,
      windGusts: t.windGusts ?? t.windSpeed,
      pressure: t.pressure,
      cloudCover: t.cloudCover ?? 0,
      humidity: t.humidity ?? 0,
    };
  }

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const text = formatLayerReadout(lat, lon, sample);
  $$('[data-cursor-readout]').forEach((el) => { el.textContent = text; });
}

function ensureCanvasController(mapId, map) {
  let ctrl = layerState.canvases.get(mapId);
  if (ctrl) return ctrl;

  const container = map.getContainer();
  const canvas = document.createElement('canvas');
  canvas.className = 'weather-field-canvas';
  container.appendChild(canvas);

  const fieldCanvas = document.createElement('canvas');
  const trailCanvas = document.createElement('canvas');
  const particles = Array.from({ length: 220 }, () => ({
    x: 0,
    y: 0,
    age: Math.random() * 80,
    maxAge: 55 + Math.random() * 45,
    initialized: false,
  }));

  ctrl = {
    mapId,
    map,
    canvas,
    ctx: canvas.getContext('2d'),
    fieldCanvas,
    fieldCtx: fieldCanvas.getContext('2d'),
    trailCanvas,
    trailCtx: trailCanvas.getContext('2d'),
    particles,
    animId: null,
    cssWidth: 0,
    cssHeight: 0,
    dpr: 1,
    range: [0, 1],
  };
  layerState.canvases.set(mapId, ctrl);
  resizeCanvasController(ctrl);
  return ctrl;
}

function resizeCanvasController(ctrl) {
  const size = ctrl.map.getSize();
  if (!size || size.x <= 0 || size.y <= 0) return false;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (ctrl.cssWidth === size.x && ctrl.cssHeight === size.y && ctrl.dpr === dpr) return false;

  ctrl.cssWidth = size.x;
  ctrl.cssHeight = size.y;
  ctrl.dpr = dpr;

  ctrl.canvas.width = Math.round(size.x * dpr);
  ctrl.canvas.height = Math.round(size.y * dpr);
  ctrl.trailCanvas.width = size.x;
  ctrl.trailCanvas.height = size.y;
  ctrl.trailCtx.clearRect(0, 0, size.x, size.y);
  ctrl.particles.forEach((p) => { p.initialized = false; });
  return true;
}

function renderFieldBuffer(ctrl) {
  const layer = layerState.activeLayer;
  const g = layerState.grid;
  const w = ctrl.cssWidth;
  const h = ctrl.cssHeight;
  if (!g || !w || !h || layer === 'radar') return;

  const fw = Math.max(96, Math.round(w / 4));
  const fh = Math.max(48, Math.round(h / 4));
  if (ctrl.fieldCanvas.width !== fw || ctrl.fieldCanvas.height !== fh) {
    ctrl.fieldCanvas.width = fw;
    ctrl.fieldCanvas.height = fh;
  }

  const bounds = ctrl.map.getBounds();
  const west = bounds.getWest();
  const east = bounds.getEast();
  const mercTop = mercY(bounds.getNorth());
  const mercBot = mercY(bounds.getSouth());

  const range = computeLayerRange(layer, layerState.forecastIndex);
  ctrl.range = range;
  const span = range[1] - range[0] || 1;
  const stops = COLOR_STOPS[layer] || COLOR_STOPS.thermal;

  const img = ctrl.fieldCtx.createImageData(fw, fh);
  const data = img.data;
  const vals = new Float32Array(fw * fh);
  const contourStep = layer === 'pressure' ? 2 : layer === 'thermal' ? 2 : 0;

  for (let py = 0; py < fh; py++) {
    const lat = mercYToLat(mercTop + ((py + 0.5) / fh) * (mercBot - mercTop));
    for (let px = 0; px < fw; px++) {
      const lon = west + ((px + 0.5) / fw) * (east - west);
      const sample = sampleGridAt(lat, lon, layerState.forecastIndex);
      const val = getLayerMetricValue(sample, layer);
      const cellIdx = py * fw + px;
      vals[cellIdx] = val;

      const t = (val - range[0]) / span;
      const [r, gr, b, a] = lerpColorStops(t, stops);
      const offset = cellIdx * 4;

      let isContour = false;
      if (contourStep > 0 && px > 0 && py > 0) {
        const band = Math.floor(val / contourStep);
        if (Math.floor(vals[cellIdx - 1] / contourStep) !== band || Math.floor(vals[cellIdx - fw] / contourStep) !== band) {
          isContour = true;
        }
      }

      if (isContour) {
        data[offset] = 224;
        data[offset + 1] = 247;
        data[offset + 2] = 250;
        data[offset + 3] = Math.min(200, a + 65);
      } else {
        data[offset] = r;
        data[offset + 1] = gr;
        data[offset + 2] = b;
        data[offset + 3] = a;
      }
    }
  }
  ctrl.fieldCtx.putImageData(img, 0, 0);
}

function drawStationLabels(ctrl) {
  const g = layerState.grid;
  const layer = layerState.activeLayer;
  if (!g || layer === 'radar') return;
  const ctx = ctrl.ctx;
  const tIdx = Math.max(0, Math.min(g.times.length - 1, layerState.forecastIndex));

  ctx.save();
  ctx.scale(ctrl.dpr, ctrl.dpr);
  ctx.font = '500 11px "Fira Code", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let highPt = null;
  let lowPt = null;
  if (layer === 'pressure') {
    for (let r = 0; r < g.rows; r++) {
      for (let c = 0; c < g.cols; c++) {
        const pt = g.points[r * g.cols + c];
        const p = pt.pressure[tIdx];
        if (!highPt || p > highPt.val) highPt = { r, c, val: p };
        if (!lowPt || p < lowPt.val) lowPt = { r, c, val: p };
      }
    }
  }

  for (let r = 0; r < g.rows; r += 2) {
    for (let c = 0; c < g.cols; c += 2) {
      const pt = g.points[r * g.cols + c];
      const lat = g.lats[r];
      const lon = g.lons[c];
      const pos = ctrl.map.latLngToContainerPoint([lat, lon]);
      if (pos.x < 36 || pos.x > ctrl.cssWidth - 36 || pos.y < 24 || pos.y > ctrl.cssHeight - 54) continue;

      if (layer === 'wind') {
        const u = pt.windU[tIdx];
        const v = pt.windV[tIdx];
        const spd = Math.hypot(u, v);
        const angle = Math.atan2(-v, u);
        ctx.save();
        ctx.translate(pos.x, pos.y);
        ctx.rotate(angle);
        ctx.strokeStyle = spd >= 25 ? '#facc15' : '#8aebff';
        ctx.fillStyle = spd >= 25 ? '#facc15' : '#8aebff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-10, 0);
        ctx.lineTo(8, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(4, -3.5);
        ctx.lineTo(4, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        const tag = `${Math.round(spd)}`;
        ctx.fillStyle = 'rgba(10, 14, 19, 0.72)';
        ctx.fillRect(pos.x - 13, pos.y + 8, 26, 15);
        ctx.fillStyle = '#e0e2ea';
        ctx.fillText(tag, pos.x, pos.y + 15.5);
      } else {
        const text = layer === 'thermal'
          ? fmtTemp(pt.tempC[tIdx])
          : layer === 'clouds'
            ? `${Math.round(pt.cloudCover[tIdx])}%`
            : `${Math.round(pt.pressure[tIdx])}`;
        const pillW = Math.max(36, text.length * 7 + 12);
        const rx = pos.x - pillW / 2;
        const ry = pos.y - 10;
        const rr = 6;
        ctx.fillStyle = 'rgba(10, 14, 19, 0.76)';
        ctx.strokeStyle = 'rgba(138, 235, 255, 0.28)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(rx, ry, pillW, 20, rr);
        } else {
          ctx.moveTo(rx + rr, ry);
          ctx.arcTo(rx + pillW, ry, rx + pillW, ry + 20, rr);
          ctx.arcTo(rx + pillW, ry + 20, rx, ry + 20, rr);
          ctx.arcTo(rx, ry + 20, rx, ry, rr);
          ctx.arcTo(rx, ry, rx + pillW, ry, rr);
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#e0e2ea';
        ctx.fillText(text, pos.x, pos.y + 0.5);
      }
    }
  }

  if (layer === 'pressure' && highPt && lowPt) {
    [
      { badge: 'H', pt: highPt, color: '#fbbf24' },
      { badge: 'L', pt: lowPt, color: '#818cf8' },
    ].forEach(({ badge, pt, color }) => {
      const pos = ctrl.map.latLngToContainerPoint([g.lats[pt.r], g.lons[pt.c]]);
      if (pos.x < 24 || pos.x > ctrl.cssWidth - 24 || pos.y < 24 || pos.y > ctrl.cssHeight - 54) return;
      ctx.font = '700 13px "Syne", sans-serif';
      ctx.fillStyle = color;
      ctx.fillText(badge, pos.x, pos.y - 18);
    });
  }

  if (state.place) {
    const pin = ctrl.map.latLngToContainerPoint([state.place.latitude, state.place.longitude]);
    if (pin.x >= 0 && pin.x <= ctrl.cssWidth && pin.y >= 0 && pin.y <= ctrl.cssHeight) {
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, 11, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(34, 211, 238, 0.2)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(pin.x, pin.y, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#22d3ee';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
    }
  }

  ctx.restore();
}

function compositeCanvasLayer(ctrl) {
  const ctx = ctrl.ctx;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctrl.canvas.width, ctrl.canvas.height);

  if (layerState.activeLayer !== 'radar' && layerState.grid) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(ctrl.fieldCanvas, 0, 0, ctrl.canvas.width, ctrl.canvas.height);
    if (layerState.activeLayer === 'wind') {
      ctx.drawImage(ctrl.trailCanvas, 0, 0, ctrl.canvas.width, ctrl.canvas.height);
    }
    drawStationLabels(ctrl);
  }
  ctx.restore();
}

function stepWindParticles(ctrl) {
  if (layerState.activeLayer !== 'wind' || !layerState.grid) {
    ctrl.animId = null;
    return;
  }
  const modalHidden = ctrl.mapId === 'modal-radar-viewport-map' && $('#radar-overlay-modal')?.hasAttribute('hidden');
  if (modalHidden) {
    ctrl.animId = null;
    return;
  }

  const w = ctrl.cssWidth;
  const h = ctrl.cssHeight;
  if (w > 0 && h > 0) {
    const tCtx = ctrl.trailCtx;
    tCtx.save();
    tCtx.globalCompositeOperation = 'destination-out';
    tCtx.fillStyle = 'rgba(0, 0, 0, 0.08)';
    tCtx.fillRect(0, 0, w, h);
    tCtx.restore();

    const bounds = ctrl.map.getBounds();
    const west = bounds.getWest();
    const east = bounds.getEast();
    const mercTop = mercY(bounds.getNorth());
    const mercBot = mercY(bounds.getSouth());
    const mercSpan = mercBot - mercTop || 1;
    const lonSpan = east - west || 1;

    tCtx.lineWidth = 1.65;
    tCtx.lineCap = 'round';

    for (const p of ctrl.particles) {
      if (!p.initialized || p.age >= p.maxAge || p.x < 0 || p.x > w || p.y < 0 || p.y > h) {
        p.x = Math.random() * w;
        p.y = Math.random() * h;
        p.age = 0;
        p.maxAge = 55 + Math.random() * 45;
        p.initialized = true;
        continue;
      }

      const lat = mercYToLat(mercTop + (p.y / h) * mercSpan);
      const lon = west + (p.x / w) * lonSpan;
      const sample = sampleGridAt(lat, lon, layerState.forecastIndex);
      if (!sample) continue;

      const prevX = p.x;
      const prevY = p.y;
      const spd = sample.windSpeed;
      const stepPx = Math.max(0.38, Math.min(3.8, spd * 0.1));
      const invSpd = spd > 0.05 ? stepPx / spd : 0;
      p.x += sample.windU * invSpd;
      p.y -= sample.windV * invSpd;
      p.age += 1;
      tCtx.strokeStyle = spd >= 28 ? 'rgba(244, 63, 94, 0.92)'
        : spd >= 18 ? 'rgba(250, 204, 21, 0.9)'
        : spd >= 8 ? 'rgba(138, 235, 255, 0.88)'
        : 'rgba(138, 235, 255, 0.52)';
      tCtx.beginPath();
      tCtx.moveTo(prevX, prevY);
      tCtx.lineTo(p.x, p.y);
      tCtx.stroke();
    }

    compositeCanvasLayer(ctrl);
  }

  ctrl.animId = window.requestAnimationFrame(() => stepWindParticles(ctrl));
}

function renderCanvasLayer(mapId, clearTrails = false) {
  const ctrl = layerState.canvases.get(mapId);
  if (!ctrl) return;
  resizeCanvasController(ctrl);
  if (clearTrails) {
    ctrl.trailCtx.clearRect(0, 0, ctrl.cssWidth, ctrl.cssHeight);
    ctrl.particles.forEach((p) => { p.initialized = false; });
  }
  renderFieldBuffer(ctrl);
  compositeCanvasLayer(ctrl);

  if (layerState.activeLayer === 'wind' && layerState.grid) {
    if (!ctrl.animId) {
      ctrl.animId = window.requestAnimationFrame(() => stepWindParticles(ctrl));
    }
  } else if (ctrl.animId) {
    window.cancelAnimationFrame(ctrl.animId);
    ctrl.animId = null;
  }
}

function renderAllMapLayers(clearTrails = false) {
  for (const mapId of radarState.maps.keys()) {
    const map = radarState.maps.get(mapId);
    ensureCanvasController(mapId, map);
    renderCanvasLayer(mapId, clearTrails);
  }
  updateLegend();
}

function scheduleGridRefreshForMap(map) {
  const g = layerState.grid;
  const bounds = map.getBounds();
  const center = map.getCenter();
  const latSpan = Math.max(1.0, (bounds.getNorth() - bounds.getSouth()) * 0.65);
  const lonSpan = Math.max(1.2, (bounds.getEast() - bounds.getWest()) * 0.65);

  const needsRefresh = !g
    || bounds.getSouth() < g.minLat - 0.6
    || bounds.getNorth() > g.maxLat + 0.6
    || bounds.getWest() < g.minLon - 0.8
    || bounds.getEast() > g.maxLon + 0.8
    || latSpan < (g.maxLat - g.minLat) * 0.25
    || latSpan > (g.maxLat - g.minLat) * 1.45;

  if (!needsRefresh) return;
  window.clearTimeout(layerState.gridDebounce);
  layerState.gridDebounce = window.setTimeout(() => {
    loadRegionalGrid(center.lat, center.lng, latSpan, lonSpan);
  }, 450);
}

async function loadRegionalGrid(centerLat, centerLon, latSpan = 2.8, lonSpan = 4.2) {
  const seq = ++layerState.gridRequestSeq;
  layerState.gridAbort?.abort();
  layerState.gridAbort = new AbortController();

  const rows = 5;
  const cols = 5;
  const halfLat = Math.min(18, Math.max(0.8, latSpan));
  const halfLon = Math.min(28, Math.max(1.0, lonSpan));
  const lats = [];
  const lons = [];
  const reqLats = [];
  const reqLons = [];

  for (let r = 0; r < rows; r++) {
    const lat = Math.max(-82, Math.min(82, centerLat - halfLat + (r / (rows - 1)) * halfLat * 2));
    lats.push(Number(lat.toFixed(3)));
  }
  for (let c = 0; c < cols; c++) {
    const lon = Math.max(-179, Math.min(179, centerLon - halfLon + (c / (cols - 1)) * halfLon * 2));
    lons.push(Number(lon.toFixed(3)));
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      reqLats.push(lats[r]);
      reqLons.push(lons[c]);
    }
  }

  try {
    const params = new URLSearchParams({
      latitude: reqLats.join(','),
      longitude: reqLons.join(','),
      hourly: 'temperature_2m,apparent_temperature,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,cloud_cover,relative_humidity_2m',
      forecast_days: '2',
      timezone: 'GMT',
    });
    const raw = await fetchJsonWithTimeout(
      `https://api.open-meteo.com/v1/forecast?${params}`,
      10000,
      layerState.gridAbort.signal,
    );
    if (seq !== layerState.gridRequestSeq) return;

    const list = Array.isArray(raw) ? raw : [raw];
    if (list.length < rows * cols) return;

    const times = list[0]?.hourly?.time || [];
    const nowUtcHour = new Date().toISOString().slice(0, 13);
    let nowIndex = times.findIndex((t) => t.startsWith(nowUtcHour));
    if (nowIndex < 0) nowIndex = 0;

    const points = list.map((item) => {
      const h = item.hourly || {};
      const speed = h.wind_speed_10m || [];
      const deg = h.wind_direction_10m || [];
      const windU = [];
      const windV = [];
      for (let i = 0; i < speed.length; i++) {
        const vec = windComponents(Number(speed[i] ?? 0), Number(deg[i] ?? 0));
        windU.push(vec.u);
        windV.push(vec.v);
      }
      return {
        tempC: (h.temperature_2m || []).map(Number),
        apparentC: (h.apparent_temperature || []).map(Number),
        windSpeed: speed.map(Number),
        windDeg: deg.map(Number),
        windU,
        windV,
        windGusts: (h.wind_gusts_10m || speed).map(Number),
        pressure: (h.pressure_msl || []).map(Number),
        cloudCover: (h.cloud_cover || []).map(Number),
        humidity: (h.relative_humidity_2m || []).map(Number),
      };
    });

    const preserveOffset = layerState.grid ? layerState.forecastIndex - layerState.nowIndex : 0;
    layerState.nowIndex = nowIndex;
    layerState.forecastIndex = Math.max(0, Math.min(times.length - 1, nowIndex + preserveOffset));
    layerState.grid = {
      lats,
      lons,
      rows,
      cols,
      times,
      points,
      minLat: lats[0],
      maxLat: lats[rows - 1],
      minLon: lons[0],
      maxLon: lons[cols - 1],
    };

    renderAllMapLayers(true);
    syncTimelineControls();
    updateCursorReadout();
  } catch (error) {
    if (error?.name === 'AbortError') return;
  }
}

function ensureRadarMap(mapId, place) {
  if (!window.L) return null;
  let map = radarState.maps.get(mapId);
  if (!map) {
    const element = document.getElementById(mapId);
    if (!element) return null;
    map = L.map(element, {
      center: [place.latitude, place.longitude],
      zoom: 7,
      minZoom: 3,
      maxZoom: 11,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    let tileErrors = 0;
    let esriLoaded = false;
    const baseLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 14,
      attribution: 'Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ',
    }).addTo(map);
    const refLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 14,
      opacity: 0.9,
    }).addTo(map);
    baseLayer.on('tileload', () => { esriLoaded = true; });
    baseLayer.on('tileerror', () => {
      tileErrors += 1;
      if (!esriLoaded && tileErrors > 3) {
        baseLayer.setUrl('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png');
        refLayer.setOpacity(0);
      }
    });

    map.attributionControl.addAttribution('<a href="https://www.rainviewer.com/">RainViewer</a>');
    const marker = L.circleMarker([place.latitude, place.longitude], {
      radius: 6,
      color: '#8aebff',
      weight: 2,
      fillColor: '#22d3ee',
      fillOpacity: 0.9,
      interactive: false,
    }).addTo(map);

    radarState.maps.set(mapId, map);
    radarState.markers.set(mapId, marker);
    ensureCanvasController(mapId, map);

    map.on('move zoom', () => renderCanvasLayer(mapId, true));
    map.on('moveend zoomend', () => scheduleGridRefreshForMap(map));
    map.on('mousemove', (e) => {
      layerState.hoverLatLng = e.latlng;
      updateCursorReadout();
    });
    map.on('mouseout', () => {
      layerState.hoverLatLng = null;
      updateCursorReadout();
    });
  } else {
    map.setView([place.latitude, place.longitude], map.getZoom(), { animate: false });
    const marker = radarState.markers.get(mapId);
    if (marker) marker.setLatLng([place.latitude, place.longitude]);
  }
  return map;
}

function syncRadarVisibility() {
  const showRadar = layerState.activeLayer === 'radar';
  for (const layer of radarState.layers.values()) {
    layer.setOpacity(showRadar ? 0.82 : 0);
  }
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
        maxZoom: 11,
        maxNativeZoom: 7,
        opacity: layerState.activeLayer === 'radar' ? 0.82 : 0,
        attribution: '',
      }).addTo(map);
      radarState.layers.set(mapId, layer);
    } else {
      layer.setUrl(url);
      layer.setOpacity(layerState.activeLayer === 'radar' ? 0.82 : 0);
    }
  }
  syncTimelineControls();
}

function syncTimelineControls() {
  const isRadar = layerState.activeLayer === 'radar';
  const maxIdx = isRadar
    ? Math.max(0, radarState.frames.length - 1)
    : Math.max(0, (layerState.grid?.times.length || 1) - 1);
  const currentIdx = isRadar ? radarState.index : layerState.forecastIndex;

  $$('[data-layer-slider]').forEach((slider) => {
    slider.max = String(maxIdx);
    slider.value = String(Math.min(maxIdx, Math.max(0, currentIdx)));
  });

  $$('[data-layer-play]').forEach((btn) => {
    btn.textContent = layerState.playing ? 'Pause' : 'Play';
    btn.classList.toggle('is-playing', layerState.playing);
  });

  $$('[data-layer-now]').forEach((btn) => {
    btn.textContent = isRadar ? 'Latest' : 'Now';
  });

  let labelText = 'Loading live layers…';
  let iso = '';
  if (isRadar) {
    const frame = radarState.frames[radarState.index];
    if (frame) {
      const mins = Math.max(0, Math.round((Date.now() / 1000 - frame.time) / 60));
      labelText = `${new Date(frame.time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${mins} min ago`;
      iso = new Date(frame.time * 1000).toISOString();
    } else {
      labelText = 'Loading radar frames…';
    }
  } else if (layerState.grid?.times.length) {
    const stamp = layerState.grid.times[layerState.forecastIndex] || layerState.grid.times[0];
    const dt = new Date(`${stamp}Z`);
    const tz = state.weather?.timezone;
    const tzOpt = tz ? { timeZone: tz } : {};
    const dayStr = dt.toLocaleDateString(undefined, { weekday: 'short', ...tzOpt });
    const timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false, ...tzOpt });
    const offset = layerState.forecastIndex - layerState.nowIndex;
    const rel = offset === 0 ? 'Now' : offset > 0 ? `+${offset}h` : `${offset}h`;
    labelText = `${dayStr} ${timeStr} · ${rel}`;
    iso = `${stamp}Z`;
  }

  $$('[data-layer-time]').forEach((el) => {
    el.textContent = labelText;
    if (iso) el.dateTime = iso;
  });
}

function setForecastStep(index) {
  const max = Math.max(0, (layerState.grid?.times.length || 1) - 1);
  layerState.forecastIndex = Math.max(0, Math.min(max, index));
  renderAllMapLayers(false);
  syncTimelineControls();
  updateCursorReadout();
}

function setLayerPlayback(playing) {
  layerState.playing = playing;
  window.clearInterval(layerState.timer);
  layerState.timer = null;

  if (playing) {
    const isRadar = layerState.activeLayer === 'radar';
    const max = isRadar ? radarState.frames.length - 1 : (layerState.grid?.times.length || 1) - 1;
    if (max < 1) {
      layerState.playing = false;
    } else {
      layerState.timer = window.setInterval(() => {
        if (layerState.activeLayer === 'radar') {
          if (radarState.index >= radarState.frames.length - 1) {
            setLayerPlayback(false);
            return;
          }
          displayRadarFrame(radarState.index + 1);
        } else {
          const maxHr = (layerState.grid?.times.length || 1) - 1;
          if (layerState.forecastIndex >= maxHr) {
            setLayerPlayback(false);
            return;
          }
          setForecastStep(layerState.forecastIndex + 1);
        }
      }, isRadar ? 650 : 500);
    }
  }
  syncTimelineControls();
}

function setActiveMapLayer(layer) {
  if (!LAYER_META[layer]) return;
  setLayerPlayback(false);
  layerState.activeLayer = layer;

  $$('[data-map-layer]').forEach((btn) => {
    const active = btn.dataset.mapLayer === layer;
    btn.classList.toggle('bg-dark-primary', active);
    btn.classList.toggle('text-dark-on-primary', active);
    btn.classList.toggle('text-dark-on-surface-variant', !active);
  });

  const sub = $('#map-layer-subtitle');
  if (sub) sub.textContent = LAYER_META[layer].subtitle;

  syncRadarVisibility();
  renderAllMapLayers(true);
  syncTimelineControls();
  updateCursorReadout();
}

async function loadRainViewer(place, force = false) {
  if (!window.L) {
    $$('[data-layer-time]').forEach((el) => { el.textContent = 'Map library unavailable'; });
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
    if (layerState.activeLayer === 'radar') {
      $$('[data-layer-time]').forEach((el) => { el.textContent = `Radar unavailable · ${error.message}`; });
    }
  }
}

function setupRainViewerControls() {
  $$('[data-map-layer]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveMapLayer(btn.dataset.mapLayer));
  });

  $$('[data-layer-slider]').forEach((slider) => {
    slider.addEventListener('input', (event) => {
      setLayerPlayback(false);
      const val = Number(event.currentTarget.value);
      if (layerState.activeLayer === 'radar') {
        displayRadarFrame(val);
      } else {
        setForecastStep(val);
      }
    });
  });

  $$('[data-layer-back]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLayerPlayback(false);
      if (layerState.activeLayer === 'radar') {
        displayRadarFrame(radarState.index - 1);
      } else {
        setForecastStep(layerState.forecastIndex - 1);
      }
    });
  });

  $$('[data-layer-forward]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLayerPlayback(false);
      if (layerState.activeLayer === 'radar') {
        displayRadarFrame(radarState.index + 1);
      } else {
        setForecastStep(layerState.forecastIndex + 1);
      }
    });
  });

  $$('[data-layer-play]').forEach((btn) => {
    btn.addEventListener('click', () => setLayerPlayback(!layerState.playing));
  });

  $$('[data-layer-now]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setLayerPlayback(false);
      if (layerState.activeLayer === 'radar') {
        displayRadarFrame(radarState.frames.length - 1);
      } else {
        setForecastStep(layerState.nowIndex);
      }
    });
  });

  $('#open-radar-overlay')?.addEventListener('click', () => {
    if (!state.place) return;
    window.setTimeout(() => {
      const map = ensureRadarMap('modal-radar-viewport-map', state.place);
      map?.invalidateSize();
      displayRadarFrame(radarState.index);
      renderAllMapLayers(true);
      syncTimelineControls();
    }, 120);
  });

  $('#close-radar-overlay')?.addEventListener('click', () => {
    const modalCtrl = layerState.canvases.get('modal-radar-viewport-map');
    if (modalCtrl?.animId) {
      window.cancelAnimationFrame(modalCtrl.animId);
      modalCtrl.animId = null;
    }
  });

  window.setInterval(() => {
    if (state.place) loadRainViewer(state.place, true);
  }, 5 * 60 * 1000);

  setActiveMapLayer('thermal');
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
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,dew_point_2m,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
      hourly: 'temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,uv_index,visibility,weather_code',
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

    const inlineMap = ensureRadarMap('inline-radar-viewport-map', place);
    const modalDialog = $('#radar-overlay-modal');
    if (modalDialog && !modalDialog.hasAttribute('hidden')) {
      ensureRadarMap('modal-radar-viewport-map', place);
    }

    if (inlineMap) {
      const b = inlineMap.getBounds();
      const latSpan = Math.max(1.2, (b.getNorth() - b.getSouth()) * 0.65);
      const lonSpan = Math.max(1.6, (b.getEast() - b.getWest()) * 0.65);
      loadRegionalGrid(place.latitude, place.longitude, latSpan, lonSpan);
    } else {
      loadRegionalGrid(place.latitude, place.longitude);
    }
    loadRainViewer(place);

    try {
      if (place.pinned) {
        localStorage.setItem('mausam-place', JSON.stringify(place));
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
  const endpoints = [];
  if (!IS_STATIC_PAGES) {
    endpoints.push(`api/reverse-geocode?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`);
  }
  endpoints.push(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`);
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
  if (!IS_LOOPBACK_HOST) return null;
  try {
    const d = await fetchJsonWithTimeout('api/device-location', 10500);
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

  const candidates = [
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
  ];
  if (!IS_STATIC_PAGES) {
    candidates.unshift(queryProvider(async () => {
      const d = await fetchJsonWithTimeout('api/ip-location', 5500);
      return { name: d.name, latitude: Number(d.latitude), longitude: Number(d.longitude) };
    }));
  }

  try {
    return await Promise.any(candidates);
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
    const raw = localStorage.getItem('mausam-place') || localStorage.getItem('aether-place') || 'null';
    const saved = JSON.parse(raw);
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
      localStorage.removeItem('mausam-place');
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

function setupDemoQr() {
  const modal = $('#qr-demo-modal');
  const openBtn = $('#open-qr-demo');
  const closeBtn = $('#close-qr-demo');
  const canvas = $('#qr-demo-canvas');
  const urlInput = $('#qr-demo-url');
  const hint = $('#qr-demo-hint');
  const copyBtn = $('#copy-qr-url');
  const downloadBtn = $('#download-qr-png');
  const presetBtns = $$('[data-qr-preset]');
  if (!modal || !openBtn || !canvas || !urlInput) return;

  const presets = {
    lan: window.location.href,
    pages: GITHUB_PAGES_URL,
    current: window.location.href,
  };

  const setPresetChip = (activeKey) => {
    presetBtns.forEach((btn) => {
      const active = btn.dataset.qrPreset === activeKey;
      btn.classList.toggle('bg-dark-primary', active);
      btn.classList.toggle('text-dark-on-primary', active);
      btn.classList.toggle('bg-dark-surface-container', !active);
      btn.classList.toggle('text-dark-on-surface', !active);
      btn.classList.toggle('border', !active);
      btn.classList.toggle('border-dark-outline-variant', !active);
    });
  };

  const drawQr = (url) => {
    const clean = (url || '').trim();
    if (!clean) return;
    try {
      renderQrToCanvas(canvas, clean, { size: 240, quiet: 4 });
      if (hint) {
        if (/^http:\/\/(localhost|127\.0\.0\.1)/i.test(clean)) {
          hint.textContent = 'Note: localhost only opens on this computer. Switch to Same Wi-Fi Demo or GitHub Pages for phones.';
        } else if (clean.startsWith('http://')) {
          hint.textContent = 'Scan from any phone connected to the same Wi-Fi network.';
        } else {
          hint.textContent = 'Scan from any phone or device to open the live demo.';
        }
      }
    } catch (err) {
      if (hint) hint.textContent = err.message;
    }
  };

  const loadDemoInfo = async () => {
    let hasLan = false;
    if (!IS_STATIC_PAGES) {
      try {
        const info = await fetchJsonWithTimeout('api/demo-info', 2500);
        if (info?.publicUrl) presets.current = info.publicUrl;
        if (info?.networkUrl) {
          presets.lan = info.networkUrl;
          hasLan = true;
        }
        if (info?.githubPagesUrl) presets.pages = info.githubPagesUrl;
      } catch {
        // Keep current origin as default.
      }
    }
    const lanBtn = presetBtns.find((btn) => btn.dataset.qrPreset === 'lan');
    if (lanBtn) lanBtn.hidden = !hasLan;

    const defaultPreset = hasLan ? 'lan' : 'current';
    setPresetChip(defaultPreset);
    urlInput.value = presets[defaultPreset];
    drawQr(urlInput.value);
  };

  openBtn.addEventListener('click', () => {
    modal.removeAttribute('hidden');
    loadDemoInfo();
  });

  closeBtn?.addEventListener('click', () => modal.setAttribute('hidden', ''));
  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.setAttribute('hidden', '');
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.qrPreset;
      setPresetChip(key);
      urlInput.value = presets[key] || window.location.href;
      drawQr(urlInput.value);
    });
  });

  urlInput.addEventListener('input', () => {
    setPresetChip(null);
    drawQr(urlInput.value);
  });

  copyBtn?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(urlInput.value.trim());
      const label = copyBtn.querySelector('span:last-child');
      if (label) {
        label.textContent = 'Copied!';
        window.setTimeout(() => { label.textContent = 'Copy URL'; }, 1600);
      }
    } catch {
      urlInput.select();
    }
  });

  downloadBtn?.addEventListener('click', () => {
    const link = document.createElement('a');
    link.download = 'mausam-live-demo-qr.png';
    link.href = canvas.toDataURL('image/png');
    link.click();
  });
}

setupLocation();
setupUnits();
setupAssistant();
setupRainViewerControls();
setupDemoQr();
detectAndLoadInitialPlace();
