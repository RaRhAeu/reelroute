import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const OUT = new URL('./out/', import.meta.url).pathname;
const failures = [];
const check = (condition, message) => {
  if (!condition) {
    failures.push(message);
    console.error(`FAIL ${message}`);
  }
};
const cases = [
  ['asia', 'trip=asia&style=dark'],
  ['asia-sat', 'trip=asia'],
  ['default', 'style=dark'],
  ['shortcar', 'trip=shortcar&style=dark'],
  ['cars', 'trip=cars&style=dark'],
  ['mixed', 'trip=mixed&style=dark'],
  ['north', 'trip=north&style=dark'],
  ['antimeridian', 'trip=antimeridian&style=dark'],
  ['longflight', 'trip=longflight&style=dark'],
  ['arcs', 'trip=arcs&style=dark'],
  ['many', 'trip=many&style=dark'],
  ['asia-4x5', 'trip=asia&style=dark&aspect=4:5'],
  ['asia-1x1', 'trip=asia&style=dark&aspect=1:1'],
  ['asia-16x9', 'trip=asia&style=dark&aspect=16:9'],
  ['default-pitch', 'style=dark&pitch=75&zoom=2&speed=3'],
];
const { browser, page, errors } = await launch({ width: 1200, height: 1040 });
for (const [name, query] of cases) {
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
  const result = await page.evaluate(async () => {
    const timeline = await import('/src/engine/timeline.ts');
    const engine = window.__engine;
    const map = engine.map;
    const duration = engine.duration;
    const outro = timeline.OUTRO_MOVE_SECONDS + timeline.OUTRO_HOLD_SECONDS;
    const phases = {
      beforeIntroEnd: engine.seek(timeline.INTRO_SECONDS - 0.002).phase,
      afterIntroEnd: engine.seek(timeline.INTRO_SECONDS + 0.002).phase,
      beforeOutro: engine.seek(duration - outro - 0.002).phase,
      afterOutro: engine.seek(duration - outro + 0.002).phase,
      moveEnd: engine.seek(duration - 0.1).phase,
    };
    const atMoveEnd = { center: map.getCenter(), zoom: map.getZoom(), pad: map.getPadding().bottom };
    const state = engine.seek(duration);
    const canvas = engine.canvas;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const center = map.getCenter();
    const holdDrift = Math.hypot(center.lng - atMoveEnd.center.lng, center.lat - atMoveEnd.center.lat) + Math.abs(map.getZoom() - atMoveEnd.zoom);
    const visible = state.stops.filter((stop) => stop.visible);
    const xs = visible.map((stop) => stop.x / width);
    const ys = visible.map((stop) => stop.y / height);
    let routeMaxY = 0;
    let routeMinY = 1;
    let routeMinX = 1;
    let routeMaxX = 0;
    if (visible.length === state.stops.length) {
      for (const leg of window.__route) {
        for (const [lng, lat] of leg.coords) {
          let shifted = lng;
          while (shifted - center.lng > 180) shifted -= 360;
          while (shifted - center.lng < -180) shifted += 360;
          const point = map.project([shifted, lat]);
          routeMaxY = Math.max(routeMaxY, point.y / height);
          routeMinY = Math.min(routeMinY, point.y / height);
          routeMinX = Math.min(routeMinX, point.x / width);
          routeMaxX = Math.max(routeMaxX, point.x / width);
        }
      }
    }
    await engine.settle();
    return {
      duration,
      phases,
      holdDrift,
      phase: state.phase,
      mode: state.mode,
      total: state.stops.length,
      visible: visible.length,
      x: [Math.min(...xs), Math.max(...xs)],
      y: [Math.min(...ys), Math.max(...ys)],
      route: visible.length === state.stops.length ? { x: [routeMinX, routeMaxX], y: [routeMinY, routeMaxY] } : null,
      zoom: map.getZoom(),
      pitch: map.getPitch(),
      bearing: map.getBearing(),
    };
  });
  await page.locator('#stage').screenshot({ path: `${OUT}engine-outro-${name}.png` });
  const f = (pair) => pair.map((value) => value.toFixed(3)).join('..');
  console.log(
    `${name}: stops ${result.visible}/${result.total} visible x ${f(result.x)} y ${f(result.y)}${result.route ? ` | route x ${f(result.route.x)} y ${f(result.route.y)}` : ' | whole-globe view'} | rest drift ${result.holdDrift.toFixed(4)} | zoom ${result.zoom.toFixed(2)} pitch ${result.pitch.toFixed(2)} bearing ${result.bearing.toFixed(2)}`,
  );
  const p = result.phases;
  check(p.beforeIntroEnd === 'intro' && p.afterIntroEnd === 'travel', `${name}: intro boundary ${p.beforeIntroEnd}/${p.afterIntroEnd}`);
  check(p.beforeOutro !== 'outro' && p.afterOutro === 'outro' && p.moveEnd === 'outro', `${name}: outro boundary ${p.beforeOutro}/${p.afterOutro}`);
  check(result.phase === 'outro' && result.mode === null, `${name}: final frame ${result.phase}/${result.mode}`);
  check(result.holdDrift < 0.01, `${name}: camera still moving in the last 0.1 s (${result.holdDrift.toFixed(4)})`);
  check(Math.abs(result.pitch) < 0.5 && Math.abs(result.bearing) < 0.5, `${name}: final pitch ${result.pitch} bearing ${result.bearing}`);
  check(result.y[1] < 0.575 && result.y[0] > 0.05, `${name}: visible stops y ${f(result.y)} outside 0.05..0.575`);
  check(result.x[0] > 0.08 && result.x[1] < 0.92, `${name}: visible stops x ${f(result.x)} outside 0.08..0.92`);
  if (result.route) {
    check(result.route.y[1] < 0.58 && result.route.y[0] > 0.04, `${name}: route y ${f(result.route.y)} outside 0.04..0.58`);
    check(result.route.x[0] > 0.06 && result.route.x[1] < 0.94, `${name}: route x ${f(result.route.x)} outside 0.06..0.94`);
  }
}
const real = errors.filter((text) => !/AJAXError|Failed to load resource|ERR_|CORS/.test(text));
if (real.length) {
  failures.push(`console errors: ${real.slice(0, 5).join(' | ')}`);
  console.error(real.slice(0, 10).join('\n'));
}
await browser.close();
console.log(failures.length ? `\n${failures.length} FAILURES` : '\nALL OUTRO CHECKS PASSED');
process.exit(failures.length ? 1 : 0);
