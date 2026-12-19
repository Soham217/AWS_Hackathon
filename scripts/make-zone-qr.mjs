// Writes one QR code PNG per Patrol Zone, each pointing to <PUBLIC_REPORT_URL>/report?zone=<id>.
// Usage (PowerShell, from the repo root):
//   $env:PUBLIC_REPORT_URL = 'https://your-site.example'
//   node scripts/make-zone-qr.mjs [outputDir]      (default: zone-qr)
// The qrcode library comes from backend/node_modules (run `npm install` in backend first).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QRCode = createRequire(path.join(root, 'backend', 'package.json'))('qrcode');

const base = process.env.PUBLIC_REPORT_URL;
if (!base || !/^https?:\/\//.test(base)) {
  console.error('Set PUBLIC_REPORT_URL to the site address, for example https://your-site.example');
  process.exit(1);
}

// Zones come from config/zones.json (ids must match config/simulation.json).
const zones = JSON.parse(fs.readFileSync(path.join(root, 'config', 'zones.json'), 'utf8').replace(/^\uFEFF/, '')).zones;
const outDir = path.resolve(process.argv[2] ?? path.join(root, 'zone-qr'));
fs.mkdirSync(outDir, { recursive: true });

for (const zone of zones) {
  const url = `${base.replace(/\/+$/, '')}/report?zone=${encodeURIComponent(zone.id)}`;
  const file = path.join(outDir, `${zone.id}.png`);
  await QRCode.toFile(file, url, { type: 'png', width: 600, margin: 2, errorCorrectionLevel: 'M' });
  console.log(`${zone.id}: ${url} -> ${file}`);
}
