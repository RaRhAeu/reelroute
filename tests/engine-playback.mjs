import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const [, , name = 'default', query = '', captureArg = '3.2,5,8.2,9.6,15,19.5'] = process.argv;
const captureTimes = captureArg.split(',').map(Number);
const preloadStep = Number(process.argv[6] ?? 0.25);

async function run(label, preload) {
  const { browser, page } = await launch({ width: 1200, height: 1040 });
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  let preloadSeconds = 0;
  if (preload) {
    preloadSeconds = await page.evaluate(async (step) => {
      const engine = window.__engine;
      const before = performance.now();
      for (let t = 0; t <= engine.duration; t += step) {
        engine.seek(t);
        await engine.settle();
      }
      engine.seek(0);
      await engine.settle();
      return (performance.now() - before) / 1000;
    }, preloadStep);
  }
  const result = await page.evaluate(async (captureTimes) => {
    const engine = window.__engine;
    const map = engine.map;
    const duration = engine.duration;
    const pending = [...captureTimes];
    const bitmaps = [];
    let frames = 0;
    let notLoaded = 0;
    let longest = 0;
    let streak = 0;
    const byPhase = {};
    const sources = ['imagery', 'imagery-detail', 'openmaptiles', 'rr-route', 'rr-stops'];
    const perSource = {};
    await new Promise((resolve) => {
      const start = performance.now();
      const tick = () => {
        const t = (performance.now() - start) / 1000;
        if (t >= duration) {
          resolve();
          return;
        }
        if (frames > 0) {
          for (const id of sources) {
            if (map.getSource(id) && !map.isSourceLoaded(id)) perSource[id] = (perSource[id] || 0) + 1;
          }
          const loaded = map.areTilesLoaded();
          if (!loaded) {
            notLoaded++;
            streak++;
            longest = Math.max(longest, streak);
          } else streak = 0;
        }
        if (pending.length && t >= pending[0]) {
          pending.shift();
          bitmaps.push(createImageBitmap(engine.canvas).then((bitmap) => ({ t, bitmap, loaded: map.areTilesLoaded() })));
        }
        const state = engine.seek(t);
        byPhase[state.phase] = (byPhase[state.phase] || 0) + 1;
        frames++;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const shots = [];
    for (const item of await Promise.all(bitmaps)) {
      const out = document.createElement('canvas');
      out.width = 540;
      out.height = 960;
      out.getContext('2d').drawImage(item.bitmap, 0, 0, 540, 960);
      shots.push({ t: item.t, loaded: item.loaded, url: out.toDataURL('image/jpeg', 0.9) });
    }
    const entries = performance.getEntriesByType('resource').map((e) => e.name);
    const mosaic = new Set(entries.filter((n) => n.includes('nasa.gov')));
    const detail = new Set(entries.filter((n) => /\/\d+\/\d+\/\d+/.test(n) && !n.includes('nasa.gov') && !n.includes('openfreemap')));
    const vector = new Set(entries.filter((n) => n.includes('openfreemap') && n.endsWith('.pbf')));
    return { frames, notLoaded, longest, duration, shots, perSource, mosaic: mosaic.size, detail: detail.size, vector: vector.size, entries: entries.length };
  }, captureTimes);
  for (const shot of result.shots) {
    writeFileSync(`${OUT}engine-play-${name}-${label}-${shot.t.toFixed(1).padStart(5, '0')}.jpg`, Buffer.from(shot.url.split(',')[1], 'base64'));
  }
  console.log(
    `${name} ${label}: preload step ${preloadStep}s took ${preloadSeconds.toFixed(1)}s | realtime frames ${result.frames} (${(result.frames / result.duration).toFixed(1)} fps) not fully loaded ${result.notLoaded} (${((100 * result.notLoaded) / result.frames).toFixed(1)}%) longest streak ${result.longest} | tiles requested mosaic ${result.mosaic} detail ${result.detail} vector ${result.vector} | frames with source not loaded ${JSON.stringify(result.perSource)} | captures loaded: ${result.shots.map((s) => `${s.t.toFixed(1)}:${s.loaded ? 'y' : 'n'}`).join(' ')}`,
  );
  await browser.close();
}

const modes = (process.argv[5] ?? 'cold,preload').split(',');
if (modes.includes('cold')) await run('cold', false);
if (modes.includes('preload')) await run('preload', true);
