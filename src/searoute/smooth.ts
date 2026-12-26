import { bezier, interpolate, normalizeLng, type Point, pointDistanceKm } from './geo.ts';

export type LineCost = (a: Point, b: Point, limit: number) => number;

const SLACK = 1e-6;

export function pullString(chain: Point[], linkCost: number[], cost: LineCost): Point[] {
  const last = chain.length - 1;
  if (last < 2) return chain.slice();
  const prefix = new Float64Array(chain.length);
  for (let i = 0; i < last; i++) prefix[i + 1] = prefix[i] + linkCost[i];
  const visible = (i: number, j: number): boolean =>
    j === i + 1 || cost(chain[i], chain[j], prefix[j] - prefix[i] + SLACK) < Infinity;
  const picked = [0];
  let anchor = 0;
  while (anchor < last) {
    let best = anchor + 1;
    let stride = 1;
    let fail = last + 1;
    while (best < last) {
      const probe = Math.min(last, best + stride);
      if (visible(anchor, probe)) {
        best = probe;
        stride *= 2;
      } else {
        fail = probe;
        break;
      }
    }
    while (fail - best > 1 && best < last) {
      const mid = (best + fail) >> 1;
      if (visible(anchor, mid)) best = mid;
      else fail = mid;
    }
    picked.push(best);
    anchor = best;
  }
  let vertices = picked.map((index) => chain[index]);
  let costs: number[] = [];
  for (let i = 0; i + 1 < picked.length; i++) {
    const a = picked[i];
    const b = picked[i + 1];
    const direct = b === a + 1 ? linkCost[a] : cost(chain[a], chain[b], Infinity);
    costs.push(direct < Infinity ? direct : prefix[b] - prefix[a]);
  }
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    const nextVertices: Point[] = [vertices[0]];
    const nextCosts: number[] = [];
    let carry = -1;
    for (let i = 1; i < vertices.length; i++) {
      const incoming = carry >= 0 ? carry : costs[i - 1];
      carry = -1;
      if (i < vertices.length - 1) {
        const from = nextVertices[nextVertices.length - 1];
        const merged = cost(from, vertices[i + 1], incoming + costs[i] + SLACK);
        if (merged < Infinity) {
          carry = merged;
          changed = true;
          continue;
        }
      }
      nextVertices.push(vertices[i]);
      nextCosts.push(incoming);
    }
    vertices = nextVertices;
    costs = nextCosts;
    if (!changed) break;
  }
  return vertices;
}

interface Corner {
  reach: number;
  shift: number;
  outX: number;
  outY: number;
}

interface Turn {
  angle: number;
  outX: number;
  outY: number;
}

const KM_PER_DEG = 111.195;
const MIN_TURN = 0.035;
const MILD = 1.15;
const SHIFT_STEPS = [1, 0.5, 0.25];
const REACH_STEPS = [1, 0.5, 0.25, 0.1];

function localDirection(origin: Point, toward: Point, distance: number): [number, number] {
  const target = distance > 40 ? interpolate(origin, toward, 40 / distance) : toward;
  const dx = normalizeLng(target[0] - origin[0]) * Math.cos((origin[1] * Math.PI) / 180);
  const dy = target[1] - origin[1];
  const length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
}

function turnAt(previous: Point, at: Point, next: Point): Turn | null {
  const before = pointDistanceKm(previous, at);
  const after = pointDistanceKm(at, next);
  if (before < 0.2 || after < 0.2) return null;
  const a = localDirection(at, previous, before);
  const b = localDirection(at, next, after);
  const angle = Math.PI - Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1])));
  const sumX = a[0] + b[0];
  const sumY = a[1] + b[1];
  const sum = Math.hypot(sumX, sumY);
  if (angle < MIN_TURN || sum < 1e-6) return null;
  return { angle, outX: -sumX / sum, outY: -sumY / sum };
}

function pointAlong(from: Point, to: Point, km: number): Point {
  const distance = pointDistanceKm(from, to);
  if (distance <= km || distance === 0) return to;
  return interpolate(from, to, km / distance);
}

function insertPins(vertices: Point[], pinKm: number): Point[] {
  const count = vertices.length;
  const turning: boolean[] = [false];
  for (let i = 1; i < count - 1; i++) turning.push(turnAt(vertices[i - 1], vertices[i], vertices[i + 1]) !== null);
  turning.push(false);
  const out: Point[] = [vertices[0]];
  for (let i = 0; i + 1 < count; i++) {
    const a = vertices[i];
    const b = vertices[i + 1];
    const length = pointDistanceKm(a, b);
    if (turning[i] && turning[i + 1]) {
      if (length > 3 * pinKm) out.push(interpolate(a, b, pinKm / length), interpolate(a, b, 1 - pinKm / length));
      else if (length > 16) out.push(interpolate(a, b, 0.5));
    } else if (turning[i] && length > 1.5 * pinKm) {
      out.push(interpolate(a, b, pinKm / length));
    } else if (turning[i + 1] && length > 1.5 * pinKm) {
      out.push(interpolate(a, b, 1 - pinKm / length));
    }
    out.push(b);
  }
  return out;
}

export function roundCorners(route: Point[], cost: LineCost, reachKm: number, shiftKm: number): Point[] {
  if (route.length < 3) return route.slice();
  const vertices = insertPins(route, reachKm * 2.2);
  const count = vertices.length;
  const ratios: number[] = [];
  const lengths: number[] = [];
  for (let i = 0; i + 1 < count; i++) {
    const length = pointDistanceKm(vertices[i], vertices[i + 1]);
    const value = cost(vertices[i], vertices[i + 1], Infinity);
    lengths.push(length);
    ratios.push(value < Infinity && length > 0 ? value / length : 1);
  }
  const corners: (Corner | null)[] = [null];
  for (let i = 1; i < count - 1; i++) {
    const turn = turnAt(vertices[i - 1], vertices[i], vertices[i + 1]);
    if (!turn) {
      corners.push(null);
      continue;
    }
    const half = Math.sin(turn.angle / 2);
    let reach = Math.min(reachKm, lengths[i - 1] * 0.45, lengths[i] * 0.45);
    let shift = (reach * half) / 2;
    if (shift > shiftKm) {
      shift = shiftKm;
      reach = (2 * shift) / half;
    }
    corners.push({ reach, shift, outX: turn.outX, outY: turn.outY });
  }
  corners.push(null);
  const moved: Point[] = vertices.slice();
  const shifted = (index: number, km: number): Point => {
    const corner = corners[index] as Corner;
    const origin = vertices[index];
    const cos = Math.max(0.05, Math.cos((origin[1] * Math.PI) / 180));
    return [
      normalizeLng(origin[0] + (km * corner.outX) / (KM_PER_DEG * cos)),
      Math.max(-89.9, Math.min(89.9, origin[1] + (km * corner.outY) / KM_PER_DEG)),
    ];
  };
  const mild = (points: Point[], allowed: number): boolean => {
    let total = 0;
    let length = 0;
    for (let k = 0; k + 1 < points.length; k++) {
      const value = cost(points[k], points[k + 1], Infinity);
      if (value === Infinity) return false;
      total += value;
      length += pointDistanceKm(points[k], points[k + 1]);
    }
    return total <= allowed * length + SLACK;
  };
  const legAllowed = (index: number): number => Math.max(MILD, ratios[index] * 1.05);
  for (let i = 1; i < count - 1; i++) {
    const corner = corners[i];
    if (!corner) continue;
    for (const step of SHIFT_STEPS) {
      const candidate = shifted(i, corner.shift * step);
      if (!mild([moved[i - 1], candidate], legAllowed(i - 1))) continue;
      if (!mild([candidate, vertices[i + 1]], legAllowed(i))) continue;
      moved[i] = candidate;
      break;
    }
  }
  const out: Point[] = [vertices[0]];
  for (let i = 1; i < count - 1; i++) {
    const turn = turnAt(moved[i - 1], moved[i], moved[i + 1]);
    let placed = false;
    if (turn) {
      const corner = corners[i];
      const allowed = Math.max(legAllowed(i - 1), legAllowed(i));
      const limit = Math.min(pointDistanceKm(moved[i], moved[i - 1]), pointDistanceKm(moved[i], moved[i + 1])) * 0.45;
      const wanted = corner ? corner.reach : reachKm;
      const pieces = Math.max(4, Math.min(16, Math.ceil(turn.angle / 0.12)));
      for (const step of REACH_STEPS) {
        const km = Math.min(wanted * step, limit);
        if (km < 0.2) break;
        const a = pointAlong(moved[i], moved[i - 1], km);
        const b = pointAlong(moved[i], moved[i + 1], km);
        const curve: Point[] = [a];
        for (let k = 1; k < pieces; k++) curve.push(bezier(a, moved[i], b, k / pieces));
        curve.push(b);
        if (!mild(curve, allowed)) continue;
        for (const point of curve) out.push(point);
        placed = true;
        break;
      }
    }
    if (!placed) out.push(moved[i]);
  }
  out.push(vertices[count - 1]);
  return out;
}

export function densify(vertices: Point[], startLng: number, spacingKm: number, cap: number): Float64Array {
  const lengths: number[] = [];
  for (let i = 0; i + 1 < vertices.length; i++) lengths.push(pointDistanceKm(vertices[i], vertices[i + 1]));
  let spacing = spacingKm;
  let total = 0;
  for (;;) {
    total = 1;
    for (const length of lengths) total += Math.max(1, Math.ceil(length / spacing));
    if (total <= cap || spacing > 1e6) break;
    spacing *= 1.5;
  }
  let source = vertices;
  let sourceLengths = lengths;
  if (total > cap) {
    const stride = Math.ceil((vertices.length - 1) / (cap - 1));
    source = [];
    for (let i = 0; i < vertices.length - 1; i += stride) source.push(vertices[i]);
    source.push(vertices[vertices.length - 1]);
    sourceLengths = [];
    for (let i = 0; i + 1 < source.length; i++) sourceLengths.push(pointDistanceKm(source[i], source[i + 1]));
    total = source.length;
    spacing = Infinity;
  }
  const out = new Float64Array(total * 2);
  let cursor = 0;
  let previous = startLng;
  const emit = (point: Point): void => {
    const lng = previous + normalizeLng(point[0] - previous);
    out[cursor++] = lng;
    out[cursor++] = point[1];
    previous = lng;
  };
  emit(source[0]);
  for (let i = 0; i + 1 < source.length; i++) {
    const pieces = spacing === Infinity ? 1 : Math.max(1, Math.ceil(sourceLengths[i] / spacing));
    for (let k = 1; k < pieces; k++) emit(interpolate(source[i], source[i + 1], k / pieces));
    emit(source[i + 1]);
  }
  return out.subarray(0, cursor);
}
