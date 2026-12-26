import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const [, , name = 'default', query = '', timesArg = ''] = process.argv;

const { browser, page, errors } = await launch({ width: 1200, height: 1040 });
let failed = false;
try {
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  const duration = await page.evaluate(() => window.__engine.duration);
  const times = timesArg
    ? timesArg.split(',').map((value) => (value.endsWith('%') ? (Number(value.slice(0, -1)) / 100) * duration : Number(value)))
    : [0, 0.25, 0.5, 0.75, 1].map((f) => f * duration);
  console.log(`duration ${duration.toFixed(2)}`);
  for (const t of times) {
    const frame = await page.evaluate(async (time) => {
      const state = window.__setTime(time);
      await window.__engine.settle();
      const map = window.__engine.map;
      return {
        t: state.t,
        phase: state.phase,
        leg: state.legIndex,
        progress: state.legProgress,
        zoom: map.getZoom(),
        center: map.getCenter().toArray(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
      };
    }, t);
    const file = `${OUT}engine-${name}-${frame.t.toFixed(2).padStart(6, '0')}.png`;
    await page.locator('#stage').screenshot({ path: file });
    console.log(
      `${file} ${frame.phase} leg=${frame.leg} p=${frame.progress.toFixed(3)} z=${frame.zoom.toFixed(2)} c=${frame.center.map((v) => v.toFixed(3))} b=${frame.bearing.toFixed(1)} pitch=${frame.pitch.toFixed(1)}`,
    );
  }
} catch (error) {
  failed = true;
  console.error(String(error));
}
if (errors.length) {
  failed = true;
  console.error('console errors:\n' + errors.join('\n'));
}
await browser.close();
process.exit(failed ? 1 : 0);
