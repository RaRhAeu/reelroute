import type { FramePhase, Stop, TransportMode, TripSettings } from '../types';
import {
  DEG,
  EARTH_RADIUS_KM,
  clamp,
  greatCirclePoint,
  haversineKm,
  lerp,
  nearLng,
  saturate,
  smootherstep,
  smoothstep,
  surfaceVector,
  travelEase,
  vectorToLngLat,
  wrapLng,
} from './geo';
import type { Vec3 } from './geo';
import { chordBearing, pointAt } from './path';
import type { LegPath, PathPoint } from './path';
import { minViewKm } from './styles';

export const INTRO_SECONDS = 2.4;
export const HOLD_SECONDS = 0.8;
export const OUTRO_MOVE_SECONDS = 2.2;
export const OUTRO_HOLD_SECONDS = 0.8;
export const OUTRO_LIFT = 0.17;
const FIT_WIDTH = 0.6;
const FIT_HEIGHT = 0.42;
export const SINGLE_STOP_HOLD_SECONDS = 2;
export const REVEAL_SECONDS = 0.4;
export const LEAVE_SECONDS = 0.5;
const SAMPLE_RATE = 60;
const FAR_VIEW_KM = 23000;
const SINGLE_STOP_VIEW_KM = 320;
const BEARING_SWAY = 32;
const ZOOM_RATE = 4.2;
const SCREEN_SECONDS = 1.1;
const EASE_RAMP = 0.32;

export interface StageCss {
  width: number;
  height: number;
}

export interface TimelineInput {
  stops: Stop[];
  paths: LegPath[];
  vehicleKeys: string[];
  settings: TripSettings;
  stage: StageCss;
}

type SegmentKind = 'intro' | 'travel' | 'hold' | 'outro';

interface Segment {
  kind: SegmentKind;
  start: number;
  end: number;
  leg: number;
}

export interface CameraSample {
  lng: number;
  lat: number;
  viewKm: number;
  bearing: number;
  pitch: number;
  lift: number;
}

export interface VehicleSample {
  visible: boolean;
  leg: number;
  km: number;
  pop: number;
  flight: number;
  blendLeg: number;
  blend: number;
}

export interface TimelineSample {
  t: number;
  phase: FramePhase;
  legIndex: number;
  legProgress: number;
  mode: TransportMode | null;
  traveledKm: number;
  titleOpacity: number;
  camera: CameraSample;
  vehicle: VehicleSample;
  doneLegs: number;
  activeLeg: number;
  activeProgress: number;
  ghost: number;
  reached: number;
  heading: number;
  recall: number;
}

export interface Timeline {
  duration: number;
  totalKm: number;
  legCount: number;
  revealStart: number[];
  travelStart: number[];
  travelEnd: number[];
  sample(t: number): TimelineSample;
}

interface RawCamera {
  lng: number;
  lat: number;
  logView: number;
  bearing: number;
  pitch: number;
}

function endView(mode: TransportMode, spanKm: number): number {
  if (mode === 'plane') return clamp(0.25 * spanKm, 250, 1500);
  if (mode === 'boat') return clamp(0.5 * spanKm, 8, 400);
  if (mode === 'walk') return clamp(0.6 * spanKm, 1.2, 60);
  return clamp(0.5 * spanKm, 4, 300);
}

function midView(mode: TransportMode, spanKm: number, end: number): number {
  if (mode === 'plane') return clamp(1.15 * spanKm, end, 10500);
  return clamp(1.25 * spanKm, end, 6000);
}

function pathSpanKm(path: LegPath): number {
  const samples: [number, number][] = [];
  const p: PathPoint = { lng: 0, lat: 0, progress: 0 };
  for (let i = 0; i <= 24; i++) {
    pointAt(path, (path.lengthKm * i) / 24, p);
    samples.push([p.lng, p.lat]);
  }
  let span = 0;
  for (let i = 0; i < samples.length; i++) {
    for (let k = i + 1; k < samples.length; k++) span = Math.max(span, haversineKm(samples[i], samples[k]));
  }
  return Math.max(span, 0.05);
}

export function travelSeconds(km: number, speed: number): number {
  const s = clamp(Number.isFinite(speed) ? speed : 1, 0.1, 10);
  return clamp(2.2 + 1.6 * Math.log10(1 + km / 50), 2.5, 7.5) / s;
}

function boxBlur(values: Float64Array, radius: number): Float64Array {
  if (radius < 1) return values;
  const n = values.length;
  const out = new Float64Array(n);
  const window = 2 * radius + 1;
  let sum = 0;
  for (let k = -radius; k <= radius; k++) sum += values[clamp(k, 0, n - 1)];
  for (let i = 0; i < n; i++) {
    out[i] = sum / window;
    sum += values[clamp(i + radius + 1, 0, n - 1)] - values[clamp(i - radius, 0, n - 1)];
  }
  return out;
}

function gaussianBlur(values: Float64Array, sigmaSeconds: number): Float64Array {
  const sigma = sigmaSeconds * SAMPLE_RATE;
  const width = Math.sqrt(4 * sigma * sigma + 1);
  const radius = Math.max(0, Math.round((width - 1) / 2));
  return boxBlur(boxBlur(boxBlur(values, radius), radius), radius);
}

interface Fit {
  lng: number;
  lat: number;
  viewKm: number;
}

function fitTrip(stops: Stop[], paths: LegPath[], stage: StageCss, referenceLng: number, referenceLat: number): Fit {
  const vectors: Vec3[] = [];
  const p: PathPoint = { lng: 0, lat: 0, progress: 0 };
  for (const path of paths) {
    for (let i = 0; i <= 48; i++) {
      pointAt(path, (path.lengthKm * i) / 48, p);
      vectors.push(surfaceVector(p.lng, p.lat));
    }
  }
  if (paths.length === 0) for (const stop of stops.slice(0, 1)) vectors.push(surfaceVector(stop.lng, stop.lat));
  const minDimension = Math.min(stage.width, stage.height);
  const whole = (center: Vec3): Fit => {
    const ll = vectorToLngLat(center);
    const target: [number, number] = [ll[0], clamp(ll[1] * 0.5, -40, 40)];
    const origin: [number, number] = [wrapLng(referenceLng), referenceLat];
    const reachKm = haversineKm(origin, target);
    const limitKm = 0.3 * FAR_VIEW_KM;
    const eased = reachKm > limitKm ? greatCirclePoint(origin, target, limitKm / reachKm) : target;
    return { lng: nearLng(eased[0], referenceLng), lat: eased[1], viewKm: FAR_VIEW_KM };
  };
  let center: Vec3 = [0, 0, 0];
  for (const v of vectors) {
    center[0] += v[0];
    center[1] += v[1];
    center[2] += v[2];
  }
  const magnitude = Math.hypot(center[0], center[1], center[2]) / Math.max(1, vectors.length);
  if (vectors.length === 0) return { lng: referenceLng, lat: 0, viewKm: FAR_VIEW_KM };
  if (magnitude < 0.2) {
    const fallback = surfaceVector(wrapLng(referenceLng), 0);
    return whole(magnitude < 0.02 ? fallback : center);
  }
  let halfWidth = 0;
  let halfHeight = 0;
  for (let pass = 0; pass < 3; pass++) {
    const ll = vectorToLngLat(center);
    const c = surfaceVector(ll[0], ll[1]);
    const east: Vec3 = [Math.cos(ll[0] * DEG), 0, -Math.sin(ll[0] * DEG)];
    const north: Vec3 = [
      -Math.sin(ll[1] * DEG) * Math.sin(ll[0] * DEG),
      Math.cos(ll[1] * DEG),
      -Math.sin(ll[1] * DEG) * Math.cos(ll[0] * DEG),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const v of vectors) {
      const depth = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
      if (depth < 0.22) return whole(c);
      const x = v[0] * east[0] + v[1] * east[1] + v[2] * east[2];
      const y = v[0] * north[0] + v[1] * north[1] + v[2] * north[2];
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    halfWidth = ((maxX - minX) / 2) * EARTH_RADIUS_KM;
    halfHeight = ((maxY - minY) / 2) * EARTH_RADIUS_KM;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    center = [c[0] + east[0] * cx + north[0] * cy, c[1] + east[1] * cx + north[1] * cy, c[2] + east[2] * cx + north[2] * cy];
  }
  const ll = vectorToLngLat(center);
  const kmPerPixel = Math.max((2 * halfWidth) / (FIT_WIDTH * stage.width), (2 * halfHeight) / (FIT_HEIGHT * stage.height));
  const viewKm = clamp(kmPerPixel * minDimension, 6, FAR_VIEW_KM);
  return { lng: nearLng(ll[0], referenceLng), lat: clamp(ll[1], -80, 80), viewKm };
}

export function buildTimeline(input: TimelineInput): Timeline {
  const { stops, settings, stage } = input;
  const legCount = Math.min(input.paths.length, Math.max(0, stops.length - 1));
  const paths = input.paths.slice(0, legCount);
  const zoomFactor = Math.pow(2, -clamp(Number.isFinite(settings.zoomOffset) ? settings.zoomOffset : 0, -4, 4));
  const basePitch = clamp(Number.isFinite(settings.pitch) ? settings.pitch : 0, 0, 75);
  const rotate = settings.rotateCamera ? 1 : 0;

  const segments: Segment[] = [];
  const travelStart: number[] = [];
  const travelEnd: number[] = [];
  let cursor = 0;
  if (stops.length > 0) {
    segments.push({ kind: 'intro', start: 0, end: INTRO_SECONDS, leg: 0 });
    cursor = INTRO_SECONDS;
  }
  for (let i = 0; i < legCount; i++) {
    const seconds = travelSeconds(paths[i].displayKm, settings.speed);
    segments.push({ kind: 'travel', start: cursor, end: cursor + seconds, leg: i });
    travelStart.push(cursor);
    cursor += seconds;
    travelEnd.push(cursor);
    segments.push({ kind: 'hold', start: cursor, end: cursor + HOLD_SECONDS, leg: i });
    cursor += HOLD_SECONDS;
  }
  if (legCount > 0) {
    segments.push({ kind: 'outro', start: cursor, end: cursor + OUTRO_MOVE_SECONDS + OUTRO_HOLD_SECONDS, leg: legCount - 1 });
    cursor += OUTRO_MOVE_SECONDS + OUTRO_HOLD_SECONDS;
  } else if (stops.length > 0) {
    segments.push({ kind: 'hold', start: cursor, end: cursor + SINGLE_STOP_HOLD_SECONDS, leg: -1 });
    cursor += SINGLE_STOP_HOLD_SECONDS;
  }
  const duration = cursor;

  const spans = paths.map(pathSpanKm);
  const minView = minViewKm(settings.mapStyle);
  const ends = paths.map((path, i) => clamp(endView(path.mode, spans[i]) * zoomFactor, minView, FAR_VIEW_KM));
  const mids = paths.map((path, i) => clamp(midView(path.mode, spans[i], endView(path.mode, spans[i])) * zoomFactor, minView, FAR_VIEW_KM));
  const stopViews: number[] = [];
  for (let i = 0; i <= legCount; i++) {
    if (legCount === 0) stopViews.push(Math.max(minView, SINGLE_STOP_VIEW_KM * zoomFactor));
    else if (i === 0) stopViews.push(ends[0]);
    else if (i === legCount) stopViews.push(ends[legCount - 1]);
    else stopViews.push(Math.min(Math.sqrt(ends[i - 1] * ends[i]), 5 * Math.min(ends[i - 1], ends[i])));
  }

  const firstLng = legCount > 0 ? paths[0].lngs[0] : stops.length > 0 ? wrapLng(stops[0].lng) : 0;
  const firstLat = legCount > 0 ? paths[0].lats[0] : stops.length > 0 ? stops[0].lat : 20;
  const lastPath = legCount > 0 ? paths[legCount - 1] : null;
  const lastLng = lastPath ? lastPath.lngs[lastPath.count - 1] : firstLng;
  const lastLat = lastPath ? lastPath.lats[lastPath.count - 1] : firstLat;
  const fit = fitTrip(stops, paths, stage, lastLng, lastLat);
  const far: RawCamera = { lng: firstLng - 38, lat: clamp(firstLat * 0.55, -45, 45), logView: Math.log2(FAR_VIEW_KM), bearing: 0, pitch: 0 };

  const widePitch = (logView: number): number => 1 - 0.55 * smoothstep(Math.log2(3000), Math.log2(11000), logView);
  const sway = (heading: number): number => rotate * BEARING_SWAY * Math.sin(heading * DEG);
  const legBearing = (leg: number, km: number): number => sway(chordBearing(paths[leg], km, paths[leg].lengthKm * 0.15));
  const point: PathPoint = { lng: 0, lat: 0, progress: 0 };

  const travelCamera = (leg: number, u: number, out: RawCamera): void => {
    const path = paths[leg];
    const s = travelEase(u, EASE_RAMP);
    const fromView = Math.log2(stopViews[leg]);
    const toView = Math.log2(stopViews[leg + 1]);
    const bump = smoothstep(0, 0.4, s) * smoothstep(0, 0.4, 1 - s);
    const profile = lerp(lerp(fromView, toView, smootherstep(s)), Math.log2(mids[leg]), bump);
    const seconds = travelEnd[leg] - travelStart[leg];
    const speed = (path.lengthKm / (seconds * (1 - EASE_RAMP))) * smoothstep(0, 1, Math.min(u, 1 - u) / EASE_RAMP);
    const logView = Math.min(Math.log2(FAR_VIEW_KM), Math.max(profile, Math.log2(Math.max(1e-6, speed * SCREEN_SECONDS))));
    const view = Math.pow(2, logView);
    const km = s * path.lengthKm;
    const lead = 0.08 * view * smoothstep(0, 1, km / (0.3 * view)) * smoothstep(0, 1, (path.lengthKm - km) / (0.4 * view));
    const cameraKm = Math.min(path.lengthKm, km + lead);
    pointAt(path, cameraKm, point);
    out.lng = point.lng;
    out.lat = point.lat;
    out.logView = logView;
    out.bearing = legBearing(leg, cameraKm);
    out.pitch = basePitch * widePitch(logView);
  };

  const stopCamera = (stopIndex: number, out: RawCamera): void => {
    if (legCount === 0) {
      out.lng = firstLng;
      out.lat = firstLat;
      out.logView = Math.log2(stopViews[0]);
      out.bearing = 0;
      out.pitch = basePitch * widePitch(out.logView);
      return;
    }
    if (stopIndex < legCount) travelCamera(stopIndex, 0, out);
    else travelCamera(legCount - 1, 1, out);
  };

  const scratch: RawCamera = { lng: 0, lat: 0, logView: 0, bearing: 0, pitch: 0 };
  const rawCamera = (t: number, out: RawCamera): void => {
    if (segments.length === 0) {
      out.lng = 10;
      out.lat = 25;
      out.logView = Math.log2(FAR_VIEW_KM);
      out.bearing = 0;
      out.pitch = 0;
      return;
    }
    let segment = segments[segments.length - 1];
    for (const candidate of segments) {
      if (t < candidate.end) {
        segment = candidate;
        break;
      }
    }
    const u = clamp((t - segment.start) / (segment.end - segment.start), 0, 1);
    if (segment.kind === 'intro') {
      stopCamera(0, scratch);
      const e = smootherstep(u);
      const logView = lerp(far.logView, scratch.logView, e);
      const farView = Math.pow(2, far.logView);
      const nearView = Math.pow(2, scratch.logView);
      const pan = farView > nearView ? saturate((farView - Math.pow(2, logView)) / (farView - nearView)) : e;
      out.lng = lerp(far.lng, scratch.lng, pan);
      out.lat = lerp(far.lat, scratch.lat, pan);
      out.logView = logView;
      out.bearing = scratch.bearing * e;
      out.pitch = scratch.pitch * e;
    } else if (segment.kind === 'travel') {
      travelCamera(segment.leg, u, out);
    } else if (segment.kind === 'hold') {
      if (segment.leg < 0) {
        stopCamera(0, out);
        return;
      }
      travelCamera(segment.leg, 1, out);
      if (segment.leg + 1 < legCount) {
        const next = legBearing(segment.leg + 1, 0);
        out.bearing = lerp(out.bearing, next, smoothstep(0, 1, u));
      }
    } else {
      travelCamera(segment.leg, 1, scratch);
      const e = smootherstep(clamp((t - segment.start) / OUTRO_MOVE_SECONDS, 0, 1));
      const fitLog = Math.max(Math.log2(fit.viewKm), scratch.logView);
      const logView = lerp(scratch.logView, fitLog, e);
      const nearView = Math.pow(2, scratch.logView);
      const fitView = Math.pow(2, fitLog);
      const pan = fitView > nearView ? saturate((Math.pow(2, logView) - nearView) / (fitView - nearView)) : e;
      out.lng = lerp(scratch.lng, fit.lng, pan);
      out.lat = lerp(scratch.lat, fit.lat, pan);
      out.logView = logView;
      out.bearing = scratch.bearing * (1 - e);
      out.pitch = scratch.pitch * (1 - e);
    }
  };

  const sampleCount = Math.max(2, Math.ceil(duration * SAMPLE_RATE) + 2);
  let lngTable: Float64Array = new Float64Array(sampleCount);
  let latTable: Float64Array = new Float64Array(sampleCount);
  let viewTable: Float64Array = new Float64Array(sampleCount);
  let bearingTable: Float64Array = new Float64Array(sampleCount);
  let pitchTable: Float64Array = new Float64Array(sampleCount);
  const liftTable: Float64Array = new Float64Array(sampleCount);
  const outroStart = legCount > 0 ? duration - OUTRO_MOVE_SECONDS - OUTRO_HOLD_SECONDS : Infinity;
  const raw: RawCamera = { lng: 0, lat: 0, logView: 0, bearing: 0, pitch: 0 };
  for (let i = 0; i < sampleCount; i++) {
    rawCamera(Math.min(duration, i / SAMPLE_RATE), raw);
    lngTable[i] = raw.lng;
    latTable[i] = raw.lat;
    viewTable[i] = raw.logView;
    bearingTable[i] = raw.bearing;
    pitchTable[i] = raw.pitch;
    liftTable[i] = OUTRO_LIFT * smootherstep(clamp((i / SAMPLE_RATE - outroStart) / OUTRO_MOVE_SECONDS, 0, 1));
  }
  const slew = ZOOM_RATE / SAMPLE_RATE;
  for (let i = 1; i < sampleCount; i++) viewTable[i] = Math.max(viewTable[i], viewTable[i - 1] - slew);
  for (let i = sampleCount - 2; i >= 0; i--) viewTable[i] = Math.max(viewTable[i], viewTable[i + 1] - slew);
  lngTable = gaussianBlur(lngTable, 0.16);
  latTable = gaussianBlur(latTable, 0.16);
  viewTable = gaussianBlur(viewTable, 0.22);
  bearingTable = gaussianBlur(bearingTable, 0.55);
  pitchTable = gaussianBlur(pitchTable, 0.3);

  const lookup = (table: Float64Array, t: number): number => {
    const x = clamp(t * SAMPLE_RATE, 0, sampleCount - 1);
    const i = Math.min(sampleCount - 2, Math.floor(x));
    return lerp(table[i], table[i + 1], x - i);
  };

  const cumulativeKm: number[] = [0];
  for (let i = 0; i < legCount; i++) cumulativeKm.push(cumulativeKm[i] + paths[i].displayKm);
  const totalKm = cumulativeKm[legCount];

  const revealStart: number[] = stops.map((_, i) => {
    if (i === 0) return INTRO_SECONDS - 1;
    if (i <= legCount) return travelStart[i - 1];
    return Infinity;
  });

  const sample = (time: number): TimelineSample => {
    const t = clamp(Number.isFinite(time) ? time : 0, 0, duration);
    const camera: CameraSample = {
      lng: lookup(lngTable, t),
      lat: lookup(latTable, t),
      viewKm: Math.pow(2, lookup(viewTable, t)),
      bearing: lookup(bearingTable, t),
      pitch: lookup(pitchTable, t),
      lift: lookup(liftTable, t),
    };
    const vehicle: VehicleSample = { visible: false, leg: 0, km: 0, pop: 0, flight: 0, blendLeg: -1, blend: 0 };
    const result: TimelineSample = {
      t,
      phase: 'intro',
      legIndex: legCount > 0 ? 0 : -1,
      legProgress: 0,
      mode: legCount > 0 ? paths[0].mode : null,
      traveledKm: 0,
      titleOpacity: 1,
      camera,
      vehicle,
      doneLegs: 0,
      activeLeg: -1,
      activeProgress: 0,
      ghost: 0,
      reached: stops.length > 0 ? 0 : -1,
      heading: stops.length > 0 ? 0 : -1,
      recall: 0,
    };
    if (segments.length === 0) return result;
    let segment = segments[segments.length - 1];
    for (const candidate of segments) {
      if (t < candidate.end) {
        segment = candidate;
        break;
      }
    }
    const u = clamp((t - segment.start) / (segment.end - segment.start), 0, 1);
    result.titleOpacity = 1 - smoothstep(INTRO_SECONDS - 0.7, INTRO_SECONDS, t);
    if (segment.kind === 'intro') {
      if (legCount > 0) {
        vehicle.visible = t > INTRO_SECONDS - 0.5;
        vehicle.pop = smoothstep(INTRO_SECONDS - 0.5, INTRO_SECONDS - 0.1, t);
      }
      return result;
    }
    if (segment.kind === 'travel') {
      const leg = segment.leg;
      const path = paths[leg];
      const s = travelEase(u, EASE_RAMP);
      const km = s * path.lengthKm;
      result.phase = 'travel';
      result.legIndex = leg;
      result.legProgress = s;
      result.mode = path.mode;
      result.traveledKm = cumulativeKm[leg] + s * path.displayKm;
      result.doneLegs = leg;
      result.activeLeg = leg;
      result.activeProgress = pointAt(path, km, point).progress;
      result.ghost = smoothstep(0, 0.45, t - segment.start);
      result.reached = leg;
      result.heading = leg + 1;
      vehicle.visible = true;
      vehicle.leg = leg;
      vehicle.km = km;
      vehicle.pop = 1;
      vehicle.flight = s;
      return result;
    }
    if (segment.kind === 'hold') {
      result.phase = 'arrive';
      if (segment.leg < 0) return result;
      const leg = segment.leg;
      const path = paths[leg];
      result.legIndex = leg;
      result.legProgress = 1;
      result.mode = path.mode;
      result.traveledKm = cumulativeKm[leg + 1];
      result.doneLegs = leg + 1;
      result.reached = leg + 1;
      result.heading = leg + 1;
      vehicle.visible = true;
      vehicle.leg = leg;
      vehicle.km = path.lengthKm;
      vehicle.pop = 1;
      vehicle.flight = 1;
      if (leg + 1 < legCount) {
        if (input.vehicleKeys[leg] === input.vehicleKeys[leg + 1]) {
          vehicle.blendLeg = leg + 1;
          vehicle.blend = smootherstep(u);
        } else {
          if (u >= 0.5) {
            vehicle.leg = leg + 1;
            vehicle.km = 0;
            vehicle.flight = 0;
          }
          vehicle.pop = u < 0.5 ? 1 - smoothstep(0.1, 0.5, u) : smoothstep(0.5, 0.9, u);
        }
      }
      return result;
    }
    const leg = segment.leg;
    const path = paths[leg];
    const fade = 1 - smoothstep(0, 0.35, t - segment.start);
    result.phase = 'outro';
    result.legIndex = leg;
    result.legProgress = 1;
    result.mode = null;
    result.traveledKm = totalKm;
    result.doneLegs = legCount;
    result.reached = legCount;
    result.heading = legCount;
    result.recall = smoothstep(0, 0.7, t - segment.start);
    vehicle.visible = fade > 0;
    vehicle.leg = leg;
    vehicle.km = path.lengthKm;
    vehicle.pop = fade;
    vehicle.flight = 1;
    return result;
  };

  return { duration, totalKm, legCount, revealStart, travelStart, travelEnd, sample };
}
