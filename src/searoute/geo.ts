export const EARTH_KM = 6371.0088;
export const RAD = Math.PI / 180;
export const DEG = 180 / Math.PI;

export type Point = [number, number];

export function normalizeLng(lng: number): number {
  const wrapped = (((lng + 180) % 360) + 360) % 360;
  return wrapped - 180;
}

export function distanceKm(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const p1 = lat1 * RAD;
  const p2 = lat2 * RAD;
  const sp = Math.sin((p2 - p1) / 2);
  const sl = Math.sin(((lng2 - lng1) * RAD) / 2);
  const h = sp * sp + Math.cos(p1) * Math.cos(p2) * sl * sl;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pointDistanceKm(a: Point, b: Point): number {
  return distanceKm(a[0], a[1], b[0], b[1]);
}

export function interpolate(a: Point, b: Point, t: number): Point {
  const p1 = a[1] * RAD;
  const p2 = b[1] * RAD;
  const l1 = a[0] * RAD;
  const l2 = b[0] * RAD;
  const ax = Math.cos(p1) * Math.cos(l1);
  const ay = Math.cos(p1) * Math.sin(l1);
  const az = Math.sin(p1);
  const bx = Math.cos(p2) * Math.cos(l2);
  const by = Math.cos(p2) * Math.sin(l2);
  const bz = Math.sin(p2);
  const cx = ay * bz - az * by;
  const cy = az * bx - ax * bz;
  const cz = ax * by - ay * bx;
  const omega = Math.atan2(Math.sqrt(cx * cx + cy * cy + cz * cz), ax * bx + ay * by + az * bz);
  if (omega < 1e-9) return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const so = Math.sin(omega);
  const wa = Math.sin((1 - t) * omega) / so;
  const wb = Math.sin(t * omega) / so;
  const x = wa * ax + wb * bx;
  const y = wa * ay + wb * by;
  const z = wa * az + wb * bz;
  return [Math.atan2(y, x) * DEG, Math.atan2(z, Math.sqrt(x * x + y * y)) * DEG];
}

export function bezier(a: Point, control: Point, b: Point, t: number): Point {
  const reference = control[0];
  const al = reference + normalizeLng(a[0] - reference);
  const bl = reference + normalizeLng(b[0] - reference);
  const u = 1 - t;
  const lng = u * u * al + 2 * u * t * reference + t * t * bl;
  const lat = u * u * a[1] + 2 * u * t * control[1] + t * t * b[1];
  return [normalizeLng(lng), lat];
}
