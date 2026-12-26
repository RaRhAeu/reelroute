import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const out = 'tests/out/sprite-export';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/`);
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.evaluate(() => {
  const { store } = window.__reelroute;
  const trip = structuredClone(store.get());
  trip.stops = [
    { id: 'a', name: 'Lublin', country: 'Poland', countryCode: 'PL', lng: 22.5684, lat: 51.2465 },
    { id: 'b', name: 'Pulawy', country: 'Poland', countryCode: 'PL', lng: 21.9693, lat: 51.4164 },
    { id: 'c', name: 'Radom', country: 'Poland', countryCode: 'PL', lng: 21.1471, lat: 51.4027 },
  ];
  trip.legs = [
    { id: 'l1', mode: 'car', customVehicle: true },
    { id: 'l2', mode: 'car', customVehicle: false },
  ];
  trip.settings = { ...trip.settings, title: 'Sprite check', subtitle: '', targetDuration: 0 };
  store.set(trip);
});
await page.waitForFunction(() => {
  const s = window.__reelroute.player.snapshot();
  return s.ready && !s.routing && s.totalKm > 50 && s.duration > 8;
}, null, { timeout: 120000 });
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
const downloadPromise = page.waitForEvent('download', { timeout: 600000 });
const started = Date.now();
await page.evaluate(() => void window.__reelroute.player.exportVideo());
const download = await downloadPromise;
const file = `${out}/${download.suggestedFilename()}`;
await download.saveAs(file);
console.log('exported', file, ((Date.now() - started) / 1000).toFixed(1), 's', 'duration', snapshot.duration.toFixed(2));
for (const [index, fraction] of [0.22, 0.3, 0.38, 0.52, 0.6, 0.66].entries()) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(snapshot.duration * fraction), '-i', file, '-frames:v', '1', '-vf', 'crop=760:760:160:520', `${out}/video-${index}.png`]);
}
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
