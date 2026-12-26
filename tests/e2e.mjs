import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:5173';
const out = 'tests/out/e2e';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
page.on('pageerror', (error) => console.log('PAGEERROR', error.stack?.split('\n').slice(0, 10).join('\n')));
page.on('console', (message) => {
  if (message.type() === 'error') console.log('CONSOLE', message.text().slice(0, 200), message.location().url?.slice(0, 160));
});
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
};
const snap = () => page.evaluate(() => window.__reelroute.player.snapshot());
const waitReady = async () => {
  await page.waitForFunction(() => {
    const s = window.__reelroute?.player.snapshot();
    return s && s.ready && !s.routing && s.duration > 0;
  }, null, { timeout: 90000 });
};

await page.goto(`${base}/?demo`);
await waitReady();
const first = await snap();
check('demo trip ready', first.duration > 5 && first.totalKm > 100, JSON.stringify(first));

const canvasInfo = await page.evaluate(() => {
  const map = document.querySelector('.maplibregl-canvas');
  const hud = document.querySelector('.reelroute-hud');
  return { map: [map.width, map.height], hud: [hud.width, hud.height] };
});
check('stage backing size is 1080x1920', canvasInfo.map[0] === 1080 && canvasInfo.map[1] === 1920 && canvasInfo.hud[0] === 1080 && canvasInfo.hud[1] === 1920, JSON.stringify(canvasInfo));

const steps = 8;
for (let i = 0; i <= steps; i += 1) {
  const t = (first.duration * i) / steps;
  await page.evaluate(async (time) => {
    const { player } = window.__reelroute;
    player.seek(time);
    await new Promise((resolve) => setTimeout(resolve, 2500));
  }, t);
  await page.screenshot({ path: `${out}/app-${String(i).padStart(2, '0')}.png` });
}

await page.evaluate(() => window.__reelroute.player.seek(0));
await page.evaluate(() => window.__reelroute.player.play());
await page.waitForTimeout(500);
const preloading = await snap();
check('play starts with a tile preload', !preloading.playing && /Loading sharp map tiles/.test(preloading.message ?? ''), preloading.message ?? '');
await page.waitForFunction(() => window.__reelroute.player.snapshot().playing, null, { timeout: 300000 });
await page.waitForTimeout(1500);
const playing = await snap();
check('playback advances', playing.playing && playing.time > 0.8, `time=${playing.time}`);
await page.evaluate(() => window.__reelroute.player.pause());

const downloadPromise = page.waitForEvent('download', { timeout: 600000 });
const started = Date.now();
await page.evaluate(() => void window.__reelroute.player.exportVideo());
const download = await downloadPromise;
const file = `${out}/${download.suggestedFilename()}`;
await download.saveAs(file);
const seconds = ((Date.now() - started) / 1000).toFixed(1);
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=codec_name,width,height,r_frame_rate,nb_read_frames,duration', '-of', 'json', file]).toString()).streams[0];
check('export is h264 1080x1920 30fps', probe.codec_name === 'h264' && probe.width === 1080 && probe.height === 1920 && probe.r_frame_rate === '30/1', `${JSON.stringify(probe)} in ${seconds}s`);
check('export frame count matches duration', Math.abs(Number(probe.nb_read_frames) - Math.round(first.duration * 30)) <= 1, `${probe.nb_read_frames} frames for ${first.duration}s`);
for (const [index, fraction] of [0.02, 0.2, 0.4, 0.6, 0.8, 0.98].entries()) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(first.duration * fraction), '-i', file, '-frames:v', '1', '-vf', 'scale=540:-1', `${out}/video-${index}.png`]);
}

check('no console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
await browser.close();
process.exit(results.every((r) => r.ok) ? 0 : 1);
