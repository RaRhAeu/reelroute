import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const only = process.argv[2] ?? '';
const failures = [];
const notes = [];

function check(condition, message) {
  if (condition) return;
  failures.push(message);
  console.error(`FAIL ${message}`);
}

function isNetworkNoise(text) {
  return /AJAXError|Failed to load resource|ERR_INTERNET|ERR_NETWORK|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED|Failed to fetch/.test(text);
}

async function open(page, query) {
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
}

async function sweep(page) {
  return page.evaluate(() => {
    const engine = window.__engine;
    const map = engine.map;
    const duration = engine.duration;
    const step = 1 / 30;
    const rows = [];
    let cost = 0;
    let count = 0;
    for (let i = 0; i * step <= duration + step; i++) {
      const t = Math.min(duration, i * step);
      const before = performance.now();
      const state = engine.seek(t);
      cost += performance.now() - before;
      count++;
      const center = map.getCenter();
      const point = map.project(center);
      rows.push({
        t,
        lng: center.lng,
        lat: center.lat,
        zoom: map.getZoom(),
        bearing: map.getBearing(),
        pitch: map.getPitch(),
        phase: state.phase,
        leg: state.legIndex,
        progress: state.legProgress,
        km: state.traveledKm,
        totalKm: state.totalKm,
        title: state.titleOpacity,
        reveals: state.stops.map((s) => s.reveal),
        active: state.stops.findIndex((s) => s.active),
        cx: point.x,
        cy: point.y,
      });
    }
    return { rows, duration, average: cost / count, width: engine.canvas.clientWidth, height: engine.canvas.clientHeight };
  });
}

function analyse(name, data, legCount) {
  const { rows, duration } = data;
  const rad = Math.PI / 180;
  const worst = { px: 0, zoom: 0, bearing: 0, pitch: 0, pxAt: 0, zoomAt: 0, bearingAt: 0 };
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1];
    const b = rows[i];
    let dLng = b.lng - a.lng;
    dLng -= Math.round(dLng / 360) * 360;
    const meanLat = ((a.lat + b.lat) / 2) * rad;
    const km = Math.hypot(dLng * Math.cos(meanLat), b.lat - a.lat) * 111.195;
    const zoom = Math.min(a.zoom, b.zoom);
    const kmPerPixel = (40075.017 * Math.cos(meanLat)) / (512 * Math.pow(2, zoom));
    const px = km / kmPerPixel;
    let dBearing = b.bearing - a.bearing;
    dBearing -= Math.round(dBearing / 360) * 360;
    if (px > worst.px) {
      worst.px = px;
      worst.pxAt = b.t;
    }
    if (Math.abs(b.zoom - a.zoom) > worst.zoom) {
      worst.zoom = Math.abs(b.zoom - a.zoom);
      worst.zoomAt = b.t;
    }
    if (Math.abs(dBearing) > worst.bearing) {
      worst.bearing = Math.abs(dBearing);
      worst.bearingAt = b.t;
    }
    worst.pitch = Math.max(worst.pitch, Math.abs(b.pitch - a.pitch));
    check(b.km >= a.km - 1e-6, `${name}: traveledKm decreased at t=${b.t.toFixed(2)}`);
    for (let k = 0; k < b.reveals.length; k++) check(b.reveals[k] >= a.reveals[k] - 1e-9, `${name}: reveal ${k} decreased at t=${b.t.toFixed(2)}`);
    check(b.title <= a.title + 1e-9, `${name}: titleOpacity increased at t=${b.t.toFixed(2)}`);
  }
  console.log(
    `${name}: duration ${duration.toFixed(2)}s frames ${rows.length} seek avg ${data.average.toFixed(3)}ms | worst per 1/30s: pan ${worst.px.toFixed(1)}px@${worst.pxAt.toFixed(2)} zoom ${worst.zoom.toFixed(3)}@${worst.zoomAt.toFixed(2)} bearing ${worst.bearing.toFixed(2)}deg@${worst.bearingAt.toFixed(2)} pitch ${worst.pitch.toFixed(2)}deg`,
  );
  check(worst.px < 26, `${name}: camera pan jump ${worst.px.toFixed(1)}px at t=${worst.pxAt.toFixed(2)}`);
  check(worst.zoom < 0.16, `${name}: zoom jump ${worst.zoom.toFixed(3)} at t=${worst.zoomAt.toFixed(2)}`);
  check(worst.bearing < 1.6, `${name}: bearing jump ${worst.bearing.toFixed(2)} at t=${worst.bearingAt.toFixed(2)}`);
  check(worst.pitch < 2.2, `${name}: pitch jump ${worst.pitch.toFixed(2)}`);
  check(data.average < 2, `${name}: seek average ${data.average.toFixed(3)}ms`);
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (rows.length > 2) {
    check(first.phase === 'intro', `${name}: first phase is ${first.phase}`);
    check(Math.abs(first.title - 1) < 1e-9, `${name}: title opacity at start is ${first.title}`);
  }
  if (legCount > 0) {
    check(last.phase === 'outro', `${name}: last phase is ${last.phase}`);
    check(last.title === 0, `${name}: title opacity at end is ${last.title}`);
    check(Math.abs(last.km - last.totalKm) < 1e-6, `${name}: traveled ${last.km} of ${last.totalKm} at end`);
    check(last.reveals.every((r) => r === 1), `${name}: stops not all revealed at end`);
    check(last.active === legCount, `${name}: active stop at end is ${last.active}`);
    const phases = rows.map((r) => r.phase).filter((p, i, all) => i === 0 || all[i - 1] !== p);
    check(phases.filter((p) => p === 'travel').length === legCount, `${name}: travel phase count ${phases.join(',')}`);
    const introEnd = rows.find((r) => r.phase !== 'intro');
    check(introEnd && introEnd.title < 0.02, `${name}: title still visible when travel begins`);
    check(introEnd && introEnd.reveals[0] === 1, `${name}: first stop not revealed when travel begins`);
  }
  return worst;
}

async function pixelStats(page) {
  return page.evaluate(() => {
    const canvas = window.__engine.canvas;
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const context = copy.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, 0);
    const data = context.getImageData(0, 0, copy.width, copy.height).data;
    let minAlpha = 255;
    let hash = 2166136261;
    let lit = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < minAlpha) minAlpha = data[i + 3];
      if (data[i] + data[i + 1] + data[i + 2] > 40) lit++;
      hash = Math.imul(hash ^ data[i], 16777619);
      hash = Math.imul(hash ^ data[i + 1], 16777619);
      hash = Math.imul(hash ^ data[i + 2], 16777619);
    }
    return { minAlpha, hash: hash >>> 0, lit: lit / (data.length / 4), width: canvas.width, height: canvas.height };
  });
}

async function frameDiff(page, tA, tB) {
  return page.evaluate(
    async ({ tA, tB }) => {
      const engine = window.__engine;
      const grab = async (t) => {
        engine.seek(t);
        await engine.settle();
        const canvas = engine.canvas;
        const copy = document.createElement('canvas');
        copy.width = canvas.width;
        copy.height = canvas.height;
        const context = copy.getContext('2d', { willReadFrequently: true });
        context.drawImage(canvas, 0, 0);
        return context.getImageData(0, 0, copy.width, copy.height).data;
      };
      const first = await grab(tA);
      const other = await grab(tB);
      const second = await grab(tA);
      let different = 0;
      let maxDelta = 0;
      let moved = 0;
      for (let i = 0; i < first.length; i++) {
        const delta = Math.abs(first[i] - second[i]);
        if (delta > 0) different++;
        if (delta > maxDelta) maxDelta = delta;
        if (first[i] !== other[i]) moved++;
      }
      return { different, maxDelta, moved };
    },
    { tA, tB },
  );
}

const scenarios = [
  { name: 'default', query: 'style=dark&labels=0', legs: 3 },
  { name: 'default-norotate', query: 'style=dark&labels=0&rotate=0&pitch=0', legs: 3 },
  { name: 'antimeridian', query: 'trip=antimeridian&style=dark&labels=0', legs: 2 },
  { name: 'dateline', query: 'trip=dateline&style=dark&labels=0', legs: 1 },
  { name: 'shortcar', query: 'trip=shortcar&style=dark&labels=0', legs: 1 },
  { name: 'longflight', query: 'trip=longflight&style=dark&labels=0', legs: 2 },
  { name: 'north', query: 'trip=north&style=dark&labels=0', legs: 2 },
  { name: 'cars', query: 'trip=cars&style=dark&labels=0', legs: 2 },
  { name: 'mixed', query: 'trip=mixed&style=dark&labels=0', legs: 3 },
  { name: 'arcs', query: 'trip=arcs&style=dark&labels=0', legs: 3 },
  { name: 'many', query: 'trip=many&style=dark&labels=0', legs: 33 },
  { name: 'fast', query: 'style=dark&labels=0&speed=2.5&pitch=60&zoom=1', legs: 3 },
  { name: 'single', query: 'trip=single&style=dark&labels=0', legs: 0 },
  { name: 'empty', query: 'trip=empty&style=dark&labels=0', legs: 0 },
].filter((s) => !only || s.name === only || only === 'core');

const { browser, page, errors } = await launch({ width: 1200, height: 1040 });
try {
  for (const scenario of scenarios) {
    await open(page, scenario.query);
    const data = await sweep(page);
    analyse(scenario.name, data, scenario.legs);
    if (scenario.name === 'empty') check(data.duration === 0, `empty: duration ${data.duration}`);
    if (scenario.name === 'single') {
      check(Math.abs(data.duration - 4.4) < 1e-6, `single: duration ${data.duration}`);
      check(data.rows[data.rows.length - 1].phase === 'arrive', `single: last phase ${data.rows[data.rows.length - 1].phase}`);
    }
    if (scenario.legs > 0) {
      const expected = await page.evaluate(() => window.__route.reduce((sum, leg) => sum + leg.distanceKm, 0));
      const total = data.rows[data.rows.length - 1].totalKm;
      check(Math.abs(total - expected) < 1e-6, `${scenario.name}: totalKm ${total} is not the sum of distanceKm ${expected}`);
    }
    if (scenario.name === 'cars') {
      const paint = await page.evaluate(async () => {
        const engine = window.__engine;
        const sample = async (t) => {
          engine.seek(t);
          await engine.settle();
          const canvas = engine.canvas;
          const copy = document.createElement('canvas');
          copy.width = canvas.width;
          copy.height = canvas.height;
          const context = copy.getContext('2d', { willReadFrequently: true });
          context.drawImage(canvas, 0, 0);
          const data = context.getImageData(0, 0, copy.width, copy.height).data;
          let blue = 0;
          let pink = 0;
          let white = 0;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i];
            const g = data[i + 1];
            const b = data[i + 2];
            if (b > 150 && r < 110 && g < 160 && b - r > 80) blue++;
            if (r > 180 && b > 90 && g < 110 && r - g > 100) pink++;
            if (r > 235 && g > 235 && b > 235) white++;
          }
          return { blue, pink, white };
        };
        const first = await sample(4.5);
        const second = await sample(8.2);
        engine.setCustomModel('car', null);
        const fallback = await sample(8.2);
        engine.setCustomModel('car', window.__customCar);
        const restored = await sample(8.2);
        return { first, second, fallback, restored };
      });
      console.log(`cars: default leg ${JSON.stringify(paint.first)} flagged leg ${JSON.stringify(paint.second)} flagged without model ${JSON.stringify(paint.fallback)} restored ${JSON.stringify(paint.restored)}`);
      check(paint.first.blue > 400 && paint.first.pink < 20, `cars: default car leg should be painted in carColor ${JSON.stringify(paint.first)}`);
      check(paint.second.pink > 400 && paint.second.blue < 20, `cars: flagged leg should show the custom model ${JSON.stringify(paint.second)}`);
      check(paint.fallback.pink < 20 && paint.fallback.blue < 20 && paint.fallback.white > 300, `cars: flagged leg without a model should fall back to the white car ${JSON.stringify(paint.fallback)}`);
      check(paint.restored.pink > 400, `cars: custom model not restored ${JSON.stringify(paint.restored)}`);
    }
    const mid = data.duration * 0.5;
    await page.evaluate(async (t) => {
      window.__engine.seek(t);
      await window.__engine.settle();
    }, mid);
    const stats = await pixelStats(page);
    check(stats.width === 1080 && stats.height === 1920, `${scenario.name}: backing store ${stats.width}x${stats.height}`);
    check(stats.minAlpha === 255, `${scenario.name}: canvas min alpha ${stats.minAlpha}`);
  }

  if (!only || only === 'core') {
    await open(page, 'style=dark&labels=0');
    const duration = await page.evaluate(() => window.__engine.duration);
    for (const f of [0, 0.02, 0.11, 0.3, 0.55, 0.8, 0.93, 1]) {
      await page.evaluate(async (t) => {
        window.__engine.seek(t);
        await window.__engine.settle();
      }, f * duration);
      const stats = await pixelStats(page);
      check(stats.minAlpha === 255, `opaque: min alpha ${stats.minAlpha} at ${(f * duration).toFixed(2)}`);
      check(stats.lit > 0.02, `opaque: frame nearly black at ${(f * duration).toFixed(2)} lit=${stats.lit.toFixed(3)}`);
    }
    for (const [tA, tB] of [
      [4.0, 9.5],
      [9.5, 15.0],
      [1.0, 20.5],
    ]) {
      const diff = await frameDiff(page, tA, tB);
      const share = diff.different / (1080 * 1920 * 4);
      console.log(`basemap revisit t=${tA} after t=${tB}: differing bytes ${diff.different} (${(share * 100).toFixed(4)}%) max delta ${diff.maxDelta}`);
      check(share < 0.002, `basemap revisit: ${diff.different} bytes differ at t=${tA}`);
      check(diff.moved > 1000, `basemap revisit: frames at ${tA} and ${tB} are identical`);
    }
    {
      const blank = await launch({ width: 1200, height: 1040 });
      await blank.page.route(/openfreemap\.org|nasa\.gov/, (route) => route.abort());
      await open(blank.page, 'style=dark&labels=0');
      for (const [tA, tB] of [
        [4.0, 9.5],
        [9.5, 15.0],
        [2.2, 20.5],
        [13.9, 6.0],
        [21.0, 3.0],
      ]) {
        const diff = await frameDiff(blank.page, tA, tB);
        const share = diff.different / (1080 * 1920 * 4);
        console.log(`revisit (engine layers only) t=${tA} after t=${tB}: differing bytes ${diff.different} (${(share * 100).toFixed(4)}%) max delta ${diff.maxDelta}`);
        check(share < 0.0005, `determinism: ${diff.different} bytes differ at t=${tA} (max ${diff.maxDelta})`);
        check(diff.moved > 1000, `determinism: frames at ${tA} and ${tB} are identical`);
      }
      const stats = await pixelStats(blank.page);
      check(stats.minAlpha === 255, `fallback style: min alpha ${stats.minAlpha}`);
      await blank.page.locator('#stage').screenshot({ path: `${OUT}engine-fallback-style.png` });
      await blank.browser.close();
    }
    const pure = await page.evaluate(() => {
      const engine = window.__engine;
      const a = JSON.stringify(engine.seek(7.77));
      engine.seek(18.2);
      engine.seek(0.4);
      const b = JSON.stringify(engine.seek(7.77));
      const clampedLow = engine.seek(-5).t;
      const clampedHigh = engine.seek(1e6).t;
      return { same: a === b, clampedLow, clampedHigh, duration: engine.duration };
    });
    check(pure.same, 'seek: FrameState differs for the same t');
    check(pure.clampedLow === 0 && pure.clampedHigh === pure.duration, `seek: clamp ${pure.clampedLow} ${pure.clampedHigh}`);

    const cheap = await page.evaluate(async () => {
      const engine = window.__engine;
      const trip = window.__trip;
      const route = window.__route;
      let styleLoads = 0;
      engine.map.on('style.load', () => styleLoads++);
      const timed = async (mutate) => {
        const next = { ...trip, settings: { ...trip.settings } };
        mutate(next);
        const before = performance.now();
        await engine.setTrip(next, route);
        return performance.now() - before;
      };
      const color = await timed((t) => {
        t.settings.lineColor = '#00e5ff';
        t.settings.lineWidth = 7;
      });
      const speed = await timed((t) => {
        t.settings.speed = 2;
        t.settings.pitch = 20;
      });
      const durationFast = engine.duration;
      const flag = await timed((t) => {
        t.legs = t.legs.map((leg, i) => (i === 1 ? { ...leg, customVehicle: true } : leg));
      });
      const loadsBefore = styleLoads;
      const style = await timed((t) => {
        t.settings.mapStyle = 'light';
      });
      const layers = ['rr-space', 'rr-route-active', 'rr-route-done', 'rr-route-ghost', 'rr-stops-dots', 'rr-vehicle'].map((id) => Boolean(engine.map.getLayer(id)));
      engine.seek(6);
      await engine.settle();
      return { color, speed, flag, style, durationFast, loadsBefore, styleLoads, layers, order: engine.map.getLayersOrder() };
    });
    console.log(
      `setTrip cheap path: color ${cheap.color.toFixed(1)}ms speed ${cheap.speed.toFixed(1)}ms flag ${cheap.flag.toFixed(1)}ms | style switch ${cheap.style.toFixed(0)}ms`,
    );
    check(cheap.loadsBefore === 0, `cheap path reloaded the style ${cheap.loadsBefore} times`);
    check(cheap.styleLoads === 1, `style switch loads ${cheap.styleLoads}`);
    check(cheap.color < 120 && cheap.speed < 120 && cheap.flag < 120, 'cheap path too slow');
    check(cheap.layers.every(Boolean), `layers missing after style switch ${cheap.layers}`);
    check(cheap.order[cheap.order.length - 1] === 'rr-space', `space fill is not the top layer: ${cheap.order[cheap.order.length - 1]}`);
    check(cheap.order[cheap.order.length - 2] === 'rr-vehicle', `vehicle layer is not directly below it: ${cheap.order[cheap.order.length - 2]}`);
    check(cheap.durationFast < duration, `speed change did not shorten the timeline ${cheap.durationFast} vs ${duration}`);
    await page.locator('#stage').screenshot({ path: `${OUT}engine-switch-light.png` });
    const statsLight = await pixelStats(page);
    check(statsLight.minAlpha === 255, `style switch: min alpha ${statsLight.minAlpha}`);

    for (const style of ['streets', 'satellite', 'dark']) {
      const result = await page.evaluate(async (mapStyle) => {
        const engine = window.__engine;
        const trip = window.__trip;
        await engine.setTrip({ ...trip, settings: { ...trip.settings, mapStyle, showMapBorders: true, showMapCountries: true, mapCities: 'all' } }, window.__route);
        engine.seek(9.6);
        await engine.settle();
        return { active: Boolean(engine.map.getLayer('rr-route-active')), vehicle: Boolean(engine.map.getLayer('rr-vehicle')) };
      }, style);
      check(result.active && result.vehicle, `style ${style}: engine layers missing`);
      const stats = await pixelStats(page);
      check(stats.minAlpha === 255, `style ${style}: min alpha ${stats.minAlpha}`);
      await page.locator('#stage').screenshot({ path: `${OUT}engine-switch-${style}.png` });
    }

    for (const [width, height] of [
      [1080, 1080],
      [1920, 1080],
      [1080, 1350],
      [1080, 1920],
    ]) {
      const sized = await page.evaluate(
        async ({ width, height }) => {
          const engine = window.__engine;
          engine.setSize({ width, height });
          const stage = document.getElementById('stage');
          stage.style.width = `${width / 2}px`;
          stage.style.height = `${height / 2}px`;
          const state = engine.seek(engine.duration);
          await engine.settle();
          const canvas = engine.canvas;
          const inside = state.stops.every((s) => s.x > 0 && s.x < width / 2 && s.y > 0 && s.y < height / 2 && s.visible);
          return { w: canvas.width, h: canvas.height, cw: canvas.clientWidth, ch: canvas.clientHeight, inside, duration: engine.duration };
        },
        { width, height },
      );
      check(sized.w === width && sized.h === height, `setSize ${width}x${height}: backing ${sized.w}x${sized.h}`);
      check(sized.cw === width / 2 && sized.ch === height / 2, `setSize ${width}x${height}: css ${sized.cw}x${sized.ch}`);
      check(sized.inside, `setSize ${width}x${height}: outro does not fit all stops`);
      const stats = await pixelStats(page);
      check(stats.minAlpha === 255, `setSize ${width}x${height}: min alpha ${stats.minAlpha}`);
      await page.locator('#stage').screenshot({ path: `${OUT}engine-size-${width}x${height}.png` });
    }

    const settleCost = await page.evaluate(async () => {
      const engine = window.__engine;
      const before = performance.now();
      let frames = 0;
      for (let t = 5; t < 7; t += 1 / 30) {
        engine.seek(t);
        await engine.settle();
        frames++;
      }
      return (performance.now() - before) / frames;
    });
    console.log(`seek + settle average ${settleCost.toFixed(1)}ms per frame (dark style, warm tiles)`);
  }
} catch (error) {
  failures.push(String(error));
  console.error(String(error));
}
const real = errors.filter((text) => !isNetworkNoise(text));
const noise = errors.length - real.length;
if (noise) notes.push(`${noise} network errors from tile servers were ignored`);
if (real.length) {
  failures.push(`console errors: ${real.slice(0, 5).join(' | ')}`);
  console.error('console errors:\n' + real.slice(0, 10).join('\n'));
}
await browser.close();
for (const note of notes) console.log(`note: ${note}`);
console.log(failures.length ? `\n${failures.length} FAILURES` : '\nALL CHECKS PASSED');
process.exit(failures.length ? 1 : 0);
