import { mkdirSync, readFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const trip = JSON.parse(readFileSync(process.argv[2] ?? 'tmp/my-trips.json', 'utf8'));
const fractions = (process.argv[3] ?? '0.05,0.07,0.09,0.11,0.30,0.31,0.32,0.33,0.60,0.61,0.62,0.63').split(',').map(Number);
const out = 'tests/out/labels';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/`);
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.evaluate((raw) => window.__reelroute.store.set(raw), trip);
await page.waitForFunction(() => {
  const s = window.__reelroute.player.snapshot();
  return s.ready && !s.routing && s.totalKm > 1000 && s.duration > 20;
}, null, { timeout: 180000 });
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
console.log('duration', snapshot.duration, 'km', Math.round(snapshot.totalKm));
const box = await page.locator('.rr-stage').boundingBox();
for (const [index, fraction] of fractions.entries()) {
  await page.evaluate(async (time) => {
    window.__reelroute.player.seek(time);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }, snapshot.duration * fraction);
  await page.screenshot({ path: `${out}/f-${String(index).padStart(2, '0')}.png`, clip: box });
}
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
