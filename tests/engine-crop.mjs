import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5182/dev/engine.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const [, , name = 'default', query = '', timesArg = '', sizeArg = '260', scaleArg = '2'] = process.argv;

const { browser, page, errors } = await launch({ width: 1200, height: 1040 });
let failed = false;
try {
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  const duration = await page.evaluate(() => window.__engine.duration);
  const times = timesArg.split(',').map((value) => (value.endsWith('%') ? (Number(value.slice(0, -1)) / 100) * duration : Number(value)));
  const columns = Math.min(4, times.length);
  const tiles = [];
  for (const t of times) {
    const tile = await page.evaluate(
      async ({ time, size, scale }) => {
        const engine = window.__engine;
        const state = window.__setTime(time);
        await engine.settle();
        const route = window.__route;
        const map = engine.map;
        const canvas = engine.canvas;
        const ratio = canvas.width / canvas.clientWidth;
        const center = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
        let focus = center;
        const leg = route[Math.max(0, state.legIndex)];
        if (leg && state.phase !== 'outro') {
          const coords = leg.coords;
          const lengths = [0];
          for (let i = 1; i < coords.length; i++) {
            const a = coords[i - 1];
            const b = coords[i];
            const rad = Math.PI / 180;
            const h =
              Math.sin(((b[1] - a[1]) * rad) / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(((b[0] - a[0]) * rad) / 2) ** 2;
            lengths.push(lengths[i - 1] + 2 * 6371.0088 * Math.asin(Math.min(1, Math.sqrt(h))));
          }
          const target = state.legProgress * lengths[lengths.length - 1];
          let index = 1;
          while (index < lengths.length - 1 && lengths[index] < target) index++;
          const f = (target - lengths[index - 1]) / Math.max(1e-9, lengths[index] - lengths[index - 1]);
          const lng = coords[index - 1][0] + (coords[index][0] - coords[index - 1][0]) * f;
          const lat = coords[index - 1][1] + (coords[index][1] - coords[index - 1][1]) * f;
          const c = map.getCenter();
          const near = lng + Math.round((c.lng - lng) / 360) * 360;
          const p = map.project([near, lat]);
          focus = { x: p.x, y: p.y };
        }
        const out = document.createElement('canvas');
        out.width = size * scale;
        out.height = size * scale;
        const context = out.getContext('2d');
        context.imageSmoothingEnabled = false;
        context.fillStyle = '#f0f';
        context.fillRect(0, 0, out.width, out.height);
        const sx = (focus.x - size / (2 * ratio)) * ratio;
        const sy = (focus.y - size / (2 * ratio)) * ratio;
        context.drawImage(canvas, sx, sy, size, size, 0, 0, out.width, out.height);
        context.strokeStyle = 'rgba(0,255,255,0.9)';
        context.lineWidth = 1;
        const mid = out.width / 2;
        context.beginPath();
        context.moveTo(mid - 14, mid);
        context.lineTo(mid - 4, mid);
        context.moveTo(mid + 4, mid);
        context.lineTo(mid + 14, mid);
        context.moveTo(mid, mid - 14);
        context.lineTo(mid, mid - 4);
        context.moveTo(mid, mid + 4);
        context.lineTo(mid, mid + 14);
        context.stroke();
        context.fillStyle = '#fff';
        context.font = '14px monospace';
        context.fillText(`t=${state.t.toFixed(2)} ${state.phase} p=${state.legProgress.toFixed(3)} z=${map.getZoom().toFixed(1)}`, 6, 16);
        return out.toDataURL('image/png');
      },
      { time: t, size: Number(sizeArg), scale: Number(scaleArg) },
    );
    tiles.push(tile);
  }
  const sheet = await page.evaluate(
    async ({ images, columns, cell }) => {
      const rows = Math.ceil(images.length / columns);
      const out = document.createElement('canvas');
      out.width = columns * cell;
      out.height = rows * cell;
      const context = out.getContext('2d');
      for (let i = 0; i < images.length; i++) {
        const image = new Image();
        image.src = images[i];
        await image.decode();
        context.drawImage(image, (i % columns) * cell, Math.floor(i / columns) * cell);
      }
      return out.toDataURL('image/png');
    },
    { images: tiles, columns, cell: Number(sizeArg) * Number(scaleArg) },
  );
  const file = `${OUT}engine-crop-${name}.png`;
  writeFileSync(file, Buffer.from(sheet.split(',')[1], 'base64'));
  console.log(file);
} catch (error) {
  failed = true;
  console.error(String(error));
}
if (errors.length) {
  failed = true;
  console.error('console errors:\n' + errors.slice(0, 8).join('\n'));
}
await browser.close();
process.exit(failed ? 1 : 0);
