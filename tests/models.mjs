import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { launch } from './lib/browser.mjs';

const BASE = process.env.MODELS_URL ?? 'http://127.0.0.1:5181/dev/models.html';
const OUT = fileURLToPath(new URL('./out/', import.meta.url));
const MODES = ['plane', 'car', 'train', 'boat', 'walk'];
const VIEWS = ['iso', 'rear', 'side', 'front', 'top'];
const only = process.argv[2] ? process.argv[2].split(',') : MODES;
const TOLERANCE = 2e-3;

await mkdir(OUT, { recursive: true });
const { browser, page, errors } = await launch({ width: 1200, height: 800 });

async function open(query) {
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__models?.ready === true);
  await page.evaluate(() => window.__models.render());
}

function checkConvention(label, stats) {
  const [sizeX, , sizeZ] = stats.size;
  assert.ok(Math.abs(stats.min[1]) < TOLERANCE, `${label}: lowest point ${stats.min[1]} is not 0`);
  assert.ok(Math.abs(stats.center[0]) < TOLERANCE, `${label}: x center ${stats.center[0]} is not 0`);
  assert.ok(Math.abs(stats.center[2]) < TOLERANCE, `${label}: z center ${stats.center[2]} is not 0`);
  assert.ok(Math.abs(Math.max(sizeX, sizeZ) - 1) < TOLERANCE, `${label}: longest horizontal extent ${Math.max(sizeX, sizeZ)} is not 1`);
}

try {
  await open('model=all&view=iso&t=0');
  const report = {};
  for (const mode of MODES) {
    const stats = await page.evaluate((name) => window.__models.stats(name), mode);
    report[mode] = stats;
    checkConvention(mode, stats);
    assert.ok(stats.size[2] > stats.size[0], `${mode}: expected to be longer along z than x`);
    assert.ok(stats.size[1] > 0.05, `${mode}: has no height`);
    assert.ok(stats.triangles > 200 && stats.triangles < 9000, `${mode}: triangle count ${stats.triangles} out of range`);
    assert.ok(stats.materials.every((name) => name && !name.startsWith('Mesh')), `${mode}: unnamed material in ${stats.materials}`);
    console.log(
      `${mode.padEnd(6)} triangles=${String(stats.triangles).padStart(5)} meshes=${String(stats.meshes).padStart(3)} size=${stats.size.map((value) => value.toFixed(3)).join(' x ')} animated=${stats.animated}`,
    );
  }
  assert.ok(Math.abs(report.plane.size[2] - 1) < TOLERANCE, 'plane: length should be the unit extent');

  for (const mode of ['boat', 'walk']) {
    const check = await page.evaluate((name) => window.__models.animationCheck(name), mode);
    assert.deepEqual(check, { deterministic: true, moves: true, restores: true }, `${mode}: animation is not a pure function of time`);
    for (const time of [0.2, 0.55, 1.4, 3.3]) {
      const moving = await page.evaluate(([name, at]) => window.__models.statsAt(name, at), [mode, time]);
      assert.ok(moving.min[1] > -0.03, `${mode}: sinks to ${moving.min[1]} at t=${time}`);
      assert.ok(Math.max(moving.size[0], moving.size[2]) < 1.03, `${mode}: grows to ${moving.size} at t=${time}`);
    }
  }
  for (const mode of ['plane', 'car', 'train']) assert.equal(report[mode].animated, false, `${mode}: unexpected animation`);

  assert.deepEqual(await page.evaluate(() => window.__models.paintColor('#ffffff')), ['#ffffff']);
  assert.deepEqual(await page.evaluate(() => window.__models.paintColor('#c8102e')), ['#c8102e']);

  const straight = await page.evaluate(() => window.__models.normalizeBox(0));
  checkConvention('normalizeModel yaw 0', straight);
  assert.ok(Math.abs(straight.size[0] - 0.25) < TOLERANCE && Math.abs(straight.size[1] - 0.375) < TOLERANCE, `normalizeModel yaw 0 size ${straight.size}`);
  const turned = await page.evaluate(() => window.__models.normalizeBox(90));
  checkConvention('normalizeModel yaw 90', turned);
  assert.ok(Math.abs(turned.size[0] - 1) < TOLERANCE && Math.abs(turned.size[2] - 0.25) < TOLERANCE, `normalizeModel yaw 90 size ${turned.size}`);
  const diagonal = await page.evaluate(() => window.__models.normalizeBox(45));
  checkConvention('normalizeModel yaw 45', diagonal);

  for (const mode of MODES) {
    const trip = await page.evaluate((name) => window.__models.roundTrip(name, 0), mode);
    checkConvention(`${mode} round trip`, trip.loaded);
    assert.equal(trip.loaded.triangles, trip.source.triangles, `${mode}: round trip changed the triangle count`);
    for (let axis = 0; axis < 3; axis += 1) {
      assert.ok(Math.abs(trip.loaded.size[axis] - trip.source.size[axis]) < TOLERANCE, `${mode}: round trip changed size on axis ${axis}`);
    }
  }
  const quarter = await page.evaluate(() => window.__models.roundTrip('car', 90));
  checkConvention('car round trip yaw 90', quarter.loaded);
  assert.ok(Math.abs(quarter.loaded.size[0] - 1) < TOLERANCE, 'car round trip yaw 90 should be longest along x');
  assert.ok(Math.abs(quarter.loaded.size[2] - quarter.source.size[0]) < TOLERANCE, 'car round trip yaw 90 should swap extents');

  for (const text of ['this is not a model', '{"asset":', '']) {
    const message = await page.evaluate((value) => window.__models.rejects(value), text);
    assert.ok(message.length > 10 && !message.startsWith('non-error'), `bad file "${text}" was not rejected with an Error: "${message}"`);
    console.log(`rejects ${JSON.stringify(text)} -> ${message}`);
  }
  const hollow = await page.evaluate(() => window.__models.rejects('{"asset":{"version":"2.0"},"scenes":[{"nodes":[]}],"scene":0}'));
  assert.ok(hollow.includes('no visible geometry'), `empty scene message: "${hollow}"`);

  await page.screenshot({ path: `${OUT}models-all-iso.png` });
  await open('model=all&view=map&size=100&pitch=50&t=0&ui=0');
  await page.screenshot({ path: `${OUT}models-all-map-100.png` });
  await open('model=all&view=map&size=60&pitch=60&t=0&ui=0');
  await page.screenshot({ path: `${OUT}models-all-map-60.png` });
  await open('model=all&view=map&size=140&pitch=40&t=0&ui=0');
  await page.screenshot({ path: `${OUT}models-all-map-140.png` });

  for (const mode of only) {
    for (const view of VIEWS) {
      await open(`model=${mode}&view=${view}&t=0&ui=0`);
      await page.screenshot({ path: `${OUT}models-${mode}-${view}.png` });
    }
    await open(`model=${mode}&view=map&size=120&pitch=50&t=0&ui=0`);
    await page.screenshot({ path: `${OUT}models-${mode}-map.png` });
  }
  await open('model=walk&view=iso&t=0.17&ui=0');
  await page.screenshot({ path: `${OUT}models-walk-midstride.png` });
  await open('model=car&view=iso&t=0&ui=0&color=%23c8102e');
  await page.screenshot({ path: `${OUT}models-car-red.png` });

  await open('model=car&view=iso&t=0');
  const encoded = await page.evaluate(() => window.__models.exportGlb('car'));
  const glbPath = `${OUT}models-car.glb`;
  await writeFile(glbPath, Buffer.from(encoded, 'base64'));
  await page.setInputFiles('#file', glbPath);
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'loaded');
  const shown = await page.evaluate(() => window.__models.displayed());
  checkConvention('file input', shown);
  await page.screenshot({ path: `${OUT}models-custom-glb.png` });
  await page.setInputFiles('#file', { name: 'broken.glb', mimeType: 'model/gltf-binary', buffer: Buffer.from('glTF but not really') });
  await page.waitForFunction(() => document.querySelector('#status').dataset.state === 'error');
  console.log(`file input error -> ${await page.textContent('#status')}`);

  assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);
  console.log('models: all checks passed');
} finally {
  await browser.close();
}
