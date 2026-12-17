import { execFile } from 'node:child_process';
import { setDefaultResultOrder } from 'node:dns';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

setDefaultResultOrder('ipv4first');

const execFileAsync = promisify(execFile);
const root = resolve(fileURLToPath(new URL('.', import.meta.url)));
const port = Number(process.env.PORT || 4173);
const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

const WIN_GEOLOCATOR_PS = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Devices.Geolocation.Geolocator, Windows.Devices.Geolocation, ContentType=WindowsRuntime]
$g = New-Object Windows.Devices.Geolocation.Geolocator
$g.DesiredAccuracy = 'High'
$op = $g.GetGeopositionAsync()
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0].MakeGenericMethod([Windows.Devices.Geolocation.Geolocator].Assembly.GetType('Windows.Devices.Geolocation.Geoposition'))
$pos = $asTask.Invoke($null, @($op)).GetAwaiter().GetResult()
[PSCustomObject]@{
  latitude = $pos.Coordinate.Point.Position.Latitude
  longitude = $pos.Coordinate.Point.Position.Longitude
  accuracy = $pos.Coordinate.Accuracy
  source = [string]$pos.Coordinate.PositionSource
} | ConvertTo-Json -Compress
`;
const WIN_GEOLOCATOR_ENCODED = Buffer.from(WIN_GEOLOCATOR_PS, 'utf16le').toString('base64');

let ipCache = null;
let deviceCache = null;
let deviceInflight = null;

function dedupName(parts) {
  return parts.filter((v, i, arr) => v && arr.indexOf(v) === i).join(', ');
}

function isLoopbackAddress(remoteAddress = '') {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
}

function getNetworkAddresses() {
  const nets = networkInterfaces();
  const preferred = [];
  const fallback = [];
  for (const [name, addrs] of Object.entries(nets)) {
    const isVirtual = /vEthernet|WSL|Hyper-V|Docker|VirtualBox|VMware|Loopback/i.test(name);
    for (const addr of addrs || []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      if (addr.address.startsWith('169.254.')) continue;
      (isVirtual ? fallback : preferred).push({ name, address: addr.address });
    }
  }
  return preferred.length ? preferred : fallback;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

async function fetchJson(url, timeoutMs = 7000, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`Upstream returned ${response.status}`);
  return response.json();
}

async function lookupReverseGeocode(lat, lon) {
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
      { 'User-Agent': 'AetherWeatherDashboard/1.0' },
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

async function queryGeoJs() {
  const d = await fetchJson('https://get.geojs.io/v1/ip/geo.json');
  const place = { name: dedupName([d.city, d.region, d.country]), latitude: Number(d.latitude), longitude: Number(d.longitude) };
  if (!place.name || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Invalid GeoJS payload');
  return place;
}

async function queryIpWhoIs() {
  const d = await fetchJson('https://ipwho.is/');
  if (d.success === false) throw new Error(d.message || 'IP lookup failed');
  const place = { name: dedupName([d.city, d.region, d.country]), latitude: Number(d.latitude), longitude: Number(d.longitude) };
  if (!place.name || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Invalid ipwho.is payload');
  return place;
}

async function queryIpInfo() {
  const d = await fetchJson('https://ipinfo.io/json');
  const [latStr, lonStr] = String(d.loc || '').split(',');
  const countryName = d.country ? (regionNames.of(d.country) || d.country) : '';
  const place = {
    name: dedupName([d.city, d.region, countryName]),
    latitude: Number(latStr),
    longitude: Number(lonStr),
  };
  if (!place.name || !Number.isFinite(place.latitude) || !Number.isFinite(place.longitude)) throw new Error('Invalid ipinfo payload');
  return place;
}

async function lookupIpLocation() {
  if (ipCache && Date.now() - ipCache.at < 10 * 60 * 1000) {
    return ipCache.place;
  }
  const place = await Promise.any([queryGeoJs(), queryIpWhoIs(), queryIpInfo()]);
  ipCache = { place, at: Date.now() };
  return place;
}

async function queryWindowsLocation() {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', WIN_GEOLOCATOR_ENCODED],
    { timeout: 10000, windowsHide: true },
  );
  const pos = JSON.parse(stdout.trim());
  const latitude = Number(pos.latitude);
  const longitude = Number(pos.longitude);
  const accuracy = Number(pos.accuracy);
  const source = String(pos.source || '');

  // Ignore Windows' coarse IP fallback so only genuine Wi-Fi/GPS/cellular fixes are returned.
  if (
    source === 'IPAddress' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(accuracy) ||
    accuracy > 5000
  ) {
    return { available: false };
  }

  const { name } = await lookupReverseGeocode(latitude, longitude);
  return { available: true, name, latitude, longitude, accuracy, source };
}

async function lookupDeviceLocation() {
  if (process.platform !== 'win32') return { available: false };
  if (deviceCache && Date.now() - deviceCache.at < 5 * 60 * 1000) {
    return deviceCache.result;
  }
  if (!deviceInflight) {
    deviceInflight = queryWindowsLocation()
      .then((result) => {
        if (result.available) deviceCache = { result, at: Date.now() };
        return result;
      })
      .catch(() => ({ available: false }))
      .finally(() => {
        deviceInflight = null;
      });
  }
  return deviceInflight;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/api/demo-info') {
      const address = server.address();
      const activePort = address && typeof address === 'object' ? address.port : port;
      const lanIps = getNetworkAddresses();
      const networkUrls = lanIps.map((item) => `http://${item.address}:${activePort}`);
      sendJson(res, 200, {
        port: activePort,
        localUrl: `http://localhost:${activePort}`,
        networkUrl: networkUrls[0] || null,
        networkUrls,
        githubPagesUrl: 'https://hanamdeo.github.io/Mausam/',
      });
      return;
    }

    if (pathname === '/api/device-location') {
      if (!isLoopbackAddress(req.socket.remoteAddress)) {
        sendJson(res, 200, { available: false });
        return;
      }
      sendJson(res, 200, await lookupDeviceLocation());
      return;
    }

    if (pathname === '/api/ip-location') {
      try {
        sendJson(res, 200, await lookupIpLocation());
      } catch (error) {
        sendJson(res, 502, { error: error.message });
      }
      return;
    }

    if (pathname === '/api/reverse-geocode') {
      const lat = Number(url.searchParams.get('lat'));
      const lon = Number(url.searchParams.get('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        sendJson(res, 400, { error: 'Invalid coordinates' });
        return;
      }
      try {
        sendJson(res, 200, await lookupReverseGeocode(lat, lon));
      } catch (error) {
        sendJson(res, 502, { error: error.message });
      }
      return;
    }

    let file = resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
    if (file !== root && !file.startsWith(root + sep)) throw new Error('Invalid path');
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) {
      if (extname(pathname) || pathname.startsWith('/api/')) {
        res.writeHead(404).end('Not found');
        return;
      }
      file = resolve(root, 'index.html');
    }
    const body = await readFile(file);
    const ext = extname(file);
    if (pathname === '/' && process.platform === 'win32' && isLoopbackAddress(req.socket.remoteAddress)) {
      void lookupDeviceLocation();
    }
    const cacheControl = ['.html', '.js', '.css', '.json'].includes(ext) ? 'no-store' : 'no-cache';
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': cacheControl });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
});

server.once('listening', () => {
  const address = server.address();
  console.log(`Aether is running at http://localhost:${address.port}`);
  const lan = getNetworkAddresses()[0];
  if (lan) {
    console.log(`Live demo (same Wi-Fi): http://${lan.address}:${address.port}`);
  }
});

function listenOnAvailablePort(candidate, attempts = 0) {
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' && attempts < 20) {
      console.warn(`Port ${candidate} is busy; trying ${candidate + 1}.`);
      listenOnAvailablePort(candidate + 1, attempts + 1);
      return;
    }
    console.error(`Could not start Aether's local server: ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(candidate);
}

listenOnAvailablePort(port);
