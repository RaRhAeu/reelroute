import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

mkdirSync('tests/out/extras', { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
const snap = () => page.evaluate(() => window.__reelroute.player.snapshot());
await page.goto('http://127.0.0.1:5173/?demo');
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 90000 });

await page.click('.rr-tab[data-tab="vehicle"]');
await page.setInputFiles('input[type="file"][accept*="glb"]', 'tests/out/models-car.glb');
await page.waitForFunction(() => window.__reelroute.player.snapshot().customCarName !== null, null, { timeout: 30000 });
console.log('custom model loaded:', (await snap()).customCarName);
await page.click('.rr-tab[data-tab="route"]');
await page.click('.rr-leg[data-mode="car"] [data-setting="legCar"] >> text=My car');
await page.waitForTimeout(800);
console.log('leg flags:', JSON.stringify(await page.evaluate(() => window.__reelroute.store.get().legs.map((leg) => [leg.mode, leg.customVehicle ?? false]))));
await page.reload();
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 90000 });
console.log('after reload:', (await snap()).customCarName, JSON.stringify(await page.evaluate(() => window.__reelroute.store.get().legs.map((leg) => leg.customVehicle ?? false))));

await page.click('.rr-btn-record');
await page.waitForFunction(() => window.__reelroute.player.snapshot().recordMode, null, { timeout: 400000 });
await page.waitForFunction(() => window.__reelroute.player.snapshot().playing, null, { timeout: 20000 });
await page.waitForTimeout(3000);
const recording = await snap();
await page.screenshot({ path: 'tests/out/extras/record-mode.png' });
console.log('record mode:', JSON.stringify({ recordMode: recording.recordMode, playing: recording.playing, time: recording.time.toFixed(1) }));
await page.keyboard.press('Escape');
await page.waitForTimeout(500);
const after = await snap();
console.log('after escape:', JSON.stringify({ recordMode: after.recordMode, playing: after.playing }));
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
