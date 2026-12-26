import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5184/dev/hud.html';
const aspects = ['9:16', '4:5', '1:1', '16:9'];
const failures = [];
function check(label, condition, detail = '') {
  console.log(`${condition ? 'pass' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!condition) failures.push(label);
}

const { browser, page, errors } = await launch({ width: 1000, height: 1000 });
for (const aspect of aspects) {
  await page.goto(`${BASE}?${new URLSearchParams({ aspect, ui: '0' })}`);
  await page.evaluate(() => window.hudBench.ready);
  const stats = await page.evaluate(async () => {
    const bench = window.hudBench;
    const geometry = await import('/src/hud/geometry.ts');
    const labels = await import('/src/hud/labels.ts');
    const panels = await import('/src/hud/panels.ts');
    const { drawHud } = await import('/src/hud/index.ts');
    const view = bench.view();
    const safe = geometry.safeArea(view);
    const scale = geometry.stageScale(view);
    const hud = document.getElementById('hud');
    const ctx = hud.getContext('2d');
    const ratio = view.pixelRatio;
    const settings = bench.trip.settings;
    const radiusOf = (stop) => (stop.active ? 7.5 : 5.5) * scale;
    const inside = (rect) =>
      rect.x >= safe.x - 0.01 && rect.y >= safe.y - 0.01 &&
      rect.x + rect.w <= safe.x + safe.w + 0.01 && rect.y + rect.h <= safe.y + safe.h + 0.01;
    const result = {
      frames: 0, outside: 0, chipOverlaps: 0, markerOverlaps: 0, panelOverlaps: 0, bandLeaks: 0,
      jumps: 0, drawMs: 0, safe, worst: [],
    };
    const bands = [
      [0, Math.floor(safe.y * ratio)],
      [Math.ceil((safe.y + safe.h) * ratio), hud.height],
    ];
    const readBands = () => bands.map(([from, to]) => ctx.getImageData(0, from, hud.width, to - from).data);
    let previous = new Map();
    const step = 1 / 30;
    for (let t = 0; t <= bench.duration; t += step) {
      const frame = bench.frameAt(t);
      const stops = frame.stops.filter((stop) => stop.visible && stop.reveal > 0);
      const title = frame.titleOpacity > 0.01 ? panels.layoutTitle(ctx, bench.trip, safe, scale) : null;
      const distance = panels.layoutDistance(ctx, frame, bench.trip, safe, scale);
      const fixed = [];
      if (title) fixed.push({ rect: title.rect, weight: 3, owner: null });
      if (distance) fixed.push({ rect: distance.rect, weight: 3, owner: null });
      const chips = labels.placeChips(ctx, stops, true, safe, scale, radiusOf, fixed);
      result.frames += 1;
      for (const panel of fixed) if (!inside(panel.rect)) result.outside += 1;
      const current = new Map();
      for (let a = 0; a < chips.length; a += 1) {
        const chip = chips[a];
        current.set(chip.stop.index, { x: chip.rect.x, y: chip.rect.y, sx: chip.stop.x, sy: chip.stop.y, active: chip.active });
        if (!inside(chip.rect)) result.outside += 1;
        for (let b = a + 1; b < chips.length; b += 1) {
          if (geometry.overlapArea(chip.rect, chips[b].rect) > 0.5) {
            result.chipOverlaps += 1;
            if (result.worst.length < 5) result.worst.push(`t=${t.toFixed(2)} chips ${chip.name} / ${chips[b].name}`);
          }
        }
        for (const stop of stops) {
          const radius = radiusOf(stop);
          const box = { x: stop.x - radius, y: stop.y - radius, w: radius * 2, h: radius * 2 };
          if (geometry.overlapArea(chip.rect, box) > 0.5) {
            result.markerOverlaps += 1;
            if (result.worst.length < 5) result.worst.push(`t=${t.toFixed(2)} chip ${chip.name} over marker ${stop.stop.name}`);
          }
        }
        for (const panel of fixed) {
          if (geometry.overlapArea(chip.rect, panel.rect) > 0.5) {
            result.panelOverlaps += 1;
            if (result.worst.length < 5) result.worst.push(`t=${t.toFixed(2)} chip ${chip.name} over panel`);
          }
        }
        const before = previous.get(chip.stop.index);
        if (before && before.active === chip.active) {
          const moved = Math.hypot(chip.rect.x - before.x - (chip.stop.x - before.sx), chip.rect.y - before.y - (chip.stop.y - before.sy));
          if (moved > 6) result.jumps += 1;
        }
      }
      previous = current;
      const began = performance.now();
      drawHud(ctx, frame, bench.trip, view);
      result.drawMs += performance.now() - began;
      const full = readBands();
      settings.showLabels = false;
      settings.showTitle = false;
      settings.showDistance = false;
      drawHud(ctx, frame, bench.trip, view);
      const bare = readBands();
      settings.showLabels = true;
      settings.showTitle = true;
      settings.showDistance = true;
      let leak = false;
      const solidRun = 24;
      for (let band = 0; band < full.length && !leak; band += 1) {
        const a = full[band];
        const b = bare[band];
        const rows = a.length / 4 / hud.width;
        for (let row = 0; row < rows && !leak; row += 1) {
          let run = 0;
          for (let column = 0; column < hud.width; column += 1) {
            const offset = (row * hud.width + column) * 4 + 3;
            run = a[offset] - b[offset] > 150 ? run + 1 : 0;
            if (run >= solidRun) {
              leak = true;
              break;
            }
          }
        }
      }
      if (leak) {
        result.bandLeaks += 1;
        if (result.worst.length < 5) result.worst.push(`t=${t.toFixed(2)} solid overlay pixels inside a reserved band`);
      }
    }
    result.drawMs /= result.frames;
    return result;
  });
  console.log(`\n${aspect}  frames=${stats.frames}  safe=${JSON.stringify(stats.safe)}  draw=${stats.drawMs.toFixed(2)} ms  jumps=${stats.jumps}`);
  if (stats.worst.length > 0) console.log(stats.worst.join('\n'));
  check(`${aspect} chips and panels inside safe area`, stats.outside === 0, String(stats.outside));
  check(`${aspect} chips never overlap each other`, stats.chipOverlaps === 0, String(stats.chipOverlaps));
  check(`${aspect} chips never cover markers`, stats.markerOverlaps === 0, String(stats.markerOverlaps));
  check(`${aspect} chips never cover title or counter`, stats.panelOverlaps === 0, String(stats.panelOverlaps));
  check(`${aspect} no chip or panel pixels in reserved bands`, stats.bandLeaks === 0, String(stats.bandLeaks));
  check(`${aspect} draw under 4 ms`, stats.drawMs < 4, stats.drawMs.toFixed(2));
}
await browser.close();
check('no console errors', errors.length === 0, errors.join(' | '));
console.log(failures.length === 0 ? '\nALL PASSED' : `\nFAILED: ${failures.join('; ')}`);
process.exit(failures.length === 0 ? 0 : 1);
