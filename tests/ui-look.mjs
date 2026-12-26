import { launch } from './lib/browser.mjs';

const URL = 'http://127.0.0.1:5183/dev/ui.html';
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
page.setDefaultTimeout(8000);
await page.goto(URL);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector('.rr-app');
await page.waitForTimeout(500);
await page.screenshot({ path: 'tests/out/ui-01-empty.png' });
await page.click('.rr-empty__demo');
await page.waitForTimeout(900);
await page.screenshot({ path: 'tests/out/ui-02-demo.png' });
for (const tab of ['look', 'camera', 'vehicle']) {
  await page.click(`.rr-tab[data-tab="${tab}"]`);
  await page.waitForTimeout(150);
  await page.screenshot({ path: `tests/out/ui-03-${tab}.png` });
}
console.log('errors', JSON.stringify(errors));
await browser.close();
