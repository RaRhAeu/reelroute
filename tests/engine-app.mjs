import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const url = process.argv[2] ?? 'http://127.0.0.1:5173/?demo';
const fractions = (process.argv[3] ?? '0.08,0.16,0.24,0.32,0.4,0.5,0.6,0.7,0.8,0.88').split(',').map(Number);

const { browser, page, errors } = await launch({ width: 1440, height: 1000 });
await page.goto(url);
await page.waitForFunction(() => window.__reelroute && window.__reelroute.player.snapshot().ready && !window.__reelroute.player.snapshot().routing, null, { timeout: 120000 });
await page.waitForTimeout(1500);
const info = await page.evaluate(() => {
  const { player, store } = window.__reelroute;
  const trip = store.get();
  return {
    duration: player.snapshot().duration,
    stops: trip.stops.map((s) => s.name),
    legs: trip.legs.map((l) => `${l.mode}${l.customVehicle ? '*' : ''}`),
    settings: trip.settings,
    hasEngine: Boolean(player.engine),
  };
});
console.log(JSON.stringify(info));
const tiles = [];
for (const f of fractions) {
  const tile = await page.evaluate(async (fraction) => {
    const { player } = window.__reelroute;
    const engine = player.engine;
    const t = fraction * engine.duration;
    player.pause();
    player.seek(t);
    const state = engine.seek(t);
    await engine.settle();
    const canvas = engine.canvas;
    const out = document.createElement('canvas');
    out.width = 360;
    out.height = 640;
    const context = out.getContext('2d');
    context.drawImage(canvas, 0, 0, 360, 640);
    context.fillStyle = '#fff';
    context.font = '14px monospace';
    context.fillText(`t=${state.t.toFixed(1)} ${state.phase} leg${state.legIndex} ${state.mode} p=${state.legProgress.toFixed(2)} z=${engine.map.getZoom().toFixed(1)}`, 6, 16);
    return out.toDataURL('image/jpeg', 0.9);
  }, f);
  tiles.push(tile);
}
const sheet = await page.evaluate(async (images) => {
  const columns = 5;
  const rows = Math.ceil(images.length / columns);
  const out = document.createElement('canvas');
  out.width = columns * 360;
  out.height = rows * 640;
  const context = out.getContext('2d');
  for (let i = 0; i < images.length; i++) {
    const image = new Image();
    image.src = images[i];
    await image.decode();
    context.drawImage(image, (i % columns) * 360, Math.floor(i / columns) * 640);
  }
  return out.toDataURL('image/jpeg', 0.88);
}, tiles);
writeFileSync(`${OUT}engine-app-sheet.jpg`, Buffer.from(sheet.split(',')[1], 'base64'));
await page.screenshot({ path: `${OUT}engine-app-page.png` });
console.log('errors', errors.filter((e) => !/AJAXError|Failed to load resource|ERR_/.test(e)).slice(0, 5));
await browser.close();
