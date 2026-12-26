import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const out = process.argv[2] ?? 'tests/out/car-inapp';
const which = process.argv[3] ?? 'both';
const style = process.argv[4] ?? 'satellite';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 1500, height: 1120, scale: 2 });
await page.goto(`${base}/`);
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.evaluate(({ which, style }) => {
  const { store } = window.__reelroute;
  const trip = structuredClone(store.get());
  trip.stops = [
    { id: 'a', name: 'Lublin', country: 'Poland', countryCode: 'PL', lng: 22.5684, lat: 51.2465 },
    { id: 'b', name: 'Pulawy', country: 'Poland', countryCode: 'PL', lng: 21.9693, lat: 51.4164 },
    { id: 'c', name: 'Radom', country: 'Poland', countryCode: 'PL', lng: 21.1471, lat: 51.4027 },
  ];
  trip.legs = [
    { id: 'l1', mode: 'car', customVehicle: which === 'mine' },
    { id: 'l2', mode: 'car', customVehicle: which !== 'default' },
  ];
  trip.settings = { ...trip.settings, mapStyle: style, title: '', subtitle: '', targetDuration: 0, showSummary: false };
  delete trip.settings.carColor;
  store.set(trip);
}, { which, style });
if (process.env.CAR_FILE) {
  await page.setInputFiles('.rr-model-input', process.env.CAR_FILE);
  await page.waitForFunction(() => window.__reelroute.player.snapshot().customCarName, null, { timeout: 30000 });
  console.log('car', await page.evaluate(() => JSON.stringify([window.__reelroute.player.snapshot().customCarName, window.__reelroute.player.snapshot().message])));
}
if (process.env.RELOAD) {
  await page.reload();
  await page.waitForFunction(() => window.__reelroute?.player.snapshot().customCarName, null, { timeout: 30000 });
  console.log('after reload', await page.evaluate(() => window.__reelroute.player.snapshot().customCarName));
}
await page.waitForFunction(() => {
  const s = window.__reelroute.player.snapshot();
  return s.ready && !s.routing && s.totalKm > 50 && s.duration > 8;
}, null, { timeout: 120000 });
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
const box = await page.locator('.rr-stage').boundingBox();
console.log('duration', snapshot.duration.toFixed(2), 'stage', JSON.stringify(box));
const fractions = process.argv[5] ? process.argv[5].split(',').map(Number) : [0.24, 0.3, 0.36, 0.52, 0.57, 0.62];
for (const [index, fraction] of fractions.entries()) {
  await page.evaluate(async ([time, wait]) => {
    window.__reelroute.player.seek(time);
    await new Promise((resolve) => setTimeout(resolve, Number(wait)));
  }, [snapshot.duration * fraction, Number(process.env.WAIT_MS ?? 3200)]);
  const clip = { x: box.x + box.width * 0.15, y: box.y + box.height * 0.3, width: box.width * 0.7, height: box.height * 0.4 };
  await page.screenshot({ path: `${out}/${which}-${String(index).padStart(2, '0')}.png`, clip });
}
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
