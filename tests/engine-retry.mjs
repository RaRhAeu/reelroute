import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const { browser, page } = await launch({ width: 1200, height: 1040 });
const seen = new Map();
let aborted = 0;
let counter = 0;
await page.route(/gibs\.earthdata\.nasa\.gov/, async (route) => {
  const url = route.request().url();
  const count = seen.get(url) ?? 0;
  seen.set(url, count + 1);
  if (count === 0 && counter++ % 3 === 0) {
    aborted++;
    await route.abort('failed');
    return;
  }
  await route.continue();
});
await page.goto(`${BASE}?labels=0&t=5`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
const result = await page.evaluate(async () => {
  const engine = window.__engine;
  const map = engine.map;
  const before = performance.now();
  engine.seek(5);
  await engine.settle();
  await engine.settle();
  const tiles = map.style.tileManagers.imagery._inViewTiles.getAllTiles();
  return {
    ms: performance.now() - before,
    loaded: map.areTilesLoaded(),
    total: tiles.length,
    errored: tiles.filter((tile) => tile.state === 'errored').length,
  };
});
const retried = [...seen.values()].filter((count) => count > 1).length;
await browser.close();
console.log(JSON.stringify({ aborted, retried, ...result }));
const ok = aborted > 0 && retried > 0 && result.errored === 0 && result.loaded;
console.log(ok ? 'RETRY CHECK PASSED' : 'RETRY CHECK FAILED');
process.exit(ok ? 0 : 1);
