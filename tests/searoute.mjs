import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';
import { createLandIndex, distanceKm, inspectRoute, interpolate } from './searoute-land.mjs';

const BASE = process.env.SEAROUTE_URL ?? 'http://127.0.0.1:5185';
const OUT = new URL('./out/', import.meta.url).pathname;
const PORT_KM = 3;
const SAMPLE_KM = 0.15;
const SPACING_KM = 20.5;
const POINT_CAP = 3000;

const REQUIRED = {
  'nice-ajaccio': { maxFactor: 1.15, maxMs: 300 },
  'barcelona-palma': { maxFactor: 1.25, maxMs: 300 },
  'lisbon-new-york': { maxFactor: 1.05, maxMs: 1500 },
  'marseille-tunis': { maxFactor: 1.1, maxMs: 300 },
  'piraeus-santorini': { maxFactor: 1.1, maxMs: 300 },
  'dover-calais': { maxFactor: 1.01, maxMs: 300, direct: true },
  'genoa-barcelona': { maxFactor: 1.1, maxMs: 300 },
  'naples-palermo': { maxFactor: 1.1, maxMs: 300 },
  'venice-dubrovnik': { maxFactor: 1.15, maxMs: 300 },
  'southampton-bilbao': { maxFactor: 1.25, maxMs: 300 },
  'miami-havana': { maxFactor: 1.15, maxMs: 300 },
  'tokyo-los-angeles': { maxFactor: 1.08, maxMs: 1500, wraps: true },
  'cape-town-perth': { maxFactor: 1.05, maxMs: 1500 },
  'stockholm-helsinki': { maxFactor: 1.2, maxMs: 300 },
  'istanbul-odesa': { maxFactor: 1.1, maxMs: 300 },
};

const EXTRA = {
  'athens-centre-santorini': { maxFactor: 1.15, maxMs: 300, portKm: 7 },
  'piraeus-patras': { maxFactor: 4, maxMs: 1500 },
  'hamburg-oslo': { maxFactor: 1.3, maxMs: 600, portKm: 11.5 },
  'sydney-auckland': { maxFactor: 1.2, maxMs: 600 },
  'seattle-anchorage': { maxFactor: 1.3, maxMs: 1500 },
  'suva-apia': { maxFactor: 1.15, maxMs: 300, wraps: true },
  'baku-aktau': { maxFactor: 1.3, maxMs: 300 },
  'mumbai-marseille': { maxFactor: 1.35, maxMs: 2500, canal: true },
  'panama-city-colon': { maxFactor: 1.5, maxMs: 300, canal: true },
  'new-york-los-angeles': { maxFactor: 2.5, maxMs: 2500, canal: true },
};

const REJECTED = {
  'inland-prague': { code: 'no-sea', maxMs: 300 },
  'caspian-baku-istanbul': { code: 'no-route', maxMs: 600 },
};

const failures = [];
const rows = [];

function check(condition, message) {
  if (!condition) failures.push(message);
}

mkdirSync(OUT, { recursive: true });
const land = createLandIndex();

function straightLine(from, to, pieces) {
  const points = [];
  for (let k = 0; k <= pieces; k++) points.push(interpolate(from, to, k / pieces));
  return points;
}

for (const [label, from, to, minimumKm] of [
  ['genoa-venice overland', [8.93, 44.4], [12.34, 45.43], 100],
  ['singapore-rotterdam overland', [103.85, 1.26], [4.3, 51.92], 2000],
  ['port-said to suez beside the canal', [32.6, 31.2], [32.8, 29.95], 20],
]) {
  const report = inspectRoute(land, straightLine(from, to, 400), from, to, SAMPLE_KM);
  check(report.worstLandKm >= minimumKm, `checker sanity: straight ${label} line only flagged land up to ${report.worstLandKm.toFixed(1)} km from a port`);
}
{
  const from = [-30, 35];
  const to = [-40, 30];
  const report = inspectRoute(land, straightLine(from, to, 100), from, to, SAMPLE_KM);
  check(report.landSamples === 0, `checker sanity: open Atlantic line flagged ${report.landSamples} land samples`);
}
const { browser, page, errors } = await launch({ width: 1440, height: 1000 });

try {
  const first = Object.keys(REQUIRED)[0];
  await page.goto(`${BASE}/dev/searoute.html?case=${first}`);
  await page.waitForFunction(() => window.__searoute && window.__searoute.ready, null, { timeout: 60000 });
  const firstResult = await page.evaluate((name) => window.__searoute.results[name], first);
  check(firstResult.error === null, `first call failed: ${firstResult.error}`);
  check(firstResult.wallMs <= 2500, `first call took ${firstResult.wallMs.toFixed(0)} ms, expected at most 2500 ms`);
  console.log(`first call (${first}) including worker start and mask build: ${firstResult.wallMs.toFixed(0)} ms, mask build ${firstResult.stats ? firstResult.stats.maskMs.toFixed(0) : '?'} ms`);

  const cases = await page.evaluate(() => window.__searoute.cases);

  for (const [name, expectation] of Object.entries({ ...REQUIRED, ...EXTRA })) {
    const entry = cases[name];
    check(Boolean(entry), `${name}: missing from the dev page case list`);
    if (!entry) continue;
    const result =
      name === first
        ? await page.evaluate(async (key) => {
            const bench = window.__searoute;
            const entry = bench.cases[key];
            const started = performance.now();
            const fresh = await bench.seaRouteDetailed([entry.from[0] + 1e-7, entry.from[1]], entry.to);
            const wallMs = performance.now() - started;
            await bench.show(key);
            return { ...bench.results[key], wallMs, stats: fresh.stats, points: fresh.points, from: [entry.from[0] + 1e-7, entry.from[1]] };
          }, name)
        : await page.evaluate((key) => window.__searoute.run(key), name);
    await page.screenshot({ path: `${OUT}searoute-${name}.png` });
    if (result.error || !result.points) {
      failures.push(`${name}: rejected with "${result.error}"`);
      continue;
    }
    const points = result.points;
    const from = result.from;
    const to = result.to;
    const stats = result.stats;
    const last = points[points.length - 1];
    const turns = (last[0] - to[0]) / 360;
    check(points.length >= 2, `${name}: fewer than two points`);
    check(points[0][0] === from[0] && points[0][1] === from[1], `${name}: first point ${points[0]} is not exactly from ${from}`);
    check(last[1] === to[1] && Number.isInteger(turns) && last[0] === to[0] + 360 * turns, `${name}: last point ${last} is not exactly to ${to} modulo 360`);
    check(expectation.wraps ? turns !== 0 : turns === 0, `${name}: unexpected antimeridian wrap count ${turns}`);
    check(points.every((point) => Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[1]) <= 90), `${name}: non finite or out of range coordinates`);
    check(points.length <= POINT_CAP, `${name}: ${points.length} points exceeds cap ${POINT_CAP}`);
    const report = inspectRoute(land, points, from, to, SAMPLE_KM);
    const portKm = expectation.portKm ?? PORT_KM;
    const greatCircle = distanceKm(from, to);
    const factor = report.length / greatCircle;
    check(report.maxLngJump <= 180, `${name}: longitude jump of ${report.maxLngJump.toFixed(2)} degrees between consecutive points`);
    check(report.maxSpacing <= SPACING_KM, `${name}: point spacing ${report.maxSpacing.toFixed(2)} km exceeds ${SPACING_KM} km`);
    check(report.worstLandKm <= portKm, `${name}: ${report.landSamples} land samples, farthest ${report.worstLandKm.toFixed(2)} km from a port (allowed ${portKm} km), e.g. ${JSON.stringify(report.offenders)}`);
    check(expectation.canal ? report.canalSamples > 0 : report.canalSamples === 0, `${name}: ${report.canalSamples} samples inside a canal corridor`);
    check(factor >= 0.999 && factor <= expectation.maxFactor, `${name}: length factor ${factor.toFixed(3)} outside 1..${expectation.maxFactor}`);
    check(Math.abs(report.length - stats.lengthKm) < 1 + report.length * 1e-4, `${name}: reported length ${stats.lengthKm.toFixed(1)} differs from measured ${report.length.toFixed(1)}`);
    check(result.wallMs <= expectation.maxMs, `${name}: took ${result.wallMs.toFixed(0)} ms, expected at most ${expectation.maxMs} ms`);
    if (expectation.direct) {
      check(stats.direct === true, `${name}: expected a direct great-circle route`);
      let deviation = 0;
      for (let i = 0; i < points.length; i++) {
        const along = distanceKm(from, points[i]) / greatCircle;
        deviation = Math.max(deviation, distanceKm(points[i], interpolate(from, to, along)));
      }
      check(deviation < 0.01, `${name}: direct route deviates ${deviation.toFixed(3)} km from the great circle`);
    }
    rows.push({
      case: name,
      ms: Number(result.wallMs.toFixed(0)),
      workerMs: Number(stats.totalMs.toFixed(0)),
      km: Number(report.length.toFixed(0)),
      gcKm: Number(greatCircle.toFixed(0)),
      factor: Number(factor.toFixed(3)),
      points: points.length,
      maxGapKm: Number(report.maxSpacing.toFixed(1)),
      landSamples: report.landSamples,
      canalSamples: report.canalSamples,
      landMaxPortKm: Number(report.worstLandKm.toFixed(2)),
      samples: report.samples,
      hopsKm: `${stats.hopFromKm.toFixed(1)}/${stats.hopToKm.toFixed(1)}`,
      direct: stats.direct,
    });
  }

  for (const [name, expectation] of Object.entries(REJECTED)) {
    const result = await page.evaluate((key) => window.__searoute.run(key), name);
    await page.screenshot({ path: `${OUT}searoute-${name}.png` });
    check(result.points === null && typeof result.error === 'string' && result.error.length > 10, `${name}: expected a rejection with a clear message, got ${JSON.stringify(result.error)}`);
    check(result.errorCode === expectation.code, `${name}: expected error code ${expectation.code}, got ${result.errorCode}`);
    check(result.wallMs <= expectation.maxMs, `${name}: rejection took ${result.wallMs.toFixed(0)} ms`);
    rows.push({ case: name, ms: Number(result.wallMs.toFixed(0)), rejected: result.error });
  }

  const cache = await page.evaluate(async () => {
    const bench = window.__searoute;
    const entry = bench.cases['lisbon-new-york'];
    const started = performance.now();
    const a = await bench.seaRoute(entry.from, entry.to);
    const cachedMs = performance.now() - started;
    const b = await bench.seaRoute(entry.from, entry.to);
    a[1][0] = 999;
    const c = await bench.seaRoute(entry.from, entry.to);
    return { cachedMs, same: JSON.stringify(b) === JSON.stringify(c), isolated: c[1][0] !== 999, distinct: a !== b, length: b.length };
  });
  check(cache.cachedMs < 20, `cached route took ${cache.cachedMs.toFixed(1)} ms`);
  check(cache.same && cache.isolated && cache.distinct, `cached results are not independent copies: ${JSON.stringify(cache)}`);

  const responsive = await page.evaluate(async () => {
    const bench = window.__searoute;
    const entry = bench.cases['singapore-rotterdam'];
    let lastTick = performance.now();
    let maxGap = 0;
    let frames = 0;
    const timer = setInterval(() => {
      const now = performance.now();
      maxGap = Math.max(maxGap, now - lastTick);
      lastTick = now;
    }, 4);
    let running = true;
    const frame = () => {
      frames++;
      if (running) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const started = performance.now();
    const result = await bench.run('singapore-rotterdam');
    const elapsed = performance.now() - started;
    running = false;
    clearInterval(timer);
    return { maxGap, frames, elapsed, error: result.error, km: result.stats ? result.stats.lengthKm : 0, from: entry.from, to: entry.to, points: result.points };
  });
  await page.screenshot({ path: `${OUT}searoute-singapore-rotterdam.png` });
  check(responsive.error === null, `long search failed: ${responsive.error}`);
  if (responsive.points) {
    const report = inspectRoute(land, responsive.points, responsive.from, responsive.to, SAMPLE_KM);
    const factor = report.length / distanceKm(responsive.from, responsive.to);
    check(report.worstLandKm <= 16, `singapore-rotterdam: ${report.landSamples} land samples, farthest ${report.worstLandKm.toFixed(2)} km from a port, e.g. ${JSON.stringify(report.offenders)}`);
    check(report.canalSamples > 0, 'singapore-rotterdam: route does not use the Suez canal');
    check(report.maxSpacing <= SPACING_KM && report.maxLngJump <= 180 && responsive.points.length <= POINT_CAP, 'singapore-rotterdam: spacing, continuity or cap violated');
    check(factor <= 1.6, `singapore-rotterdam: length factor ${factor.toFixed(3)}`);
    rows.push({ case: 'singapore-rotterdam', ms: Number(responsive.elapsed.toFixed(0)), km: Number(report.length.toFixed(0)), factor: Number(factor.toFixed(3)), points: responsive.points.length, maxGapKm: Number(report.maxSpacing.toFixed(1)), landSamples: report.landSamples, canalSamples: report.canalSamples, landMaxPortKm: Number(report.worstLandKm.toFixed(2)), samples: report.samples });
  }
  check(responsive.elapsed > 250, `long search finished in ${responsive.elapsed.toFixed(0)} ms, too quick to measure responsiveness`);
  check(responsive.maxGap < 80, `main thread stalled for ${responsive.maxGap.toFixed(0)} ms during a long search`);
  check(responsive.frames > (responsive.elapsed / 1000) * 20, `only ${responsive.frames} animation frames in ${responsive.elapsed.toFixed(0)} ms`);
  console.log(`long search: ${responsive.elapsed.toFixed(0)} ms, ${responsive.km.toFixed(0)} km, main-thread max timer gap ${responsive.maxGap.toFixed(1)} ms, ${responsive.frames} frames`);

  const abort = await page.evaluate(async () => {
    const bench = window.__searoute;
    const from = [72.83, 18.93];
    const to = [5.36, 43.3];
    const controller = new AbortController();
    const started = performance.now();
    const pendingRoute = bench.seaRoute(from, to, controller.signal).then(
      () => ({ name: 'resolved', ms: performance.now() - started }),
      (error) => ({ name: error.name, ms: performance.now() - started }),
    );
    await new Promise((resolve) => setTimeout(resolve, 120));
    const abortedAt = performance.now();
    controller.abort();
    const outcome = await pendingRoute;
    const rejectDelay = performance.now() - abortedAt;
    const shortStarted = performance.now();
    await bench.seaRoute([1.33, 51.125], [1.87, 50.97]);
    const followMs = performance.now() - shortStarted;
    const already = new AbortController();
    already.abort();
    const preAborted = await bench.seaRoute(from, to, already.signal).then(
      () => 'resolved',
      (error) => error.name,
    );
    const retryStarted = performance.now();
    const retry = await bench.seaRoute(from, to);
    return { outcome, rejectDelay, followMs, preAborted, retryMs: performance.now() - retryStarted, retryPoints: retry.length };
  });
  check(abort.outcome.name === 'AbortError', `aborted request settled as ${abort.outcome.name}`);
  check(abort.rejectDelay < 50, `abort took ${abort.rejectDelay.toFixed(0)} ms to reject`);
  check(abort.followMs < 300, `route requested after abort took ${abort.followMs.toFixed(0)} ms, the worker did not stop the aborted search`);
  check(abort.preAborted === 'AbortError', `pre-aborted signal settled as ${abort.preAborted}`);
  check(abort.retryPoints > 100 && abort.retryMs > 250, `retry after abort did not recompute (${abort.retryPoints} points in ${abort.retryMs.toFixed(0)} ms)`);
  console.log(`abort: rejected ${abort.rejectDelay.toFixed(1)} ms after abort(), next route ${abort.followMs.toFixed(0)} ms, full retry ${abort.retryMs.toFixed(0)} ms`);

  const custom = await page.evaluate(async () => {
    await window.__searoute.runCustom([-5.6, 36.0], [-5.3, 35.9], 'custom-gibraltar');
    return window.__searoute.results['custom-gibraltar'];
  });
  check(custom.error === null && custom.points.length >= 2, `custom endpoints failed: ${custom.error}`);

  await page.goto(`${BASE}/dev/searoute.html?from=12.6,55.7&to=10.2,56.15`);
  await page.waitForFunction(() => window.__searoute && window.__searoute.ready, null, { timeout: 60000 });
  const query = await page.evaluate(() => window.__searoute.results.custom);
  await page.screenshot({ path: `${OUT}searoute-custom-query.png` });
  check(query && query.error === null && query.points.length >= 2, `custom query parameters failed: ${query ? query.error : 'no result'}`);
  if (query && query.points) {
    const report = inspectRoute(land, query.points, query.from, query.to, SAMPLE_KM);
    check(report.worstLandKm <= PORT_KM, `custom query route touches land ${report.worstLandKm.toFixed(2)} km from a port`);
    rows.push({ case: 'custom copenhagen-aarhus', ms: Number(query.wallMs.toFixed(0)), km: Number(report.length.toFixed(0)), factor: Number((report.length / distanceKm(query.from, query.to)).toFixed(3)), points: query.points.length, landSamples: report.landSamples, landMaxPortKm: Number(report.worstLandKm.toFixed(2)) });
  }
} finally {
  await browser.close();
}

console.table(rows);
check(errors.length === 0, `console errors: ${errors.join(' | ')}`);
if (failures.length > 0) {
  console.error(`FAILED (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log(`PASS: ${rows.length} cases, land index of ${land.ringCount} rings`);
