import type { LngLat, ResolvedLeg, TransportMode } from '../types';
import {
  MAX_LAT,
  clamp,
  greatCirclePoint,
  haversineKm,
  latFromMercatorY,
  mercatorBearing,
  mercatorY,
  nearLng,
  wrapLng,
} from './geo';

const MAX_SEGMENT_KM = 20;

export interface PathPoint {
  lng: number;
  lat: number;
  progress: number;
}

export interface LegPath {
  mode: TransportMode;
  lngs: Float64Array;
  lats: Float64Array;
  ys: Float64Array;
  cumKm: Float64Array;
  cumMerc: Float64Array;
  lengthKm: number;
  mercLength: number;
  displayKm: number;
  count: number;
}

function clampLat(lat: number): number {
  return clamp(lat, -MAX_LAT, MAX_LAT);
}

function collectCoords(leg: ResolvedLeg): LngLat[] {
  const from: LngLat = [leg.from.lng, leg.from.lat];
  const to: LngLat = [leg.to.lng, leg.to.lat];
  const raw = leg.coords.filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
  if (raw.length < 2) return [from, to];
  const out: LngLat[] = [];
  const first = raw[0];
  const last = raw[raw.length - 1];
  if (haversineKm([wrapLng(first[0]), first[1]], from) > 0.001) out.push(from);
  for (const c of raw) out.push([c[0], c[1]]);
  if (haversineKm([wrapLng(last[0]), last[1]], to) > 0.001) out.push(to);
  return out;
}

export function buildLegPath(leg: ResolvedLeg, referenceLng: number | null): LegPath {
  const source = collectCoords(leg);
  const lngs: number[] = [];
  const lats: number[] = [];
  let prevLng = referenceLng === null ? wrapLng(source[0][0]) : nearLng(source[0][0], referenceLng);
  let prevLat = clampLat(source[0][1]);
  lngs.push(prevLng);
  lats.push(prevLat);
  for (let i = 1; i < source.length; i++) {
    const lng = nearLng(source[i][0], prevLng);
    const lat = clampLat(source[i][1]);
    const km = haversineKm([prevLng, prevLat], [lng, lat]);
    if (km < 1e-7) continue;
    if (km > MAX_SEGMENT_KM) {
      const pieces = Math.ceil(km / MAX_SEGMENT_KM);
      let innerLng = prevLng;
      for (let k = 1; k < pieces; k++) {
        const p = greatCirclePoint([prevLng, prevLat], [lng, lat], k / pieces);
        innerLng = nearLng(p[0], innerLng);
        lngs.push(innerLng);
        lats.push(clampLat(p[1]));
      }
    }
    lngs.push(lng);
    lats.push(lat);
    prevLng = lng;
    prevLat = lat;
  }
  if (lngs.length < 2) {
    lngs.push(lngs[0] + 1e-6);
    lats.push(lats[0]);
  }
  const count = lngs.length;
  const ys = new Float64Array(count);
  const cumKm = new Float64Array(count);
  const cumMerc = new Float64Array(count);
  ys[0] = mercatorY(lats[0]);
  for (let i = 1; i < count; i++) {
    ys[i] = mercatorY(lats[i]);
    cumKm[i] = cumKm[i - 1] + haversineKm([lngs[i - 1], lats[i - 1]], [lngs[i], lats[i]]);
    const dx = (lngs[i] - lngs[i - 1]) / 360;
    const dy = ys[i] - ys[i - 1];
    cumMerc[i] = cumMerc[i - 1] + Math.sqrt(dx * dx + dy * dy);
  }
  const lengthKm = cumKm[count - 1];
  return {
    mode: leg.mode,
    lngs: Float64Array.from(lngs),
    lats: Float64Array.from(lats),
    ys,
    cumKm,
    cumMerc,
    lengthKm,
    mercLength: cumMerc[count - 1],
    displayKm: Number.isFinite(leg.distanceKm) && leg.distanceKm > 0 ? leg.distanceKm : lengthKm,
    count,
  };
}

function segmentIndex(path: LegPath, km: number): number {
  let lo = 0;
  let hi = path.count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (path.cumKm[mid] <= km) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function pointAt(path: LegPath, km: number, out: PathPoint): PathPoint {
  const d = clamp(km, 0, path.lengthKm);
  const i = segmentIndex(path, d);
  const span = path.cumKm[i + 1] - path.cumKm[i];
  const f = span > 0 ? (d - path.cumKm[i]) / span : 0;
  out.lng = path.lngs[i] + (path.lngs[i + 1] - path.lngs[i]) * f;
  out.lat = latFromMercatorY(path.ys[i] + (path.ys[i + 1] - path.ys[i]) * f);
  const merc = path.cumMerc[i] + (path.cumMerc[i + 1] - path.cumMerc[i]) * f;
  out.progress = path.mercLength > 0 ? merc / path.mercLength : 1;
  return out;
}

const scratchA: PathPoint = { lng: 0, lat: 0, progress: 0 };
const scratchB: PathPoint = { lng: 0, lat: 0, progress: 0 };

export function chordBearing(path: LegPath, km: number, halfWindowKm: number): number {
  const half = Math.max(halfWindowKm, path.lengthKm * 1e-6, 1e-6);
  let a = km - half;
  let b = km + half;
  if (2 * half >= path.lengthKm) {
    a = 0;
    b = path.lengthKm;
  } else if (a < 0) {
    a = 0;
    b = 2 * half;
  } else if (b > path.lengthKm) {
    b = path.lengthKm;
    a = b - 2 * half;
  }
  pointAt(path, a, scratchA);
  pointAt(path, b, scratchB);
  return mercatorBearing(scratchA.lng, mercatorY(scratchA.lat), scratchB.lng, mercatorY(scratchB.lat));
}

export function pathCoordinates(path: LegPath): LngLat[] {
  const shift = wrapLng(path.lngs[0]) - path.lngs[0];
  const out: LngLat[] = new Array(path.count);
  for (let i = 0; i < path.count; i++) out[i] = [path.lngs[i] + shift, path.lats[i]];
  return out;
}
