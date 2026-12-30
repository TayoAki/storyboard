// Renders the Three.js plates to JPEG frames with headless Chromium.
// usage: node render.mjs <outDir> [from] [to] [step]   or   node render.mjs <outDir> 10,250,900
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const [outDir, from = '0', to = '', step = '1'] = process.argv.slice(2);
if (!outDir) { console.error('usage: node render.mjs <outDir> [from] [to] [step]'); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const root = path.dirname(new URL(import.meta.url).pathname);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
page.on('pageerror', (e) => { console.error('page error:', e.message); process.exitCode = 1; });
page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()); });
await page.goto(`http://127.0.0.1:${port}/plate.html`);
await page.waitForFunction('window.ready === true', null, { timeout: 120000 });
const total = await page.evaluate('window.TOTAL_FRAMES');
const end = to === '' ? total : Math.min(total, Number(to));
const t0 = Date.now();
// A comma-separated list in place of `from` renders just those frames.
const list = from.includes(',') ? from.split(',').map(Number) : null;
const frames = list ?? Array.from({ length: Math.max(0, Math.ceil((end - Number(from)) / Number(step))) }, (_, k) => Number(from) + k * Number(step));
for (const n of frames) {
  await page.evaluate((k) => window.renderFrame(k), n);
  await page.screenshot({ path: path.join(outDir, `${String(n).padStart(6, '0')}.jpg`), type: 'jpeg', quality: 96 });
}
console.log(`frames [${from}, ${end}) step ${step} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
await browser.close();
server.close();
