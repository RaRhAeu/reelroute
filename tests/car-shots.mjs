import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const out = process.argv[2] ?? 'tests/out/cars';
const variants = (process.argv[3] ?? 'car').split(',');
const views = (process.argv[4] ?? 'iso,side,front,rear,top,map').split(',');
const size = process.argv[5] ?? '520';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 900, height: 620 });
for (const variant of variants) {
  for (const view of views) {
    const [model, extra = ''] = variant.split('?');
    await page.goto(`${base}/dev/models.html?model=${model}&view=${view}&size=${size}&ui=0&${extra}`);
    await page.waitForFunction(() => window.__models?.ready, null, { timeout: 30000 });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${variant.replace(/[^a-z0-9]+/gi, '-')}-${view}.png` });
  }
}
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
