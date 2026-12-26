import type { LngLat } from '../types';

export const EARTH_RADIUS_M = 6371008.8;
export const EARTH_RADIUS_KM = EARTH_RADIUS_M / 1000;
export const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;
export const DEG = Math.PI / 180;
export const MAX_LAT = 84.5;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

export function saturate(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const f = saturate((x - edge0) / (edge1 - edge0));
  return f * f * (3 - 2 * f);
}

export function smootherstep(x: number): number {
  const f = saturate(x);
  return f * f * f * (f * (f * 6 - 15) + 10);
}

export function travelEase(u: number, ramp = 0.32): number {
  const x = saturate(u);
  const total = 1 - ramp;
  const rampDistance = (v: number): number => {
    const f = v / ramp;
    return ramp * (f * f * f - (f * f * f * f) / 2);
  };
  if (x < ramp) return rampDistance(x) / total;
  if (x > 1 - ramp) return 1 - rampDistance(1 - x) / total;
  return (ramp * 0.5 + (x - ramp)) / total;
}

export function wrapLng(lng: number): number {
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped;
}

export function nearLng(lng: number, reference: number): number {
  return lng + Math.round((reference - lng) / 360) * 360;
}

export function angleDelta(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

export function lerpAngle(from: number, to: number, f: number): number {
  return from + angleDelta(from, to) * f;
}

export function mercatorX(lng: number): number {
  return lng / 360 + 0.5;
}

export function mercatorY(lat: number): number {
  const sin = Math.sin(lat * DEG);
  const y = 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI;
  return y < 0 ? 0 : y > 1 ? 1 : y;
}

export function latFromMercatorY(y: number): number {
  return Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / DEG;
}

export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLng = (b[0] - a[0]) * DEG;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function mercatorBearing(lngA: number, yA: number, lngB: number, yB: number): number {
  const dx = (lngB - lngA) / 360;
  const dy = yA - yB;
  if (dx === 0 && dy === 0) return 0;
  return Math.atan2(dx, dy) / DEG;
}

export type Vec3 = [number, number, number];

export function surfaceVector(lng: number, lat: number): Vec3 {
  const cosLat = Math.cos(lat * DEG);
  return [Math.sin(lng * DEG) * cosLat, Math.sin(lat * DEG), Math.cos(lng * DEG) * cosLat];
}

export function vectorToLngLat(v: Vec3): LngLat {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [Math.atan2(v[0], v[2]) / DEG, Math.asin(clamp(v[1] / length, -1, 1)) / DEG];
}

export function greatCirclePoint(a: LngLat, b: LngLat, f: number): LngLat {
  const va = surfaceVector(a[0], a[1]);
  const vb = surfaceVector(b[0], b[1]);
  const dot = clamp(va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2], -1, 1);
  const omega = Math.acos(dot);
  if (omega < 1e-9) return [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];
  const sinOmega = Math.sin(omega);
  const ka = Math.sin((1 - f) * omega) / sinOmega;
  const kb = Math.sin(f * omega) / sinOmega;
  return vectorToLngLat([va[0] * ka + vb[0] * kb, va[1] * ka + vb[1] * kb, va[2] * ka + vb[2] * kb]);
}

export function zoomForView(viewKm: number, lat: number, minDimension: number): number {
  const metersPerPixel = (viewKm * 1000) / minDimension;
  return Math.log2((EARTH_CIRCUMFERENCE_M * Math.cos(lat * DEG)) / (512 * metersPerPixel));
}
