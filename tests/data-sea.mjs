import { launch } from './lib/browser.mjs';
import { createChecker, DEV_URL } from './ui-lib.mjs';

const MOCK_MODULE = `
export async function seaRoute(from, to, signal) {
  const config = globalThis.__seaMock;
  config.calls += 1;
  if (signal && signal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  if (config.delay > 0) {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, config.delay);
      if (signal) {
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }
    });
  }
  if (config.mode === 'reject') {
    throw new Error('no water route');
  }
  if (config.mode === 'empty') {
    return [];
  }
  const end = [to[0] + (config.mode === 'wrapped' ? 360 : 0), to[1]];
  const via = [(from[0] + end[0]) / 2, Math.min(from[1], end[1]) - config.dip];
  const count = config.mode === 'huge' ? 2600 : 70;
  const out = [];
  for (let i = 0; i <= count; i += 1) {
    const t = i / count;
    out.push([from[0] + (via[0] - from[0]) * t, from[1] + (via[1] - from[1]) * t]);
  }
  for (let i = 1; i <= count; i += 1) {
    const t = i / count;
    out.push([via[0] + (end[0] - via[0]) * t, via[1] + (end[1] - via[1]) * t]);
  }
  out[out.length - 1] = [end[0], end[1]];
  if (config.mode === 'wrapped') {
    return out.map((point, index) => (index === 0 ? [from[0], from[1]] : [((point[0] + 540) % 360) - 180, point[1]]));
  }
  config.last = out;
  return out;
}
`;

const check = createChecker('data-sea');
const { browser, page, errors } = await launch({ width: 1280, height: 800 });
page.setDefaultTimeout(60000);
await page.addInitScript(() => {
  window.__seaMock = { mode: 'detour', calls: 0, delay: 0, dip: 5, last: null };
});
await page.route(/\/src\/searoute\/index\.ts/, (route) => route.fulfill({ contentType: 'application/javascript', body: MOCK_MODULE }));
await page.goto(DEV_URL);
await page.waitForFunction(() => Boolean(window.__data));

const run = (mode, from, to, extra = {}) =>
  page.evaluate(
    async ([seaMode, start, end, options]) => {
      const { resolveRoute, haversineKm, createDefaultTrip, clearRouteCache } = window.__data;
      if (!options.keepCache) {
        clearRouteCache();
      }
      Object.assign(window.__seaMock, { mode: seaMode, delay: options.delay ?? 0, dip: options.dip ?? 5, last: null });
      const callsBefore = window.__seaMock.calls;
      const settings = createDefaultTrip().settings;
      if (options.title) {
        settings.title = options.title;
      }
      const trip = {
        stops: [
          { id: 'a', name: 'A', lng: start[0], lat: start[1] },
          { id: 'b', name: 'B', lng: end[0], lat: end[1] },
        ],
        legs: [{ id: 'l', mode: options.legMode ?? 'boat' }],
        settings,
      };
      const controller = new AbortController();
      if (options.abortAfter !== undefined) {
        setTimeout(() => controller.abort(), options.abortAfter);
      }
      let leg;
      try {
        [leg] = await resolveRoute(trip, controller.signal);
      } catch (error) {
        return { error: error.name, calls: window.__seaMock.calls - callsBefore };
      }
      const coords = leg.coords;
      let length = 0;
      let maxJump = 0;
      let minLat = 90;
      let maxSegmentKm = 0;
      for (let i = 0; i < coords.length; i += 1) {
        minLat = Math.min(minLat, coords[i][1]);
        if (i > 0) {
          maxSegmentKm = Math.max(maxSegmentKm, haversineKm(coords[i - 1], coords[i]));
          length += haversineKm(coords[i - 1], coords[i]);
          maxJump = Math.max(maxJump, Math.abs(coords[i][0] - coords[i - 1][0]));
        }
      }
      const last = coords[coords.length - 1];
      const mock = window.__seaMock.last;
      return {
        routed: leg.routed,
        mode: leg.mode,
        points: coords.length,
        distanceKm: leg.distanceKm,
        length,
        direct: haversineKm(start, end),
        maxJump,
        minLat,
        maxSegmentKm,
        startExact: coords[0][0] === start[0] && coords[0][1] === start[1],
        endLatExact: last[1] === end[1],
        endTurns: (last[0] - end[0]) / 360,
        lastLng: last[0],
        sameAsMock: mock !== null && mock.length === coords.length && mock.every((point, index) => point[0] === coords[index][0] && point[1] === coords[index][1]),
        mockPoints: mock ? mock.length : null,
        calls: window.__seaMock.calls - callsBefore,
      };
    },
    [mode, from, to, extra],
  );

const NICE = [7.262, 43.7102];
const AJACCIO = [8.7386, 41.9192];

const detour = await run('detour', NICE, AJACCIO);
console.log('detour', JSON.stringify(detour));
check.ok(detour.routed === true && detour.mode === 'boat', 'boat leg uses the sea route and is marked routed', detour);
check.ok(detour.sameAsMock && detour.points === 141, 'sea path is passed through without re-densifying or decimating', [detour.points, detour.mockPoints]);
check.ok(Math.abs(detour.distanceKm - detour.length) < 1e-6 && detour.distanceKm > detour.direct * 1.5, 'distanceKm is the length of the sea path, not the straight line', detour);
check.ok(detour.startExact && detour.endLatExact && detour.endTurns === 0, 'sea path keeps exact endpoints', detour);
check.ok(Math.abs(detour.minLat - (AJACCIO[1] - 5)) < 1e-9, 'sea path keeps its detour waypoint', detour.minLat);

const cached = await run('detour', NICE, AJACCIO, { keepCache: true, title: 'Restyled' });
check.ok(cached.calls === 0 && cached.routed && cached.points === 141, 'settings edits reuse the cached sea path', cached);

const planeLeg = await run('detour', NICE, AJACCIO, { legMode: 'plane' });
const trainLeg = await run('detour', NICE, AJACCIO, { legMode: 'train' });
check.ok(planeLeg.calls === 0 && trainLeg.calls === 0 && !planeLeg.routed && !trainLeg.routed, 'only boat legs call the sea route', [planeLeg.calls, trainLeg.calls]);

const rejected = await run('reject', NICE, AJACCIO);
console.log('reject', JSON.stringify(rejected));
check.ok(rejected.calls === 1 && rejected.routed === false, 'a rejected sea route falls back with routed false', rejected);
check.ok(rejected.points >= 64 && Math.abs(rejected.distanceKm - rejected.direct) < 0.5 && rejected.startExact && rejected.endLatExact, 'fallback is the great-circle path', rejected);
const retried = await run('detour', NICE, AJACCIO, { keepCache: true });
check.ok(retried.calls === 1 && retried.routed === true, 'a failed sea route is not cached', retried);

const empty = await run('empty', NICE, AJACCIO);
check.ok(empty.routed === false && empty.points >= 64, 'an unusable sea route result falls back', empty);

const huge = await run('huge', [-9.1393, 38.7223], [2.1686, 41.3874], { dip: 4 });
console.log('huge', JSON.stringify(huge));
check.ok(huge.mockPoints === 5201 && huge.points <= 3000 && huge.points >= 2900, 'point cap enforced only when exceeded', [huge.mockPoints, huge.points]);
check.ok(huge.maxSegmentKm < 3, 'capped sea path stays dense along straight stretches', huge.maxSegmentKm);
check.ok(huge.routed && huge.startExact && huge.endLatExact && Math.abs(huge.distanceKm - huge.length) < 1e-6, 'capped sea path keeps endpoints and its own length', huge);
check.ok(Math.abs(huge.minLat - (38.7223 - 4)) < 0.01 && huge.distanceKm > huge.direct * 1.2, 'capped sea path keeps its shape instead of cutting the corner', [huge.minLat, huge.distanceKm, huge.direct]);

const wrapped = await run('wrapped', [178.4419, -18.1416], [-171.7667, -13.8333], { dip: 3 });
console.log('wrapped', JSON.stringify(wrapped));
check.ok(wrapped.routed && wrapped.maxJump < 1 && wrapped.endTurns === 1 && Math.abs(wrapped.lastLng - 188.2333) < 1e-9, 'wrapped sea longitudes are unwrapped across the antimeridian', wrapped);
check.ok(wrapped.startExact && wrapped.endLatExact && wrapped.points === 141, 'unwrapping keeps every sea point', wrapped);

const preAborted = await run('detour', NICE, AJACCIO, { abortAfter: 0, delay: 300 });
check.ok(preAborted.error === 'AbortError', 'aborting a sea route rejects with AbortError instead of falling back', preAborted);
const afterAbort = await run('detour', NICE, AJACCIO, { keepCache: true });
check.ok(afterAbort.calls === 1 && afterAbort.routed, 'an aborted sea route is not cached', afterAbort);

const passed = check.finish(errors);
await browser.close();
process.exit(passed ? 0 : 1);
