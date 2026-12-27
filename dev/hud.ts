import { type ExportTuning, exportVideo } from '../src/export';
import { loadFonts } from '../src/fonts';
import { drawHud, prepareHud } from '../src/hud';
import {
  ASPECTS,
  type AspectId,
  type ExportResult,
  type FramePhase,
  type FrameState,
  type HudView,
  STAGE_PIXEL_RATIO,
  type Stop,
  type StopFrame,
  TRANSPORT_MODES,
  type TransportMode,
  type Trip,
} from '../src/types';

type Backdrop = 'dark' | 'bright' | 'satellite';

interface BenchExportOptions {
  duration?: number;
  fps?: number;
  width?: number;
  height?: number;
  start?: number;
  bitrate?: number;
  abortAfterFrames?: number;
  tuning?: ExportTuning;
}

interface BenchExportReport {
  base64: string;
  bytes: number;
  mimeType: string;
  extension: string;
  codec: string;
  milliseconds: number;
  frames: number;
  progressCalls: number;
  lastProgress: [number, number];
}

interface Bench {
  ready: Promise<void>;
  duration: number;
  trip: Trip;
  view(): HudView;
  setTime(t: number): FrameState;
  frameAt(t: number): FrameState;
  exportVideo(options?: BenchExportOptions): Promise<ExportResult>;
  exportReport(options?: BenchExportOptions): Promise<BenchExportReport>;
}

declare global {
  interface Window {
    hudBench: Bench;
  }
}

const params = new URLSearchParams(location.search);

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function flag(name: string, fallback: boolean): boolean {
  const value = params.get(name);
  if (value === null) return fallback;
  return value !== '0' && value !== 'false';
}

const aspectIds = Object.keys(ASPECTS) as AspectId[];
let aspect = pick(params.get('aspect'), aspectIds, '9:16');
let backdrop = pick<Backdrop>(params.get('bg'), ['dark', 'bright', 'satellite'], 'dark');
const forcedMode = params.get('mode');

const stops: Stop[] = [
  { id: 'a', name: 'Gda\u0144sk', country: 'Poland', countryCode: 'PL', lng: 18.65, lat: 54.35 },
  { id: 'b', name: 'Sopot', country: 'Poland', countryCode: 'pl', lng: 18.56, lat: 54.44 },
  {
    id: 'c',
    name: 'Santiago de Compostela, Galicia, Northern Spain',
    country: 'Spain',
    countryCode: 'ES',
    lng: -8.54,
    lat: 42.88,
  },
  {
    id: 'd',
    name: 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch',
    country: 'United Kingdom',
    countryCode: 'GB',
    lng: -4.2,
    lat: 53.22,
  },
  { id: 'e', name: 'Reykjav\u00edk', country: 'Iceland', countryCode: 'IS', lng: -21.94, lat: 64.15 },
];

const legModes: TransportMode[] = ['car', 'plane', 'train', 'boat'];
const legKm = [12, 2140, 1310, 1730];
const anchors: [number, number][] = [
  [0.7, 0.4],
  [0.675, 0.385],
  [0.27, 0.66],
  [0.36, 0.3],
  [0.52, 0.9],
];

const trip: Trip = {
  stops,
  legs: legModes.map((mode, index) => ({
    id: `leg-${index}`,
    mode: pick(forcedMode, TRANSPORT_MODES, mode),
  })),
  settings: {
    title: params.get('title') ?? 'Baltic to the Arctic Circle',
    subtitle: params.get('subtitle') ?? 'Summer 2026 \u00b7 four countries, one long road',
    mapStyle: 'satellite',
    aspect,
    lineColor: params.get('color') ?? '#ff5a36',
    lineWidth: 4,
    vehicleScale: 1,
    speed: 1,
    targetDuration: 0,
    pitch: 40,
    zoomOffset: 0,
    rotateCamera: true,
    showTitle: flag('showTitle', true),
    showLabels: flag('showLabels', true),
    showFlags: flag('showFlags', true),
    showDistance: flag('showDistance', true),
    showSummary: true,
    summarySections: (params.get('sections') ?? '')
      .split('|')
      .filter((entry) => entry.length > 0)
      .map((entry, index) => {
        const [label, count = ''] = entry.split(':');
        return { id: `section-${index}`, label, count };
      }),
    showMapBorders: true,
    showMapCountries: true,
    mapCities: 'all',
    carColor: '#ffffff',
    customCarYaw: 0,
    units: pick(params.get('units'), ['km', 'mi'] as const, 'km'),
    fps: 30,
  },
};

const INTRO = 2.4;
const TRAVEL = 3.2;
const ARRIVE = 1;
const OUTRO = 2;
const LEG = TRAVEL + ARRIVE;
const DURATION = INTRO + LEG * legKm.length + OUTRO;
const TOTAL_KM = legKm.reduce((sum, km) => sum + km, 0);

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function ease(value: number): number {
  const x = clamp01(value);
  return x * x * (3 - 2 * x);
}

function stageSize(): { width: number; height: number } {
  const full = ASPECTS[aspect];
  return { width: full.width / STAGE_PIXEL_RATIO, height: full.height / STAGE_PIXEL_RATIO };
}

function project(index: number, t: number, width: number, height: number): [number, number] {
  const [ax, ay] = anchors[index];
  const drift = t / DURATION;
  const zoom = 1 + 0.06 * Math.sin(drift * Math.PI * 2);
  const x = 0.5 + (ax - 0.5) * zoom + 0.02 * Math.sin(drift * Math.PI * 4);
  const y = 0.5 + (ay - 0.5) * zoom + 0.015 * Math.cos(drift * Math.PI * 3);
  return [x * width, y * height];
}

function frameAt(time: number): FrameState {
  const t = Math.min(DURATION, Math.max(0, time));
  const { width, height } = stageSize();
  const travelClock = t - INTRO;
  const rawLeg = Math.floor(travelClock / LEG);
  const inOutro = travelClock >= LEG * legKm.length;
  const legIndex = Math.min(legKm.length - 1, Math.max(0, rawLeg));
  const within = travelClock - legIndex * LEG;
  let phase: FramePhase = 'travel';
  let legProgress = 0;
  if (travelClock < 0) phase = 'intro';
  else if (inOutro) {
    phase = 'outro';
    legProgress = 1;
  } else if (within > TRAVEL) {
    phase = 'arrive';
    legProgress = 1;
  } else legProgress = ease(within / TRAVEL);
  let traveledKm = 0;
  for (let index = 0; index < legIndex; index += 1) traveledKm += legKm[index];
  traveledKm += legKm[legIndex] * legProgress;
  const frames: StopFrame[] = stops.map((stop, index) => {
    const [x, y] = project(index, t, width, height);
    const arrival = index === 0 ? 0.5 : INTRO + (index - 1) * LEG + TRAVEL - 0.15;
    const reveal = clamp01((t - arrival) / 0.7);
    const activeUntil = index === stops.length - 1 ? DURATION + 1 : INTRO + index * LEG + 0.6;
    const active = reveal > 0 && t < activeUntil && t >= arrival;
    const departed = index === stops.length - 1 ? 0 : clamp01((t - (INTRO + index * LEG + TRAVEL)) / 0.5);
    return { stop, index, x, y, visible: true, reveal, label: 1 - departed, active };
  });
  let latest = -1;
  for (const stop of frames) if (stop.active) latest = stop.index;
  for (const stop of frames) stop.active = stop.index === latest;
  return {
    t,
    duration: DURATION,
    phase,
    legIndex,
    legProgress,
    mode: phase === 'intro' || phase === 'outro' ? null : trip.legs[legIndex].mode,
    traveledKm,
    totalKm: TOTAL_KM,
    titleOpacity: clamp01(t / 0.6) * (1 - ease((t - 4.4) / 0.8)),
    stops: frames,
    sprite: null,
  };
}

function backdropStops(kind: Backdrop, shift: number): [string, string, string] {
  if (kind === 'bright') {
    return [`hsl(${48 + shift * 20}, 30%, 94%)`, `hsl(${200 + shift * 30}, 45%, 86%)`, `hsl(${100 + shift * 20}, 30%, 90%)`];
  }
  if (kind === 'satellite') {
    return [`hsl(${205 + shift * 20}, 62%, 22%)`, `hsl(${95 + shift * 30}, 34%, 30%)`, `hsl(${35 + shift * 15}, 38%, 52%)`];
  }
  return [`hsl(${222 + shift * 20}, 30%, 9%)`, `hsl(${205 + shift * 30}, 32%, 15%)`, `hsl(${250 + shift * 20}, 24%, 12%)`];
}

function paintBackdrop(ctx: CanvasRenderingContext2D, frame: FrameState, width: number, height: number): void {
  const turn = (frame.t / DURATION) * Math.PI * 2;
  const shift = Math.sin(turn);
  const [first, second, third] = backdropStops(backdrop, shift);
  const gradient = ctx.createLinearGradient(
    width * (0.5 + 0.5 * Math.cos(turn)),
    0,
    width * (0.5 - 0.5 * Math.cos(turn)),
    height,
  );
  gradient.addColorStop(0, first);
  gradient.addColorStop(0.55, second);
  gradient.addColorStop(1, third);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  const glow = ctx.createRadialGradient(
    width * (0.5 + 0.3 * Math.sin(turn * 2)),
    height * (0.45 + 0.2 * Math.cos(turn)),
    0,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.7,
  );
  glow.addColorStop(0, backdrop === 'bright' ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.10)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = trip.settings.lineColor;
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  const first0 = frame.stops[0];
  ctx.moveTo(first0.x, first0.y);
  let headX = first0.x;
  let headY = first0.y;
  if (frame.phase !== 'intro') {
    for (let leg = 0; leg <= frame.legIndex; leg += 1) {
      const from = frame.stops[leg];
      const to = frame.stops[leg + 1];
      const amount = leg < frame.legIndex ? 1 : frame.legProgress;
      headX = from.x + (to.x - from.x) * amount;
      headY = from.y + (to.y - from.y) * amount;
      ctx.lineTo(headX, headY);
    }
  }
  ctx.stroke();
  if (frame.phase === 'travel') {
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(headX, headY, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}

function context(canvas: HTMLCanvasElement, alpha: boolean): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { alpha });
  if (!ctx) throw new Error('2D canvas is unavailable');
  return ctx;
}

const stage = document.getElementById('stage') as HTMLDivElement;
const backgroundCanvas = document.getElementById('background') as HTMLCanvasElement;
const hudCanvas = document.getElementById('hud') as HTMLCanvasElement;
const scrub = document.getElementById('scrub') as HTMLInputElement;
const clock = document.getElementById('clock') as HTMLSpanElement;
const status = document.getElementById('status') as HTMLSpanElement;
const playButton = document.getElementById('play') as HTMLButtonElement;
const exportButton = document.getElementById('export') as HTMLButtonElement;
const aspectSelect = document.getElementById('aspect') as HTMLSelectElement;
const backdropSelect = document.getElementById('backdrop') as HTMLSelectElement;
const backgroundCtx = context(backgroundCanvas, false);
const hudCtx = context(hudCanvas, true);

let currentTime = Math.min(DURATION, Math.max(0, Number(params.get('t') ?? 0) || 0));
let playing = false;
let playOrigin = 0;
const summarySeconds = params.has('summary') ? Number(params.get('summary')) || 0 : null;

function view(): HudView {
  const { width, height } = stageSize();
  return { width, height, pixelRatio: STAGE_PIXEL_RATIO };
}

function resize(): void {
  const { width, height } = stageSize();
  trip.settings.aspect = aspect;
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
  for (const canvas of [backgroundCanvas, hudCanvas]) {
    canvas.width = width * STAGE_PIXEL_RATIO;
    canvas.height = height * STAGE_PIXEL_RATIO;
  }
}

function render(time: number): FrameState {
  const frame = frameAt(time);
  const size = view();
  backgroundCtx.setTransform(STAGE_PIXEL_RATIO, 0, 0, STAGE_PIXEL_RATIO, 0, 0);
  paintBackdrop(backgroundCtx, frame, size.width, size.height);
  drawHud(hudCtx, frame, trip, size, { summarySeconds, credit: null });
  return frame;
}

function setTime(time: number): FrameState {
  currentTime = Math.min(DURATION, Math.max(0, time));
  scrub.value = String(currentTime / DURATION);
  clock.textContent = `${currentTime.toFixed(2)} / ${DURATION.toFixed(2)} s`;
  return render(currentTime);
}

function tick(now: number): void {
  if (!playing) return;
  const elapsed = (now - playOrigin) / 1000;
  if (elapsed >= DURATION) {
    playing = false;
    playButton.textContent = 'Play';
    setTime(DURATION);
    return;
  }
  setTime(elapsed);
  requestAnimationFrame(tick);
}

async function runExport(options: BenchExportOptions = {}): Promise<{ result: ExportResult; report: Omit<BenchExportReport, 'base64'> }> {
  const full = ASPECTS[aspect];
  const width = options.width ?? full.width;
  const height = options.height ?? full.height;
  const fps = options.fps ?? 30;
  const duration = options.duration ?? 2;
  const start = options.start ?? 0;
  const size = view();
  const composite = document.createElement('canvas');
  composite.width = width;
  composite.height = height;
  const compositeCtx = context(composite, false);
  const layer = document.createElement('canvas');
  layer.width = size.width * STAGE_PIXEL_RATIO;
  layer.height = size.height * STAGE_PIXEL_RATIO;
  const layerCtx = context(layer, false);
  const overlay = document.createElement('canvas');
  overlay.width = layer.width;
  overlay.height = layer.height;
  const overlayCtx = context(overlay, true);
  const controller = new AbortController();
  let progressCalls = 0;
  let lastProgress: [number, number] = [0, 0];
  const began = performance.now();
  const result = await exportVideo(
    {
      width,
      height,
      fps,
      duration,
      bitrate: options.bitrate,
      signal: controller.signal,
      async renderFrame(t) {
        const frame = frameAt(start + t);
        layerCtx.setTransform(STAGE_PIXEL_RATIO, 0, 0, STAGE_PIXEL_RATIO, 0, 0);
        paintBackdrop(layerCtx, frame, size.width, size.height);
        drawHud(overlayCtx, frame, trip, size);
        compositeCtx.drawImage(layer, 0, 0, width, height);
        compositeCtx.drawImage(overlay, 0, 0, width, height);
        return composite;
      },
      onProgress(done, total) {
        progressCalls += 1;
        lastProgress = [done, total];
        status.textContent = `${done} / ${total}`;
        if (options.abortAfterFrames !== undefined && done >= options.abortAfterFrames) controller.abort();
      },
    },
    options.tuning,
  );
  const milliseconds = performance.now() - began;
  return {
    result,
    report: {
      bytes: result.blob.size,
      mimeType: result.mimeType,
      extension: result.extension,
      codec: result.codec,
      milliseconds,
      frames: Math.max(1, Math.round(duration * fps)),
      progressCalls,
      lastProgress,
    },
  };
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const step = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += step) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + step));
  }
  return btoa(binary);
}

scrub.addEventListener('input', () => {
  playing = false;
  playButton.textContent = 'Play';
  setTime(Number(scrub.value) * DURATION);
});

playButton.addEventListener('click', () => {
  playing = !playing;
  playButton.textContent = playing ? 'Pause' : 'Play';
  if (playing) {
    const from = currentTime >= DURATION ? 0 : currentTime;
    playOrigin = performance.now() - from * 1000;
    requestAnimationFrame(tick);
  }
});

aspectSelect.addEventListener('change', () => {
  aspect = pick(aspectSelect.value, aspectIds, '9:16');
  resize();
  setTime(currentTime);
});

backdropSelect.addEventListener('change', () => {
  backdrop = pick<Backdrop>(backdropSelect.value, ['dark', 'bright', 'satellite'], 'dark');
  setTime(currentTime);
});

exportButton.addEventListener('click', () => {
  exportButton.disabled = true;
  runExport({ duration: 4, start: currentTime })
    .then(({ result, report }) => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(result.blob);
      link.download = `hud-bench.${result.extension}`;
      link.click();
      status.textContent = `${report.codec} \u00b7 ${(report.bytes / 1e6).toFixed(1)} MB \u00b7 ${(report.milliseconds / 1000).toFixed(1)} s`;
    })
    .catch((error: unknown) => {
      status.textContent = String(error);
    })
    .finally(() => {
      exportButton.disabled = false;
    });
});

if (params.get('ui') === '0') document.body.classList.add('bare');
aspectSelect.value = aspect;
backdropSelect.value = backdrop;
resize();

const ready = loadFonts()
  .then(() => prepareHud(trip))
  .then(() => {
    setTime(currentTime);
  });

window.hudBench = {
  ready,
  duration: DURATION,
  trip,
  view,
  setTime,
  frameAt,
  async exportVideo(options) {
    return (await runExport(options)).result;
  },
  async exportReport(options) {
    const { result, report } = await runExport(options);
    return { ...report, base64: await toBase64(result.blob) };
  },
};
