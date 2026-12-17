import { sendJson } from '../lib/geo.mjs';

export default function handler(_req, res) {
  sendJson(res, 200, { available: false });
}
