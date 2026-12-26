import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const [, , mode = 'timeline', name = 'sweep', query = '', fromArg = '0', toArg = '7.5', stepArg = '0.1'] = process.argv;

const { browser, page, errors } = await launch({ width: 1200, height: 1040 });
await page.goto(`${BASE}?${query}`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });

const sheet = await page.evaluate(
  async ({ mode, from, to, step }) => {
    const engine = window.__engine;
    const map = engine.map;
    const cellW = 150;
    const cellH = 267;
    const frames = [];
    const grab = async (label) => {
      const bitmap = await createImageBitmap(engine.canvas);
      frames.push({ bitmap, label });
    };
    if (mode === 'timeline') {
      for (let t = from; t <= to + 1e-9; t += step) {
        engine.seek(t);
        await engine.settle();
        await grab(`t=${t.toFixed(1)} z=${map.getZoom().toFixed(1)}`);
      }
    } else if (mode === 'realtime') {
      await new Promise((resolve) => {
        const start = performance.now();
        let next = from;
        const tick = () => {
          const t = from + (performance.now() - start) / 1000;
          if (t > to) return resolve();
          if (t >= next) {
            next += step;
            frames.push({ pending: createImageBitmap(engine.canvas), label: `t=${t.toFixed(1)} z=${map.getZoom().toFixed(1)}` });
          }
          engine.seek(t);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      for (const frame of frames) frame.bitmap = await frame.pending;
    } else {
      const [lng, lat] = mode.split(':')[1].split(',').map(Number);
      engine.seek(engine.duration);
      for (let zoom = from; zoom <= to + 1e-9; zoom += step) {
        map.jumpTo({ center: [lng, lat], zoom, bearing: 0, pitch: 0 });
        await engine.settle();
        await grab(`z=${zoom.toFixed(2)}`);
      }
    }
    const columns = Math.min(12, frames.length);
    const rows = Math.ceil(frames.length / columns);
    const out = document.createElement('canvas');
    out.width = columns * cellW;
    out.height = rows * cellH;
    const context = out.getContext('2d');
    context.font = '11px monospace';
    frames.forEach((frame, i) => {
      const x = (i % columns) * cellW;
      const y = Math.floor(i / columns) * cellH;
      context.drawImage(frame.bitmap, x, y, cellW, cellH);
      context.fillStyle = 'rgba(0,0,0,0.6)';
      context.fillRect(x, y, 86, 14);
      context.fillStyle = '#fff';
      context.fillText(frame.label, x + 3, y + 11);
    });
    return out.toDataURL('image/jpeg', 0.9);
  },
  { mode, from: Number(fromArg), to: Number(toArg), step: Number(stepArg) },
);
const file = `${OUT}engine-${name}.jpg`;
writeFileSync(file, Buffer.from(sheet.split(',')[1], 'base64'));
console.log(file);
const real = errors.filter((text) => !/AJAXError|Failed to load resource|ERR_/.test(text));
if (real.length) console.log('console errors', real.slice(0, 5));
await browser.close();
