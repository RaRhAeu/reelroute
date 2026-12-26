import * as data from '../src/data';
import { ASPECTS } from '../src/types';
import type { PlaybackApi, PlaybackSnapshot, Trip } from '../src/types';
import { mountApp } from '../src/ui';

interface MockLog {
  calls: string[];
  modelFiles: Array<string | null>;
}

declare global {
  interface Window {
    __store: ReturnType<typeof data.createTripStore>;
    __playback: PlaybackApi;
    __data: typeof data;
    __mock: MockLog;
    __shell: ReturnType<typeof mountApp>;
  }
}

const store = data.createTripStore();
const log: MockLog = { calls: [], modelFiles: [] };
const listeners = new Set<(snapshot: PlaybackSnapshot) => void>();

let state: PlaybackSnapshot = {
  time: 0,
  duration: 0,
  playing: false,
  ready: false,
  routing: false,
  exporting: false,
  exportProgress: 0,
  exportAction: 'render',
  recordMode: false,
  totalKm: 0,
  message: null,
  customCarName: null,
};

let lastTick = 0;
let routingTimer = 0;
let exportTimer = 0;
let messageTimer = 0;
let exportReject: ((reason: unknown) => void) | null = null;

function emit(patch: Partial<PlaybackSnapshot>): void {
  state = { ...state, ...patch };
  for (const listener of [...listeners]) {
    listener(state);
  }
  paint();
}

function flash(message: string): void {
  window.clearTimeout(messageTimer);
  emit({ message });
  messageTimer = window.setTimeout(() => emit({ message: null }), 2500);
}

function tick(now: number): void {
  if (state.playing) {
    const next = state.time + ((now - lastTick) / 1000) * store.get().settings.speed;
    if (next >= state.duration) {
      emit({ time: state.duration, playing: false });
    } else {
      emit({ time: next });
    }
  }
  lastTick = now;
  requestAnimationFrame(tick);
}

function describeTrip(trip: Trip): { duration: number; totalKm: number } {
  let totalKm = 0;
  for (let i = 1; i < trip.stops.length; i += 1) {
    totalKm += data.haversineKm([trip.stops[i - 1].lng, trip.stops[i - 1].lat], [trip.stops[i].lng, trip.stops[i].lat]);
  }
  const legs = Math.max(0, trip.stops.length - 1);
  return { duration: legs === 0 ? 0 : 2 + legs * 4, totalKm };
}

let structureKey = '';

function onTrip(trip: Trip): void {
  const key = JSON.stringify([trip.stops.map((stop) => [stop.id, stop.lng, stop.lat]), trip.legs.map((leg) => leg.mode)]);
  const { duration, totalKm } = describeTrip(trip);
  if (key === structureKey) {
    paint();
    return;
  }
  structureKey = key;
  window.clearTimeout(routingTimer);
  if (trip.stops.length < 2) {
    emit({ ready: false, routing: false, playing: false, time: 0, duration: 0, totalKm: 0 });
    return;
  }
  emit({ ready: false, routing: true, playing: false, time: 0, duration, totalKm });
  routingTimer = window.setTimeout(() => emit({ ready: true, routing: false }), 450);
}

const playback: PlaybackApi = {
  play() {
    log.calls.push('play');
    if (!state.ready) {
      return;
    }
    emit({ playing: true, time: state.time >= state.duration ? 0 : state.time });
  },
  pause() {
    log.calls.push('pause');
    emit({ playing: false });
  },
  toggle() {
    log.calls.push('toggle');
    if (state.playing) {
      emit({ playing: false });
    } else if (state.ready) {
      emit({ playing: true, time: state.time >= state.duration ? 0 : state.time });
    }
  },
  restart() {
    log.calls.push('restart');
    emit({ time: 0, playing: state.ready });
  },
  seek(t) {
    log.calls.push(`seek:${t.toFixed(2)}`);
    emit({ time: Math.min(state.duration, Math.max(0, t)) });
  },
  exportVideo() {
    log.calls.push('exportVideo');
    if (state.exporting) {
      return Promise.resolve();
    }
    emit({ exporting: true, exportProgress: 0, playing: false });
    return new Promise<void>((resolve, reject) => {
      exportReject = reject;
      const started = performance.now();
      exportTimer = window.setInterval(() => {
        const progress = Math.min(1, (performance.now() - started) / 3000);
        emit({ exportProgress: progress });
        if (progress >= 1) {
          window.clearInterval(exportTimer);
          exportReject = null;
          emit({ exporting: false, exportProgress: 0 });
          flash('Mock export finished.');
          resolve();
        }
      }, 60);
    });
  },
  cancelExport() {
    log.calls.push('cancelExport');
    window.clearInterval(exportTimer);
    emit({ exporting: false, exportProgress: 0 });
    flash('Export cancelled.');
    exportReject?.(new DOMException('Aborted', 'AbortError'));
    exportReject = null;
  },
  enterRecordMode() {
    log.calls.push('enterRecordMode');
    emit({ recordMode: true });
  },
  exitRecordMode() {
    log.calls.push('exitRecordMode');
    emit({ recordMode: false });
  },
  setCustomCarModel(file) {
    log.calls.push(file ? `setCustomCarModel:${file.name}` : 'setCustomCarModel:null');
    log.modelFiles.push(file ? file.name : null);
    return new Promise<void>((resolve, reject) => {
      window.setTimeout(() => {
        if (file && file.name.includes('broken')) {
          reject(new Error('The mock rejects files named broken.'));
          return;
        }
        emit({ customCarName: file ? file.name : null });
        resolve();
      }, 250);
    });
  },
  snapshot: () => state,
  subscribe(listener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

const root = document.getElementById('app') as HTMLElement;
const shell = mountApp(root, store, playback);
const canvas = document.createElement('canvas');
canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
shell.stage.append(canvas);

function paint(): void {
  const trip = store.get();
  const size = ASPECTS[trip.settings.aspect];
  if (canvas.width !== size.width || canvas.height !== size.height) {
    canvas.width = size.width;
    canvas.height = size.height;
  }
  const context = canvas.getContext('2d');
  if (!context) {
    return;
  }
  const { width, height } = canvas;
  const sky = context.createLinearGradient(0, 0, width, height);
  sky.addColorStop(0, '#0b2238');
  sky.addColorStop(1, '#123b4c');
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = 'rgba(255,255,255,0.06)';
  context.lineWidth = 2;
  for (let x = 0; x <= width; x += 108) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  }
  for (let y = 0; y <= height; y += 108) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }
  const progress = state.duration > 0 ? state.time / state.duration : 0;
  context.strokeStyle = trip.settings.lineColor;
  context.lineWidth = trip.settings.lineWidth * 3;
  context.lineCap = 'round';
  context.beginPath();
  const steps = 80;
  for (let i = 0; i <= Math.round(steps * progress); i += 1) {
    const u = i / steps;
    const x = width * (0.15 + 0.7 * u);
    const y = height * (0.7 - 0.4 * u) + Math.sin(u * Math.PI * 3) * height * 0.05;
    if (i === 0) {
      context.moveTo(x, y);
    } else {
      context.lineTo(x, y);
    }
  }
  context.stroke();
  context.fillStyle = 'rgba(255,255,255,0.92)';
  context.textAlign = 'center';
  context.font = '600 64px system-ui';
  context.fillText(trip.settings.showTitle ? trip.settings.title || 'Mock stage' : 'Mock stage', width / 2, height * 0.16);
  context.font = '400 36px system-ui';
  context.fillStyle = 'rgba(255,255,255,0.6)';
  context.fillText(`${trip.settings.aspect} · ${width} × ${height} · ${trip.settings.mapStyle}`, width / 2, height * 0.16 + 60);
  context.fillText(`${trip.stops.length} stops · t = ${state.time.toFixed(1)} s`, width / 2, height * 0.9);
}

store.subscribe(onTrip);
onTrip(store.get());
paint();
lastTick = performance.now();
requestAnimationFrame(tick);

window.__store = store;
window.__playback = playback;
window.__data = data;
window.__mock = log;
window.__shell = shell;
