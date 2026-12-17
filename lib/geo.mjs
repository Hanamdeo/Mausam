import { setDefaultResultOrder } from 'node:dns';

try {
  setDefaultResultOrder('ipv4first');
} catch {
  // Ignore if unsupported in the current runtime.
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const ipCache = new Map();

export function dedupName(parts) {
  return parts.filter((v, i, arr) => v && arr.indexOf(v) === i).join(', ');
}

export function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

export async function fetchJson(url, timeoutMs = 7000, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Upstream returned ${response.status}`);
  return response.json();
}

export async function lookupReverseGeocode(lat, lon) {
  try {
    const data = await fetchJson(
      `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`,
    );
    const name = dedupName([data.city || data.locality, data.principalSubdivision, data.countryName]);
    if (name) return { name };
  } catch {
    // Fall back to Nominatim below.
  }

  try {
    const data = await fetchJson(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lon}&accept-language=en`,
      7000,
      { 'User-Agent': 'MausamWeatherDashboard/1.0' },
    );
    const a = data.address || {};
    const city = a.city || a.town || a.village || a.suburb || a.state_district;
    const name = dedupName([city, a.state, a.country]);
    if (name) return { name };
  } catch {
    // Fall back to generic label.
  }
  return { name: 'Current location' };
}

function decodeHeaderVal(value) {
  if (!value || typeof value !== 'string') return '';
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return value.trim();
  }
}

export function getVercelHeaderLocation(headers = {}) {
  const city = decodeHeaderVal(headers['x-vercel-ip-city']);
  const regionCode = decodeHeaderVal(headers['x-vercel-ip-country-region']);
  const countryCode = decodeHeaderVal(headers['x-vercel-ip-country']);
  const latitude = Number(headers['x-vercel-ip-latitude']);
  const longitude = Number(headers['x-vercel-ip-longitude']);

  if (!city || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  let countryName = countryCode;
  if (countryCode && countryCode.length === 2) {
    try {
      countryName = regionNames.of(countryCode) || countryCode;
    } catch {
      countryName = countryCode;
    }
  }
  const name = dedupName([city, regionCode, countryName]);
  return name ? { name, latitude, longitude } : null;
}

export function extractClientIp(headers = {}) {
  const raw = headers['x-forwarded-for'] || headers['x-real-ip'] || '';
  const first = String(raw).split(',')[0].trim();
  if (!first || first === '::1' || first === '127.0.0.1' || first.startsWith('::ffff:127.')) return '';
  return first;
}

async function queryGeoJs(clientIp = '') {
  const url = clientIp
    ? `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(clientIp)}.json`
    : 'https://get.geojs.io/v1/ip/geo.json';
  const d = await fetchJson(url);
  const place = { name: dedupName([d.city, d.region, d.country]), latitude: Number(d.latitude), longitude: Number(d.longitude) };
  if (!place.name || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Invalid GeoJS payload');
  return place;
}

async function queryIpWhoIs(clientIp = '') {
  const url = clientIp ? `https://ipwho.is/${encodeURIComponent(clientIp)}` : 'https://ipwho.is/';
  const d = await fetchJson(url);
  if (d.success === false) throw new Error(d.message || 'IP lookup failed');
  const place = { name: dedupName([d.city, d.region, d.country]), latitude: Number(d.latitude), longitude: Number(d.longitude) };
  if (!place.name || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Invalid ipwho.is payload');
  return place;
}

async function queryIpInfo(clientIp = '') {
  const url = clientIp ? `https://ipinfo.io/${encodeURIComponent(clientIp)}/json` : 'https://ipinfo.io/json';
  const d = await fetchJson(url);
  const [latStr, lonStr] = String(d.loc || '').split(',');
  let countryName = d.country || '';
  if (countryName.length === 2) {
    try {
      countryName = regionNames.of(countryName) || countryName;
    } catch {
      // Keep ISO code.
    }
  }
  const place = {
    name: dedupName([d.city, d.region, countryName]),
    latitude: Number(latStr),
    longitude: Number(lonStr),
  };
  if (!place.name || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Invalid ipinfo payload');
  return place;
}

export async function lookupIpLocation(headers = {}) {
  const vercelGeo = getVercelHeaderLocation(headers);
  if (vercelGeo) return vercelGeo;

  const clientIp = extractClientIp(headers);
  const cacheKey = clientIp || '_self';
  const cached = ipCache.get(cacheKey);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return cached.place;
  }

  const place = await Promise.any([
    queryGeoJs(clientIp),
    queryIpWhoIs(clientIp),
    queryIpInfo(clientIp),
  ]);
  ipCache.set(cacheKey, { place, at: Date.now() });
  return place;
}
