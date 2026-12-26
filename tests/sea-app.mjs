import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

mkdirSync('tests/out/sea-app', { recursive: true });
const stop = (id, name, country, countryCode, lng, lat) => ({ id, name, country, countryCode, lng, lat });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:5173/');
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.evaluate((stops) => {
  const { store } = window.__reelroute;
  const trip = store.get();
  store.set({ ...trip, stops, legs: stops.slice(1).map((_, i) => ({ id: `leg-${i}`, mode: 'boat' })), settings: { ...trip.settings, title: '', subtitle: '', targetDuration: 0 } });
}, [
  stop('a', 'Venice', 'Italy', 'it', 12.3155, 45.4408),
  stop('b', 'Dubrovnik', 'Croatia', 'hr', 18.0944, 42.6507),
  stop('c', 'Piraeus', 'Greece', 'gr', 23.6470, 37.9420),
  stop('d', 'Barcelona', 'Spain', 'es', 2.1734, 41.3851),
]);
await page.waitForFunction(() => {
  const s = window.__reelroute.player.snapshot();
  return s.ready && !s.routing && s.totalKm > 1000 && s.duration > 10;
}, null, { timeout: 120000 });
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
console.log(JSON.stringify({ duration: snapshot.duration, totalKm: Math.round(snapshot.totalKm), message: snapshot.message }));
for (const [index, time] of [5.5, 9, 13, snapshot.duration - 5, snapshot.duration].entries()) {
  await page.evaluate(async (t) => {
    window.__reelroute.player.seek(t);
    await new Promise((resolve) => setTimeout(resolve, 3500));
  }, time);
  await page.screenshot({ path: `tests/out/sea-app/frame-${index}.png`, clip: { x: 701, y: 57, width: 410, height: 726 } });
}
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
