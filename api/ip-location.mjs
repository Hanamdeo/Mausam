import { lookupIpLocation, sendJson } from '../lib/geo.mjs';

export default async function handler(req, res) {
  try {
    const place = await lookupIpLocation(req.headers);
    sendJson(res, 200, place);
  } catch (error) {
    sendJson(res, 502, { error: error?.message || 'Could not resolve IP location' });
  }
}
