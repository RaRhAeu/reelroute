import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
mkdirSync('tests/out/length', { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/?demo`);
const ready = () => page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 60000 });
await ready();
const natural = (await page.evaluate(() => window.__reelroute.player.snapshot())).duration;
await page.click('.rr-tab[data-tab="camera"]');
await page.click('[data-setting="targetDurationPreset"] >> text=15 s');
await page.waitForTimeout(600);
const fitted = await page.evaluate(() => ({ snapshot: window.__reelroute.player.snapshot(), setting: window.__reelroute.store.get().settings.targetDuration }));
console.log('natural', natural.toFixed(2), 'fitted', fitted.snapshot.duration.toFixed(2), 'setting', fitted.setting);
await page.evaluate(() => window.__reelroute.player.seek(7.5));
await page.waitForTimeout(2500);
await page.screenshot({ path: 'tests/out/length/camera-tab.png' });
const frame = await page.evaluate(() => {
  const f = window.__reelroute.player.frame;
  return { t: f.t, duration: f.duration, legIndex: f.legIndex };
});
console.log('engine frame at output 7.5s', JSON.stringify(frame), 'expected engine t', (natural / 2).toFixed(2));
await page.click('[data-setting="targetDurationPreset"] >> text=Auto');
await page.waitForTimeout(600);
console.log('back to auto', (await page.evaluate(() => window.__reelroute.player.snapshot())).duration.toFixed(2));
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
