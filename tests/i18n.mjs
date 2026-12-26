import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { createChecker, DEV_URL } from './ui-lib.mjs';

mkdirSync('tests/out/i18n', { recursive: true });
const check = createChecker('i18n');
const browser = await chromium.launch();
const errors = [];
const EXPECTED = {
  en: { tab: 'Route', counts: ['1 stop', '2 stops', '5 stops', '22 stops'], country: 'Spain', distance: /^1,\d{3} km$/, city: 'Madrid' },
  pl: { tab: 'Trasa', counts: ['1 miejsce', '2 miejsca', '5 miejsc', '22 miejsca'], country: 'Hiszpania', distance: /^1\u00a0\d{3} km$/, city: 'Madryt' },
  ru: { tab: 'Маршрут', counts: ['1 место', '2 места', '5 мест', '22 места'], country: 'Испания', distance: /^1\u00a0\d{3} км$/, city: 'Мадрид' },
};

const open = async (options = {}) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(DEV_URL);
  await page.waitForSelector('.rr-app');
  return { context, page };
};
const choose = async (page, id) => {
  if ((await page.inputValue('.rr-lang__select')) === id) return;
  await page.evaluate(() => { window.__before = true; });
  await page.selectOption('.rr-lang__select', id);
  await page.waitForFunction(() => !window.__before && document.querySelector('.rr-app') && window.__store);
};
const firstTab = (page) => page.textContent('.rr-tab[data-tab="route"]');
const clipped = (page) => page.evaluate(() => {
  const selector = '.rr-seg, .rr-tab, .rr-btn__label, .rr-seg__label, .rr-row__label, .rr-toggle__label, .rr-slider__label, .rr-group__title, .rr-view__label, .rr-carcard__title';
  return [...document.querySelectorAll(selector)]
    .filter((node) => node.offsetParent !== null && (node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).display !== 'inline'))
    .map((node) => node.textContent);
});

for (const locale of ['pl-PL', 'ru-RU']) {
  const { context, page } = await open({ locale });
  check.ok((await firstTab(page)) === 'Route' && (await page.inputValue('.rr-lang__select')) === 'en', `English by default with a ${locale} browser`);
  await context.close();
}

await Promise.all(['en', 'pl', 'ru'].map(async (id) => {
  const expected = EXPECTED[id];
  const { context, page } = await open();
  await page.evaluate(() => window.__store.set(window.__data.createDemoTrip()));
  const before = await page.evaluate(() => JSON.stringify(window.__store.get()));
  await choose(page, id);
  check.ok((await firstTab(page)) === expected.tab, `${id}: interface translated`, await firstTab(page));
  check.ok((await page.evaluate(() => JSON.stringify(window.__store.get()))) === before, `${id}: trip preserved`);
  await page.reload();
  await page.waitForSelector('.rr-app');
  check.ok((await firstTab(page)) === expected.tab, `${id}: choice persists`);
  check.ok((await page.textContent('.rr-stop[data-index="1"] .rr-stop__country')) === expected.country, `${id}: country names translated`);
  check.ok(expected.distance.test(await page.textContent('.rr-distance__value')), `${id}: distance formatted`, await page.textContent('.rr-distance__value'));
  check.ok((await page.evaluate(() => window.__data.createDemoTrip().stops[1].name)) === expected.city, `${id}: demo trip translated`);
  for (const [index, count] of [1, 2, 5, 22].entries()) {
    await page.evaluate((total) => window.__store.update((draft) => {
      draft.stops = Array.from({ length: total }, (_, i) => ({ id: `s${i}`, name: `S${i}`, lng: i, lat: i }));
    }), count);
    check.ok((await page.textContent('.rr-brand__summary')) === expected.counts[index], `${id}: plural for ${count}`, await page.textContent('.rr-brand__summary'));
  }

  const linked = await page.evaluate(async () => {
    const { tripLink } = await import('/src/data/link.ts');
    return tripLink(window.__store.get());
  });
  check.ok(new URLSearchParams(new URL(linked).hash.slice(1)).get('lang') === id, `${id}: trip link carries the language`);
  const other = await browser.newContext();
  const linkedPage = await other.newPage();
  await linkedPage.goto(linked);
  await linkedPage.waitForSelector('.rr-app');
  check.ok((await firstTab(linkedPage)) === expected.tab, `${id}: linked page opens in the language`);
  await other.close();

  await page.waitForFunction(() => window.__playback.snapshot().ready);
  await page.evaluate(() => void window.__playback.exportVideo().catch(() => undefined));
  check.ok(await page.isDisabled('.rr-lang__select'), `${id}: selector locked during export`);
  await page.evaluate(() => window.__playback.cancelExport());
  check.ok(await page.isEnabled('.rr-lang__select'), `${id}: selector unlocked after export`);

  for (const mode of ['ok', 'empty', 'fail']) {
    const requests = [];
    const handler = async (route) => {
      const url = new URL(route.request().url());
      const provider = url.host.includes('photon') ? 'photon' : 'geoapify';
      requests.push(`${provider}:${url.searchParams.get('lang')}`);
      const first = requests.length === 1;
      if (first && mode === 'fail') return route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
      const empty = first && mode === 'empty';
      const json = provider === 'photon'
        ? { features: empty ? [] : [{ properties: { name: 'Result', type: 'city', countrycode: 'PL', country: 'Poland' }, geometry: { coordinates: [21, 52] } }] }
        : { results: empty ? [] : [{ name: 'Result', result_type: 'city', lon: 21, lat: 52, country: 'X', country_code: 'pl' }] };
      return route.fulfill({ json, headers: { 'access-control-allow-origin': '*' } });
    };
    const pattern = /photon\.komoot\.io|api\.geoapify\.com\/v1\/geocode/;
    await page.route(pattern, handler);
    const found = await page.evaluate(() => window.__data.searchPlaces('warsaw'));
    const order = id === 'en' ? ['photon:en', 'geoapify:en'] : [`geoapify:${id}`, 'photon:en'];
    const wanted = mode === 'ok' ? order.slice(0, 1) : order;
    check.ok(JSON.stringify(requests) === JSON.stringify(wanted) && found.length === 1, `${id}: search order when first is ${mode}`, requests);
    const kind = { en: 'City', pl: 'Miasto', ru: 'Город' }[id];
    check.ok(found[0]?.description.startsWith(kind), `${id}: place type translated`, found[0]?.description);
    await page.unroute(pattern, handler);
  }

  await page.evaluate(() => window.__store.set(window.__data.createDemoTrip()));
  for (const [size, viewport] of Object.entries({ desktop: { width: 1440, height: 900 }, mobile: { width: 375, height: 800 } })) {
    await page.setViewportSize(viewport);
    if (size === 'mobile') await page.click('.rr-view[data-view="trip"]');
    for (const tab of ['route', 'look', 'camera', 'vehicle']) {
      await page.click(`.rr-tab[data-tab="${tab}"]`);
      const cut = await clipped(page);
      check.ok(cut.length === 0, `${id}: ${size} ${tab} labels fit`, cut);
      check.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${id}: ${size} ${tab} has no sideways scroll`);
      await page.screenshot({ path: `tests/out/i18n/${id}-${size}-${tab}.png` });
    }
    if (size === 'mobile') {
      await page.click('.rr-view[data-view="preview"]');
      await page.screenshot({ path: `tests/out/i18n/${id}-mobile-preview.png` });
    }
  }
  await context.close();
}));

await browser.close();
process.exit(check.finish(errors) ? 0 : 1);
