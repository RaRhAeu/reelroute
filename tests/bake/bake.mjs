import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from '../lib/browser.mjs';

const uid = process.argv[2];
const out = process.argv[3];
const rows = (process.argv[4] ?? '40:8').split(',').map((entry) => entry.split(':').map(Number));
const format = process.argv[5] ?? 'webp';
mkdirSync(out, { recursive: true });
const { browser, page } = await launch({ width: 800, height: 700 });
await page.goto(`http://127.0.0.1:5173/tests/bake/index.html?uid=${uid}`);
await page.waitForFunction(() => window.__bake.ready || window.__bake.error, null, { timeout: 120000 });
await page.waitForTimeout(5000);
const report = await page.evaluate(() => window.__bake.calibrate());
console.log(JSON.stringify(report.map((r) => ({ length: r.length.toFixed(2), width: r.width.toFixed(2), height: r.height.toFixed(2), distance: r.distance.toFixed(1), target: r.target.map((v) => v.toFixed(2)), above: r.above, side: r.side }))));
for (const [elevation, count] of rows) {
  const data = await page.evaluate(([e, c]) => window.__bake.row(e, c), [elevation, count]);
  const file = `${out}/e${elevation}.${format}`;
  writeFileSync(file, Buffer.from(data[format].split(',')[1], 'base64'));
  console.log('wrote', file, count);
}
await browser.close();
