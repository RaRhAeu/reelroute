import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5184/dev/hud.html';
const OUT = new URL('./out/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

const sizes = { '9:16': [540, 960], '4:5': [540, 675], '1:1': [540, 540], '16:9': [960, 540] };
const requested = process.argv.slice(2);
const shots = [];
for (const aspect of Object.keys(sizes)) {
  for (const bg of ['dark', 'bright', 'satellite']) {
    for (const t of [1.2, 2.9, 5.6, 6.9, 10.4, 14.3, 19.5, 21.2]) shots.push({ aspect, bg, t });
  }
}
const summaries = {
  'summary-none': '',
  'summary-one': 'Apple watches lost:2',
  'summary-two': 'Apple watches lost:2|Sunsets watched:a lot',
  'summary-four': 'Apple watches lost:2|Sunsets watched:a lot|Ferries missed in the pouring rain at night:1|Budget:\u20ac1 250 000 000',
};
for (const aspect of Object.keys(sizes)) {
  for (const [tag, sections] of Object.entries(summaries)) {
    for (const summary of ['1.6', '4']) shots.push({ aspect, bg: 'satellite', t: 21.2, tag: `${tag}-${summary.replace('.', '_')}`, extra: { summary, sections } });
  }
}

const { browser, page, errors } = await launch({ width: 1000, height: 1000 });
let failed = false;
for (const shot of shots) {
  const name = `hud-${shot.aspect.replace(':', 'x')}-${shot.bg}-${shot.tag ?? String(shot.t).replace('.', '_')}`;
  if (requested.length > 0 && !requested.some((filter) => name.includes(filter))) continue;
  const [width, height] = sizes[shot.aspect];
  const query = new URLSearchParams({ aspect: shot.aspect, bg: shot.bg, t: String(shot.t), ui: '0', ...shot.extra });
  await page.goto(`${BASE}?${query}`);
  await page.evaluate(() => window.hudBench.ready);
  const first = await page.evaluate(() => document.getElementById('hud').toDataURL());
  const second = await page.evaluate((t) => {
    window.hudBench.setTime(0.3);
    window.hudBench.setTime(17);
    window.hudBench.setTime(t);
    return document.getElementById('hud').toDataURL();
  }, shot.t);
  if (first !== second) {
    failed = true;
    console.log(`NOT DETERMINISTIC ${name}`);
  }
  await page.screenshot({ path: `${OUT}${name}.png`, clip: { x: 0, y: 0, width, height } });
  console.log(`saved ${name}.png`);
}
await browser.close();
if (errors.length > 0) {
  failed = true;
  console.log('console errors:', errors);
}
console.log(failed ? 'FAILED' : 'OK');
process.exit(failed ? 1 : 0);
