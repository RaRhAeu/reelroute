import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from '../lib/browser.mjs';

const uid = process.argv[2];
const out = process.argv[3] ?? 'tests/out/bake-probe';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 800, height: 700 });
await page.goto(`http://127.0.0.1:5173/tests/bake/index.html?uid=${uid}`);
await page.waitForFunction(() => window.__bake.ready || window.__bake.error, null, { timeout: 120000 });
console.log('state', await page.evaluate(() => ({ ready: window.__bake.ready, error: window.__bake.error })));
await page.waitForTimeout(4000);
const camera = await page.evaluate(() => window.__bake.call('getCameraLookAt'));
console.log('camera', JSON.stringify(camera));
const shot = await page.evaluate(() => window.__bake.call('getScreenShot', 512, 512, 'image/png'));
writeFileSync(`${out}/shot.png`, Buffer.from(shot.split(',')[1], 'base64'));
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
