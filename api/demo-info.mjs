import { sendJson } from '../lib/geo.mjs';

export default function handler(req, res) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const publicUrl = host ? `${proto}://${host}` : null;

  sendJson(res, 200, {
    publicUrl,
    localUrl: publicUrl,
    networkUrl: null,
    networkUrls: [],
    githubPagesUrl: 'https://hanamdeo.github.io/Mausam/',
  });
}
