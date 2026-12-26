import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const out = 'tests/out/demo';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/`);
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 5 && s.totalKm > 100;
}, null, { timeout: 120000 });
const trip = await page.evaluate(() => window.__reelroute.store.get());
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
console.log('first visit trip', trip.settings.title, trip.stops.map((s) => s.name).join(' > '), trip.legs.map((l) => l.mode).join(','));
console.log('duration', snapshot.duration.toFixed(2), 'km', Math.round(snapshot.totalKm));
const route = await page.evaluate(() => window.__reelroute.player.route?.map((leg) => [leg.mode, Math.round(leg.distanceKm), leg.routed]) ?? null);
console.log('route', JSON.stringify(route));
const box = await page.locator('.rr-stage').boundingBox();
const fractions = [0.05, 0.2, 0.33, 0.42, 0.52, 0.6, 0.7, 0.78, 0.86, 1];
for (const [index, fraction] of fractions.entries()) {
  await page.evaluate(async (time) => {
    window.__reelroute.player.seek(time);
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }, snapshot.duration * fraction);
  await page.screenshot({ path: `${out}/f-${String(index).padStart(2, '0')}.png`, clip: box });
}
await page.evaluate(() => window.__reelroute.store.set({ ...window.__reelroute.store.get(), stops: [], legs: [] }));
await page.reload();
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.waitForTimeout(1500);
console.log('after clearing and reloading, stops:', await page.evaluate(() => window.__reelroute.store.get().stops.length));
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
