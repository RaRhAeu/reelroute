import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const BASE = 'http://127.0.0.1:5184/dev/hud.html';
const OUT = new URL('./out/', import.meta.url).pathname;
const FFPROBE = '/opt/homebrew/bin/ffprobe';
const FFMPEG = '/opt/homebrew/bin/ffmpeg';
mkdirSync(OUT, { recursive: true });

const failures = [];
function check(label, condition, detail = '') {
  console.log(`${condition ? 'pass' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
  if (!condition) failures.push(label);
}

function probe(file) {
  const raw = execFileSync(FFPROBE, [
    '-v', 'error', '-select_streams', 'v:0', '-count_frames',
    '-show_entries', 'stream=codec_name,profile,level,width,height,r_frame_rate,avg_frame_rate,nb_read_frames,pix_fmt,bit_rate:format=duration,format_name,size',
    '-of', 'json', file,
  ]).toString();
  const parsed = JSON.parse(raw);
  return { ...parsed.streams[0], ...parsed.format };
}

function keyFrames(file) {
  const raw = execFileSync(FFPROBE, [
    '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=key_frame', '-of', 'csv=p=0', file,
  ]).toString();
  const flags = raw.split('\n').map((line) => line.trim().replace(/,+$/, '')).filter(Boolean);
  return flags.map((value, index) => (value === '1' ? index : -1)).filter((index) => index >= 0);
}

function atomOrder(file) {
  const data = readFileSync(file);
  const atoms = [];
  let offset = 0;
  while (offset + 8 <= data.length) {
    let size = data.readUInt32BE(offset);
    const type = data.toString('latin1', offset + 4, offset + 8);
    if (size === 1) size = Number(data.readBigUInt64BE(offset + 8));
    if (size < 8) break;
    atoms.push(type);
    offset += size;
  }
  return atoms;
}

function grab(file, seconds, target) {
  execFileSync(FFMPEG, ['-y', '-loglevel', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', target]);
}

async function run(page, options) {
  return page.evaluate(async (input) => {
    try {
      return { ok: true, report: await window.hudBench.exportReport(input) };
    } catch (error) {
      return { ok: false, name: error?.name ?? null, message: String(error), isDom: error instanceof DOMException };
    }
  }, options);
}

function save(report, name) {
  const file = `${OUT}${name}.${report.extension}`;
  writeFileSync(file, Buffer.from(report.base64, 'base64'));
  return file;
}

const { browser, page, errors } = await launch({ width: 1000, height: 1000 });
await page.goto(`${BASE}?bg=satellite`);
await page.evaluate(() => window.hudBench.ready);

console.log('\nmain export 1080x1920 30 fps 2 s');
const main = await run(page, { duration: 2, fps: 30, start: 9 });
check('export resolved', main.ok, main.message);
if (main.ok) {
  const { report } = main;
  const file = save(report, 'export-test');
  const info = probe(file);
  const atoms = atomOrder(file);
  const keys = keyFrames(file);
  console.log(JSON.stringify({ ...report, base64: undefined, info, atoms, keys }));
  check('result is mp4', report.extension === 'mp4' && report.mimeType === 'video/mp4');
  check('codec string is avc', /^avc1\./.test(report.codec), report.codec);
  check('stream is h264', info.codec_name === 'h264', `${info.codec_name} ${info.profile}`);
  check('1080x1920', info.width === 1080 && info.height === 1920, `${info.width}x${info.height}`);
  check('30 fps', info.r_frame_rate === '30/1' && info.avg_frame_rate === '30/1', `${info.r_frame_rate} ${info.avg_frame_rate}`);
  check('60 frames', Number(info.nb_read_frames) === 60, info.nb_read_frames);
  check('duration about 2.0 s', Math.abs(Number(info.duration) - 2) < 0.02, info.duration);
  check('yuv420p', info.pix_fmt === 'yuv420p', info.pix_fmt);
  check('moov before mdat', atoms.indexOf('moov') >= 0 && atoms.indexOf('moov') < atoms.indexOf('mdat'), atoms.join(' '));
  check('key frame every second', keys.includes(0) && keys.includes(30), keys.join(','));
  check('progress called per frame', report.progressCalls === 60 && report.lastProgress[0] === 60 && report.lastProgress[1] === 60);
  grab(file, 1, `${OUT}export-test-frame.png`);
  console.log(`speed: ${(report.frames / (report.milliseconds / 1000)).toFixed(1)} fps, ${(report.bytes / 1e6).toFixed(2)} MB`);
}

console.log('\nabort');
const aborted = await run(page, { duration: 2, fps: 30, abortAfterFrames: 12 });
check('abort rejects', !aborted.ok);
check('abort is DOMException AbortError', aborted.isDom === true && aborted.name === 'AbortError', `${aborted.name} ${aborted.message}`);
const preAborted = await page.evaluate(async () => {
  const { exportVideo } = await import('/src/export/index.ts');
  const controller = new AbortController();
  controller.abort();
  let rendered = 0;
  try {
    await exportVideo({
      width: 64, height: 64, fps: 30, duration: 1, signal: controller.signal,
      async renderFrame() { rendered += 1; return document.createElement('canvas'); },
    });
    return { ok: true, rendered };
  } catch (error) {
    return { ok: false, name: error.name, rendered };
  }
});
check('already aborted signal rejects without rendering', !preAborted.ok && preAborted.name === 'AbortError' && preAborted.rendered === 0);

console.log('\nodd size 541x961');
const odd = await run(page, { duration: 1, fps: 30, width: 541, height: 961, start: 14 });
check('odd export resolved', odd.ok, odd.message);
if (odd.ok) {
  const file = save(odd.report, 'export-odd');
  const info = probe(file);
  check('odd size cropped to even', info.width === 540 && info.height === 960, `${info.width}x${info.height}`);
  check('odd export has 30 frames', Number(info.nb_read_frames) === 30, info.nb_read_frames);
  grab(file, 0.5, `${OUT}export-odd-frame.png`);
}

console.log('\n60 fps');
const fast = await run(page, { duration: 1, fps: 60, start: 6 });
check('60 fps export resolved', fast.ok, fast.message);
if (fast.ok) {
  const file = save(fast.report, 'export-60');
  const info = probe(file);
  const keys = keyFrames(file);
  check('60 fps stream', info.r_frame_rate === '60/1' && Number(info.nb_read_frames) === 60, `${info.r_frame_rate} ${info.nb_read_frames}`);
  check('60 fps key frames', keys.join(',') === '0', keys.join(','));
}

console.log('\nreserved fast start layout');
const reserved = await run(page, { duration: 1, fps: 30, tuning: { fastStart: 'reserve' } });
check('reserve export resolved', reserved.ok, reserved.message);
if (reserved.ok) {
  const file = save(reserved.report, 'export-reserve');
  const atoms = atomOrder(file);
  const info = probe(file);
  check('reserve moov before mdat', atoms.indexOf('moov') >= 0 && atoms.indexOf('moov') < atoms.indexOf('mdat'), atoms.join(' '));
  check('reserve has 30 frames', Number(info.nb_read_frames) === 30, info.nb_read_frames);
}

console.log('\nvp9 webm fallback path');
const webm = await run(page, { duration: 1, fps: 30, tuning: { codec: 'vp9' } });
check('webm export resolved', webm.ok, webm.message);
if (webm.ok) {
  const file = save(webm.report, 'export-fallback');
  const info = probe(file);
  check('webm vp9', webm.report.extension === 'webm' && webm.report.mimeType === 'video/webm' && info.codec_name === 'vp9', `${webm.report.codec} ${info.codec_name}`);
  check('webm size', info.width === 1080 && info.height === 1920, `${info.width}x${info.height}`);
}

console.log('\nsingle frame');
const single = await run(page, { duration: 0, fps: 30 });
check('zero duration yields one frame', single.ok && single.report.frames === 1 && single.report.progressCalls === 1, single.message);

console.log('\nrenderFrame failure');
const broken = await page.evaluate(async () => {
  const { exportVideo } = await import('/src/export/index.ts');
  let calls = 0;
  try {
    await exportVideo({
      width: 64, height: 64, fps: 30, duration: 1,
      async renderFrame() { calls += 1; throw new RangeError('boom'); },
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, name: error.name, message: error.message, calls };
  }
});
check('renderFrame error surfaces unchanged and is not retried', !broken.ok && broken.name === 'RangeError' && broken.calls === 1, JSON.stringify(broken));

await browser.close();
check('no console errors', errors.length === 0, errors.join(' | '));
console.log(failures.length === 0 ? '\nALL PASSED' : `\nFAILED: ${failures.join('; ')}`);
process.exit(failures.length === 0 ? 0 : 1);
