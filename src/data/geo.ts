import type { LngLat } from '../types';

const EARTH_RADIUS_KM = 6371.0088;
const DEG = Math.PI / 180;
const GREAT_CIRCLE_MIN_POINTS = 64;
const GREAT_CIRCLE_MAX_POINTS = 2000;
const GREAT_CIRCLE_SEGMENT_KM = 20;
const FLIGHT_BOW_RATIO = 0.18;
const FLIGHT_BOW_MAX_KM = 700;
const FLIGHT_ARC_STRETCH = 1.16;
const FLIGHT_MAX_LATITUDE = 80;

export function haversineKm(a: LngLat, b: LngLat): number {
  const lat1 = a[1] * DEG;
  const lat2 = b[1] * DEG;
  const dLat = lat2 - lat1;
  const dLng = (b[0] - a[0]) * DEG;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLengthKm(coords: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    total += haversineKm(coords[i - 1], coords[i]);
  }
  return total;
}

export function wrapLongitude(lng: number): number {
  if (lng >= -180 && lng <= 180) {
    return lng;
  }
  const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lng > 0 ? 180 : wrapped;
}

export function unwrapLongitudes(coords: LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  let previous = 0;
  for (let i = 0; i < coords.length; i += 1) {
    let lng = coords[i][0];
    if (i > 0) {
      lng += Math.round((previous - lng) / 360) * 360;
    }
    previous = lng;
    out.push([lng, coords[i][1]]);
  }
  return out;
}

export function pinEndpoints(coords: LngLat[], from: LngLat, to: LngLat): LngLat[] {
  const out = unwrapLongitudes(coords);
  if (out.length === 0) {
    return out;
  }
  const shift = Math.round((from[0] - out[0][0]) / 360) * 360;
  if (shift !== 0) {
    for (const point of out) {
      point[0] += shift;
    }
  }
  out[0] = [from[0], from[1]];
  const last = out.length - 1;
  if (last > 0) {
    const reference = out[last - 1][0];
    out[last] = [to[0] + Math.round((reference - to[0]) / 360) * 360, to[1]];
  }
  return out;
}

type Vector = [number, number, number];

function toVector(point: LngLat): Vector {
  const lat = point[1] * DEG;
  const lng = point[0] * DEG;
  return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
}

function toLngLat(vector: Vector): LngLat {
  return [Math.atan2(vector[1], vector[0]) / DEG, Math.atan2(vector[2], Math.hypot(vector[0], vector[1])) / DEG];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function dot(a: Vector, b: Vector): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function slerp(a: Vector, b: Vector, omega: number, sinOmega: number, t: number): Vector {
  const k1 = Math.sin((1 - t) * omega) / sinOmega;
  const k2 = Math.sin(t * omega) / sinOmega;
  return [k1 * a[0] + k2 * b[0], k1 * a[1] + k2 * b[1], k1 * a[2] + k2 * b[2]];
}

function segmentCount(lengthKm: number, limit: number): number {
  return Math.min(limit, Math.max(GREAT_CIRCLE_MIN_POINTS - 1, Math.ceil(lengthKm / GREAT_CIRCLE_SEGMENT_KM)));
}

export function interpolateGreatCircle(from: LngLat, to: LngLat, t: number): LngLat {
  const omega = haversineKm(from, to) / EARTH_RADIUS_KM;
  const sinOmega = Math.sin(omega);
  if (sinOmega < 1e-9) {
    const deltaLng = to[0] - from[0] - Math.round((to[0] - from[0]) / 360) * 360;
    return [from[0] + deltaLng * t, from[1] + (to[1] - from[1]) * t];
  }
  return toLngLat(slerp(toVector(from), toVector(to), omega, sinOmega, t));
}

export function greatCircle(from: LngLat, to: LngLat): LngLat[] {
  const segments = segmentCount(haversineKm(from, to), GREAT_CIRCLE_MAX_POINTS - 1);
  const points: LngLat[] = [];
  for (let i = 0; i <= segments; i += 1) {
    points.push(interpolateGreatCircle(from, to, i / segments));
  }
  return pinEndpoints(points, from, to);
}

export function flightBowKm(distanceKm: number): number {
  return Math.min(distanceKm * FLIGHT_BOW_RATIO, FLIGHT_BOW_MAX_KM);
}

export function flightArc(from: LngLat, to: LngLat): LngLat[] {
  const distance = haversineKm(from, to);
  const omega = distance / EARTH_RADIUS_KM;
  const sinOmega = Math.sin(omega);
  if (sinOmega < 1e-6) {
    return greatCircle(from, to);
  }
  const a = toVector(from);
  const b = toVector(to);
  const axis = cross(a, b);
  const axisLength = Math.hypot(axis[0], axis[1], axis[2]);
  const normal: Vector = [axis[0] / axisLength, axis[1] / axisLength, axis[2] / axisLength];
  const segments = 2 * Math.ceil(segmentCount(distance * FLIGHT_ARC_STRETCH, GREAT_CIRCLE_MAX_POINTS - 2) / 2);
  const base: Vector[] = [];
  let baseMaxLatitude = 0;
  for (let i = 0; i <= segments; i += 1) {
    const point = slerp(a, b, omega, sinOmega, i / segments);
    base.push(point);
    baseMaxLatitude = Math.max(baseMaxLatitude, Math.abs(Math.asin(Math.min(1, Math.max(-1, point[2]))) / DEG));
  }
  const middle = base[segments / 2];
  const travel = cross(normal, middle);
  const middleLng = Math.atan2(middle[1], middle[0]);
  const middleLat = Math.asin(Math.min(1, Math.max(-1, middle[2])));
  const east: Vector = [-Math.sin(middleLng), Math.cos(middleLng), 0];
  const north: Vector = [-Math.sin(middleLat) * Math.cos(middleLng), -Math.sin(middleLat) * Math.sin(middleLng), Math.cos(middleLat)];
  const eastward = dot(travel, east);
  const northward = dot(travel, north);
  const side = Math.abs(eastward) >= Math.abs(northward) && eastward < 0 ? -1 : 1;
  const latitudeLimit = Math.max(FLIGHT_MAX_LATITUDE, baseMaxLatitude);
  let bow = flightBowKm(distance);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const points: LngLat[] = [];
    let maxLatitude = 0;
    for (let i = 0; i <= segments; i += 1) {
      const offset = (bow * Math.sin((Math.PI * i) / segments)) / EARTH_RADIUS_KM;
      const cosOffset = Math.cos(offset);
      const sinOffset = Math.sin(offset) * side;
      const point = toLngLat([
        base[i][0] * cosOffset + normal[0] * sinOffset,
        base[i][1] * cosOffset + normal[1] * sinOffset,
        base[i][2] * cosOffset + normal[2] * sinOffset,
      ]);
      maxLatitude = Math.max(maxLatitude, Math.abs(point[1]));
      points.push(point);
    }
    if (maxLatitude <= latitudeLimit + 1e-9) {
      return pinEndpoints(points, from, to);
    }
    bow /= 2;
  }
  return greatCircle(from, to);
}

function thinByDistance(coords: LngLat[], limit: number): LngLat[] {
  if (coords.length <= limit) {
    return coords;
  }
  const minStep = pathLengthKm(coords) / limit;
  const out: LngLat[] = [coords[0]];
  let anchor = coords[0];
  for (let i = 1; i < coords.length - 1; i += 1) {
    if (haversineKm(anchor, coords[i]) >= minStep) {
      anchor = coords[i];
      out.push(anchor);
    }
  }
  out.push(coords[coords.length - 1]);
  return out;
}

export function simplifyPath(input: LngLat[], maxPoints: number): LngLat[] {
  if (input.length <= maxPoints) {
    return input.slice();
  }
  const coords = thinByDistance(input, Math.max(maxPoints * 8, 24000));
  const count = coords.length;
  if (count <= maxPoints) {
    return coords.slice();
  }
  let latSum = 0;
  for (const point of coords) {
    latSum += point[1];
  }
  const scale = Math.max(0.05, Math.cos((latSum / count) * DEG));
  const weight = new Float64Array(count);
  weight[0] = Number.POSITIVE_INFINITY;
  weight[count - 1] = Number.POSITIVE_INFINITY;
  const stack: Array<[number, number, number]> = [[0, count - 1, Number.POSITIVE_INFINITY]];
  while (stack.length > 0) {
    const [start, end, cap] = stack.pop() as [number, number, number];
    if (end - start < 2) {
      continue;
    }
    const sx = coords[start][0] * scale;
    const sy = coords[start][1];
    const ex = coords[end][0] * scale;
    const ey = coords[end][1];
    const dx = ex - sx;
    const dy = ey - sy;
    const lengthSq = dx * dx + dy * dy;
    let farthest = -1;
    let farthestIndex = start + 1;
    for (let i = start + 1; i < end; i += 1) {
      const px = coords[i][0] * scale - sx;
      const py = coords[i][1] - sy;
      let distanceSq: number;
      if (lengthSq === 0) {
        distanceSq = px * px + py * py;
      } else {
        const u = Math.min(1, Math.max(0, (px * dx + py * dy) / lengthSq));
        const qx = px - u * dx;
        const qy = py - u * dy;
        distanceSq = qx * qx + qy * qy;
      }
      if (distanceSq > farthest) {
        farthest = distanceSq;
        farthestIndex = i;
      }
    }
    if (farthest <= 1e-16) {
      continue;
    }
    const value = Math.min(cap, farthest);
    weight[farthestIndex] = value;
    stack.push([start, farthestIndex, value], [farthestIndex, end, value]);
  }
  const sorted = Float64Array.from(weight).sort();
  const threshold = sorted[count - maxPoints];
  const keep = new Uint8Array(count);
  const ties: number[] = [];
  let kept = 0;
  for (let i = 0; i < count; i += 1) {
    if (weight[i] > threshold) {
      keep[i] = 1;
      kept += 1;
    } else if (weight[i] === threshold) {
      ties.push(i);
    }
  }
  const budget = Math.min(ties.length, maxPoints - kept);
  for (let i = 0; i < budget; i += 1) {
    keep[ties[Math.floor((i * ties.length) / budget)]] = 1;
  }
  const out: LngLat[] = [];
  for (let i = 0; i < count; i += 1) {
    if (keep[i] === 1) {
      out.push(coords[i]);
    }
  }
  return out;
}
