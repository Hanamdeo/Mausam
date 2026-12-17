import { copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = resolve(root, 'dist');

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

for (const file of ['index.html', 'app.js', 'qr.js']) {
  copyFileSync(resolve(root, file), resolve(outDir, file));
}

cpSync(resolve(root, 'assets'), resolve(outDir, 'assets'), { recursive: true });
console.log('Built static assets in dist/');
