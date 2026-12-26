import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

mkdirSync('tests/out/realtime', { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:5173/?demo');
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 90000 });
await page.evaluate(() => window.__reelroute.player.play());
await page.waitForFunction(() => window.__reelroute.player.snapshot().playing, null, { timeout: 300000 });
const times = [];
for (let i = 0; i < 8; i += 1) {
  await page.waitForTimeout(2400);
  times.push((await page.evaluate(() => window.__reelroute.player.snapshot().time)).toFixed(1));
  await page.screenshot({ path: `tests/out/realtime/frame-${i}.png`, clip: { x: 701, y: 57, width: 410, height: 726 } });
}
console.log('times', times.join(' '), 'errors', errors.length);
await browser.close();
