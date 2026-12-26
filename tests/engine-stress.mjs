import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const failures = [];
const check = (condition, message) => {
  if (!condition) {
    failures.push(message);
    console.error(`FAIL ${message}`);
  }
};
const { browser, page, errors } = await launch({ width: 1200, height: 1040 });
const open = async (query) => {
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
};

await open('trip=many&stops=151&style=dark');
const big = await page.evaluate(async () => {
  const engine = window.__engine;
  const trip = window.__trip;
  const route = window.__route;
  const builds = [];
  for (let i = 0; i < 5; i++) {
    const next = { ...trip, settings: { ...trip.settings, speed: 1 + i * 0.1 } };
    const before = performance.now();
    await engine.setTrip(next, route);
    builds.push(performance.now() - before);
  }
  await engine.setTrip(trip, route);
  const duration = engine.duration;
  const reference = [];
  for (let i = 0; i <= 200; i++) reference.push(JSON.stringify(engine.seek((duration * i) / 200)));
  const order = [...Array(201).keys()].sort((a, b) => ((a * 7919) % 201) - ((b * 7919) % 201));
  let mismatches = 0;
  const before = performance.now();
  for (const i of order) {
    const state = engine.seek((duration * i) / 200);
    if (JSON.stringify(state) !== reference[i]) mismatches++;
  }
  const jumpMs = (performance.now() - before) / order.length;
  const fastStart = performance.now();
  let fastFrames = 0;
  for (let t = 0; t <= duration; t += 10 / 30) {
    engine.seek(t);
    fastFrames++;
  }
  const fastMs = (performance.now() - fastStart) / fastFrames;
  const last = engine.seek(duration);
  return { legs: route.length, duration, builds, mismatches, jumpMs, fastMs, traveled: last.traveledKm, total: last.totalKm, phase: last.phase };
});
console.log(`151 stops / ${big.legs} legs: duration ${big.duration.toFixed(1)}s, settings-only setTrip ${big.builds.map((v) => v.toFixed(1)).join(' / ')} ms`);
console.log(`random-order seeks: ${big.mismatches} mismatches of 201, ${big.jumpMs.toFixed(3)} ms each (JSON compare included); 10x stride seeks ${big.fastMs.toFixed(3)} ms each`);
check(big.legs === 150, `expected 150 legs, got ${big.legs}`);
check(big.mismatches === 0, `seek depends on call order: ${big.mismatches} mismatches`);
check(Math.max(...big.builds) < 120, `settings-only rebuild too slow: ${Math.max(...big.builds).toFixed(1)} ms`);
check(big.fastMs < 2, `far-apart seek too slow: ${big.fastMs.toFixed(3)} ms`);
check(Math.abs(big.traveled - big.total) < 1e-6 && big.phase === 'outro', `end state ${big.traveled}/${big.total} ${big.phase}`);

const cold = await page.evaluate(async () => {
  const engine = window.__engine;
  const trip = window.__trip;
  const route = window.__route;
  const shifted = route.map((leg) => ({ ...leg, coords: leg.coords.map(([lng, lat]) => [lng, lat]) }));
  shifted[0] = { ...shifted[0], coords: [...shifted[0].coords.slice(0, -1), shifted[0].coords[shifted[0].coords.length - 1]] };
  const stops = trip.stops.map((stop, i) => (i === 0 ? stop : { ...stop }));
  stops[stops.length - 1] = { ...stops[stops.length - 1], lat: stops[stops.length - 1].lat + 0.2 };
  const moved = shifted.map((leg, i) => (i === shifted.length - 1 ? { ...leg, to: stops[stops.length - 1], coords: [...leg.coords.slice(0, -1), [stops[stops.length - 1].lng, stops[stops.length - 1].lat]] } : leg));
  const before = performance.now();
  await engine.setTrip({ ...trip, stops }, moved);
  return performance.now() - before;
});
console.log(`150 legs: setTrip with changed route geometry ${cold.toFixed(1)} ms (includes waiting for the route source)`);
check(cold < 3000, `route rebuild too slow: ${cold.toFixed(1)} ms`);

await open('style=dark');
const extremes = [
  { lineWidth: 1, vehicleScale: 0.4, speed: 0.25, pitch: 0, zoomOffset: -3 },
  { lineWidth: 12, vehicleScale: 3, speed: 4, pitch: 75, zoomOffset: 3 },
  { lineWidth: 12, vehicleScale: 0.4, speed: 4, pitch: 75, zoomOffset: -3 },
  { lineWidth: 1, vehicleScale: 3, speed: 0.25, pitch: 0, zoomOffset: 3 },
];
for (const [index, values] of extremes.entries()) {
  const result = await page.evaluate(async (values) => {
    const engine = window.__engine;
    const trip = window.__trip;
    await engine.setTrip({ ...trip, settings: { ...trip.settings, ...values } }, window.__route);
    const duration = engine.duration;
    let worstPan = 0;
    let worstZoom = 0;
    let bad = 0;
    let previous = null;
    for (let t = 0; t <= duration; t += 1 / 30) {
      const state = engine.seek(t);
      const center = engine.map.getCenter();
      const zoom = engine.map.getZoom();
      const point = engine.map.project(center);
      if (![state.traveledKm, state.legProgress, zoom, center.lng, center.lat, engine.map.getPitch()].every(Number.isFinite)) bad++;
      if (previous) {
        const moved = engine.map.project(previous.center);
        worstPan = Math.max(worstPan, Math.hypot(moved.x - point.x, moved.y - point.y));
        worstZoom = Math.max(worstZoom, Math.abs(zoom - previous.zoom));
      }
      previous = { center, zoom };
    }
    const mid = engine.seek(duration * 0.3);
    await engine.settle();
    return { duration, worstPan, worstZoom, bad, pitch: engine.map.getPitch(), zoom: engine.map.getZoom(), phase: mid.phase };
  }, values);
  await page.locator('#stage').screenshot({ path: new URL(`./out/engine-extreme-${index}.png`, import.meta.url).pathname });
  console.log(`extreme ${JSON.stringify(values)}: duration ${result.duration.toFixed(2)}s pan ${result.worstPan.toFixed(1)}px zoom ${result.worstZoom.toFixed(3)} pitch@30% ${result.pitch.toFixed(1)} zoom@30% ${result.zoom.toFixed(2)}`);
  check(result.bad === 0, `extreme ${index}: non-finite values in ${result.bad} frames`);
  check(result.worstPan < 40, `extreme ${index}: pan ${result.worstPan.toFixed(1)} px per frame`);
  check(result.worstZoom < 0.2, `extreme ${index}: zoom step ${result.worstZoom.toFixed(3)}`);
}

await open('style=dark');
const rapid = await page.evaluate(async () => {
  const engine = window.__engine;
  const trip = window.__trip;
  const route = window.__route;
  engine.seek(5);
  await engine.settle();
  const map = engine.map;
  let styleLoads = 0;
  const onStyle = () => styleLoads++;
  map.on('style.load', onStyle);
  const centerBefore = map.getCenter();
  const zoomBefore = map.getZoom();
  const before = performance.now();
  const pending = [];
  let minAlpha = 255;
  let vehicleMissing = 0;
  for (let i = 0; i < 120; i++) {
    pending.push(engine.setTrip({ ...trip, settings: { ...trip.settings, lineWidth: 1 + (i % 12), vehicleScale: 0.4 + (i % 27) * 0.1, lineColor: i % 2 ? '#ff5533' : '#33ddff', carColor: i % 2 ? '#112233' : '#ddeeff' } }, route));
    if (i % 10 === 9) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!map.getLayer('rr-route-active') || !map.getLayer('rr-vehicle')) vehicleMissing++;
    }
  }
  await Promise.all(pending);
  const elapsed = performance.now() - before;
  map.off('style.load', onStyle);
  await engine.setTrip(trip, route);
  const centerAfter = map.getCenter();
  return {
    elapsed,
    styleLoads,
    vehicleMissing,
    minAlpha,
    moved: Math.hypot(centerAfter.lng - centerBefore.lng, centerAfter.lat - centerBefore.lat),
    zoomMoved: Math.abs(map.getZoom() - zoomBefore),
  };
});
console.log(`120 rapid settings-only setTrip calls: ${rapid.elapsed.toFixed(0)} ms total, style reloads ${rapid.styleLoads}, camera moved ${rapid.moved.toExponential(2)} deg / ${rapid.zoomMoved.toExponential(2)} zoom`);
check(rapid.styleLoads === 0, `rapid setTrip reloaded the style ${rapid.styleLoads} times`);
check(rapid.vehicleMissing === 0, 'engine layers missing during rapid setTrip');
check(rapid.moved < 1e-6 && rapid.zoomMoved < 1e-6, `rapid setTrip moved the camera ${rapid.moved} / ${rapid.zoomMoved}`);

const real = errors.filter((text) => !/AJAXError|Failed to load resource|ERR_|CORS/.test(text));
if (real.length) {
  failures.push(`console errors: ${real.slice(0, 5).join(' | ')}`);
  console.error(real.slice(0, 10).join('\n'));
}
await browser.close();
console.log(failures.length ? `\n${failures.length} FAILURES` : '\nALL STRESS CHECKS PASSED');
process.exit(failures.length ? 1 : 0);
