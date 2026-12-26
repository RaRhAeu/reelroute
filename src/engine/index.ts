import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Color, Material, Mesh, Object3D } from 'three';
import { maplibregl } from '../maplibre';
import { createVehicle } from '../models';
import { STAGE_PIXEL_RATIO } from '../types';
import type {
  Engine,
  EngineOptions,
  FrameState,
  MapStyleId,
  ResolvedLeg,
  StageSize,
  StopFrame,
  TransportMode,
  Trip,
  VehicleSprite,
} from '../types';
import { DEG, angleDelta, clamp, lerpAngle, nearLng, saturate, smoothstep, surfaceVector, wrapLng, zoomForView } from './geo';
import { buildLegPath, chordBearing, pointAt } from './path';
import type { LegPath, PathPoint } from './path';
import { RouteLayers } from './route';
import { SPACE_LAYER_ID, SpaceLayer } from './space';
import { emptyStyle, layerStates, prepareStyle } from './styles';
import type { PreparedStyle } from './styles';
import { LEAVE_SECONDS, REVEAL_SECONDS, buildTimeline } from './timeline';
import type { Timeline, TimelineSample } from './timeline';
import { VEHICLE_LAYER_ID, VehicleLayer } from './vehicle';

const VEHICLE_PIXELS = 64;
const CUSTOM_CAR_KEY = 'car:custom';
const FALLBACK_CAR_COLOR = '#d62839';
const OWN_CAR_COLOR = '#ffffff';
const MODE_SCALE: Record<TransportMode, number> = { plane: 1, car: 1, train: 1, boat: 1, walk: 0.45 };
const MIN_ZOOM = -2;
const MAX_ZOOM = 17.5;
const SETTLE_TIMEOUT_MS = 8000;
const TILE_RETRY_LIMIT = 3;
const TILE_RETRY_MS = 350;
const STYLE_TIMEOUT_MS = 12000;
const SOURCE_TIMEOUT_MS = 5000;
const STOP_MARGIN = 120;
const TILE_CACHE_ZOOM_LEVELS = 24;
const TILE_CACHE_LIMIT = 1300;
const PARALLEL_IMAGE_REQUESTS = 48;

function routeSignature(trip: Trip, route: ResolvedLeg[]): string {
  const parts: string[] = [];
  for (const stop of trip.stops) parts.push(`${stop.lng},${stop.lat}`);
  for (const leg of route) {
    const coords = leg.coords;
    const middle = coords[coords.length >> 1];
    parts.push(
      [leg.mode, leg.from.lng, leg.from.lat, leg.to.lng, leg.to.lat, coords.length, coords[0], middle, coords[coords.length - 1], leg.distanceKm].join('|'),
    );
  }
  return parts.join(';');
}

function recolor(model: Object3D, color: string): boolean {
  let found = false;
  model.traverse((child) => {
    const material = (child as Mesh).material;
    const materials = Array.isArray(material) ? material : material ? [material] : [];
    for (const entry of materials) {
      const painted = entry as Material & { color?: Color };
      if (painted.name === 'paint' && painted.color) {
        painted.color.set(color);
        found = true;
      }
    }
  });
  return found;
}

function disposeModel(model: Object3D): void {
  model.traverse((child) => {
    const mesh = child as Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material;
    const materials = Array.isArray(material) ? material : material ? [material] : [];
    for (const entry of materials) entry.dispose();
  });
}

function legKey(trip: Trip, route: ResolvedLeg[], index: number): string {
  const mode = route[index].mode;
  return mode === 'car' && trip.legs[index]?.customVehicle === true ? CUSTOM_CAR_KEY : mode;
}

class ReelEngine implements Engine {
  readonly map: MapLibreMap;
  private readonly container: HTMLElement;
  private size: StageSize;
  private readonly route: RouteLayers;
  private readonly vehicle = new VehicleLayer();
  private readonly space = new SpaceLayer();
  private readonly customModels = new Map<TransportMode, Object3D>();
  private readonly builtinModels = new Map<string, Object3D>();
  private trip: Trip | null = null;
  private resolved: ResolvedLeg[] = [];
  private paths: LegPath[] = [];
  private keys: string[] = [];
  private timeline: Timeline | null = null;
  private prepared: PreparedStyle | null = null;
  private styleId: MapStyleId | null = null;
  private mapLabelsKey = '';
  private signature = '';
  private timelineKey = '';
  private lastTime = 0;
  private queue: Promise<void> = Promise.resolve();
  private request = 0;
  private destroyed = false;
  private readonly tileAttempts = new Map<string, number>();
  private readonly tileTimers = new Set<number>();
  private readonly point: PathPoint = { lng: 0, lat: 0, progress: 0 };

  constructor(map: MapLibreMap, container: HTMLElement, size: StageSize) {
    this.map = map;
    this.container = container;
    this.size = size;
    this.route = new RouteLayers(map);
    map.addLayer(this.space);
    map.on('error', (event) => {
      const detail = event as {
        error?: { message?: string };
        sourceId?: string;
        tile?: { tileID?: { canonical?: { x: number; y: number; z: number } } };
      };
      const canonical = detail.tile?.tileID?.canonical;
      if (detail.sourceId && canonical && this.retryTile(detail.sourceId, canonical.x, canonical.y, canonical.z)) return;
      console.warn(`[engine] map error: ${detail.error?.message ?? 'unknown'}`);
    });
  }

  get canvas(): HTMLCanvasElement {
    return this.map.getCanvas();
  }

  get duration(): number {
    return this.timeline ? this.timeline.duration : 0;
  }

  private get stage(): StageSize {
    return { width: this.size.width / STAGE_PIXEL_RATIO, height: this.size.height / STAGE_PIXEL_RATIO };
  }

  setTrip(trip: Trip, route: ResolvedLeg[]): Promise<void> {
    const id = ++this.request;
    const run = async (): Promise<void> => {
      if (this.destroyed || id !== this.request) return;
      await this.applyTrip(trip, route);
    };
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  private async applyTrip(trip: Trip, route: ResolvedLeg[]): Promise<void> {
    const settings = trip.settings;
    let fresh = false;
    if (settings.mapStyle !== this.styleId || !this.prepared) {
      await this.loadStyle(settings.mapStyle, trip);
      if (this.destroyed) return;
      fresh = true;
    } else {
      this.applyMapLabels(this.prepared, trip);
    }
    const signature = routeSignature(trip, route);
    const routeChanged = signature !== this.signature;
    if (routeChanged) {
      const count = Math.min(route.length, Math.max(0, trip.stops.length - 1));
      const paths: LegPath[] = [];
      let reference: number | null = null;
      for (let i = 0; i < count; i++) {
        const path = buildLegPath(route[i], reference);
        reference = path.lngs[path.count - 1];
        paths.push(path);
      }
      this.paths = paths;
      this.signature = signature;
    }
    this.trip = trip;
    this.resolved = route;
    this.keys = this.paths.map((_, i) => legKey(trip, route, i));
    if (fresh || routeChanged) this.route.setData(this.paths, trip.stops);
    this.route.applySettings(settings);
    this.refreshModels();
    this.rebuildTimeline();
    this.seek(this.lastTime);
    if (fresh || routeChanged) await this.sourcesReady();
  }

  private applyMapLabels(prepared: PreparedStyle, trip: Trip): void {
    const states = layerStates(prepared, trip);
    const key = JSON.stringify(states);
    if (key === this.mapLabelsKey) return;
    this.mapLabelsKey = key;
    for (const state of states) {
      if (!this.map.getLayer(state.id)) continue;
      this.map.setLayoutProperty(state.id, 'visibility', state.visible ? 'visible' : 'none');
      if (state.filter !== undefined) this.map.setFilter(state.id, state.filter);
    }
  }

  private async loadStyle(id: MapStyleId, trip: Trip): Promise<void> {
    const prepared = await prepareStyle(id, trip);
    if (this.destroyed) return;
    const map = this.map;
    const loaded = new Promise<void>((resolve) => {
      const timer = window.setTimeout(done, STYLE_TIMEOUT_MS);
      function done(): void {
        window.clearTimeout(timer);
        map.off('style.load', done);
        resolve();
      }
      map.on('style.load', done);
    });
    map.setStyle(prepared.style, { diff: false });
    await loaded;
    if (this.destroyed) return;
    this.prepared = prepared;
    this.styleId = id;
    this.mapLabelsKey = JSON.stringify(layerStates(prepared, trip));
    const before = prepared.routeBeforeId && map.getLayer(prepared.routeBeforeId) ? prepared.routeBeforeId : undefined;
    this.route.add(before, prepared.dark, trip.settings);
    if (!map.getLayer(VEHICLE_LAYER_ID)) map.addLayer(this.vehicle);
    if (!map.getLayer(SPACE_LAYER_ID)) map.addLayer(this.space);
  }

  private sourcesReady(): Promise<void> {
    const map = this.map;
    return new Promise<void>((resolve) => {
      const check = (): boolean => {
        try {
          return map.isSourceLoaded('rr-route') && map.isSourceLoaded('rr-stops');
        } catch {
          return true;
        }
      };
      const timer = window.setTimeout(finish, SOURCE_TIMEOUT_MS);
      function finish(): void {
        window.clearTimeout(timer);
        map.off('sourcedata', listener);
        map.off('idle', finish);
        resolve();
      }
      function listener(): void {
        if (check()) finish();
      }
      map.on('sourcedata', listener);
      map.on('idle', finish);
      map.triggerRepaint();
      if (check()) finish();
    });
  }

  private builtin(slot: string, mode: TransportMode, color: string | null): Object3D {
    const existing = this.builtinModels.get(slot);
    if (existing) {
      if (color === null || existing.userData.engineColor === color) return existing;
      if (recolor(existing, color)) {
        existing.userData.engineColor = color;
        return existing;
      }
      existing.removeFromParent();
      disposeModel(existing);
    }
    const model = color === null ? createVehicle(mode) : createVehicle(mode, { color });
    model.userData.engineColor = color;
    this.builtinModels.set(slot, model);
    return model;
  }

  private refreshModels(): void {
    const models = new Map<string, Object3D>();
    const carColor = this.trip?.settings.carColor || FALLBACK_CAR_COLOR;
    for (const key of new Set(this.keys)) {
      if (key === CUSTOM_CAR_KEY) models.set(key, this.customModels.get('car') ?? this.builtin('car:fallback', 'car', OWN_CAR_COLOR));
      else if (key === 'car') models.set(key, this.builtin('car', 'car', carColor));
      else models.set(key, this.customModels.get(key as TransportMode) ?? this.builtin(key, key as TransportMode, null));
    }
    this.vehicle.setModels(models);
  }

  private rebuildTimeline(): void {
    if (!this.trip) return;
    const settings = this.trip.settings;
    const stage = this.stage;
    const key = [
      this.signature,
      this.keys.join(','),
      settings.speed,
      settings.pitch,
      settings.zoomOffset,
      settings.rotateCamera,
      settings.mapStyle,
      stage.width,
      stage.height,
    ].join('#');
    if (this.timeline && key === this.timelineKey) return;
    this.timelineKey = key;
    this.timeline = buildTimeline({
      stops: this.trip.stops,
      paths: this.paths,
      vehicleKeys: this.keys,
      settings: this.trip.settings,
      stage: this.stage,
    });
  }

  setSize(size: StageSize): void {
    this.size = { width: size.width, height: size.height };
    this.applySize();
    this.map.resize();
    this.rebuildTimeline();
    this.seek(this.lastTime);
  }

  private applySize(): void {
    const stage = this.stage;
    this.container.style.width = `${stage.width}px`;
    this.container.style.height = `${stage.height}px`;
  }

  setCustomModel(mode: TransportMode, model: Object3D | null): void {
    if (model) this.customModels.set(mode, model);
    else this.customModels.delete(mode);
    this.refreshModels();
    this.map.triggerRepaint();
  }

  private stopFrames(sample: TimelineSample | null, time: number): StopFrame[] {
    const trip = this.trip;
    if (!trip) return [];
    const map = this.map;
    const stage = this.stage;
    const center = map.getCenter();
    const zoom = map.getZoom();
    const pitch = map.getPitch() * DEG;
    const bearing = map.getBearing() * DEG;
    const radiusPx = (512 * Math.pow(2, zoom)) / (2 * Math.PI * Math.cos(center.lat * DEG));
    const cameraDistance = (0.5 * stage.height) / Math.tan((map.getVerticalFieldOfView() * DEG) / 2) / radiusPx;
    const up = surfaceVector(center.lng, center.lat);
    const sinLng = Math.sin(center.lng * DEG);
    const cosLng = Math.cos(center.lng * DEG);
    const sinLat = Math.sin(center.lat * DEG);
    const cosLat = Math.cos(center.lat * DEG);
    const east = [cosLng, 0, -sinLng];
    const north = [-sinLat * sinLng, cosLat, -sinLat * cosLng];
    const eye = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const back = -(north[i] * Math.cos(bearing) + east[i] * Math.sin(bearing));
      eye[i] = up[i] + cameraDistance * (up[i] * Math.cos(pitch) + back * Math.sin(pitch));
    }
    const reveals = this.timeline ? this.timeline.revealStart : [];
    const arrivals = this.timeline ? this.timeline.travelEnd : [];
    const heading = sample ? sample.heading : -1;
    return trip.stops.map((stop, index) => {
      const projected = map.project([nearLng(stop.lng, center.lng), stop.lat]);
      const v = surfaceVector(stop.lng, stop.lat);
      const facing = v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2] > 1;
      const inside =
        projected.x > -STOP_MARGIN && projected.x < stage.width + STOP_MARGIN && projected.y > -STOP_MARGIN && projected.y < stage.height + STOP_MARGIN;
      const start = reveals[index] ?? Infinity;
      return {
        stop,
        index,
        x: projected.x,
        y: projected.y,
        visible: facing && inside,
        reveal: saturate((time - start) / REVEAL_SECONDS),
        label: 1 - saturate((time - (arrivals[index] ?? Infinity)) / LEAVE_SECONDS),
        active: index === heading,
      };
    });
  }

  private spritePose(lng: number, lat: number, heading: number, length: number, kmPerPixel: number): VehicleSprite | null {
    const map = this.map;
    const near = nearLng(lng, map.getCenter().lng);
    const meters = Math.max(1, kmPerPixel * 1000 * 8);
    const stepLat = meters / 111320;
    const stepLng = stepLat / Math.max(0.01, Math.cos(lat * DEG));
    const origin = map.project([near, lat]);
    const east = map.project([near + stepLng, lat]);
    const north = map.project([near, lat + stepLat]);
    const ex = east.x - origin.x;
    const ey = east.y - origin.y;
    const nx = north.x - origin.x;
    const ny = north.y - origin.y;
    const axis = 0.5 * Math.atan2(2 * (ex * nx + ey * ny), ex * ex + ey * ey - (nx * nx + ny * ny));
    let rightEast = Math.cos(axis);
    let rightNorth = Math.sin(axis);
    let awayEast = -rightNorth;
    let awayNorth = rightEast;
    let rightX = ex * rightEast + nx * rightNorth;
    let rightY = ey * rightEast + ny * rightNorth;
    let awayX = ex * awayEast + nx * awayNorth;
    let awayY = ey * awayEast + ny * awayNorth;
    if (rightX < 0) {
      rightEast = -rightEast;
      rightNorth = -rightNorth;
      rightX = -rightX;
      rightY = -rightY;
    }
    if (awayY > 0) {
      awayEast = -awayEast;
      awayNorth = -awayNorth;
      awayX = -awayX;
      awayY = -awayY;
    }
    const major = Math.hypot(rightX, rightY);
    const minor = Math.hypot(awayX, awayY);
    if (!(major > 0) || !Number.isFinite(major) || !Number.isFinite(minor)) return null;
    const forwardEast = Math.sin(heading * DEG);
    const forwardNorth = Math.cos(heading * DEG);
    return {
      x: origin.x,
      y: origin.y,
      yaw: Math.atan2(forwardEast * rightEast + forwardNorth * rightNorth, forwardEast * awayEast + forwardNorth * awayNorth) / DEG,
      elevation: Math.asin(clamp(minor / major, 0, 1)) / DEG,
      roll: Math.atan2(rightY, rightX),
      length,
    };
  }

  private vehicleHeading(path: LegPath, km: number, halfWindow: number): number {
    return chordBearing(path, km, halfWindow);
  }

  seek(t: number): FrameState {
    const timeline = this.timeline;
    const trip = this.trip;
    if (!timeline || !trip) {
      return { t: 0, duration: 0, phase: 'intro', legIndex: -1, legProgress: 0, mode: null, traveledKm: 0, totalKm: 0, titleOpacity: 1, stops: [], sprite: null };
    }
    const sample = timeline.sample(t);
    this.lastTime = sample.t;
    const stage = this.stage;
    const minDimension = Math.min(stage.width, stage.height);
    const camera = sample.camera;
    const lat = clamp(camera.lat, -85, 85);
    this.map.jumpTo({
      center: [wrapLng(camera.lng), lat],
      zoom: clamp(zoomForView(camera.viewKm, lat, minDimension), MIN_ZOOM, MAX_ZOOM),
      bearing: camera.bearing,
      pitch: camera.pitch,
      padding: { top: 0, left: 0, right: 0, bottom: 2 * camera.lift * stage.height },
    });
    const frames = this.stopFrames(sample, sample.t);
    this.route.update({
      doneLegs: sample.doneLegs,
      activeLeg: sample.activeLeg,
      activeProgress: sample.activeProgress,
      ghost: sample.ghost,
      reveals: frames.map((frame) => smoothstep(0, 1, frame.reveal)),
      pastLegs: this.paths.map((_, leg) => saturate((sample.t - (timeline.travelStart[leg + 1] ?? Infinity)) / LEAVE_SECONDS) * (1 - sample.recall)),
      pastStops: frames.map((frame) => (1 - frame.label) * (1 - sample.recall)),
    });
    const state = sample.vehicle;
    const path = this.paths[state.leg];
    let sprite: VehicleSprite | null = null;
    if (state.visible && path) {
      const scale = clamp(Number.isFinite(trip.settings.vehicleScale) ? trip.settings.vehicleScale : 1, 0.1, 6);
      const lengthPx = VEHICLE_PIXELS * scale * MODE_SCALE[path.mode];
      const kmPerPixel = camera.viewKm / minDimension;
      const halfWindow = 0.35 * lengthPx * kmPerPixel;
      const point = pointAt(path, state.km, this.point);
      let heading = this.vehicleHeading(path, state.km, halfWindow);
      if (state.blendLeg >= 0 && this.paths[state.blendLeg]) {
        heading = lerpAngle(heading, this.vehicleHeading(this.paths[state.blendLeg], 0, halfWindow), state.blend);
      }
      const airborne = path.mode === 'plane';
      let bank = 0;
      let climb = 0;
      let altitude = 0;
      if (airborne) {
        const s = state.flight;
        const lift = smoothstep(0, 0.2, s) * smoothstep(0, 0.2, 1 - s);
        const reach = Math.max(halfWindow * 3, path.lengthKm * 0.02);
        const turn = angleDelta(
          this.vehicleHeading(path, Math.max(0, state.km - reach), halfWindow),
          this.vehicleHeading(path, Math.min(path.lengthKm, state.km + reach), halfWindow),
        );
        bank = clamp(turn * 1.4, -28, 28) * lift;
        altitude = 0.42 * lift;
        if (s < 0.2) climb = 11 * Math.sin(Math.PI * saturate(s / 0.2));
        else if (s > 0.8) climb = -9 * Math.sin(Math.PI * saturate((1 - s) / 0.2));
      }
      if (this.keys[state.leg] === CUSTOM_CAR_KEY && this.customModels.get('car')?.userData.sprite === true && state.pop > 0.001) {
        sprite = this.spritePose(point.lng, point.lat, heading, lengthPx * state.pop, kmPerPixel);
      }
      this.vehicle.setFrame({
        visible: true,
        key: this.keys[state.leg],
        lng: point.lng,
        lat: point.lat,
        heading,
        bank,
        climb,
        altitude,
        pop: state.pop,
        lengthPx,
        time: sample.t,
        airborne,
      });
    } else {
      this.vehicle.setFrame(null);
    }
    this.map.triggerRepaint();
    return {
      t: sample.t,
      duration: timeline.duration,
      phase: sample.phase,
      legIndex: sample.legIndex,
      legProgress: sample.legProgress,
      mode: sample.mode,
      traveledKm: sample.traveledKm,
      totalKm: timeline.totalKm,
      titleOpacity: sample.titleOpacity,
      stops: frames,
      sprite,
    };
  }

  private retryTile(sourceId: string, x: number, y: number, z: number): boolean {
    const key = `${sourceId}/${z}/${x}/${y}`;
    const attempts = this.tileAttempts.get(key) ?? 0;
    if (attempts >= TILE_RETRY_LIMIT || this.destroyed) return false;
    this.tileAttempts.set(key, attempts + 1);
    const timer = window.setTimeout(() => {
      this.tileTimers.delete(timer);
      if (this.destroyed || !this.map.getSource(sourceId)) return;
      this.map.refreshTiles(sourceId, [{ x, y, z }]);
      this.map.triggerRepaint();
    }, TILE_RETRY_MS * (attempts + 1));
    this.tileTimers.add(timer);
    return true;
  }

  settle(): Promise<void> {
    const map = this.map;
    return new Promise<void>((resolve) => {
      const deadline = performance.now() + SETTLE_TIMEOUT_MS;
      let idle = false;
      let finished = false;
      let timer = 0;
      const onIdle = (): void => {
        idle = true;
      };
      const finish = (): void => {
        if (finished) return;
        finished = true;
        window.clearTimeout(timer);
        map.off('idle', onIdle);
        map.off('data', wake);
        resolve();
      };
      const step = (): void => {
        if (finished) return;
        if (this.destroyed) {
          finish();
          return;
        }
        idle = false;
        map.redraw();
        if ((idle && this.tileTimers.size === 0) || performance.now() > deadline) {
          finish();
          return;
        }
        window.clearTimeout(timer);
        timer = window.setTimeout(step, 24);
      };
      function wake(): void {
        window.clearTimeout(timer);
        timer = window.setTimeout(step, 0);
      }
      map.on('idle', onIdle);
      map.on('data', wake);
      step();
    });
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const timer of this.tileTimers) window.clearTimeout(timer);
    this.tileTimers.clear();
    this.vehicle.setFrame(null);
    this.vehicle.setModels(new Map());
    for (const model of this.builtinModels.values()) disposeModel(model);
    this.builtinModels.clear();
    this.vehicle.dispose();
    this.map.remove();
  }

  initialize(): void {
    this.applySize();
    this.map.resize();
  }
}

export async function createEngine(options: EngineOptions): Promise<Engine> {
  const { container, size } = options;
  if (maplibregl.getMaxParallelImageRequests() < PARALLEL_IMAGE_REQUESTS) maplibregl.setMaxParallelImageRequests(PARALLEL_IMAGE_REQUESTS);
  container.style.width = `${size.width / STAGE_PIXEL_RATIO}px`;
  container.style.height = `${size.height / STAGE_PIXEL_RATIO}px`;
  const map = new maplibregl.Map({
    container,
    style: emptyStyle(),
    center: [10, 25],
    zoom: 0.4,
    pixelRatio: STAGE_PIXEL_RATIO,
    canvasContextAttributes: { preserveDrawingBuffer: true, antialias: true },
    interactive: false,
    attributionControl: false,
    fadeDuration: 0,
    trackResize: false,
    minZoom: MIN_ZOOM,
    maxZoom: 18,
    maxPitch: 80,
    maxCanvasSize: [8192, 8192],
    maxTileCacheZoomLevels: TILE_CACHE_ZOOM_LEVELS,
    maxTileCacheSize: TILE_CACHE_LIMIT,
    cancelPendingTileRequestsWhileZooming: false,
    refreshExpiredTiles: false,
  });
  await new Promise<void>((resolve) => {
    if (map.loaded()) resolve();
    else map.once('load', () => resolve());
  });
  const engine = new ReelEngine(map, container, { width: size.width, height: size.height });
  engine.initialize();
  return engine;
}
