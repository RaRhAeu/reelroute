import { readFileSync } from 'node:fs';
import { feature } from 'topojson-client';

const EARTH_KM = 6371.0088;
const RAD = Math.PI / 180;
const BAND = 0.1;

export function distanceKm(a, b) {
  const p1 = a[1] * RAD;
  const p2 = b[1] * RAD;
  const sp = Math.sin((p2 - p1) / 2);
  const sl = Math.sin(((b[0] - a[0]) * RAD) / 2);
  const h = sp * sp + Math.cos(p1) * Math.cos(p2) * sl * sl;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function toVector(point) {
  const lat = point[1] * RAD;
  const lng = point[0] * RAD;
  return [Math.cos(lat) * Math.cos(lng), Math.cos(lat) * Math.sin(lng), Math.sin(lat)];
}

export function interpolate(a, b, t) {
  const va = toVector(a);
  const vb = toVector(b);
  const dot = Math.min(1, Math.max(-1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  if (omega < 1e-9) return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const wa = Math.sin((1 - t) * omega) / Math.sin(omega);
  const wb = Math.sin(t * omega) / Math.sin(omega);
  const x = wa * va[0] + wb * vb[0];
  const y = wa * va[1] + wb * vb[1];
  const z = wa * va[2] + wb * vb[2];
  return [Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD];
}

export function createLandIndex() {
  const url = new URL('../node_modules/world-atlas/land-10m.json', import.meta.url);
  const topology = JSON.parse(readFileSync(url, 'utf8'));
  const collection = feature(topology, topology.objects.land);
  const features = collection.type === 'FeatureCollection' ? collection.features : [collection];
  const bands = Array.from({ length: Math.ceil(180 / BAND) }, () => []);
  let polarRings = 0;
  let ringCount = 0;
  const addRing = (ring) => {
    ringCount++;
    const xs = new Float64Array(ring.length);
    const ys = new Float64Array(ring.length);
    xs[0] = ring[0][0];
    ys[0] = ring[0][1];
    for (let i = 1; i < ring.length; i++) {
      const delta = ring[i][0] - xs[i - 1];
      xs[i] = xs[i - 1] + delta - 360 * Math.round(delta / 360);
      ys[i] = ring[i][1];
    }
    if (Math.abs(xs[ring.length - 1] - xs[0]) > 1) {
      polarRings++;
      return;
    }
    let west = Infinity;
    let east = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      west = Math.min(west, xs[i]);
      east = Math.max(east, xs[i]);
    }
    const shift = 360 * Math.round((west + east) / 720);
    if (shift !== 0) for (let i = 0; i < ring.length; i++) xs[i] -= shift;
    for (let i = 1; i < ring.length; i++) {
      const y0 = ys[i - 1];
      const y1 = ys[i];
      if (y0 === y1) continue;
      const edge = [xs[i - 1], y0, xs[i], y1];
      const first = Math.max(0, Math.floor((Math.min(y0, y1) + 90) / BAND));
      const last = Math.min(bands.length - 1, Math.floor((Math.max(y0, y1) + 90) / BAND));
      for (let band = first; band <= last; band++) bands[band].push(edge);
    }
  };
  for (const item of features) {
    const geometry = item.geometry;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const polygon of polygons) for (const ring of polygon) addRing(ring);
  }
  const insideAt = (lng, lat, edges) => {
    let crossings = 0;
    for (const edge of edges) {
      const y0 = edge[1];
      const y1 = edge[3];
      if (y0 <= lat === y1 <= lat) continue;
      const x = edge[0] + ((lat - y0) / (y1 - y0)) * (edge[2] - edge[0]);
      if (x < lng) crossings++;
    }
    return crossings % 2 === 1;
  };
  const isLand = (lng, lat) => {
    const wrapped = ((((lng + 180) % 360) + 360) % 360) - 180;
    const band = Math.min(bands.length - 1, Math.max(0, Math.floor((lat + 90) / BAND)));
    const edges = bands[band];
    return insideAt(wrapped, lat, edges) || insideAt(wrapped + 360, lat, edges) || insideAt(wrapped - 360, lat, edges);
  };
  return { isLand, ringCount, polarRings };
}

const CANAL_KM = 1.5;
const CANALS = [
  [
    [32.33, 31.42],
    [32.305, 31.265],
    [32.31, 31.1],
    [32.315, 30.85],
    [32.3, 30.75],
    [32.29, 30.58],
    [32.35, 30.42],
    [32.4, 30.33],
    [32.5, 30.22],
    [32.56, 30.08],
    [32.56, 29.93],
    [32.55, 29.72],
  ],
  [
    [-79.92, 9.47],
    [-79.92, 9.33],
    [-79.92, 9.27],
    [-79.88, 9.2],
    [-79.8, 9.13],
    [-79.7, 9.12],
    [-79.65, 9.06],
    [-79.61, 9.02],
    [-79.59, 8.99],
    [-79.57, 8.95],
    [-79.53, 8.88],
    [-79.5, 8.78],
  ],
];

export function canalDistanceKm(point) {
  let best = Infinity;
  const scale = Math.cos(point[1] * RAD);
  const kmPerDeg = RAD * EARTH_KM;
  for (const canal of CANALS) {
    for (let i = 0; i + 1 < canal.length; i++) {
      const ax = (canal[i][0] - point[0]) * scale;
      const ay = canal[i][1] - point[1];
      const bx = (canal[i + 1][0] - point[0]) * scale;
      const by = canal[i + 1][1] - point[1];
      const dx = bx - ax;
      const dy = by - ay;
      const span = dx * dx + dy * dy;
      const t = span === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / span));
      const distance = Math.hypot(ax + dx * t, ay + dy * t) * kmPerDeg;
      if (distance < best) best = distance;
    }
  }
  return best;
}

export function inspectRoute(land, points, from, to, stepKm) {
  let length = 0;
  let maxSpacing = 0;
  let maxLngJump = 0;
  let landSamples = 0;
  let canalSamples = 0;
  let samples = 0;
  let worstLandKm = 0;
  const offenders = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segment = distanceKm(a, b);
    length += segment;
    maxSpacing = Math.max(maxSpacing, segment);
    maxLngJump = Math.max(maxLngJump, Math.abs(b[0] - a[0]));
    const pieces = Math.max(1, Math.ceil(segment / stepKm));
    for (let k = i === 1 ? 0 : 1; k <= pieces; k++) {
      const sample = interpolate(a, b, k / pieces);
      samples++;
      if (!land.isLand(sample[0], sample[1])) continue;
      if (canalDistanceKm(sample) <= CANAL_KM) {
        canalSamples++;
        continue;
      }
      landSamples++;
      const portDistance = Math.min(distanceKm(sample, from), distanceKm(sample, to));
      if (portDistance > worstLandKm) worstLandKm = portDistance;
      if (offenders.length < 5) offenders.push([Number(sample[0].toFixed(4)), Number(sample[1].toFixed(4)), Number(portDistance.toFixed(2))]);
    }
  }
  return { length, maxSpacing, maxLngJump, landSamples, canalSamples, samples, worstLandKm, offenders };
}
