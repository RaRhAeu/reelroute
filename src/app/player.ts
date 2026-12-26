import { videoCredit } from '../attribution';
import { resolveRoute } from '../data';
import { createEngine } from '../engine';
import { INTRO_SECONDS, OUTRO_HOLD_SECONDS, OUTRO_MOVE_SECONDS } from '../engine/timeline';
import { exportVideo } from '../export';
import { Object3D } from 'three';
import { drawHud, parseSpritePack, prepareHud, setCarSprites } from '../hud';
import { loadCustomModel } from '../models';
import { clearCustomCar, loadCustomCar, saveCustomCar } from './modelStore';
import type { StoredModel } from './modelStore';
import { detectSaveRoute, downloadFile, openInBrowser } from './save';
import type { SaveRoute } from './save';
import { ASPECTS, STAGE_PIXEL_RATIO } from '../types';
import type {
  Engine,
  FrameState,
  HudCredit,
  HudExtras,
  PlaybackApi,
  PlaybackSnapshot,
  ResolvedLeg,
  StageSize,
  Trip,
  TripStore,
} from '../types';
import type { AppShell } from '../ui';

const ROUTE_DEBOUNCE_MS = 350;
const SPRITE_FILE = /\.json$/i;
const RECORD_LEAD_MS = 1500;
const PRELOAD_STEP_SECONDS = 0.125;
const SUMMARY_HOLD_SECONDS = 3.2;
const MIN_MIDDLE_SECONDS = 1;
const CREDIT_FADE_SECONDS = 0.4;
const CREDIT_OPENING_SECONDS = 4;
const CREDIT_CLOSING_SECONDS = 3.5;

interface TimeLayout {
  intro: number;
  middle: number;
  middleOutput: number;
  outro: number;
  hold: number;
  total: number;
}

function routeKey(trip: Trip): string {
  return JSON.stringify([trip.stops.map((stop) => [stop.lng, stop.lat]), trip.legs.map((leg) => leg.mode)]);
}

function warmKey(trip: Trip): string {
  const { mapStyle, aspect, pitch, zoomOffset, rotateCamera, speed, targetDuration, showMapBorders, showMapCountries, mapCities, showSummary } = trip.settings;
  return JSON.stringify([routeKey(trip), mapStyle, aspect, pitch, zoomOffset, rotateCamera, speed, targetDuration, showMapBorders, showMapCountries, mapCities, showSummary]);
}

function fileSlug(trip: Trip): string {
  const base = trip.settings.title.trim() || trip.stops.map((stop) => stop.name).join(' ');
  const slug = base
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'trip';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export class Player implements PlaybackApi {
  private readonly store: TripStore;
  private readonly listeners = new Set<(snapshot: PlaybackSnapshot) => void>();
  private engine: Engine | null = null;
  private shell: AppShell | null = null;
  private hudCanvas: HTMLCanvasElement | null = null;
  private hudContext: CanvasRenderingContext2D | null = null;
  private trip: Trip;
  private route: ResolvedLeg[] = [];
  private appliedRouteKey: string | null = null;
  private appliedAspect: string | null = null;
  private routeAbort: AbortController | null = null;
  private exportAbort: AbortController | null = null;
  private exportFile: File | null = null;
  private sharing = false;
  private saveRoute: SaveRoute = detectSaveRoute();
  private debounceHandle = 0;
  private pendingApply: { trip: Trip; route: ResolvedLeg[] } | null = null;
  private applying: Promise<void> | null = null;
  private recordToken = 0;
  private preloadToken = 0;
  private preloading = false;
  private warmedKey: string | null = null;
  private customCar: StoredModel | null = null;
  private customCarYaw = 0;
  private lastTick = 0;
  private lastFrame: FrameState | null = null;
  private state: PlaybackSnapshot = {
    time: 0,
    duration: 0,
    playing: false,
    ready: false,
    routing: false,
    exporting: false,
    exportProgress: 0,
    exportAction: this.saveRoute === 'browser' ? 'browser' : 'render',
    recordMode: false,
    totalKm: 0,
    message: null,
    customCarName: null,
  };

  constructor(store: TripStore) {
    this.store = store;
    this.trip = store.get();
  }

  async attach(shell: AppShell): Promise<void> {
    this.shell = shell;
    const size = this.stageSize();
    this.engine = await createEngine({ container: shell.stage, size });
    this.appliedAspect = this.trip.settings.aspect;
    const canvas = document.createElement('canvas');
    canvas.className = 'reelroute-hud';
    canvas.style.position = 'absolute';
    canvas.style.inset = '0';
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.pointerEvents = 'none';
    shell.stageFrame.appendChild(canvas);
    this.hudCanvas = canvas;
    this.hudContext = canvas.getContext('2d');
    this.resizeHud(size);
    this.store.subscribe((trip) => this.onTripChanged(trip));
    await this.restoreCustomCar();
    await this.refreshRoute();
    this.lastTick = performance.now();
    requestAnimationFrame(this.tick);
  }

  snapshot(): PlaybackSnapshot {
    return { ...this.state };
  }

  subscribe(listener: (snapshot: PlaybackSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.snapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  play(): void {
    if (!this.state.ready || this.state.exporting || this.state.duration <= 0) return;
    if (this.preloading) {
      this.skipPreload();
      return;
    }
    const time = this.state.time >= this.state.duration - 0.001 ? 0 : this.state.time;
    if (this.warmedKey !== warmKey(this.trip)) {
      void this.preloadThenPlay(time);
      return;
    }
    this.startPlaying(time);
  }

  pause(): void {
    if (this.preloading) {
      this.skipPreload();
      this.patch({ playing: false, message: null });
      return;
    }
    if (this.state.playing) this.patch({ playing: false });
  }

  toggle(): void {
    if (this.state.playing && !this.preloading) this.pause();
    else this.play();
  }

  private startPlaying(time: number): void {
    this.lastTick = performance.now();
    this.patch({ playing: true, time, message: null });
  }

  private skipPreload(): void {
    this.preloadToken += 1;
    this.preloading = false;
    this.warmedKey = warmKey(this.trip);
    this.startPlaying(0);
  }

  private async preloadThenPlay(time: number): Promise<void> {
    const loaded = await this.preload('Loading sharp map tiles', ' · press play to skip');
    if (!loaded) return;
    this.render();
    this.startPlaying(time);
  }

  private async preload(label: string, hint: string): Promise<boolean> {
    const engine = this.engine;
    if (!engine) return false;
    const key = warmKey(this.trip);
    if (this.warmedKey === key) return true;
    const token = ++this.preloadToken;
    const resumeTime = this.state.time;
    this.preloading = true;
    const layout = this.timeLayout();
    const duration = layout.total - layout.hold;
    for (let t = 0; t <= duration; t += PRELOAD_STEP_SECONDS) {
      this.patch({ message: `${label}… ${Math.round((t / Math.max(duration, 0.001)) * 100)}%${hint}` });
      engine.seek(this.engineTime(t, layout));
      await engine.settle();
      if (token !== this.preloadToken) return false;
    }
    this.preloading = false;
    this.warmedKey = key;
    this.patch({ time: resumeTime, message: null });
    return true;
  }

  restart(): void {
    if (this.state.exporting || this.preloading) return;
    this.patch({ time: 0 });
    this.render();
  }

  seek(t: number): void {
    if (this.state.exporting || this.preloading) return;
    const time = Math.min(Math.max(t, 0), this.state.duration);
    this.patch({ time });
    this.render();
  }

  async exportVideo(): Promise<void> {
    if (this.exportFile) {
      await this.shareExportFile(this.exportFile);
      return;
    }
    const engine = this.engine;
    const hudCanvas = this.hudCanvas;
    const hudContext = this.hudContext;
    if (!engine || !hudCanvas || !hudContext || !this.state.ready || this.state.exporting) return;
    if (this.preloading) {
      this.preloadToken += 1;
      this.preloading = false;
    }
    if (this.state.duration <= 0) {
      this.patch({ message: 'Add at least two stops before exporting.' });
      return;
    }
    if (this.saveRoute === 'browser') {
      openInBrowser(this.trip);
      this.patch({ message: 'Opened in your browser. Export the video there.' });
      return;
    }
    const size = this.stageSize();
    const composite = document.createElement('canvas');
    composite.width = size.width;
    composite.height = size.height;
    const compositeContext = composite.getContext('2d', { alpha: false });
    if (!compositeContext) return;
    const abort = new AbortController();
    this.exportAbort = abort;
    const resumeTime = this.state.time;
    const trip = this.trip;
    const layout = this.timeLayout();
    const outputDuration = layout.total;
    this.patch({ playing: false, exporting: true, exportProgress: 0, message: 'Rendering video…' });
    try {
      await prepareHud(trip);
      const result = await exportVideo({
        width: size.width,
        height: size.height,
        fps: trip.settings.fps,
        duration: outputDuration,
        signal: abort.signal,
        renderFrame: async (t) => {
          const frame = engine.seek(this.engineTime(t, layout));
          await engine.settle();
          drawHud(hudContext, frame, trip, this.hudView(size), this.hudExtras(t, layout));
          compositeContext.fillStyle = '#000000';
          compositeContext.fillRect(0, 0, size.width, size.height);
          compositeContext.drawImage(engine.canvas, 0, 0, size.width, size.height);
          compositeContext.drawImage(hudCanvas, 0, 0, size.width, size.height);
          return composite;
        },
        onProgress: (done, total) => {
          this.patch({ exportProgress: total > 0 ? done / total : 0, time: total > 0 ? (done / total) * outputDuration : 0 });
        },
      });
      const file = new File([result.blob], `reelroute-${fileSlug(trip)}.${result.extension}`, { type: result.mimeType });
      const megabytes = (file.size / 1048576).toFixed(1);
      if (this.saveRoute === 'share') {
        this.exportFile = file;
        this.patch({ exportAction: 'save', message: `Video ready (${megabytes} MB). Tap Save video.` });
      } else {
        downloadFile(file);
        this.patch({ message: `Saved ${file.name} (${megabytes} MB)` });
      }
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      this.patch({ message: aborted ? 'Export cancelled.' : `Export failed: ${error instanceof Error ? error.message : String(error)}` });
    } finally {
      this.exportAbort = null;
      this.patch({ exporting: false, exportProgress: 0, time: Math.min(resumeTime, this.state.duration) });
      this.render();
    }
  }

  cancelExport(): void {
    this.exportAbort?.abort();
  }

  private async shareExportFile(file: File): Promise<void> {
    if (this.sharing) return;
    this.sharing = true;
    try {
      await navigator.share({ files: [file] });
      this.exportFile = null;
      this.patch({ exportAction: 'render', message: `Shared ${file.name}` });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      this.exportFile = null;
      this.saveRoute = 'browser';
      this.patch({ exportAction: 'browser', message: 'Sharing is not available here. Export in your browser instead.' });
    } finally {
      this.sharing = false;
    }
  }

  private dropExportFile(): void {
    if (!this.exportFile) return;
    this.exportFile = null;
    this.patch({ exportAction: 'render', message: null });
  }

  enterRecordMode(): void {
    const engine = this.engine;
    if (!engine || !this.state.ready || this.state.exporting || this.state.recordMode) return;
    const token = ++this.recordToken;
    void this.runRecordMode(engine, token);
  }

  exitRecordMode(): void {
    this.recordToken += 1;
    if (this.preloading) {
      this.preloadToken += 1;
      this.preloading = false;
    }
    if (!this.state.recordMode && !this.state.message) return;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    this.patch({ recordMode: false, playing: false, message: null });
  }

  async setCustomCarModel(file: File | null): Promise<void> {
    if (!this.engine) return;
    this.dropExportFile();
    if (!file) {
      this.customCar = null;
      this.engine.setCustomModel('car', null);
      setCarSprites(null);
      this.patch({ customCarName: null, message: 'Custom car removed. Legs set to “My car” use the default car in white.' });
      this.render();
      await clearCustomCar().catch(() => undefined);
      return;
    }
    const applied = await this.applyCustomCar({ name: file.name, blob: file });
    if (!applied) return;
    if (!SPRITE_FILE.test(file.name)) this.patch({ message: `Loaded ${file.name}. Use “rotate” if it faces the wrong way.` });
    await saveCustomCar({ name: file.name, blob: file }).catch(() => undefined);
  }

  private async applyCustomCar(stored: StoredModel): Promise<boolean> {
    const engine = this.engine;
    if (!engine) return false;
    const yaw = this.trip.settings.customCarYaw;
    this.customCar = stored;
    try {
      if (SPRITE_FILE.test(stored.name)) {
        const pack = await parseSpritePack(stored.blob);
        if (this.customCar !== stored) return false;
        const stand = new Object3D();
        stand.userData.sprite = true;
        this.customCarYaw = yaw;
        setCarSprites(pack);
        engine.setCustomModel('car', stand);
        this.patch({ customCarName: stored.name, message: pack.credit ? `Loaded ${stored.name}. Credit when sharing: ${pack.credit}` : `Loaded ${stored.name}.` });
        this.render();
        return true;
      }
      const model = await loadCustomModel(stored.blob, yaw);
      if (this.customCar !== stored) return false;
      this.customCarYaw = yaw;
      setCarSprites(null);
      engine.setCustomModel('car', model);
      this.patch({ customCarName: stored.name });
      this.render();
      return true;
    } catch (error) {
      if (this.customCar === stored) this.customCar = null;
      this.patch({ message: `Could not load model: ${error instanceof Error ? error.message : String(error)}` });
      return false;
    }
  }

  private async restoreCustomCar(): Promise<void> {
    const stored = await loadCustomCar().catch(() => null);
    if (stored) await this.applyCustomCar(stored);
  }

  private async runRecordMode(engine: Engine, token: number): Promise<void> {
    this.patch({ playing: false });
    const loaded = await this.preload('Preloading map for a smooth take', '');
    if (!loaded || token !== this.recordToken) return;
    this.patch({ time: 0, recordMode: true, message: null });
    this.render();
    await engine.settle();
    try {
      await document.documentElement.requestFullscreen();
    } catch {
      this.render();
    }
    await delay(RECORD_LEAD_MS);
    if (token !== this.recordToken) return;
    this.startPlaying(0);
  }

  private readonly tick = (now: number): void => {
    const elapsed = Math.min((now - this.lastTick) / 1000, 0.1);
    this.lastTick = now;
    if (this.state.playing && !this.state.exporting && !this.preloading) {
      const time = this.state.time + elapsed;
      if (time >= this.state.duration) {
        this.patch({ time: this.state.duration, playing: false });
      } else {
        this.patch({ time });
      }
      this.render();
    }
    requestAnimationFrame(this.tick);
  };

  private render(): void {
    if (!this.engine || !this.hudContext || !this.state.ready || this.preloading) return;
    this.lastFrame = this.paint(this.state.time, this.timeLayout());
  }

  private onTripChanged(trip: Trip): void {
    this.trip = trip;
    this.dropExportFile();
    if (this.state.exporting) return;
    if (this.preloading) {
      this.preloadToken += 1;
      this.preloading = false;
      this.patch({ message: null });
    }
    if (routeKey(trip) !== this.appliedRouteKey) {
      window.clearTimeout(this.debounceHandle);
      this.debounceHandle = window.setTimeout(() => void this.refreshRoute(), ROUTE_DEBOUNCE_MS);
      return;
    }
    if (this.customCar && trip.settings.customCarYaw !== this.customCarYaw) {
      void this.applyCustomCar(this.customCar);
    }
    this.queueApply(trip, this.route);
  }

  private async refreshRoute(): Promise<void> {
    const trip = this.trip;
    const key = routeKey(trip);
    this.routeAbort?.abort();
    const abort = new AbortController();
    this.routeAbort = abort;
    this.patch({ routing: true, playing: false });
    try {
      const route = trip.legs.length > 0 ? await resolveRoute(trip, abort.signal) : [];
      if (abort.signal.aborted) return;
      this.route = route;
      this.appliedRouteKey = key;
      const unrouted = route.filter((leg) => (leg.mode === 'car' || leg.mode === 'walk') && !leg.routed).length;
      this.patch({
        routing: false,
        totalKm: route.reduce((sum, leg) => sum + leg.distanceKm, 0),
        message: unrouted > 0 ? `No road route found for ${unrouted} leg${unrouted > 1 ? 's' : ''}; drawn as a straight path.` : null,
      });
      await this.queueApply(this.trip, route);
    } catch (error) {
      if (abort.signal.aborted) return;
      this.patch({ routing: false, message: `Routing failed: ${error instanceof Error ? error.message : String(error)}` });
    }
  }

  private queueApply(trip: Trip, route: ResolvedLeg[]): Promise<void> {
    this.pendingApply = { trip, route };
    if (!this.applying) {
      this.applying = this.drainApply().finally(() => {
        this.applying = null;
      });
    }
    return this.applying;
  }

  private async drainApply(): Promise<void> {
    while (this.pendingApply) {
      const { trip, route } = this.pendingApply;
      this.pendingApply = null;
      try {
        await this.apply(trip, route);
      } catch (error) {
        this.patch({ message: `Could not update the map: ${error instanceof Error ? error.message : String(error)}` });
      }
    }
  }

  private async apply(trip: Trip, route: ResolvedLeg[]): Promise<void> {
    const engine = this.engine;
    if (!engine) return;
    if (trip.settings.aspect !== this.appliedAspect) {
      const size = ASPECTS[trip.settings.aspect];
      engine.setSize(size);
      this.resizeHud(size);
      this.appliedAspect = trip.settings.aspect;
    }
    await Promise.all([engine.setTrip(trip, route), prepareHud(trip).catch(() => undefined)]);
    const duration = this.timeLayout().total;
    this.patch({ ready: true, duration, time: Math.min(this.state.time, duration) });
    this.render();
  }

  private timeLayout(): TimeLayout {
    const natural = this.engine?.duration ?? 0;
    const target = this.trip.settings.targetDuration;
    const outroSeconds = OUTRO_MOVE_SECONDS + OUTRO_HOLD_SECONDS;
    const structured = this.trip.legs.length > 0 && natural > INTRO_SECONDS + outroSeconds;
    if (!structured) {
      const total = target > 0 && natural > 0 ? target : natural;
      return { intro: 0, middle: natural, middleOutput: total, outro: 0, hold: 0, total };
    }
    const hold = this.trip.settings.showSummary ? SUMMARY_HOLD_SECONDS : 0;
    const middle = natural - INTRO_SECONDS - outroSeconds;
    const fitted = target > 0 ? target - INTRO_SECONDS - outroSeconds - hold : middle;
    const middleOutput = Math.max(fitted, Math.min(middle, MIN_MIDDLE_SECONDS));
    return { intro: INTRO_SECONDS, middle, middleOutput, outro: outroSeconds, hold, total: INTRO_SECONDS + middleOutput + outroSeconds + hold };
  }

  private engineTime(outputTime: number, layout: TimeLayout): number {
    if (outputTime <= layout.intro) return outputTime;
    const afterIntro = outputTime - layout.intro;
    if (afterIntro < layout.middleOutput) return layout.intro + (afterIntro / Math.max(layout.middleOutput, 1e-6)) * layout.middle;
    return Math.min(layout.intro + layout.middle + (afterIntro - layout.middleOutput), layout.intro + layout.middle + layout.outro);
  }

  private summarySeconds(outputTime: number, layout: TimeLayout): number | null {
    if (layout.hold <= 0) return null;
    const seconds = outputTime - layout.intro - layout.middleOutput;
    return seconds >= 0 ? seconds : null;
  }

  private credit(outputTime: number, layout: TimeLayout): HudCredit | null {
    if (layout.total <= 0) return null;
    const closingStart = layout.total - Math.min(CREDIT_CLOSING_SECONDS, layout.total / 2);
    const closing = outputTime >= closingStart;
    const rise = (closing ? outputTime - closingStart : outputTime) / CREDIT_FADE_SECONDS;
    const fall = closing ? 1 : (CREDIT_OPENING_SECONDS + CREDIT_FADE_SECONDS - outputTime) / CREDIT_FADE_SECONDS;
    const opacity = Math.min(1, Math.max(0, Math.min(rise, fall)));
    if (opacity <= 0) return null;
    return { lines: videoCredit(this.trip.settings.mapStyle, this.route, closing ? 'full' : 'short'), opacity };
  }

  private hudExtras(outputTime: number, layout: TimeLayout): HudExtras {
    return { summarySeconds: this.summarySeconds(outputTime, layout), credit: this.credit(outputTime, layout) };
  }

  private paint(outputTime: number, layout: TimeLayout): FrameState | null {
    const engine = this.engine;
    if (!engine || !this.hudContext) return null;
    const frame = engine.seek(this.engineTime(outputTime, layout));
    drawHud(this.hudContext, frame, this.trip, this.hudView(this.stageSize()), this.hudExtras(outputTime, layout));
    return frame;
  }

  private stageSize(): StageSize {
    return ASPECTS[this.trip.settings.aspect];
  }

  private hudView(size: StageSize): { width: number; height: number; pixelRatio: number } {
    return { width: size.width / STAGE_PIXEL_RATIO, height: size.height / STAGE_PIXEL_RATIO, pixelRatio: STAGE_PIXEL_RATIO };
  }

  private resizeHud(size: StageSize): void {
    if (!this.hudCanvas) return;
    this.hudCanvas.width = size.width;
    this.hudCanvas.height = size.height;
  }

  private patch(partial: Partial<PlaybackSnapshot>): void {
    this.state = { ...this.state, ...partial };
    const snapshot = this.snapshot();
    for (const listener of this.listeners) listener(snapshot);
  }

  get frame(): FrameState | null {
    return this.lastFrame;
  }
}
