import { launch } from './lib/browser.mjs';
import { createChecker, DEV_URL } from './ui-lib.mjs';

const check = createChecker('ui-scale');
const ASPECTS = { '9:16': [540, 960], '4:5': [540, 675], '1:1': [540, 540], '16:9': [960, 540] };
const VIEWPORTS = [
  [1440, 900],
  [1100, 700],
];
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
page.setDefaultTimeout(20000);
await page.goto(DEV_URL);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector('.rr-app');
await page.evaluate(() => window.__store.set(window.__data.createDemoTrip()));
await page.waitForFunction(() => window.__playback.snapshot().ready);

const measure = () =>
  page.evaluate(() => {
    const frame = document.querySelector('.rr-stage-frame');
    const area = document.querySelector('.rr-preview__viewport').getBoundingClientRect();
    const rect = frame.getBoundingClientRect();
    const round = (value) => Math.round(value * 100) / 100;
    return {
      cssWidth: frame.offsetWidth,
      cssHeight: frame.offsetHeight,
      scale: Number(frame.dataset.scale),
      rect: { x: round(rect.x), y: round(rect.y), width: round(rect.width), height: round(rect.height) },
      area: { x: round(area.x), y: round(area.y), width: round(area.width), height: round(area.height) },
      sidebarWidth: document.querySelector('.rr-sidebar').getBoundingClientRect().width,
      transportOverflow: document.querySelector('.rr-transport__row').scrollWidth - document.querySelector('.rr-transport__row').clientWidth,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

for (const [width, height] of VIEWPORTS) {
  await page.setViewportSize({ width, height });
  for (const [aspect, [cssWidth, cssHeight]] of Object.entries(ASPECTS)) {
    const tag = `${width}x${height} ${aspect}`;
    await page.evaluate((value) => window.__store.update((draft) => {
      draft.settings.aspect = value;
    }), aspect);
    await page.waitForTimeout(120);
    const m = await measure();
    const pad = 26;
    const expected = Math.min((m.area.width - pad * 2) / cssWidth, (m.area.height - pad * 2) / cssHeight);
    check.ok(m.cssWidth === cssWidth && m.cssHeight === cssHeight, `${tag}: CSS size is ASPECTS / STAGE_PIXEL_RATIO`, [m.cssWidth, m.cssHeight]);
    check.ok(Math.abs(m.scale - expected) < 0.002, `${tag}: scale fits the available space`, [m.scale, expected]);
    check.ok(Math.abs(m.rect.width - cssWidth * m.scale) < 0.6 && Math.abs(m.rect.height - cssHeight * m.scale) < 0.6, `${tag}: rendered size matches the scale`, m.rect);
    check.ok(m.rect.x >= m.area.x + pad - 0.6 && m.rect.y >= m.area.y + pad - 0.6 && m.rect.x + m.rect.width <= m.area.x + m.area.width - pad + 0.6 && m.rect.y + m.rect.height <= m.area.y + m.area.height - pad + 0.6, `${tag}: stays inside the preview area`, m);
    check.ok(Math.abs(m.rect.x + m.rect.width / 2 - (m.area.x + m.area.width / 2)) < 0.6 && Math.abs(m.rect.y + m.rect.height / 2 - (m.area.y + m.area.height / 2)) < 0.6, `${tag}: centered`, m);
    check.ok(m.scale > 0.3, `${tag}: preview stays usable`, m.scale);
    check.ok(m.transportOverflow <= 0 && m.pageOverflow <= 0, `${tag}: no horizontal overflow`, [m.transportOverflow, m.pageOverflow]);
    await page.screenshot({ path: `tests/out/ui-scale-${width}-${aspect.replace(':', 'x')}.png`, timeout: 15000 });

    await page.evaluate(() => window.__playback.enterRecordMode());
    await page.waitForSelector('.rr-app--record');
    await page.waitForTimeout(120);
    const r = await measure();
    const recordScale = Math.min(width / cssWidth, height / cssHeight);
    check.ok(Math.abs(r.scale - recordScale) < 0.002, `${tag}: record mode scale fills the viewport`, [r.scale, recordScale]);
    check.ok(Math.abs(r.rect.x + r.rect.width / 2 - width / 2) < 0.6 && Math.abs(r.rect.y + r.rect.height / 2 - height / 2) < 0.6, `${tag}: record mode centered`, r.rect);
    check.ok(r.rect.x >= -0.6 && r.rect.y >= -0.6 && r.rect.width <= width + 0.6 && r.rect.height <= height + 0.6, `${tag}: record mode inside the viewport`, r.rect);
    check.ok(Math.abs(r.rect.width - width) < 0.6 || Math.abs(r.rect.height - height) < 0.6, `${tag}: record mode touches the viewport edge`, r.rect);
    if (aspect === '9:16' || aspect === '16:9') {
      await page.screenshot({ path: `tests/out/ui-scale-${width}-${aspect.replace(':', 'x')}-record.png`, timeout: 15000 });
    }
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.rr-app--record'));
  }
}

await page.setViewportSize({ width: 1440, height: 900 });
await page.evaluate(() => window.__store.update((draft) => {
  draft.settings.aspect = '9:16';
}));
await page.waitForTimeout(100);
const before = await measure();
await page.setViewportSize({ width: 1700, height: 1100 });
await page.waitForTimeout(150);
const after = await measure();
check.ok(after.scale > before.scale + 0.1, 'window resize recomputes the scale', [before.scale, after.scale]);

const passed = check.finish(errors);
await browser.close();
process.exit(passed ? 0 : 1);
