import { readFile } from 'node:fs/promises';
import { launch } from './lib/browser.mjs';
import { createChecker, DEV_URL } from './ui-lib.mjs';

const check = createChecker('ui');
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
page.setDefaultTimeout(20000);

const trip = () => page.evaluate(() => window.__store.get());
const snap = () => page.evaluate(() => window.__playback.snapshot());
const calls = () => page.evaluate(() => window.__mock.calls.slice());
const names = async () => (await trip()).stops.map((stop) => stop.name);
const tab = async (id) => {
  await page.click(`.rr-tab[data-tab="${id}"]`);
  await page.waitForSelector(`.rr-panel[data-panel="${id}"]:not([hidden])`);
};
const shot = (name) => page.screenshot({ path: `tests/out/${name}.png`, timeout: 15000 });
const invariant = async (label) => {
  const current = await trip();
  check.ok(current.legs.length === Math.max(0, current.stops.length - 1), `${label}: legs invariant`, [current.stops.length, current.legs.length]);
  const rows = await page.locator('.rr-stop').count();
  const legRows = await page.locator('.rr-leg').count();
  check.ok(rows === current.stops.length && legRows === current.legs.length, `${label}: DOM rows match the store`, [rows, legRows]);
};

await page.goto(DEV_URL);
await page.evaluate(() => localStorage.clear());
await page.reload();
await page.waitForSelector('.rr-app');
await page.evaluate(() => document.fonts.ready);

check.ok((await page.textContent('.rr-brand__name')) === 'Reelroute', 'brand name shown');
check.ok(/© OpenStreetMap contributors · OpenMapTiles · OpenFreeMap · Imagery: NASA Blue Marble · Search by Photon · Powered by Geoapify · Licences/.test(await page.textContent('.rr-attribution')), 'attribution footer');
check.ok(await page.evaluate(() => document.querySelector('.rr-attribution').parentElement.classList.contains('rr-app') && document.querySelector('.rr-sidebar .rr-attribution') === null), 'attribution sits in the page footer, not the sidebar');
check.ok((await page.isHidden('.rr-sidebar .rr-support__button')) && (await page.getAttribute('.rr-support__toggle', 'aria-expanded')) === 'false', 'Ko-fi button hidden by default');
await page.click('.rr-support__toggle');
check.ok((await page.isVisible('.rr-sidebar .rr-support__button')) && (await page.getAttribute('.rr-support__toggle', 'aria-expanded')) === 'true' && (await page.isVisible('.rr-support__toggle .rr-icon--down')), 'up arrow expands the Ko-fi button');
await shot('ui-00-support-open');
await page.click('.rr-support__toggle');
check.ok((await page.isHidden('.rr-sidebar .rr-support__button')) && (await page.isVisible('.rr-support__toggle .rr-icon--up')), 'toggle hides the Ko-fi button again');
check.ok(await page.isHidden('.rr-support-prompt'), 'support pop-up closed until an export starts');
check.ok(await page.isVisible('.rr-empty'), 'empty state visible with no stops');
check.ok(await page.isDisabled('.rr-play'), 'play disabled before the trip is ready');
check.ok(await page.isDisabled('.rr-scrubber'), 'scrubber disabled before the trip is ready');
check.ok(await page.isDisabled('.rr-btn-export'), 'export disabled before the trip is ready');
check.ok(await page.isDisabled('.rr-btn-record'), 'record mode disabled before the trip is ready');
check.ok(/Add two stops/.test(await page.textContent('.rr-status__text')), 'status hints at adding stops');
const structure = await page.evaluate(() => {
  const frame = document.querySelector('.rr-stage-frame');
  const stage = document.querySelector('.rr-stage');
  const style = getComputedStyle(frame);
  const stageStyle = getComputedStyle(stage);
  return {
    shell: window.__shell.stage === stage && window.__shell.stageFrame === frame,
    parent: stage.parentElement === frame,
    overflow: style.overflow,
    width: frame.offsetWidth,
    height: frame.offsetHeight,
    stagePosition: stageStyle.position,
    stageFills: stage.offsetWidth === frame.offsetWidth && stage.offsetHeight === frame.offsetHeight,
    radius: parseFloat(style.borderTopLeftRadius),
    background: style.backgroundColor,
  };
});
check.ok(structure.shell && structure.parent && structure.overflow === 'hidden' && structure.width === 540 && structure.height === 960 && structure.stagePosition === 'absolute' && structure.stageFills && structure.radius > 0, 'stage frame structure', structure);

const search = page.locator('.rr-search__input');
await search.click();
await search.pressSequentially('Lisbon', { delay: 25 });
await page.waitForSelector('.rr-search[data-state="loading"]');
check.ok(/Searching/.test(await page.textContent('.rr-search__note')), 'search shows a loading state');
await page.waitForSelector('.rr-search[data-state="results"] .rr-search__option');
await shot('ui-10-search-results');
const optionCount = await page.locator('.rr-search__option').count();
check.ok(optionCount >= 2 && optionCount <= 6, 'search lists results', optionCount);
check.ok((await page.getAttribute('.rr-search__option.is-active', 'data-index')) === '0', 'first result is active');
await page.keyboard.press('ArrowDown');
check.ok((await page.getAttribute('.rr-search__option.is-active', 'data-index')) === '1', 'arrow down moves the active result');
await page.keyboard.press('ArrowUp');
await page.keyboard.press('ArrowUp');
check.ok((await page.getAttribute('.rr-search__option.is-active', 'data-index')) === String(optionCount - 1), 'arrow up wraps to the last result');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
let current = await trip();
check.ok(current.stops.length === 1 && current.stops[0].name === 'Lisbon' && current.stops[0].countryCode === 'PT', 'enter adds the active result', current.stops[0]);
check.ok(await search.evaluate((el) => document.activeElement === el && el.value === ''), 'search keeps focus and clears after adding');
check.ok(await page.isHidden('.rr-search__panel'), 'result panel closes after adding');
check.ok(/One more stop/.test(await page.textContent('.rr-empty__title')), 'empty state asks for one more stop');

await search.pressSequentially('Ma', { delay: 20 });
await search.pressSequentially('drid', { delay: 20 });
await page.waitForSelector('.rr-search[data-state="results"] .rr-search__option');
check.ok(/Madrid/.test(await page.textContent('.rr-search__option >> nth=0')), 'debounced search resolves the final query');
await page.click('.rr-search__option >> nth=0');
check.ok(await search.evaluate((el) => document.activeElement === el), 'clicking a result keeps focus in the search box');
await search.fill('Paris');
await page.keyboard.press('Enter');
await page.waitForFunction(() => window.__store.get().stops.length === 3);
check.ok((await names())[2] === 'Paris', 'enter while loading picks the first result when it arrives', await names());
await search.fill('52.52, 13.405');
await page.waitForSelector('.rr-search[data-state="results"] .rr-search__option');
check.ok(/52\.52, 13\.405/.test(await page.textContent('.rr-search__option >> nth=0')), 'raw coordinates offered as a result');
await page.keyboard.press('Enter');
current = await trip();
check.ok(current.stops.length === 4 && current.stops[3].lat === 52.52 && current.stops[3].lng === 13.405, 'coordinates added as a stop', current.stops[3]);
await search.fill('zzqxjvkwpqz zzxxqq');
await page.waitForSelector('.rr-search[data-state="empty"]');
check.ok(/No places match/.test(await page.textContent('.rr-search__note')), 'search shows an empty state');
await shot('ui-11-search-empty');
await page.keyboard.press('Escape');
check.ok((await search.inputValue()) === '' && (await page.isHidden('.rr-search__panel')), 'escape clears the search');
await invariant('after adding');
check.ok(await page.isHidden('.rr-empty'), 'empty state hidden with two or more stops');
await page.waitForFunction(() => window.__playback.snapshot().ready);
check.ok(await page.isEnabled('.rr-play'), 'play enabled once ready');
check.ok((await page.textContent('.rr-brand__summary')) === '4 stops', 'header counts stops');

const legMode = (index, mode) => page.click(`.rr-leg[data-index="${index}"] [data-setting="legMode"] [data-value="${mode}"]`);
const legCar = (index, choice) => page.click(`.rr-leg[data-index="${index}"] [data-setting="legCar"] [data-value="${choice}"]`);
current = await trip();
check.ok(current.legs.every((leg) => leg.mode === 'plane'), 'new legs default to plane');
check.ok(await page.isHidden('.rr-leg[data-index="0"] [data-setting="legCar"]'), 'car choice hidden on a plane leg');
for (const mode of ['car', 'train', 'boat', 'walk', 'plane']) {
  await legMode(1, mode);
  check.ok((await trip()).legs[1].mode === mode, `leg mode ${mode} written to the store`);
  check.ok((await page.getAttribute(`.rr-leg[data-index="1"] [data-setting="legMode"] [data-value="${mode}"]`, 'aria-checked')) === 'true', `leg mode ${mode} highlighted`);
}
await legMode(0, 'car');
check.ok(await page.isHidden('.rr-leg[data-index="0"] [data-setting="legCar"]'), 'car choice hidden without a custom model');
await tab('vehicle');
await page.setInputFiles('.rr-model-input', { name: 'leg-coupe.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('glTF-mock') });
await page.waitForFunction(() => window.__playback.snapshot().customCarName === 'leg-coupe.glb');
await tab('route');
check.ok(await page.isVisible('.rr-leg[data-index="0"] [data-setting="legCar"]'), 'car choice shown on a car leg with a custom model');
check.ok((await page.getAttribute('.rr-leg[data-index="0"] [data-setting="legCar"] [data-value="default"]', 'aria-checked')) === 'true', 'default car preselected');
check.ok((await page.textContent('.rr-leg[data-index="0"] [data-setting="legCar"]')).includes('Default car') && (await page.textContent('.rr-leg[data-index="0"] [data-setting="legCar"]')).includes('My car'), 'car choice labels');
await legCar(0, 'custom');
check.ok((await trip()).legs[0].customVehicle === true, 'My car writes customVehicle true');
await legCar(0, 'default');
check.ok((await trip()).legs[0].customVehicle === undefined, 'Default car removes customVehicle');
await legCar(0, 'custom');
await legMode(0, 'train');
check.ok((await trip()).legs[0].customVehicle === undefined && (await trip()).legs[0].mode === 'train', 'leaving car mode clears customVehicle');
await legMode(0, 'car');
check.ok((await trip()).legs[0].customVehicle === undefined, 'returning to car starts on the default car');
await legCar(0, 'custom');
await legMode(2, 'boat');
await shot('ui-12-legs');
await tab('vehicle');
await page.click('.rr-btn-remove-model');
await page.waitForFunction(() => window.__playback.snapshot().customCarName === null);
await tab('route');
check.ok(await page.isHidden('.rr-leg[data-index="0"] [data-setting="legCar"]'), 'car choice hidden again once the model is removed');

const nameInput = page.locator('.rr-stop[data-index="1"] .rr-stop__name');
await nameInput.click();
await nameInput.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
await page.keyboard.type(' Centro', { delay: 15 });
let focus = await nameInput.evaluate((el) => ({ focused: document.activeElement === el, caret: el.selectionStart, value: el.value }));
check.ok(focus.focused && focus.value === 'Madrid Centro' && focus.caret === 13, 'stop name keeps focus and caret while typing', focus);
check.ok((await names())[1] === 'Madrid Centro', 'stop name written to the store');
await nameInput.evaluate((el) => el.setSelectionRange(3, 3));
await page.keyboard.type('XY', { delay: 15 });
focus = await nameInput.evaluate((el) => ({ focused: document.activeElement === el, caret: el.selectionStart, value: el.value }));
check.ok(focus.focused && focus.value === 'MadXYrid Centro' && focus.caret === 5, 'mid-string typing keeps the caret in place', focus);
await page.keyboard.press('Backspace');
await page.keyboard.press('Backspace');
await page.keyboard.press(' ');
focus = await nameInput.evaluate((el) => ({ focused: document.activeElement === el, value: el.value }));
check.ok(focus.focused && focus.value === 'Mad rid Centro', 'space types into the field instead of toggling playback', focus);
check.ok(!(await calls()).includes('toggle'), 'no playback toggle while typing');
await nameInput.fill('Madrid');
await page.keyboard.press('Enter');
check.ok(await nameInput.evaluate((el) => document.activeElement !== el), 'enter leaves the name field');

const stopPanel = '.rr-stop[data-index="1"] .rr-search__panel';
const madrid = (await trip()).stops[1];
check.ok((await page.locator('.rr-stop .rr-search__panel').count()) === 0, 'renaming without picking closes the stop results');
await nameInput.fill('Old town');
await page.waitForSelector(`${stopPanel} .rr-search__option, ${stopPanel}[data-state="empty"]`);
await page.keyboard.press('Enter');
current = await trip();
check.ok(current.stops[1].name === 'Old town' && current.stops[1].lat === madrid.lat && current.stops[1].lng === madrid.lng && current.stops[1].countryCode === 'ES', 'enter without a chosen result only renames the stop', current.stops[1]);
await nameInput.fill('Barcelona');
await page.waitForSelector(`${stopPanel}[data-state="loading"]`);
check.ok(/Searching/.test(await page.textContent(`${stopPanel} .rr-search__note`)), 'stop search shows a loading state');
await page.waitForSelector(`${stopPanel} .rr-search__option`);
await shot('ui-12-stop-search');
check.ok((await page.locator(`${stopPanel} .rr-search__option.is-active`).count()) === 0, 'no stop result is preselected');
check.ok((await names())[1] === 'Barcelona' && (await trip()).stops[1].lat === madrid.lat, 'typing in a stop name keeps its location until a result is picked');
const legsBefore = JSON.stringify((await trip()).legs);
await page.click(`${stopPanel} .rr-search__option >> nth=0`);
current = await trip();
check.ok(current.stops[1].id === madrid.id && current.stops[1].name === 'Barcelona' && current.stops[1].countryCode === 'ES' && Math.abs(current.stops[1].lat - 41.39) < 0.2 && Math.abs(current.stops[1].lng - 2.17) < 0.2, 'clicking a stop result moves the stop there', current.stops[1]);
check.ok(JSON.stringify(current.legs) === legsBefore && current.stops.length === 4, 'moving a stop keeps the legs and the other stops', current.legs);
check.ok((await nameInput.inputValue()) === 'Barcelona' && (await nameInput.evaluate((el) => document.activeElement !== el)), 'picked place name fills the stop name');
check.ok((await page.locator('.rr-stop .rr-search__panel').count()) === 0, 'stop results close after picking');
check.ok(/Spain/.test(await page.textContent('.rr-stop[data-index="1"] .rr-stop__country')), 'stop row shows the new country');
await nameInput.fill('Madrid');
await page.waitForSelector(`${stopPanel} .rr-search__option`);
await page.keyboard.press('ArrowDown');
check.ok((await page.getAttribute(`${stopPanel} .rr-search__option.is-active`, 'data-index')) === '0', 'arrow down selects the first stop result');
await page.keyboard.press('Enter');
current = await trip();
check.ok(current.stops[1].name === 'Madrid' && Math.abs(current.stops[1].lat - 40.42) < 0.2 && Math.abs(current.stops[1].lng + 3.7) < 0.2, 'enter on a selected stop result moves the stop', current.stops[1]);
await nameInput.fill('Sevilla');
await page.waitForSelector(`${stopPanel} .rr-search__option`);
await page.keyboard.press('Escape');
check.ok((await page.locator('.rr-stop .rr-search__panel').count()) === 0 && (await nameInput.evaluate((el) => document.activeElement === el)), 'escape closes the stop results and keeps the field');
await nameInput.fill('Madrid');
await page.keyboard.press('Enter');
check.ok((await names())[1] === 'Madrid' && Math.abs((await trip()).stops[1].lat - 40.42) < 0.2, 'stop is back to Madrid for the following checks');

const insertButton = '.rr-leg[data-index="1"] .rr-leg__add';
const insertInput = page.locator('.rr-leg[data-index="1"] .rr-search__input');
check.ok((await page.locator('.rr-leg__add').count()) === 3 && (await page.locator('.rr-leg .rr-search').count()) === 0, 'every leg offers an add button and no search until asked');
await page.click(insertButton);
check.ok(await insertInput.evaluate((el) => document.activeElement === el), 'add button opens a focused search between two stops');
check.ok((await page.getAttribute(insertButton, 'aria-expanded')) === 'true', 'add button shows as open');
await page.keyboard.press('Escape');
check.ok((await page.locator('.rr-leg .rr-search').count()) === 0 && (await page.getAttribute(insertButton, 'aria-expanded')) === 'false', 'escape closes the in-between search');
await page.click(insertButton);
await page.click(insertButton);
check.ok((await page.locator('.rr-leg .rr-search').count()) === 0, 'add button toggles the in-between search');
await page.click('.rr-leg[data-index="0"] .rr-leg__add');
await page.click(insertButton);
check.ok((await page.locator('.rr-leg .rr-search').count()) === 1 && (await insertInput.count()) === 1, 'only one in-between search is open at a time');
await insertInput.pressSequentially('Zaragoza', { delay: 20 });
await page.waitForSelector('.rr-leg[data-index="1"] .rr-search__option');
await shot('ui-12-insert-search');
await page.keyboard.press('Enter');
current = await trip();
check.ok(JSON.stringify(current.stops.map((s) => s.name)) === JSON.stringify(['Lisbon', 'Madrid', 'Zaragoza', 'Paris', '52.52, 13.405']) && current.stops[2].countryCode === 'ES', 'picked place is inserted between the two stops', current.stops.map((s) => s.name));
check.ok(current.legs.length === 4 && current.legs[0].mode === 'car' && current.legs[0].customVehicle === true && current.legs[3].mode === 'boat', 'legs around the inserted stop keep their transport', current.legs);
check.ok((await page.locator('.rr-leg .rr-search').count()) === 0, 'in-between search closes after adding');
await invariant('after inserting');
await page.click('.rr-stop[data-index="2"] .rr-stop__remove');
current = await trip();
check.ok(JSON.stringify(current.stops.map((s) => s.name)) === JSON.stringify(['Lisbon', 'Madrid', 'Paris', '52.52, 13.405']) && current.legs[0].mode === 'car' && current.legs[0].customVehicle === true && current.legs[2].mode === 'boat', 'removing the inserted stop restores the trip', current);

const titleInput = page.locator('[data-setting="title"]');
await titleInput.click();
await page.keyboard.type('Iberia and beyond', { delay: 10 });
focus = await titleInput.evaluate((el) => ({ focused: document.activeElement === el, caret: el.selectionStart }));
check.ok(focus.focused && focus.caret === 17 && (await trip()).settings.title === 'Iberia and beyond', 'title typing keeps focus and writes to the store', focus);
await page.fill('[data-setting="subtitle"]', 'Spring 2026');
check.ok((await trip()).settings.subtitle === 'Spring 2026', 'subtitle written to the store');

const before = await trip();
await page.click('.rr-stop[data-index="0"] .rr-stop__down');
current = await trip();
check.ok(JSON.stringify(current.stops.map((s) => s.name)) === JSON.stringify(['Madrid', 'Lisbon', 'Paris', '52.52, 13.405']), 'move down reorders', current.stops.map((s) => s.name));
check.ok(current.legs[0].mode === 'car' && current.legs[0].customVehicle === true, 'the car leg stays with its pair after a swap', current.legs);
check.ok(current.legs[2].mode === before.legs[2].mode, 'untouched leg keeps its mode');
await page.click('.rr-stop[data-index="1"] .rr-stop__up');
check.ok(JSON.stringify(await names()) === JSON.stringify(['Lisbon', 'Madrid', 'Paris', '52.52, 13.405']), 'move up reorders back', await names());
check.ok(await page.isDisabled('.rr-stop[data-index="0"] .rr-stop__up'), 'first stop cannot move up');
check.ok(await page.isDisabled('.rr-stop[data-index="3"] .rr-stop__down'), 'last stop cannot move down');
await page.dragAndDrop('.rr-stop[data-index="0"] .rr-stop__grip', '.rr-stop[data-index="2"]', { targetPosition: { x: 150, y: 40 } });
check.ok(JSON.stringify(await names()) === JSON.stringify(['Madrid', 'Paris', 'Lisbon', '52.52, 13.405']), 'drag and drop moves a stop down', await names());
await page.dragAndDrop('.rr-stop[data-index="3"] .rr-stop__grip', '.rr-stop[data-index="0"]', { targetPosition: { x: 150, y: 6 } });
check.ok(JSON.stringify(await names()) === JSON.stringify(['52.52, 13.405', 'Madrid', 'Paris', 'Lisbon']), 'drag and drop moves a stop to the top', await names());
check.ok((await page.locator('.is-drop-before, .is-drop-after, .is-dragging').count()) === 0, 'drag markers cleaned up');
await invariant('after reordering');
const domOrder = await page.locator('.rr-stop__name').evaluateAll((els) => els.map((el) => el.value));
check.ok(JSON.stringify(domOrder) === JSON.stringify(await names()), 'DOM order follows the store', domOrder);
await page.click('.rr-stop[data-index="0"] .rr-stop__remove');
check.ok(JSON.stringify(await names()) === JSON.stringify(['Madrid', 'Paris', 'Lisbon']), 'remove deletes a stop', await names());
await invariant('after removing');
await shot('ui-13-edited');

await page.evaluate(() => {
  window.__store.update((draft) => {
    draft.legs[0].mode = 'car';
    draft.legs[0].customVehicle = true;
    draft.legs[1].mode = 'car';
  });
});

await tab('look');
for (const style of ['streets', 'light', 'dark', 'satellite']) {
  await page.click(`[data-setting="mapStyle"] [data-value="${style}"]`);
  check.ok((await trip()).settings.mapStyle === style, `map style ${style}`);
}
for (const aspect of ['4:5', '1:1', '16:9', '9:16']) {
  await page.click(`[data-setting="aspect"] [data-value="${aspect}"]`);
  check.ok((await trip()).settings.aspect === aspect, `format ${aspect}`);
  check.ok((await page.textContent('.rr-chip--format')) === aspect, `format chip ${aspect}`);
}
await page.click('[data-setting="lineColor"] [data-value="#19d3ff"]');
check.ok((await trip()).settings.lineColor === '#19d3ff', 'route color swatch');
check.ok((await page.evaluate(() => document.querySelector('.rr-app').style.getPropertyValue('--rr-route'))) === '#19d3ff', 'route color drives the itinerary rail');
const setInput = (selector, value) =>
  page.evaluate(
    ([sel, val]) => {
      const el = document.querySelector(sel);
      el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    },
    [selector, String(value)],
  );
await setInput('[data-setting="lineColorCustom"]', '#12ab34');
check.ok((await trip()).settings.lineColor === '#12ab34', 'custom route color');
check.ok((await page.textContent('[data-setting="lineColor"] .rr-swatch-custom__hex')) === '#12AB34', 'custom color readout');
await setInput('[data-setting="lineWidth"]', 7.5);
check.ok((await trip()).settings.lineWidth === 7.5, 'line width');
for (const key of ['showTitle', 'showLabels', 'showFlags', 'showDistance', 'showMapBorders', 'showMapCountries']) {
  await page.locator(`[data-setting="${key}"]`).evaluate((el) => el.closest('label').scrollIntoView({ block: 'center' }));
  await page.locator('.rr-toggle', { has: page.locator(`[data-setting="${key}"]`) }).locator('.rr-toggle__track').click();
  check.ok((await trip()).settings[key] === false, `toggle ${key} off`);
}
await page.locator('.rr-toggle', { has: page.locator('[data-setting="showFlags"]') }).locator('.rr-toggle__label').click();
check.ok((await trip()).settings.showFlags === true, 'toggle back on by its label');
const sections = async () => (await trip()).settings.summarySections;
const sectionRows = () => page.locator('.rr-section').count();
await page.locator('.rr-btn-add-section').scrollIntoViewIfNeeded();
check.ok((await sections()).length === 0 && (await sectionRows()) === 0, 'no summary sections by default');
await page.click('.rr-btn-add-section');
check.ok((await sections()).length === 1 && (await sectionRows()) === 1, 'add section creates a row', await sections());
check.ok(await page.evaluate(() => document.activeElement?.dataset.setting === 'sectionLabel'), 'new section label is focused');
await page.keyboard.type('Apple watches lost');
check.ok(await page.evaluate(() => document.activeElement?.dataset.setting === 'sectionLabel' && document.activeElement.value === 'Apple watches lost'), 'section label typing keeps focus');
await page.locator('[data-setting="sectionCount"]').first().pressSequentially('2');
current = await sections();
check.ok(current.length === 1 && current[0].label === 'Apple watches lost' && current[0].count === '2' && current[0].id.length > 0, 'section label and count written to the store', current);
for (let index = 0; index < 3; index += 1) await page.click('.rr-btn-add-section');
check.ok((await sections()).length === 4 && (await sectionRows()) === 4 && (await page.isDisabled('.rr-btn-add-section')), 'sections are capped at four');
await page.locator('.rr-section__remove').nth(3).click();
await page.locator('.rr-section__remove').nth(2).click();
check.ok((await sections()).length === 2 && (await sectionRows()) === 2 && (await page.isEnabled('.rr-btn-add-section')), 'remove section');
await page.locator('[data-setting="sectionLabel"]').nth(1).pressSequentially('Sunsets watched');
await page.locator('[data-setting="sectionCount"]').nth(1).pressSequentially('a lot');
current = await sections();
check.ok(current[0].label === 'Apple watches lost' && current[1].label === 'Sunsets watched' && current[1].count === 'a lot', 'second section takes free text', current);
check.ok((await page.locator('[data-setting="sectionCount"]').nth(1).getAttribute('maxlength')) === '12' && (await page.locator('[data-setting="sectionLabel"]').nth(1).getAttribute('maxlength')) === '40', 'section inputs are length limited');
for (const value of ['none', 'capitals', 'all']) {
  await page.click(`[data-setting="mapCities"] [data-value="${value}"]`);
  check.ok((await trip()).settings.mapCities === value, `city names ${value}`);
}
await page.click('[data-setting="units"] [data-value="mi"]');
check.ok((await trip()).settings.units === 'mi', 'units');
check.ok(/ mi$/.test(await page.textContent('.rr-distance__value')), 'distance shown in miles', await page.textContent('.rr-distance__value'));
await shot('ui-14-look');

await tab('camera');
await setInput('[data-setting="speed"]', 2.5);
check.ok((await trip()).settings.speed === 2.5, 'speed');
await setInput('[data-setting="pitch"]', 62);
check.ok((await trip()).settings.pitch === 62, 'pitch');
await setInput('[data-setting="zoomOffset"]', -1.3);
check.ok((await trip()).settings.zoomOffset === -1.3, 'zoom offset');
check.ok((await page.textContent('.rr-slider:has([data-setting="zoomOffset"]) .rr-slider__value')) === '-1.3', 'zoom readout');
await page.locator('.rr-toggle', { has: page.locator('[data-setting="rotateCamera"]') }).locator('.rr-toggle__track').click();
check.ok((await trip()).settings.rotateCamera === false, 'rotate camera');
await page.click('[data-setting="fps"] [data-value="60"]');
check.ok((await trip()).settings.fps === 60, 'fps');
check.ok((await page.textContent('.rr-chip--fps')) === '60 fps', 'fps chip');

await tab('vehicle');
await setInput('[data-setting="vehicleScale"]', 1.75);
check.ok((await trip()).settings.vehicleScale === 1.75, 'vehicle size');
check.ok((await page.locator('.rr-carcard[data-car="default"] .rr-carcard__title').textContent()) === 'Default car' && (await page.locator('.rr-carcard[data-car="custom"] .rr-carcard__title').textContent()) === 'My car', 'car settings split into Default car and My car');
await page.click('.rr-carcard[data-car="default"] [data-setting="carColor"] [data-value="#d62839"]');
check.ok((await trip()).settings.carColor === '#d62839', 'car body color');
await setInput('[data-setting="carColorCustom"]', '#abcdef');
check.ok((await trip()).settings.carColor === '#abcdef', 'custom car color');
check.ok(/default car in white until a model is added/.test(await page.textContent('.rr-model__empty')), 'no-model note explains the fallback');
check.ok((await page.isDisabled('.rr-btn-rotate')) && (await page.isDisabled('.rr-btn-remove-model')), 'rotate and remove disabled without a model');
check.ok(/1 of 2 car legs are set to "My car"/.test(await page.textContent('.rr-model__usage')), 'usage line counts My car legs', await page.textContent('.rr-model__usage'));
await page.setInputFiles('.rr-model-input', { name: 'white-coupe.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('glTF-mock') });
await page.waitForFunction(() => window.__playback.snapshot().customCarName === 'white-coupe.glb');
await page.waitForSelector('.rr-model__file:not([hidden])');
check.ok((await calls()).includes('setCustomCarModel:white-coupe.glb'), 'model file passed to setCustomCarModel');
check.ok((await page.textContent('.rr-model__name')) === 'white-coupe.glb', 'loaded model name comes from the snapshot');
check.ok(await page.isHidden('.rr-model__empty'), 'fallback note hidden once a model is loaded');
await page.click('.rr-btn-rotate');
check.ok((await trip()).settings.customCarYaw === 90, 'rotate adds 90 degrees');
await page.click('.rr-btn-rotate');
await page.click('.rr-btn-rotate');
await page.click('.rr-btn-rotate');
check.ok((await trip()).settings.customCarYaw === 0, 'rotation wraps at 360');
await page.click('.rr-btn-rotate');
check.ok(/90°/.test(await page.textContent('.rr-model__yaw')), 'yaw readout');
await shot('ui-15-vehicle-model');
await page.setInputFiles('.rr-model-input', { name: 'broken.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('nope') });
await page.waitForSelector('.rr-model__error:not([hidden])');
check.ok(/Could not load broken\.glb/.test(await page.textContent('.rr-model__error')), 'failed model load is reported');
check.ok((await page.textContent('.rr-model__name')) === 'white-coupe.glb', 'previous model stays after a failed load');
await page.click('.rr-btn-remove-model');
await page.waitForFunction(() => window.__playback.snapshot().customCarName === null);
await page.waitForSelector('.rr-model__empty:not([hidden])');
check.ok((await calls()).at(-1) === 'setCustomCarModel:null', 'remove calls setCustomCarModel(null)');
await page.setInputFiles('.rr-model-input', { name: 'scene.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from('{}') });
await page.waitForFunction(() => window.__playback.snapshot().customCarName === 'scene.gltf');

const saved = await trip();
await page.reload();
await page.waitForSelector('.rr-app');
const restored = await trip();
check.ok(JSON.stringify(restored) === JSON.stringify(saved), 'trip persists across reload', { saved: saved.settings, restored: restored.settings });
check.ok(restored.legs[0].customVehicle === true && restored.legs[1].customVehicle === undefined, 'custom vehicle flag persists across reload', restored.legs);
check.ok((await page.getAttribute('.rr-leg[data-index="0"] [data-setting="legCar"] [data-value="custom"]', 'aria-checked')) === 'true', 'My car still selected after reload');
check.ok((await page.inputValue('[data-setting="title"]')) === 'Iberia and beyond', 'title restored in the editor');
check.ok((await page.locator('.rr-stop').count()) === 3, 'stops restored in the editor');
await tab('look');
check.ok((await page.getAttribute('[data-setting="units"] [data-value="mi"]', 'aria-checked')) === 'true' && (await page.isChecked('[data-setting="showTitle"]')) === false && (await page.inputValue('[data-setting="lineWidth"]')) === '7.5', 'settings controls restored');
await tab('route');

const downloadPromise = page.waitForEvent('download');
await page.click('.rr-btn-export-json');
const download = await downloadPromise;
const exportedPath = 'tests/out/ui-exported-trip.json';
await download.saveAs(exportedPath);
const exported = JSON.parse(await readFile(exportedPath, 'utf8'));
check.ok(download.suggestedFilename() === 'iberia-and-beyond.json', 'export file name from the title', download.suggestedFilename());
check.ok(JSON.stringify(exported) === JSON.stringify(saved), 'exported JSON equals the trip');

await page.click('.rr-btn-clear');
check.ok((await trip()).stops.length === 3 && /again/.test(await page.textContent('.rr-btn-clear')), 'clear asks for a second click');
await page.click('.rr-btn-clear');
current = await trip();
check.ok(current.stops.length === 0 && current.legs.length === 0 && current.settings.title === '' && current.settings.lineWidth === 7.5, 'clear removes stops and keeps the look', current.settings);
check.ok(current.settings.summarySections.length === 0 && saved.settings.summarySections.length === 2, 'clear removes the summary sections', current.settings.summarySections);
check.ok(await page.isVisible('.rr-empty'), 'empty state returns after clearing');
check.ok(await page.isVisible('.rr-stops-empty'), 'sidebar empty hint returns after clearing');

await page.setInputFiles('.rr-import-input', exportedPath);
await page.waitForFunction(() => window.__store.get().stops.length === 3);
check.ok(JSON.stringify(await trip()) === JSON.stringify(saved), 'import restores the exported trip');
check.ok(/Imported 3 stops/.test(await page.textContent('.rr-file-status')), 'import status');
await page.setInputFiles('.rr-import-input', { name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello": 1}') });
await page.waitForFunction(() => /not a Reelroute trip/.test(document.querySelector('.rr-file-status').textContent));
check.ok((await trip()).stops.length === 3, 'invalid import leaves the trip alone');
await page.setInputFiles('.rr-import-input', { name: 'partial.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ stops: [{ name: 'Oslo', lng: 10.7522, lat: 59.9139 }, { name: 'Bergen', lng: 5.3221, lat: 60.3913 }] })) });
await page.waitForFunction(() => window.__store.get().stops.length === 2);
current = await trip();
check.ok(current.legs.length === 1 && current.legs[0].mode === 'plane' && current.settings.aspect === '9:16' && current.stops.every((s) => s.id), 'partial import is completed with defaults', current);
check.ok(Array.isArray(current.settings.summarySections) && current.settings.summarySections.length === 0, 'import without sections gets an empty list', current.settings.summarySections);
const rawSections = [{ id: 'a', label: 'Ferries', count: 3 }, { id: 'a', label: 'L'.repeat(60), count: 'C'.repeat(30) }, 'nope', { label: 'Third' }, { label: 'Fourth', count: true }, { label: 'Fifth', count: '5' }, { label: 'Sixth', count: '6' }];
await page.setInputFiles('.rr-import-input', { name: 'sections.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ stops: current.stops, settings: { summarySections: rawSections } })) });
await page.waitForFunction(() => window.__store.get().settings.summarySections.length > 0);
current = await trip();
const imported = current.settings.summarySections;
check.ok(current.stops.length === 2 && imported.length === 4 && new Set(imported.map((s) => s.id)).size === 4, 'imported sections are capped with unique ids', imported);
check.ok(imported[0].count === '3' && imported[1].label.length === 40 && imported[1].count.length === 12 && imported[2].label === 'Third' && imported[2].count === '' && imported[3].count === '', 'imported sections are sanitized', imported);

await page.click('.rr-btn-demo');
check.ok((await trip()).stops.length === 2, 'demo asks before replacing a trip');
await page.click('.rr-btn-demo');
current = await trip();
check.ok(current.stops.length === 5 && current.settings.title === 'Iberian hop', 'demo trip loaded', current.stops.length);
await invariant('demo');
await page.waitForFunction(() => window.__playback.snapshot().ready);
await shot('ui-16-demo');

await page.evaluate(() => {
  window.__mock.calls.length = 0;
});
await page.click('.rr-play');
check.ok((await snap()).playing === true, 'play button starts playback');
await page.waitForTimeout(400);
check.ok(/is-playing/.test(await page.getAttribute('.rr-transport', 'class')), 'transport shows the playing state');
const timeText = await page.textContent('.rr-time__current');
check.ok(/^0:00\.[1-9]$/.test(timeText), 'time readout advances', timeText);
check.ok((await page.textContent('.rr-time__duration')) === '0:18.0', 'duration readout');
check.ok(/1,736 km/.test(await page.textContent('.rr-distance__value')), 'total distance readout', await page.textContent('.rr-distance__value'));
await page.keyboard.press('Space');
check.ok((await snap()).playing === false, 'space pauses');
await page.keyboard.press('Space');
check.ok((await snap()).playing === true, 'space resumes');
await page.focus('.rr-play');
await page.keyboard.press('Space');
await page.waitForTimeout(80);
check.ok((await snap()).playing === false, 'space on a focused button toggles exactly once');
check.ok((await calls()).filter((call) => call === 'toggle').length === 4, 'toggle call count', await calls());
await page.click('.rr-restart');
check.ok((await calls()).includes('restart'), 'restart calls playback.restart');
await page.keyboard.press('Space');
const box = await page.locator('.rr-scrubber').boundingBox();
await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
const afterSeek = await snap();
check.ok(Math.abs(afterSeek.time - 9) < 0.6, 'scrubber seeks to the clicked position', afterSeek.time);
check.ok((await calls()).some((call) => call.startsWith('seek:')), 'scrubber calls playback.seek');
await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
await page.mouse.down();
check.ok((await snap()).playing === false || (await calls()).includes('pause'), 'dragging pauses playback');
await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 6 });
await page.mouse.up();
const afterDrag = await snap();
check.ok(Math.abs(afterDrag.time - 14.4) < 1.2, 'scrubber drag seeks', afterDrag.time);
await page.evaluate(() => window.__playback.pause());
await shot('ui-17-transport');

await page.click('.rr-btn-export');
await page.waitForSelector('.rr-transport.is-exporting');
check.ok((await page.isVisible('.rr-support-prompt')) && /ko-fi\.com/.test(await page.getAttribute('.rr-support-prompt .rr-support__button', 'href')), 'support pop-up shown when exporting');
await shot('ui-18-support-prompt');
await page.click('.rr-support-prompt__skip');
check.ok((await page.isHidden('.rr-support-prompt')) && (await snap()).exporting === true, 'skip closes the pop-up and the export keeps running');
check.ok(await page.isVisible('.rr-btn-cancel'), 'cancel shown while exporting');
await page.waitForFunction(() => /Rendering [1-9]\d?%/.test(document.querySelector('.rr-btn-export').textContent));
check.ok((await page.isDisabled('.rr-play')) && (await page.isDisabled('.rr-scrubber')), 'playback controls disabled while exporting');
await shot('ui-18-exporting');
await page.click('.rr-btn-cancel');
check.ok((await snap()).exporting === false && (await calls()).includes('cancelExport'), 'cancel stops the export');
check.ok((await page.isHidden('.rr-btn-cancel')) && /Export video/.test(await page.textContent('.rr-btn-export')), 'export button resets');
check.ok(/cancelled/.test(await page.textContent('.rr-status__text')), 'status line shows snapshot.message', await page.textContent('.rr-status__text'));
await page.click('.rr-btn-export');
await page.keyboard.press('Escape');
check.ok(await page.isHidden('.rr-support-prompt'), 'Escape closes the support pop-up');
await page.waitForFunction(() => /Mock export finished/.test(document.querySelector('.rr-status__text').textContent), null, { timeout: 8000 });
check.ok((await snap()).exporting === false, 'export completes');

await page.waitForFunction(() => window.__playback.snapshot().message === null);
await page.evaluate(() => window.__store.update((draft) => {
  draft.stops[0].lat += 0.01;
}));
check.ok(await page.isVisible('.rr-status__spinner'), 'spinner while routing');
check.ok(/Finding the route/.test(await page.textContent('.rr-status__text')), 'routing status text');
check.ok(await page.isDisabled('.rr-play'), 'play disabled while not ready');
await page.waitForFunction(() => window.__playback.snapshot().ready);
check.ok(await page.isHidden('.rr-status__spinner'), 'spinner hidden when routing ends');

await page.click('.rr-btn-record');
await page.waitForSelector('.rr-app--record');
const record = await page.evaluate(() => {
  const frame = document.querySelector('.rr-stage-frame').getBoundingClientRect();
  const visible = (selector) => {
    const el = document.querySelector(selector);
    return el.getClientRects().length > 0;
  };
  return {
    frame: { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
    sidebar: visible('.rr-sidebar'),
    transport: visible('.rr-transport'),
    bar: visible('.rr-preview__bar'),
    radius: getComputedStyle(document.querySelector('.rr-stage-frame')).borderTopLeftRadius,
    background: getComputedStyle(document.querySelector('.rr-preview')).backgroundColor,
    hint: document.querySelector('.rr-record-hint').classList.contains('is-visible'),
    htmlClass: document.documentElement.classList.contains('rr-record'),
  };
});
check.ok(!record.sidebar && !record.transport && !record.bar, 'record mode hides all chrome', record);
check.ok(Math.abs(record.frame.height - 900) < 0.6 && Math.abs(record.frame.width - 506.25) < 0.6 && Math.abs(record.frame.x - (1440 - 506.25) / 2) < 0.6 && Math.abs(record.frame.y) < 0.6, 'record mode fills the viewport height, centered', record.frame);
check.ok(record.radius === '0px' && record.background === 'rgb(0, 0, 0)' && record.htmlClass, 'record mode is square-cornered on pure black', record);
check.ok(record.hint, 'record mode shows a short key hint');
await shot('ui-19-record');
await page.keyboard.press('Space');
check.ok((await snap()).playing === true, 'space plays in record mode');
await page.keyboard.press('Space');
await page.waitForTimeout(3600);
check.ok(!(await page.evaluate(() => document.querySelector('.rr-record-hint').classList.contains('is-visible'))), 'key hint fades out');
await shot('ui-20-record-clean');
await page.keyboard.press('Escape');
check.ok((await snap()).recordMode === false && (await calls()).includes('exitRecordMode'), 'escape exits record mode');
await page.waitForFunction(() => !document.querySelector('.rr-app--record'));
check.ok(await page.isVisible('.rr-sidebar'), 'chrome returns after record mode');
const backScale = await page.evaluate(() => Number(document.querySelector('.rr-stage-frame').dataset.scale));
check.ok(Math.abs(backScale - 0.75) < 0.05, 'stage rescales after leaving record mode', backScale);
await page.keyboard.press('Escape');
check.ok((await calls()).filter((call) => call === 'exitRecordMode').length === 1, 'escape outside record mode does nothing');

const passed = check.finish(errors);
await browser.close();
process.exit(passed ? 0 : 1);
