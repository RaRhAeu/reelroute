import { mkdirSync, readFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const trip = JSON.parse(readFileSync(process.argv[2] ?? 'my-trips.json', 'utf8'));
mkdirSync('tests/out/summary', { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/`);
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.evaluate((raw) => window.__reelroute.store.set(raw), trip);
await page.waitForFunction(() => {
  const s = window.__reelroute.player.snapshot();
  return s.ready && !s.routing && s.totalKm > 40000 && s.duration > 30;
}, null, { timeout: 180000 });
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
console.log(JSON.stringify(snapshot));
const offsets = [5.5, 4.4, 3.0, 0];
for (const [index, offset] of offsets.entries()) {
  await page.evaluate(async (time) => {
    window.__reelroute.player.seek(time);
    await new Promise((resolve) => setTimeout(resolve, 3500));
  }, snapshot.duration - offset);
  await page.screenshot({ path: `tests/out/summary/end-${index}.png`, clip: { x: 701, y: 57, width: 410, height: 726 } });
}
await page.evaluate(async (time) => {
  window.__reelroute.player.seek(time);
  await new Promise((resolve) => setTimeout(resolve, 3500));
}, snapshot.duration * 0.45);
await page.screenshot({ path: 'tests/out/summary/mid.png', clip: { x: 701, y: 57, width: 410, height: 726 } });
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
