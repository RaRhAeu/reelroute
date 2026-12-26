import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const trip = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const out = 'tests/out/full-trip';
mkdirSync(out, { recursive: true });
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:5173/');
await page.waitForFunction(() => window.__reelroute?.store, null, { timeout: 30000 });
await page.evaluate((raw) => window.__reelroute.store.set(raw), trip);
await page.waitForFunction(() => {
  const s = window.__reelroute.player.snapshot();
  return s.ready && !s.routing && s.totalKm > 40000 && s.duration > 30;
}, null, { timeout: 240000 });
const snapshot = await page.evaluate(() => window.__reelroute.player.snapshot());
console.log('ready', JSON.stringify({ duration: snapshot.duration, totalKm: Math.round(snapshot.totalKm), message: snapshot.message }));
const started = Date.now();
const downloadPromise = page.waitForEvent('download', { timeout: 3000000 });
await page.evaluate(() => void window.__reelroute.player.exportVideo());
const download = await downloadPromise;
const file = `${out}/${download.suggestedFilename()}`;
await download.saveAs(file);
console.log('export seconds', ((Date.now() - started) / 1000).toFixed(0), file);
const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=codec_name,width,height,r_frame_rate,nb_read_frames,duration', '-show_entries', 'format=size', '-of', 'json', file]).toString());
console.log('probe', JSON.stringify(probe.streams[0]), 'bytes', probe.format.size);
for (const [index, fraction] of [0.03, 0.12, 0.25, 0.4, 0.55, 0.7, 0.85, 0.99].entries()) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', String(snapshot.duration * fraction), '-i', file, '-frames:v', '1', '-vf', 'scale=270:-1', `${out}/video-${index}.png`]);
}
console.log('final', JSON.stringify(await page.evaluate(() => window.__reelroute.player.snapshot().message)), 'errors', JSON.stringify(errors.slice(0, 6)));
await browser.close();
