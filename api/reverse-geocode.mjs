import { lookupReverseGeocode, sendJson } from '../lib/geo.mjs';

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const lat = Number(url.searchParams.get('lat'));
  const lon = Number(url.searchParams.get('lon'));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    sendJson(res, 400, { error: 'Invalid coordinates' });
    return;
  }
  try {
    sendJson(res, 200, await lookupReverseGeocode(lat, lon));
  } catch (error) {
    sendJson(res, 502, { error: error?.message || 'Reverse geocode failed' });
  }
}
