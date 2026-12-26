import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
page.on('console', (message) => {
  if (message.type() === 'error' || message.type() === 'warning') console.log('CONSOLE', message.type(), message.text().slice(0, 300));
});
await page.goto(`${base}/?demo`);
await page.waitForFunction(() => {
  const s = window.__reelroute?.player.snapshot();
  return s && s.ready && !s.routing && s.duration > 0;
}, null, { timeout: 90000 });
await page.evaluate(() => void window.__reelroute.player.exportVideo().catch((error) => console.error('EXPORT', String(error))));
for (let i = 0; i < 12; i += 1) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => window.__reelroute.player.snapshot());
  console.log(i * 5 + 5, s.exporting, s.exportProgress.toFixed(3), s.message);
}
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
