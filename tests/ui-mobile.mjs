import { mkdirSync } from 'node:fs';
import { launch } from './lib/browser.mjs';
import { createChecker, DEV_URL } from './ui-lib.mjs';

const out = 'tests/out/ui-mobile';
mkdirSync(out, { recursive: true });
const check = createChecker('ui-mobile');
const PHONES = [
  [390, 844],
  [360, 640],
];
const { browser, page, errors } = await launch({ width: 390, height: 844, scale: 2, mobile: true });
page.setDefaultTimeout(20000);

const layout = () =>
  page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const box = (selector) => {
      const rect = q(selector).getBoundingClientRect();
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom };
    };
    const shown = (selector) => getComputedStyle(q(selector)).visibility === 'visible' && q(selector).getClientRects().length > 0;
    const row = q('.rr-transport__row');
    return {
      view: q('.rr-app').dataset.view,
      sidebar: shown('.rr-sidebar'),
      preview: shown('.rr-preview'),
      transport: shown('.rr-transport'),
      attribution: shown('.rr-attribution'),
      views: shown('.rr-views'),
      sidebarBox: box('.rr-sidebar'),
      viewportBox: box('.rr-preview__viewport'),
      frameBox: box('.rr-stage-frame'),
      transportBox: box('.rr-transport'),
      viewsBox: box('.rr-views'),
      scale: Number(q('.rr-stage-frame').dataset.scale),
      rowOverflow: row.scrollWidth - row.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      clipped: [...document.querySelectorAll('.rr-transport .rr-btn:not([hidden])')].filter((button) => button.scrollWidth > button.clientWidth).length,
    };
  });
const view = async (id) => {
  await page.tap(`.rr-view[data-view="${id}"]`);
  await page.waitForFunction((value) => document.querySelector('.rr-app').dataset.view === value, id);
};
const shot = (name) => page.screenshot({ path: `${out}/${name}.png`, timeout: 15000 });

await page.goto(DEV_URL);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector('.rr-app');
await page.evaluate(() => document.fonts.ready);

const media = await page.evaluate(() => ({ hover: matchMedia('(hover: none)').matches, coarse: matchMedia('(pointer: coarse)').matches }));
check.ok(media.hover && media.coarse, 'context emulates a touch device', media);

const empty = await layout();
check.ok(empty.view === 'trip', 'an empty trip opens on the Trip view', empty.view);
check.ok(empty.views && empty.sidebar && !empty.preview && !empty.transport && !empty.attribution, 'Trip view shows only the editor', empty);
check.ok(Math.abs(empty.sidebarBox.width - 390) < 0.6 && Math.abs(empty.sidebarBox.bottom - empty.viewsBox.y) < 0.6 && Math.abs(empty.viewsBox.bottom - 844) < 0.6, 'editor fills the screen above the view switch', [empty.sidebarBox, empty.viewsBox]);
check.ok((await page.getAttribute('.rr-view[data-view="trip"]', 'aria-selected')) === 'true' && (await page.getAttribute('.rr-view[data-view="preview"]', 'aria-selected')) === 'false', 'Trip tab is marked selected');
await shot('01-trip-empty');

await view('preview');
const emptyPreview = await layout();
check.ok(!emptyPreview.sidebar && emptyPreview.preview && emptyPreview.transport && emptyPreview.attribution, 'Preview view shows the stage, transport and attribution', emptyPreview);
check.ok(await page.isVisible('.rr-empty'), 'empty state card visible in the Preview view');
const pill = await page.evaluate(() => {
  const status = document.querySelector('.rr-status');
  const rect = status.getBoundingClientRect();
  return { position: getComputedStyle(status).position, bottom: rect.bottom, left: rect.left, right: rect.right, top: document.querySelector('.rr-transport').getBoundingClientRect().top, text: status.textContent };
});
check.ok(pill.position === 'absolute' && pill.bottom <= pill.top && pill.left >= 0 && pill.right <= 390 && /Add two stops/.test(pill.text), 'status floats above the transport bar', pill);
await shot('02-preview-empty');
await page.tap('.rr-empty__demo');
await page.waitForFunction(() => window.__playback.snapshot().ready);
check.ok((await layout()).view === 'preview', 'loading the demo keeps the Preview view');
check.ok(await page.evaluate(() => document.querySelector('.rr-status').getClientRects().length === 0), 'status pill disappears with no message');

await page.reload();
await page.waitForSelector('.rr-app');
await page.waitForFunction(() => window.__playback.snapshot().ready);
check.ok((await layout()).view === 'preview', 'a playable trip opens on the Preview view');

for (const [width, height] of PHONES) {
  const tag = `${width}x${height}`;
  await page.setViewportSize({ width, height });
  await view('preview');
  await page.waitForTimeout(150);
  const shownPreview = await layout();
  const pad = 10;
  const frame = shownPreview.frameBox;
  const area = shownPreview.viewportBox;
  check.ok(frame.x >= area.x + pad - 0.6 && frame.y >= area.y + pad - 0.6 && frame.right <= area.right - pad + 0.6 && frame.bottom <= area.bottom - pad + 0.6, `${tag}: stage stays inside the preview area`, [frame, area]);
  check.ok(Math.abs(frame.width - (area.width - pad * 2)) < 0.6 || Math.abs(frame.height - (area.height - pad * 2)) < 0.6, `${tag}: stage uses the compact padding`, [frame, area]);
  check.ok(shownPreview.rowOverflow <= 0 && shownPreview.pageOverflow <= 0 && shownPreview.clipped === 0, `${tag}: no overflow or clipped buttons in the Preview view`, shownPreview);
  check.ok(Math.abs(shownPreview.transportBox.width - width) < 0.6 && shownPreview.transportBox.bottom <= shownPreview.viewsBox.y + 0.6, `${tag}: transport sits above the view switch`, shownPreview.transportBox);
  await shot(`03-preview-${tag}`);

  await view('trip');
  const shownTrip = await layout();
  check.ok(shownTrip.sidebar && !shownTrip.preview && !shownTrip.transport, `${tag}: Trip view hides the preview`, shownTrip);
  check.ok(shownTrip.scale === shownPreview.scale && shownTrip.frameBox.width === frame.width && shownTrip.frameBox.height === frame.height, `${tag}: stage keeps its size while hidden`, [shownTrip.scale, shownPreview.scale]);
  check.ok(shownTrip.pageOverflow <= 0, `${tag}: no horizontal overflow in the Trip view`, shownTrip.pageOverflow);
  for (const id of ['route', 'look', 'camera', 'vehicle']) {
    await page.tap(`.rr-tab[data-tab="${id}"]`);
    await page.waitForSelector(`.rr-panel[data-panel="${id}"]:not([hidden])`);
    const overflow = await page.evaluate(() => {
      const panels = document.querySelector('.rr-panels');
      return panels.scrollWidth - panels.clientWidth;
    });
    check.ok(overflow <= 0, `${tag}: ${id} panel fits the screen width`, overflow);
    await shot(`04-trip-${tag}-${id}`);
  }
  await page.tap('.rr-tab[data-tab="route"]');
}

await page.setViewportSize({ width: 390, height: 844 });
const touch = await page.evaluate(() => {
  const size = (selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return Math.min(rect.width, rect.height);
  };
  return {
    grip: getComputedStyle(document.querySelector('.rr-stop__grip')).visibility,
    gripWidth: document.querySelector('.rr-stop__grip').getBoundingClientRect().width,
    actions: getComputedStyle(document.querySelector('.rr-stop__actions')).opacity,
    fonts: ['.rr-input', '.rr-search__input', '.rr-stop__name'].map((selector) => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize)),
    targets: ['.rr-tab', '.rr-stop__up', '.rr-leg .rr-seg__option', '.rr-leg__add', '.rr-btn-demo', '.rr-view'].map((selector) => size(selector)),
  };
});
check.ok(touch.grip === 'hidden' && touch.gripWidth === 0, 'drag grip hidden on touch, arrows reorder instead', touch);
check.ok(touch.actions === '1', 'stop actions fully visible without hover', touch.actions);
check.ok(touch.fonts.every((value) => value >= 16), 'text inputs use 16px so iOS does not zoom on focus', touch.fonts);
check.ok(touch.targets.every((value) => value >= 36), 'touch targets are at least 36px', touch.targets);
const before = await page.evaluate(() => window.__store.get().stops.map((stop) => stop.name));
await page.tap('.rr-stop:nth-child(1 of .rr-stop) .rr-stop__down');
const after = await page.evaluate(() => window.__store.get().stops.map((stop) => stop.name));
check.ok(after[0] === before[1] && after[1] === before[0], 'tapping the arrow reorders stops', [before, after]);

await page.evaluate(() => window.__store.update((draft) => {
  draft.settings.lineColor = '#19d3ff';
}));
await page.waitForFunction(() => window.__playback.snapshot().routing);
check.ok(await page.isVisible('.rr-view__busy'), 'Preview tab shows a spinner while the route is recalculated');
await page.waitForFunction(() => window.__playback.snapshot().ready);
check.ok(await page.isHidden('.rr-view__busy'), 'spinner clears once the route is ready');

await view('preview');
await page.tap('.rr-btn-record');
await page.waitForSelector('.rr-app--record');
await page.waitForTimeout(500);
const record = await page.evaluate(() => {
  const frame = document.querySelector('.rr-stage-frame').getBoundingClientRect();
  return {
    frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    views: document.querySelector('.rr-views').getClientRects().length,
    exit: getComputedStyle(document.querySelector('.rr-record-exit')).visibility,
    keys: document.querySelector('.rr-record-hint__keys').getClientRects().length,
    touch: document.querySelector('.rr-record-hint__touch').getClientRects().length,
  };
});
check.ok(record.views === 0 && Math.abs(record.frame.width - 390) < 0.6 && Math.abs(record.frame.x) < 0.6, 'record mode fills the phone width and hides the view switch', record);
check.ok(record.exit === 'visible' && record.keys === 0 && record.touch === 1, 'record mode shows a touch hint and an exit button', record);
await shot('05-record');
await page.waitForTimeout(2600);
check.ok(await page.evaluate(() => getComputedStyle(document.querySelector('.rr-record-exit')).visibility === 'hidden'), 'exit button hides while idle');
await shot('06-record-idle');
await page.tap('.rr-stage-frame');
await page.waitForTimeout(500);
check.ok(await page.evaluate(() => window.__playback.snapshot().recordMode && getComputedStyle(document.querySelector('.rr-record-exit')).visibility === 'visible'), 'tapping the video brings the exit button back');
await page.tap('.rr-record-exit');
await page.waitForFunction(() => !document.querySelector('.rr-app--record'));
check.ok(await page.evaluate(() => window.__playback.snapshot().recordMode === false && window.__mock.calls.includes('exitRecordMode')), 'exit button leaves record mode');
check.ok((await layout()).view === 'preview' && (await page.isVisible('.rr-transport')), 'Preview view returns after record mode');

const passed = check.finish(errors);
await browser.close();
process.exit(passed ? 0 : 1);
