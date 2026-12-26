import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5184/dev/hud.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const longTitle = 'Seventeen thousand kilometres across three continents by road, rail and sea with no plan at all';
const longSubtitle = 'An unreasonably long subtitle that should wrap onto a second line and then shrink until it fits properly';
const cases = [
  { name: 'mode-plane', query: { t: '8', mode: 'plane' } },
  { name: 'mode-car', query: { t: '8', mode: 'car' } },
  { name: 'mode-train', query: { t: '8', mode: 'train' } },
  { name: 'mode-boat', query: { t: '8', mode: 'boat' } },
  { name: 'mode-walk', query: { t: '8', mode: 'walk' } },
  { name: 'mode-none', query: { t: '21.5' } },
  { name: 'long-title-916', query: { t: '1.4', title: longTitle, subtitle: longSubtitle } },
  { name: 'long-title-169', query: { t: '1.4', aspect: '16:9', title: longTitle, subtitle: longSubtitle, bg: 'bright' } },
  { name: 'title-only', query: { t: '1.4', subtitle: '', bg: 'satellite' } },
  { name: 'subtitle-only', query: { t: '1.4', title: '', bg: 'bright' } },
  { name: 'no-title-text', query: { t: '1.4', title: '', subtitle: '' } },
  { name: 'miles-white', query: { t: '14.3', units: 'mi', color: '#ffffff', bg: 'bright' } },
  { name: 'navy-noflags', query: { t: '14.3', color: '#0b1f5c', showFlags: '0', bg: 'dark' } },
  { name: 'named-color', query: { t: '10.4', color: 'gold', bg: 'satellite' } },
  { name: 'no-labels', query: { t: '14.3', showLabels: '0', showDistance: '0', showTitle: '0' } },
];

const { browser, page, errors } = await launch({ width: 1000, height: 1000 });
for (const item of cases) {
  const query = new URLSearchParams({ ui: '0', ...item.query });
  await page.goto(`${BASE}?${query}`);
  await page.evaluate(() => window.hudBench.ready);
  const data = await page.evaluate(() => {
    const background = document.getElementById('background');
    const hud = document.getElementById('hud');
    const merged = document.createElement('canvas');
    merged.width = hud.width;
    merged.height = hud.height;
    const ctx = merged.getContext('2d');
    ctx.drawImage(background, 0, 0);
    ctx.drawImage(hud, 0, 0);
    return merged.toDataURL('image/png');
  });
  writeFileSync(`${OUT}detail-${item.name}.png`, Buffer.from(data.split(',')[1], 'base64'));
  console.log(`saved detail-${item.name}.png`);
}
await browser.close();
if (errors.length > 0) console.log('console errors:', errors);
console.log(errors.length > 0 ? 'FAILED' : 'OK');
process.exit(errors.length > 0 ? 1 : 0);
