import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
mkdirSync('tests/out/preload', { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto(`${base}/?demo`);
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 60000 });
const started = Date.now();
await page.evaluate(() => window.__reelroute.player.play());
await page.waitForTimeout(600);
console.log('during preload', JSON.stringify(await page.evaluate(() => window.__reelroute.player.snapshot())));
await page.waitForFunction(() => window.__reelroute.player.snapshot().playing, null, { timeout: 180000 });
console.log('preload seconds', ((Date.now() - started) / 1000).toFixed(1));
const stats = await page.evaluate(async () => {
  const { player } = window.__reelroute;
  const map = player.engine?.map ?? null;
  let frames = 0;
  let unloaded = 0;
  await new Promise((resolve) => {
    const loop = () => {
      const s = player.snapshot();
      frames += 1;
      if (map && !map.areTilesLoaded()) unloaded += 1;
      if (!s.playing) resolve();
      else requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  return { frames, unloaded, hasMap: !!map, end: player.snapshot() };
});
console.log('playback', JSON.stringify(stats));
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
