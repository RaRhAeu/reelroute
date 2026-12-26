import { distanceKm, normalizeLng, type Point, pointDistanceKm } from './geo.ts';
import { DRAINED, Flood, Guide, REACHED } from './guide.ts';
import { LineTracer } from './line.ts';
import { COARSE_PER_DEG, CW, FH, FINE_KM, FINE_PER_DEG, FW, type LandTopology, SeaMask } from './mask.ts';
import { EXHAUSTED, FOUND, PagePool, Search } from './search.ts';
import type { RouteStats } from './protocol.ts';
import { densify, type LineCost, pullString, roundCorners } from './smooth.ts';

export const MAX_SNAP_KM = 150;
export const SPACING_KM = 20;
export const POINT_CAP = 3000;

const CHUNK = 4096;
const GUIDE_CHUNK = 32768;
const EXPANSION_LIMIT = 20000000;
const SLICE_MS = 12;
const POCKET_LIMIT = 60000;
const PROBE_LIMIT = 600000;
const MAX_ATTEMPTS = 24;
const MAX_REPAIRS = 8;
const ROUND_REACH_KM = 30;
const ROUND_SHIFT_KM = 8;

export interface RouteControl {
  pause(): Promise<void>;
  aborted(): boolean;
}

export interface RouteOutput {
  points: Float64Array;
  stats: RouteStats;
}

export class RouteError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SeaRouteError';
    this.code = code;
  }
}

interface Snap {
  node: number;
  point: Point;
  distance: number;
}

interface SearchOutcome {
  nodes: number[] | null;
  exhaustedSide: number;
  exhaustedCount: number;
}

export class SeaRouter {
  readonly mask: SeaMask;
  private readonly tracer: LineTracer;
  private readonly forward: Search;
  private readonly backward: Search;
  private readonly guide: Guide;
  private readonly flood: Flood;

  constructor(topology: LandTopology) {
    this.mask = new SeaMask(topology);
    this.tracer = new LineTracer(this.mask);
    const pool = new PagePool();
    this.forward = new Search(this.mask, pool);
    this.backward = new Search(this.mask, pool);
    this.guide = new Guide(this.mask);
    this.flood = new Flood(this.mask);
  }

  async route(from: Point, to: Point, control: RouteControl): Promise<RouteOutput> {
    const started = performance.now();
    for (const value of [from[0], from[1], to[0], to[1]]) {
      if (!Number.isFinite(value)) throw new RouteError('invalid', 'Sea route endpoints must be finite coordinates');
    }
    if (Math.abs(from[1]) > 90 || Math.abs(to[1]) > 90) {
      throw new RouteError('invalid', 'Sea route latitudes must be within -90 and 90 degrees');
    }
    const a: Point = [normalizeLng(from[0]), from[1]];
    const b: Point = [normalizeLng(to[0]), to[1]];
    const greatCircleKm = pointDistanceKm(a, b);
    const stats: RouteStats = {
      direct: false,
      expanded: 0,
      guideExpanded: 0,
      gridNodes: 0,
      vertices: 2,
      points: 2,
      lengthKm: greatCircleKm,
      greatCircleKm,
      hopFromKm: 0,
      hopToKm: 0,
      toleranceFromKm: 0,
      toleranceToKm: 0,
      attempts: 0,
      searchMs: 0,
      smoothMs: 0,
      totalMs: 0,
    };
    const finish = (vertices: Point[]): RouteOutput => {
      const points = densify(vertices, from[0], SPACING_KM, POINT_CAP);
      let length = 0;
      for (let i = 2; i < points.length; i += 2) {
        length += distanceKm(points[i - 2], points[i - 1], points[i], points[i + 1]);
      }
      stats.vertices = vertices.length;
      stats.points = points.length / 2;
      stats.lengthKm = length;
      stats.totalMs = performance.now() - started;
      return { points, stats };
    };
    if (greatCircleKm < 0.05) return finish([a, b]);

    const deadFrom = new Set<number>();
    const deadTo = new Set<number>();
    let repairs = 0;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      stats.attempts = attempt + 1;
      const snapFrom = this.snap(a, deadFrom);
      if (!snapFrom) throw new RouteError('no-sea', `No sea within ${MAX_SNAP_KM} km of the departure point`);
      const snapTo = this.snap(b, deadTo);
      if (!snapTo) throw new RouteError('no-sea', `No sea within ${MAX_SNAP_KM} km of the arrival point`);
      const toleranceFrom = snapFrom.distance * 1.1 + 0.5;
      const toleranceTo = snapTo.distance * 1.1 + 0.5;
      stats.hopFromKm = snapFrom.distance;
      stats.hopToKm = snapTo.distance;
      stats.toleranceFromKm = toleranceFrom;
      stats.toleranceToKm = toleranceTo;
      const tracer = this.tracer;
      const cost: LineCost = (p, q, limit) => {
        const skipStart = Math.max(0, toleranceFrom - pointDistanceKm(a, p), toleranceTo - pointDistanceKm(b, p));
        const skipEnd = Math.max(0, toleranceTo - pointDistanceKm(b, q), toleranceFrom - pointDistanceKm(a, q));
        return tracer.trace(p[0], p[1], q[0], q[1], skipStart, skipEnd, limit);
      };
      if (cost(a, b, Infinity) < Infinity) {
        stats.direct = true;
        return finish([a, b]);
      }
      let nodes: number[];
      if (snapFrom.node === snapTo.node) {
        nodes = [snapFrom.node];
      } else {
        const searchStarted = performance.now();
        const outcome = await this.search(snapFrom.node, snapTo.node, control);
        stats.searchMs += performance.now() - searchStarted;
        stats.expanded += this.forward.expanded + this.backward.expanded;
        stats.guideExpanded += this.guide.expanded;
        if (!outcome.nodes) {
          const side = outcome.exhaustedSide === 0 ? this.forward : this.backward;
          if (outcome.exhaustedSide < 2 && outcome.exhaustedCount < POCKET_LIMIT) {
            side.visited(outcome.exhaustedSide === 0 ? deadFrom : deadTo);
            this.forward.release();
            this.backward.release();
            continue;
          }
          this.forward.release();
          this.backward.release();
          throw new RouteError('no-route', 'No water route connects the two points');
        }
        nodes = outcome.nodes;
        this.forward.release();
        this.backward.release();
      }
      stats.gridNodes = nodes.length;
      const smoothStarted = performance.now();
      const mask = this.mask;
      const chain: Point[] = [a];
      const chainNode: number[] = [-1];
      const append = (point: Point, node: number): void => {
        const tail = chain[chain.length - 1];
        if (Math.abs(tail[0] - point[0]) < 1e-9 && Math.abs(tail[1] - point[1]) < 1e-9) {
          if (node >= 0) chainNode[chainNode.length - 1] = node;
          return;
        }
        chain.push(point);
        chainNode.push(node);
      };
      append(snapFrom.point, -1);
      for (const node of nodes) append([mask.nodeLng(node), mask.nodeLat(node)], node);
      append(snapTo.point, -1);
      append(b, -1);
      const linkCost: number[] = [];
      let blocked = -1;
      for (let i = 0; i + 1 < chain.length; i++) {
        const value = cost(chain[i], chain[i + 1], Infinity);
        if (value === Infinity) {
          if (blocked < 0) blocked = i;
          linkCost.push(pointDistanceKm(chain[i], chain[i + 1]) * 4);
        } else {
          linkCost.push(value);
        }
      }
      if (blocked >= 0 && repairs < MAX_REPAIRS) {
        const first = chainNode[blocked];
        const second = chainNode[blocked + 1];
        const pick =
          second >= 0 && second !== snapTo.node && !mask.isCoarseNode(second)
            ? second
            : first >= 0 && first !== snapFrom.node && !mask.isCoarseNode(first)
              ? first
              : -1;
        if (pick >= 0 && mask.blockNode(pick)) {
          repairs++;
          stats.smoothMs += performance.now() - smoothStarted;
          continue;
        }
      }
      const pulled = pullString(chain, linkCost, cost);
      const rounded = roundCorners(pulled, cost, ROUND_REACH_KM, ROUND_SHIFT_KM);
      stats.smoothMs += performance.now() - smoothStarted;
      return finish(rounded);
    }
    throw new RouteError('no-route', 'No water route connects the two points');
  }

  private cellOf(node: number): number {
    const mask = this.mask;
    const cx = Math.min(CW - 1, Math.floor((mask.nodeLng(node) + 180) * COARSE_PER_DEG));
    const cy = Math.floor((90 - mask.nodeLat(node)) * COARSE_PER_DEG);
    return cy * CW + cx;
  }

  private async search(start: number, goal: number, control: RouteControl): Promise<SearchOutcome> {
    const mask = this.mask;
    const forward = this.forward;
    const backward = this.backward;
    const guide = this.guide;
    let sliceStarted = performance.now();
    const breathe = async (): Promise<void> => {
      if (performance.now() - sliceStarted < SLICE_MS) return;
      await control.pause();
      if (control.aborted()) {
        forward.release();
        backward.release();
        throw new RouteError('aborted', 'Sea route search was aborted');
      }
      sliceStarted = performance.now();
    };
    const flood = this.flood;
    guide.reset(this.cellOf(goal), this.cellOf(start), mask.nodeLng(start), mask.nodeLat(start));
    flood.reset(this.cellOf(start), this.cellOf(goal));
    let flooding = true;
    while (!guide.ready()) {
      if (guide.drained()) return { nodes: null, exhaustedSide: 2, exhaustedCount: guide.expanded };
      guide.advance(GUIDE_CHUNK);
      if (flooding) {
        const status = flood.advance(GUIDE_CHUNK);
        if (status === DRAINED) return { nodes: null, exhaustedSide: 2, exhaustedCount: guide.expanded };
        if (status === REACHED) flooding = false;
      }
      await breathe();
    }
    forward.reset(start, goal, guide);
    backward.reset(goal, start, null);
    let probing = true;
    for (;;) {
      const status = forward.run(CHUNK);
      if (status === FOUND) return { nodes: forward.path(), exhaustedSide: -1, exhaustedCount: 0 };
      if (status === EXHAUSTED) return { nodes: null, exhaustedSide: 0, exhaustedCount: forward.expanded };
      if (probing) {
        const reverse = backward.run(CHUNK);
        if (reverse === FOUND) return { nodes: backward.path().reverse(), exhaustedSide: -1, exhaustedCount: 0 };
        if (reverse === EXHAUSTED) return { nodes: null, exhaustedSide: 1, exhaustedCount: backward.expanded };
        if (backward.expanded >= PROBE_LIMIT) probing = false;
      }
      if (forward.expanded > EXPANSION_LIMIT) {
        forward.release();
        backward.release();
        throw new RouteError('no-route', 'No water route was found within the search budget');
      }
      await breathe();
    }
  }

  private snap(point: Point, dead: Set<number>): Snap | null {
    const mask = this.mask;
    const x0 = Math.min(FW - 1, Math.max(0, Math.floor((point[0] + 180) * FINE_PER_DEG)));
    const y0 = Math.min(FH - 1, Math.max(0, Math.floor((90 - point[1]) * FINE_PER_DEG)));
    const cos = Math.max(0.02, Math.cos((point[1] * Math.PI) / 180));
    let bestNode = -1;
    let bestDistance = Infinity;
    let bestLng = 0;
    let bestLat = 0;
    const consider = (dx: number, y: number): void => {
      if (y < 0 || y >= FH) return;
      let x = (x0 + dx) % FW;
      if (x < 0) x += FW;
      const node = mask.nodeAt(x, y);
      if (node < 0 || (dead.size > 0 && dead.has(node))) return;
      const lng = -180 + (x + 0.5) / FINE_PER_DEG;
      const lat = 90 - (y + 0.5) / FINE_PER_DEG;
      const distance = distanceKm(point[0], point[1], lng, lat);
      if (distance >= bestDistance || distance > MAX_SNAP_KM) return;
      bestNode = node;
      bestDistance = distance;
      bestLng = lng;
      bestLat = lat;
    };
    let stopRing = Math.ceil(MAX_SNAP_KM / FINE_KM) + 1;
    let reach = -1;
    for (let ring = 0; ring <= stopRing; ring++) {
      const span = Math.min(FW >> 1, Math.round(ring / cos));
      for (let dx = -span; dx <= span; dx++) {
        consider(dx, y0 - ring);
        if (ring > 0) consider(dx, y0 + ring);
      }
      for (let dy = 1 - ring; dy <= ring - 1; dy++) {
        for (let dx = reach + 1; dx <= span; dx++) {
          consider(dx, y0 + dy);
          consider(-dx, y0 + dy);
        }
      }
      reach = span;
      if (bestNode >= 0) stopRing = Math.min(stopRing, Math.ceil(bestDistance / FINE_KM) + 2);
    }
    if (bestNode < 0) return null;
    return { node: bestNode, point: [bestLng, bestLat], distance: bestDistance };
  }
}
