import { EARTH_KM, RAD } from './geo.ts';

export const SUB = 32;
export const CW = 3600;
export const CH = 1800;
export const FW = CW * SUB;
export const FH = CH * SUB;
export const COARSE_PER_DEG = 10;
export const FINE_PER_DEG = COARSE_PER_DEG * SUB;
export const FINE_KM = (RAD * EARTH_KM) / FINE_PER_DEG;
export const COARSE_KM = FINE_KM * SUB;
export const WATER = -1;
export const LAND = -2;
export const PAGE_COLS = Math.ceil(CW / 32);
export const PAGE_ROWS = Math.ceil(CH / 32);
export const COARSE_PAGES = PAGE_COLS * PAGE_ROWS;
export const CLEARANCE_CELLS = 10;
export const PENALTY_GAIN = 20 / 255;

const CLOSED_WATERS: [number, number, number, number][] = [
  [-180, 82, 180, 90],
  [-180, -90, 180, -85],
  [90, 70, 150, 82],
  [-130, 68.5, -85, 82],
];
const CANALS: [number, number][][] = [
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
const SPARE_BLOCKS = 256;
const PENALTY_CACHE_LIMIT = 40000;
const FAR = 1e9;
const NO_PENALTY = new Uint8Array(SUB * SUB);

interface TopologyGeometry {
  type: string;
  arcs?: unknown;
  geometries?: TopologyGeometry[];
}

export interface LandTopology {
  transform?: { scale: [number, number]; translate: [number, number] };
  arcs: number[][][];
  objects: Record<string, TopologyGeometry>;
}

interface DecodedEdges {
  coast: Float32Array;
  seam: Float32Array;
}

function collectRings(node: unknown, rings: number[][]): void {
  if (!Array.isArray(node) || node.length === 0) return;
  if (typeof node[0] === 'number') {
    rings.push(node as number[]);
    return;
  }
  for (const child of node) collectRings(child, rings);
}

function collectGeometry(geometry: TopologyGeometry, rings: number[][]): void {
  if (geometry.geometries) for (const child of geometry.geometries) collectGeometry(child, rings);
  if (geometry.arcs !== undefined) collectRings(geometry.arcs, rings);
}

function sheetOf(x: number): number {
  return Math.floor((x + 180 - 1e-9) / 360);
}

function decodeEdges(topology: LandTopology): DecodedEdges {
  const rings: number[][] = [];
  for (const key of Object.keys(topology.objects)) collectGeometry(topology.objects[key], rings);
  const transform = topology.transform;
  const sx = transform ? transform.scale[0] : 1;
  const sy = transform ? transform.scale[1] : 1;
  const tx = transform ? transform.translate[0] : 0;
  const ty = transform ? transform.translate[1] : 0;
  const coast: number[] = [];
  const seam: number[] = [];
  let xs = new Float64Array(1024);
  let ys = new Float64Array(1024);
  const clampLat = (y: number): number => (y < -90 ? -90 : y > 90 ? 90 : y);
  const clampLng = (x: number): number => (x < -180 ? -180 : x > 180 ? 180 : x);
  for (const ring of rings) {
    let count = 0;
    for (const reference of ring) {
      const reversed = reference < 0;
      const arc = topology.arcs[reversed ? ~reference : reference];
      if (!arc || arc.length === 0) continue;
      if (count + arc.length > xs.length) {
        const size = Math.max(xs.length * 2, count + arc.length);
        const nx = new Float64Array(size);
        const ny = new Float64Array(size);
        nx.set(xs.subarray(0, count));
        ny.set(ys.subarray(0, count));
        xs = nx;
        ys = ny;
      }
      const base = count > 0 ? count - 1 : 0;
      let qx = 0;
      let qy = 0;
      for (let k = 0; k < arc.length; k++) {
        if (transform) {
          qx += arc[k][0];
          qy += arc[k][1];
        } else {
          qx = arc[k][0];
          qy = arc[k][1];
        }
        const slot = base + (reversed ? arc.length - 1 - k : k);
        if (count > 0 && slot === base) continue;
        xs[slot] = qx * sx + tx;
        ys[slot] = clampLat(qy * sy + ty);
      }
      count = base + arc.length;
    }
    if (count < 2) continue;
    for (let k = 1; k < count; k++) {
      const delta = xs[k] - xs[k - 1];
      xs[k] = xs[k - 1] + delta - 360 * Math.round(delta / 360);
    }
    for (let k = 1; k < count; k++) {
      const xa = xs[k - 1];
      const ya = ys[k - 1];
      const xb = xs[k];
      const yb = ys[k];
      const ka = sheetOf(xa);
      const kb = sheetOf(xb);
      if (ka === kb) {
        coast.push(clampLng(xa - 360 * ka), ya, clampLng(xb - 360 * ka), yb);
        continue;
      }
      const boundary = 180 + 360 * Math.min(ka, kb);
      const ym = xb === xa ? ya : ya + ((boundary - xa) / (xb - xa)) * (yb - ya);
      coast.push(clampLng(xa - 360 * ka), ya, ka < kb ? 180 : -180, ym);
      coast.push(kb < ka ? 180 : -180, ym, clampLng(xb - 360 * kb), yb);
      const pole = ym < 0 ? -90 : 90;
      seam.push(180, ym, 180, pole, -180, ym, -180, pole);
    }
  }
  return { coast: Float32Array.from(coast), seam: Float32Array.from(seam) };
}

function clampCell(value: number, limit: number): number {
  return value < 0 ? 0 : value >= limit ? limit - 1 : value;
}

function spanMask(lo: number, hi: number): number {
  const width = hi - lo;
  if (width >= 32) return 0xffffffff;
  return (((1 << width) - 1) << lo) >>> 0;
}

export class SeaMask {
  readonly state: Int32Array;
  readonly bits: Uint32Array;
  readonly blockCell: Int32Array;
  readonly blockCount: number;
  readonly edges: Float32Array;
  readonly edgeStart: Int32Array;
  readonly edgeList: Int32Array;
  readonly fineCosLat = new Float64Array(FH);
  readonly fineSinLat = new Float64Array(FH);
  readonly fineCosLng = new Float64Array(FW);
  readonly fineSinLng = new Float64Array(FW);
  readonly coarseCosLat = new Float64Array(CH);
  readonly coarseSinLat = new Float64Array(CH);
  readonly coarseCosLng = new Float64Array(CW);
  readonly coarseSinLng = new Float64Array(CW);
  readonly coarseCosMin = new Float64Array(CH);
  private readonly canalBlocks = new Set<number>();
  private penalties: (Uint8Array | undefined)[] = [];
  private penaltyCount = 0;
  private scratch = new Float32Array(0);

  constructor(topology: LandTopology) {
    const decoded = decodeEdges(topology);
    const edges = decoded.coast;
    const edgeCount = edges.length / 4;
    const state = new Int32Array(CW * CH);
    const margin = 1e-6;
    for (let e = 0; e < edgeCount; e++) {
      const o = e * 4;
      const x0 = edges[o];
      const y0 = edges[o + 1];
      const x1 = edges[o + 2];
      const y1 = edges[o + 3];
      const cxa = clampCell(Math.floor((Math.min(x0, x1) + 180 - margin) * COARSE_PER_DEG), CW);
      const cxb = clampCell(Math.floor((Math.max(x0, x1) + 180 + margin) * COARSE_PER_DEG), CW);
      const cya = clampCell(Math.floor((90 - Math.max(y0, y1) - margin) * COARSE_PER_DEG), CH);
      const cyb = clampCell(Math.floor((90 - Math.min(y0, y1) + margin) * COARSE_PER_DEG), CH);
      for (let cy = cya; cy <= cyb; cy++) {
        const row = cy * CW;
        for (let cx = cxa; cx <= cxb; cx++) state[row + cx]++;
      }
    }
    let blockCount = 0;
    let registrations = 0;
    for (let c = 0; c < state.length; c++) {
      if (state[c] > 0) {
        blockCount++;
        registrations += state[c];
      }
    }
    const blockCell = new Int32Array(blockCount + SPARE_BLOCKS);
    const edgeStart = new Int32Array(blockCount + SPARE_BLOCKS + 1);
    let block = 0;
    let offset = 0;
    for (let c = 0; c < state.length; c++) {
      const n = state[c];
      if (n > 0) {
        blockCell[block] = c;
        edgeStart[block] = offset;
        offset += n;
        state[c] = block++;
      } else {
        state[c] = WATER;
      }
    }
    edgeStart.fill(offset, blockCount);
    const edgeList = new Int32Array(registrations);
    const cursor = edgeStart.slice(0, blockCount);
    for (let e = 0; e < edgeCount; e++) {
      const o = e * 4;
      const x0 = edges[o];
      const y0 = edges[o + 1];
      const x1 = edges[o + 2];
      const y1 = edges[o + 3];
      const cxa = clampCell(Math.floor((Math.min(x0, x1) + 180 - margin) * COARSE_PER_DEG), CW);
      const cxb = clampCell(Math.floor((Math.max(x0, x1) + 180 + margin) * COARSE_PER_DEG), CW);
      const cya = clampCell(Math.floor((90 - Math.max(y0, y1) - margin) * COARSE_PER_DEG), CH);
      const cyb = clampCell(Math.floor((90 - Math.min(y0, y1) + margin) * COARSE_PER_DEG), CH);
      for (let cy = cya; cy <= cyb; cy++) {
        const row = cy * CW;
        for (let cx = cxa; cx <= cxb; cx++) edgeList[cursor[state[row + cx]]++] = e;
      }
    }

    const rowStart = new Int32Array(FH + 1);
    const sources = [edges, decoded.seam];
    for (const source of sources) {
      for (let o = 0; o < source.length; o += 4) {
        const v0 = (90 - source[o + 1]) * FINE_PER_DEG;
        const v1 = (90 - source[o + 3]) * FINE_PER_DEG;
        if (v0 === v1) continue;
        const ya = Math.max(0, Math.ceil(Math.min(v0, v1) - 0.5));
        const yb = Math.min(FH - 1, Math.ceil(Math.max(v0, v1) - 0.5) - 1);
        for (let y = ya; y <= yb; y++) rowStart[y + 1]++;
      }
    }
    for (let y = 0; y < FH; y++) rowStart[y + 1] += rowStart[y];
    const crossings = new Float32Array(rowStart[FH]);
    const rowCursor = rowStart.slice(0, FH);
    for (const source of sources) {
      for (let o = 0; o < source.length; o += 4) {
        const u0 = (source[o] + 180) * FINE_PER_DEG;
        const v0 = (90 - source[o + 1]) * FINE_PER_DEG;
        const u1 = (source[o + 2] + 180) * FINE_PER_DEG;
        const v1 = (90 - source[o + 3]) * FINE_PER_DEG;
        if (v0 === v1) continue;
        const ya = Math.max(0, Math.ceil(Math.min(v0, v1) - 0.5));
        const yb = Math.min(FH - 1, Math.ceil(Math.max(v0, v1) - 0.5) - 1);
        const slope = (u1 - u0) / (v1 - v0);
        for (let y = ya; y <= yb; y++) crossings[rowCursor[y]++] = u0 + (y + 0.5 - v0) * slope;
      }
    }
    for (let y = 0; y < FH; y++) {
      const a = rowStart[y];
      const b = rowStart[y + 1];
      if (b - a > 1) crossings.subarray(a, b).sort();
    }

    const bits = new Uint32Array((blockCount + SPARE_BLOCKS) * SUB);
    let firstBlock = 0;
    for (let cy = 0; cy < CH; cy++) {
      const rowBase = cy * CW;
      let lastBlock = firstBlock;
      while (lastBlock < blockCount && blockCell[lastBlock] < rowBase + CW) lastBlock++;
      const sampleRow = cy * SUB + (SUB >> 1);
      const sampleEnd = rowStart[sampleRow + 1] - 1;
      for (let p = rowStart[sampleRow]; p < sampleEnd; p += 2) {
        const xa = Math.ceil(crossings[p] - 0.5);
        const xb = Math.ceil(crossings[p + 1] - 0.5);
        const ca = Math.max(0, Math.ceil((xa - 16) / SUB));
        const cb = Math.min(CW - 1, Math.floor((xb - 17) / SUB));
        for (let cx = ca; cx <= cb; cx++) if (state[rowBase + cx] === WATER) state[rowBase + cx] = LAND;
      }
      if (lastBlock > firstBlock) {
        for (let r = 0; r < SUB; r++) {
          const y = cy * SUB + r;
          const end = rowStart[y + 1] - 1;
          let p = rowStart[y];
          for (let b = firstBlock; b < lastBlock; b++) {
            const x0 = (blockCell[b] - rowBase) * SUB;
            const x1 = x0 + SUB;
            while (p < end && Math.ceil(crossings[p + 1] - 0.5) <= x0) p += 2;
            let word = 0;
            let q = p;
            while (q < end) {
              const xa = Math.ceil(crossings[q] - 0.5);
              if (xa >= x1) break;
              const xb = Math.ceil(crossings[q + 1] - 0.5);
              const lo = Math.max(xa, x0) - x0;
              const hi = Math.min(xb, x1) - x0;
              if (hi > lo) word |= spanMask(lo, hi);
              if (xb > x1) break;
              q += 2;
            }
            bits[b * SUB + r] = word;
          }
        }
      }
      firstBlock = lastBlock;
    }

    const close = (west: number, south: number, east: number, north: number): void => {
      const cxa = clampCell(Math.floor((west + 180) * COARSE_PER_DEG), CW);
      const cxb = clampCell(Math.ceil((east + 180) * COARSE_PER_DEG) - 1, CW);
      const cya = clampCell(Math.floor((90 - north) * COARSE_PER_DEG), CH);
      const cyb = clampCell(Math.ceil((90 - south) * COARSE_PER_DEG) - 1, CH);
      for (let cy = cya; cy <= cyb; cy++) {
        const rowBase = cy * CW;
        for (let cx = cxa; cx <= cxb; cx++) {
          const s = state[rowBase + cx];
          if (s === WATER) state[rowBase + cx] = LAND;
          else if (s >= 0) bits.fill(0xffffffff, s * SUB, s * SUB + SUB);
        }
      }
    };
    for (const box of CLOSED_WATERS) close(box[0], box[1], box[2], box[3]);
    for (let b = 0; b < blockCount; b++) {
      let solid = true;
      for (let r = b * SUB; r < b * SUB + SUB; r++) {
        if (bits[r] !== 0xffffffff) {
          solid = false;
          break;
        }
      }
      if (solid) state[blockCell[b]] = LAND;
    }

    for (let y = 0; y < FH; y++) {
      const lat = (90 - (y + 0.5) / FINE_PER_DEG) * RAD;
      this.fineCosLat[y] = Math.cos(lat);
      this.fineSinLat[y] = Math.sin(lat);
    }
    for (let x = 0; x < FW; x++) {
      const lng = (-180 + (x + 0.5) / FINE_PER_DEG) * RAD;
      this.fineCosLng[x] = Math.cos(lng);
      this.fineSinLng[x] = Math.sin(lng);
    }
    for (let y = 0; y < CH; y++) {
      const top = 90 - y / COARSE_PER_DEG;
      const lat = (top - 0.5 / COARSE_PER_DEG) * RAD;
      this.coarseCosLat[y] = Math.cos(lat);
      this.coarseSinLat[y] = Math.sin(lat);
      this.coarseCosMin[y] = Math.max(0, Math.min(Math.cos(top * RAD), Math.cos((top - 1 / COARSE_PER_DEG) * RAD)));
    }
    for (let x = 0; x < CW; x++) {
      const lng = (-180 + (x + 0.5) / COARSE_PER_DEG) * RAD;
      this.coarseCosLng[x] = Math.cos(lng);
      this.coarseSinLng[x] = Math.sin(lng);
    }

    this.state = state;
    this.bits = bits;
    this.blockCell = blockCell;
    this.blockCount = blockCount + SPARE_BLOCKS;
    this.edges = edges;
    this.edgeStart = edgeStart;
    this.edgeList = edgeList;
    this.carveCanals(blockCount);
  }

  private carveCanals(firstSpare: number): void {
    const state = this.state;
    const bits = this.bits;
    const edges = this.edges;
    let spare = firstSpare;
    const open = (x: number, y: number): void => {
      if (x < 0 || x >= FW || y < 0 || y >= FH) return;
      const cell = (y >> 5) * CW + (x >> 5);
      let s = state[cell];
      if (s === WATER) return;
      if (s === LAND) {
        if (spare >= this.blockCount) return;
        s = spare++;
        this.blockCell[s] = cell;
        bits.fill(0xffffffff, s * SUB, s * SUB + SUB);
        state[cell] = s;
      }
      bits[(s << 5) + (y & 31)] &= ~(1 << (x & 31));
      this.canalBlocks.add(s);
    };
    const reach = 2.5 / FINE_PER_DEG;
    const gap = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
      const dx = bx - ax;
      const dy = by - ay;
      const span = dx * dx + dy * dy;
      const t = span === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / span));
      return Math.hypot(ax + dx * t - px, ay + dy * t - py);
    };
    const breach = (x1: number, y1: number, x2: number, y2: number): void => {
      const cxa = clampCell(Math.floor((Math.min(x1, x2) - reach + 180) * COARSE_PER_DEG), CW);
      const cxb = clampCell(Math.floor((Math.max(x1, x2) + reach + 180) * COARSE_PER_DEG), CW);
      const cya = clampCell(Math.floor((90 - Math.max(y1, y2) - reach) * COARSE_PER_DEG), CH);
      const cyb = clampCell(Math.floor((90 - Math.min(y1, y2) + reach) * COARSE_PER_DEG), CH);
      for (let cy = cya; cy <= cyb; cy++) {
        for (let cx = cxa; cx <= cxb; cx++) {
          const s = state[cy * CW + cx];
          if (s < 0) continue;
          for (let k = this.edgeStart[s]; k < this.edgeStart[s + 1]; k++) {
            const o = this.edgeList[k] << 2;
            const ex0 = edges[o];
            const ey0 = edges[o + 1];
            const ex1 = edges[o + 2];
            const ey1 = edges[o + 3];
            if (ex0 !== ex0) continue;
            const ux = ex1 - ex0;
            const uy = ey1 - ey0;
            const d1 = ux * (y1 - ey0) - uy * (x1 - ex0);
            const d2 = ux * (y2 - ey0) - uy * (x2 - ex0);
            const d3 = (x2 - x1) * (ey0 - y1) - (y2 - y1) * (ex0 - x1);
            const d4 = (x2 - x1) * (ey1 - y1) - (y2 - y1) * (ex1 - x1);
            const crossing = d1 > 0 !== d2 > 0 && d3 > 0 !== d4 > 0;
            const near =
              crossing ||
              Math.min(gap(ex0, ey0, x1, y1, x2, y2), gap(ex1, ey1, x1, y1, x2, y2), gap(x1, y1, ex0, ey0, ex1, ey1), gap(x2, y2, ex0, ey0, ex1, ey1)) <= reach;
            if (near) edges.fill(NaN, o, o + 4);
          }
        }
      }
    };
    for (const canal of CANALS) {
      for (let i = 0; i + 1 < canal.length; i++) {
        const [x1, y1] = canal[i];
        const [x2, y2] = canal[i + 1];
        const steps = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) * FINE_PER_DEG * 3));
        for (let k = 0; k <= steps; k++) {
          const x = Math.floor((x1 + ((x2 - x1) * k) / steps + 180) * FINE_PER_DEG);
          const y = Math.floor((90 - (y1 + ((y2 - y1) * k) / steps)) * FINE_PER_DEG);
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) open(x + dx, y + dy);
        }
        breach(x1, y1, x2, y2);
      }
    }
  }

  get pageCount(): number {
    return COARSE_PAGES + this.blockCount;
  }

  fineWater(x: number, y: number): boolean {
    const s = this.state[(y >> 5) * CW + (x >> 5)];
    if (s < 0) return s === WATER;
    return ((this.bits[(s << 5) + (y & 31)] >>> (x & 31)) & 1) === 0;
  }

  waterAt(lng: number, lat: number): boolean {
    const x = clampCell(Math.floor((lng + 180) * FINE_PER_DEG), FW);
    const y = clampCell(Math.floor((90 - lat) * FINE_PER_DEG), FH);
    return this.fineWater(x, y);
  }

  coarseNode(cx: number, cy: number): number {
    return ((((cy >> 5) * PAGE_COLS + (cx >> 5)) << 10) | ((cy & 31) << 5) | (cx & 31)) >>> 0;
  }

  nodeAt(x: number, y: number): number {
    const cx = x >> 5;
    const cy = y >> 5;
    const s = this.state[cy * CW + cx];
    if (s === LAND) return -1;
    if (s === WATER) return this.coarseNode(cx, cy);
    if ((this.bits[(s << 5) + (y & 31)] >>> (x & 31)) & 1) return -1;
    return ((COARSE_PAGES + s) << 10) | ((y & 31) << 5) | (x & 31);
  }

  isCoarseNode(node: number): boolean {
    return node >>> 10 < COARSE_PAGES;
  }

  nodeLng(node: number): number {
    const page = node >>> 10;
    if (page < COARSE_PAGES) {
      const cx = (page % PAGE_COLS) * 32 + (node & 31);
      return -180 + (cx + 0.5) / COARSE_PER_DEG;
    }
    const cell = this.blockCell[page - COARSE_PAGES];
    return -180 + ((cell % CW) * SUB + (node & 31) + 0.5) / FINE_PER_DEG;
  }

  nodeLat(node: number): number {
    const page = node >>> 10;
    if (page < COARSE_PAGES) {
      const cy = ((page / PAGE_COLS) | 0) * 32 + ((node >>> 5) & 31);
      return 90 - (cy + 0.5) / COARSE_PER_DEG;
    }
    const cell = this.blockCell[page - COARSE_PAGES];
    return 90 - (((cell / CW) | 0) * SUB + ((node >>> 5) & 31) + 0.5) / FINE_PER_DEG;
  }

  blockNode(node: number): boolean {
    const page = node >>> 10;
    if (page < COARSE_PAGES) return false;
    const block = page - COARSE_PAGES;
    this.bits[(block << 5) + ((node >>> 5) & 31)] |= (1 << (node & 31)) >>> 0;
    this.penalties = [];
    this.penaltyCount = 0;
    return true;
  }

  penalty(block: number): Uint8Array {
    const cached = this.penalties[block];
    if (cached) return cached;
    const built = this.canalBlocks.has(block) ? NO_PENALTY : this.buildPenalty(block);
    if (this.penaltyCount >= PENALTY_CACHE_LIMIT) {
      this.penalties = [];
      this.penaltyCount = 0;
    }
    this.penalties[block] = built;
    this.penaltyCount++;
    return built;
  }

  private buildPenalty(block: number): Uint8Array {
    const state = this.state;
    const bits = this.bits;
    const cell = this.blockCell[block];
    const cx = cell % CW;
    const cy = (cell / CW) | 0;
    const cos = Math.max(0.05, this.coarseCosLat[cy]);
    const padY = CLEARANCE_CELLS;
    const padX = Math.min(96, Math.ceil(CLEARANCE_CELLS / cos));
    const w = SUB + 2 * padX;
    const h = SUB + 2 * padY;
    if (this.scratch.length < w * h) this.scratch = new Float32Array(w * h);
    const dist = this.scratch;
    const originX = cx * SUB - padX;
    const originY = cy * SUB - padY;
    let anyLand = false;
    for (let yy = 0; yy < h; yy++) {
      const y = originY + yy;
      const base = yy * w;
      if (y < 0 || y >= FH) {
        dist.fill(FAR, base, base + w);
        continue;
      }
      const stateRow = (y >> 5) * CW;
      let xx = 0;
      while (xx < w) {
        let x = originX + xx;
        if (x < 0) x += FW;
        else if (x >= FW) x -= FW;
        const run = Math.min(SUB - (x & 31), w - xx);
        const s = state[stateRow + (x >> 5)];
        if (s === WATER) {
          dist.fill(FAR, base + xx, base + xx + run);
        } else if (s === LAND) {
          dist.fill(0, base + xx, base + xx + run);
          anyLand = true;
        } else {
          const word = bits[(s << 5) + (y & 31)] >>> (x & 31);
          if (word === 0) {
            dist.fill(FAR, base + xx, base + xx + run);
          } else {
            anyLand = true;
            for (let k = 0; k < run; k++) dist[base + xx + k] = (word >>> k) & 1 ? 0 : FAR;
          }
        }
        xx += run;
      }
    }
    if (!anyLand) return NO_PENALTY;
    const diag = Math.hypot(cos, 1);
    for (let yy = 0; yy < h; yy++) {
      const base = yy * w;
      for (let xx = 0; xx < w; xx++) {
        const i = base + xx;
        let d = dist[i];
        if (d === 0) continue;
        if (xx > 0 && dist[i - 1] + cos < d) d = dist[i - 1] + cos;
        if (yy > 0) {
          if (dist[i - w] + 1 < d) d = dist[i - w] + 1;
          if (xx > 0 && dist[i - w - 1] + diag < d) d = dist[i - w - 1] + diag;
          if (xx < w - 1 && dist[i - w + 1] + diag < d) d = dist[i - w + 1] + diag;
        }
        dist[i] = d;
      }
    }
    for (let yy = h - 1; yy >= 0; yy--) {
      const base = yy * w;
      for (let xx = w - 1; xx >= 0; xx--) {
        const i = base + xx;
        let d = dist[i];
        if (d === 0) continue;
        if (xx < w - 1 && dist[i + 1] + cos < d) d = dist[i + 1] + cos;
        if (yy < h - 1) {
          if (dist[i + w] + 1 < d) d = dist[i + w] + 1;
          if (xx < w - 1 && dist[i + w + 1] + diag < d) d = dist[i + w + 1] + diag;
          if (xx > 0 && dist[i + w - 1] + diag < d) d = dist[i + w - 1] + diag;
        }
        dist[i] = d;
      }
    }
    const out = new Uint8Array(SUB * SUB);
    let any = false;
    for (let fy = 0; fy < SUB; fy++) {
      const base = (fy + padY) * w + padX;
      for (let fx = 0; fx < SUB; fx++) {
        const d = dist[base + fx];
        if (d >= CLEARANCE_CELLS) continue;
        const t = 1 - d / CLEARANCE_CELLS;
        const value = Math.round(255 * t * t * t * t);
        if (value === 0) continue;
        out[(fy << 5) | fx] = value;
        any = true;
      }
    }
    return any ? out : NO_PENALTY;
  }

  raster(west: number, south: number, east: number, north: number, width: number, height: number): Uint8Array {
    const out = new Uint8Array(width * height);
    for (let py = 0; py < height; py++) {
      const lat = north - ((py + 0.5) / height) * (north - south);
      const y = Math.floor((90 - lat) * FINE_PER_DEG);
      if (y < 0 || y >= FH) {
        out.fill(1, py * width, py * width + width);
        continue;
      }
      for (let px = 0; px < width; px++) {
        const lng = west + ((px + 0.5) / width) * (east - west);
        const wrapped = (((lng + 180) % 360) + 360) % 360;
        const x = Math.min(FW - 1, Math.floor(wrapped * FINE_PER_DEG));
        out[py * width + px] = this.fineWater(x, y) ? 0 : 1;
      }
    }
    return out;
  }
}
