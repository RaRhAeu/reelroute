import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
mkdirSync('tests/out/smoke', { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/?demo`);
try {
  await page.waitForFunction(() => {
    const s = window.__reelroute?.player.snapshot();
    return s && s.ready && !s.routing && s.duration > 0;
  }, null, { timeout: 60000 });
} catch {
  console.log('NOT READY');
}
const snapshot = await page.evaluate(() => window.__reelroute?.player.snapshot());
console.log(JSON.stringify(snapshot));
const fractions = (process.env.FRACTIONS ?? '0,0.12,0.3,0.5,0.7,0.9,1').split(',').map(Number);
for (const [index, fraction] of fractions.entries()) {
  await page.evaluate(async (time) => {
    window.__reelroute.player.seek(time);
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }, (snapshot?.duration ?? 0) * fraction);
  await page.screenshot({ path: `tests/out/smoke/app-${index}.png` });
}
console.log('errors', JSON.stringify(errors.slice(0, 8)));
await browser.close();
