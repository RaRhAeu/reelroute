import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
page.on('pageerror', (error) => console.log('PAGEERROR', error.stack?.split('\n').slice(0, 8).join('\n')));
page.on('console', (message) => {
  if (message.type() === 'error') console.log('CONSOLE', message.text().slice(0, 300), JSON.stringify(message.location()));
});
await page.goto('http://127.0.0.1:5173/?demo');
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 90000 });
await page.evaluate(() => window.__reelroute.player.play());
await page.waitForFunction(() => window.__reelroute.player.snapshot().playing, null, { timeout: 240000 });
await page.waitForTimeout(4000);
console.log(JSON.stringify(await page.evaluate(() => window.__reelroute.player.snapshot())));
await browser.close();
