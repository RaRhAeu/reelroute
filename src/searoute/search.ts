import { EARTH_KM } from './geo.ts';
import type { Guide } from './guide.ts';
import {
  CH,
  COARSE_KM,
  COARSE_PAGES,
  CW,
  FH,
  FINE_KM,
  FW,
  LAND,
  PAGE_COLS,
  PENALTY_GAIN,
  type SeaMask,
  SUB,
  WATER,
} from './mask.ts';

export const RUNNING = 0;
export const FOUND = 1;
export const EXHAUSTED = 2;

const DX = [1, 0, -1, 0, 1, -1, -1, 1];
const DY = [0, 1, 0, -1, 1, 1, -1, -1];
const PAGE_SIZE = 1024;
const HALF = SUB / 2;

export class PagePool {
  private costs: Float32Array[] = [];
  private parents: Uint8Array[] = [];

  takeCost(): Float32Array {
    const page = this.costs.pop() ?? new Float32Array(PAGE_SIZE);
    page.fill(Infinity);
    return page;
  }

  takeParent(): Uint8Array {
    return this.parents.pop() ?? new Uint8Array(PAGE_SIZE);
  }

  give(cost: Float32Array, parent: Uint8Array): void {
    if (this.costs.length < 8192) {
      this.costs.push(cost);
      this.parents.push(parent);
    }
  }
}

export class Search {
  expanded = 0;
  private readonly mask: SeaMask;
  private readonly pool: PagePool;
  private readonly costPages: (Float32Array | undefined)[];
  private readonly parentPages: (Uint8Array | undefined)[];
  private touched: number[] = [];
  private heapF = new Float64Array(1 << 16);
  private heapG = new Float32Array(1 << 16);
  private heapN = new Int32Array(1 << 16);
  private heapSize = 0;
  private start = -1;
  private goal = -1;
  private gx = 0;
  private gy = 0;
  private gz = 0;
  private guide: Guide | null = null;

  constructor(mask: SeaMask, pool: PagePool) {
    this.mask = mask;
    this.pool = pool;
    this.costPages = new Array<Float32Array | undefined>(mask.pageCount).fill(undefined);
    this.parentPages = new Array<Uint8Array | undefined>(mask.pageCount).fill(undefined);
  }

  reset(start: number, goal: number, guide: Guide | null): void {
    this.release();
    const mask = this.mask;
    this.guide = guide;
    this.start = start;
    this.goal = goal;
    this.expanded = 0;
    const lng = (mask.nodeLng(goal) * Math.PI) / 180;
    const lat = (mask.nodeLat(goal) * Math.PI) / 180;
    this.gx = Math.cos(lat) * Math.cos(lng);
    this.gy = Math.cos(lat) * Math.sin(lng);
    this.gz = Math.sin(lat);
    const page = start >>> 10;
    const costs = this.allocate(page);
    costs[start & 1023] = 0;
    this.push(0, 0, start);
  }

  release(): void {
    for (const page of this.touched) {
      this.pool.give(this.costPages[page] as Float32Array, this.parentPages[page] as Uint8Array);
      this.costPages[page] = undefined;
      this.parentPages[page] = undefined;
    }
    this.touched = [];
    this.heapSize = 0;
  }

  visited(target: Set<number>): void {
    for (const page of this.touched) {
      const costs = this.costPages[page] as Float32Array;
      const base = page << 10;
      for (let i = 0; i < PAGE_SIZE; i++) if (costs[i] < Infinity) target.add(base | i);
    }
  }

  path(): number[] {
    const nodes = [this.goal];
    let current = this.goal;
    let guard = 0;
    while (current !== this.start && guard++ < 50000000) {
      current = this.parentOf(current);
      nodes.push(current);
    }
    nodes.reverse();
    return nodes;
  }

  run(budget: number): number {
    const costPages = this.costPages;
    let count = 0;
    while (count < budget) {
      if (this.heapSize === 0) return EXHAUSTED;
      const g = this.heapG[0];
      const node = this.heapN[0];
      this.pop();
      const page = node >>> 10;
      const costs = costPages[page] as Float32Array;
      if (g > costs[node & 1023]) continue;
      if (node === this.goal) return FOUND;
      costs[node & 1023] = -g;
      count++;
      this.expanded++;
      if (page < COARSE_PAGES) this.expandCoarse(node, g);
      else this.expandFine(node, g);
    }
    return RUNNING;
  }

  private allocate(page: number): Float32Array {
    const costs = this.pool.takeCost();
    this.costPages[page] = costs;
    this.parentPages[page] = this.pool.takeParent();
    this.touched.push(page);
    return costs;
  }

  private parentOf(node: number): number {
    const mask = this.mask;
    const page = node >>> 10;
    const code = (this.parentPages[page] as Uint8Array)[node & 1023];
    const d = code & 7;
    if (page < COARSE_PAGES) {
      const cx = (page % PAGE_COLS) * 32 + (node & 31);
      const cy = ((page / PAGE_COLS) | 0) * 32 + ((node >>> 5) & 31);
      let px = cx - DX[d];
      const py = cy - DY[d];
      if (px < 0) px += CW;
      else if (px >= CW) px -= CW;
      const s = mask.state[py * CW + px];
      if (s < 0) return mask.coarseNode(px, py);
      const i = code >>> 3;
      let fx = i;
      let fy = i;
      if (d === 0) fx = SUB - 1;
      else if (d === 2) fx = 0;
      else if (d === 1) fy = SUB - 1;
      else fy = 0;
      return ((COARSE_PAGES + s) << 10) | (fy << 5) | fx;
    }
    const cell = mask.blockCell[page - COARSE_PAGES];
    let x = (cell % CW) * SUB + (node & 31) - DX[d];
    const y = ((cell / CW) | 0) * SUB + ((node >>> 5) & 31) - DY[d];
    if (x < 0) x += FW;
    else if (x >= FW) x -= FW;
    return mask.nodeAt(x, y);
  }

  private relaxFine(node: number, cost: number, code: number, x: number, y: number): void {
    const page = node >>> 10;
    const local = node & 1023;
    const costs = this.costPages[page] ?? this.allocate(page);
    const g = Math.fround(cost);
    if (g >= costs[local]) return;
    const mask = this.mask;
    const cl = mask.fineCosLat[y];
    let h = -1;
    if (this.guide) {
      h = this.guide.estimate((y >> 5) * CW + (x >> 5), x + 0.5, y + 0.5, cl);
      if (h === Infinity) return;
    }
    if (h < 0) {
      const dot = cl * (mask.fineCosLng[x] * this.gx + mask.fineSinLng[x] * this.gy) + mask.fineSinLat[y] * this.gz;
      h = EARTH_KM * Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
    }
    costs[local] = g;
    (this.parentPages[page] as Uint8Array)[local] = code;
    this.push(g + h, g, node);
  }

  private relaxCoarse(node: number, cost: number, code: number, cx: number, cy: number): void {
    const page = node >>> 10;
    const local = node & 1023;
    const costs = this.costPages[page] ?? this.allocate(page);
    const g = Math.fround(cost);
    if (g >= costs[local]) return;
    const mask = this.mask;
    const cl = mask.coarseCosLat[cy];
    let h = -1;
    if (this.guide) {
      h = this.guide.estimate(cy * CW + cx, cx * SUB + HALF, cy * SUB + HALF, cl);
      if (h === Infinity) return;
    }
    if (h < 0) {
      const dot =
        cl * (mask.coarseCosLng[cx] * this.gx + mask.coarseSinLng[cx] * this.gy) + mask.coarseSinLat[cy] * this.gz;
      h = EARTH_KM * Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot);
    }
    costs[local] = g;
    (this.parentPages[page] as Uint8Array)[local] = code;
    this.push(g + h, g, node);
  }

  private expandCoarse(node: number, g: number): void {
    const mask = this.mask;
    const state = mask.state;
    const bits = mask.bits;
    const page = node >>> 10;
    const cx = (page % PAGE_COLS) * 32 + (node & 31);
    const cy = ((page / PAGE_COLS) | 0) * 32 + ((node >>> 5) & 31);
    const cos = mask.coarseCosLat[cy];
    const east = cx + 1 >= CW ? 0 : cx + 1;
    const west = cx - 1 < 0 ? CW - 1 : cx - 1;
    for (let d = 0; d < 4; d++) {
      const nx = d === 0 ? east : d === 2 ? west : cx;
      const ny = cy + DY[d];
      if (ny < 0 || ny >= CH) continue;
      const s = state[ny * CW + nx];
      if (s === LAND) continue;
      if (s === WATER) {
        this.relaxCoarse(mask.coarseNode(nx, ny), g + (d & 1 ? COARSE_KM : COARSE_KM * cos), d, nx, ny);
        continue;
      }
      const penalty = mask.penalty(s);
      const base = s << 5;
      const pageBase = (COARSE_PAGES + s) << 10;
      const originX = nx * SUB;
      const originY = ny * SUB;
      if (d === 0 || d === 2) {
        const fx = d === 0 ? 0 : SUB - 1;
        const du = (HALF + 0.5) * cos;
        for (let i = 0; i < SUB; i++) {
          if ((bits[base + i] >>> fx) & 1) continue;
          const local = (i << 5) | fx;
          const dv = i + 0.5 - HALF;
          const step = FINE_KM * Math.sqrt(du * du + dv * dv) * (1 + 0.5 * PENALTY_GAIN * penalty[local]);
          this.relaxFine(pageBase | local, g + step, d, originX + fx, originY + i);
        }
      } else {
        const fy = d === 1 ? 0 : SUB - 1;
        const word = bits[base + fy];
        if (word === 0xffffffff) continue;
        for (let i = 0; i < SUB; i++) {
          if ((word >>> i) & 1) continue;
          const local = (fy << 5) | i;
          const du = (i + 0.5 - HALF) * cos;
          const dv = HALF + 0.5;
          const step = FINE_KM * Math.sqrt(du * du + dv * dv) * (1 + 0.5 * PENALTY_GAIN * penalty[local]);
          this.relaxFine(pageBase | local, g + step, d, originX + i, originY + fy);
        }
      }
    }
    for (let d = 4; d < 8; d++) {
      const nx = DX[d] > 0 ? east : west;
      const ny = cy + DY[d];
      if (ny < 0 || ny >= CH) continue;
      if (state[ny * CW + nx] !== WATER || state[cy * CW + nx] !== WATER || state[ny * CW + cx] !== WATER) continue;
      const mid = 0.5 * (cos + mask.coarseCosLat[ny]);
      this.relaxCoarse(mask.coarseNode(nx, ny), g + COARSE_KM * Math.sqrt(mid * mid + 1), d, nx, ny);
    }
  }

  private expandFine(node: number, g: number): void {
    const mask = this.mask;
    const bits = mask.bits;
    const block = (node >>> 10) - COARSE_PAGES;
    const cell = mask.blockCell[block];
    const cx = cell % CW;
    const cy = (cell / CW) | 0;
    const local = node & 1023;
    const fx = local & 31;
    const fy = local >>> 5;
    const x = cx * SUB + fx;
    const y = cy * SUB + fy;
    const penalty = mask.penalty(block);
    const mu = 1 + PENALTY_GAIN * penalty[local];
    const cos = mask.fineCosLat[y];
    const stepX = FINE_KM * cos;
    const stepD = FINE_KM * Math.sqrt(cos * cos + 1);
    if (fx > 0 && fx < SUB - 1 && fy > 0 && fy < SUB - 1) {
      const base = block << 5;
      const up = bits[base + fy - 1];
      const mid = bits[base + fy];
      const down = bits[base + fy + 1];
      const pageBase = node - local;
      const landE = (mid >>> (fx + 1)) & 1;
      const landW = (mid >>> (fx - 1)) & 1;
      const landN = (up >>> fx) & 1;
      const landS = (down >>> fx) & 1;
      const half = 0.5 * PENALTY_GAIN;
      const own = 0.5 * (mu + 1);
      if (!landE) this.relaxFine(pageBase | (local + 1), g + stepX * (own + half * penalty[local + 1]), 0, x + 1, y);
      if (!landS) this.relaxFine(pageBase | (local + 32), g + FINE_KM * (own + half * penalty[local + 32]), 1, x, y + 1);
      if (!landW) this.relaxFine(pageBase | (local - 1), g + stepX * (own + half * penalty[local - 1]), 2, x - 1, y);
      if (!landN) this.relaxFine(pageBase | (local - 32), g + FINE_KM * (own + half * penalty[local - 32]), 3, x, y - 1);
      if (!landE && !landS && !((down >>> (fx + 1)) & 1))
        this.relaxFine(pageBase | (local + 33), g + stepD * (own + half * penalty[local + 33]), 4, x + 1, y + 1);
      if (!landW && !landS && !((down >>> (fx - 1)) & 1))
        this.relaxFine(pageBase | (local + 31), g + stepD * (own + half * penalty[local + 31]), 5, x - 1, y + 1);
      if (!landW && !landN && !((up >>> (fx - 1)) & 1))
        this.relaxFine(pageBase | (local - 33), g + stepD * (own + half * penalty[local - 33]), 6, x - 1, y - 1);
      if (!landE && !landN && !((up >>> (fx + 1)) & 1))
        this.relaxFine(pageBase | (local - 31), g + stepD * (own + half * penalty[local - 31]), 7, x + 1, y - 1);
      return;
    }
    const state = mask.state;
    const coarseCos = mask.coarseCosLat[cy];
    for (let d = 0; d < 8; d++) {
      let nx = x + DX[d];
      const ny = y + DY[d];
      if (ny < 0 || ny >= FH) continue;
      if (nx < 0) nx += FW;
      else if (nx >= FW) nx -= FW;
      const ncx = nx >> 5;
      const ncy = ny >> 5;
      const s = state[ncy * CW + ncx];
      if (s === LAND) continue;
      if (s === WATER) {
        if (d >= 4) continue;
        let du: number;
        let dv: number;
        let index: number;
        if (d === 0 || d === 2) {
          du = (HALF + 0.5) * coarseCos;
          dv = fy + 0.5 - HALF;
          index = fy;
        } else {
          du = (fx + 0.5 - HALF) * coarseCos;
          dv = HALF + 0.5;
          index = fx;
        }
        const step = FINE_KM * Math.sqrt(du * du + dv * dv) * 0.5 * (mu + 1);
        this.relaxCoarse(mask.coarseNode(ncx, ncy), g + step, d | (index << 3), ncx, ncy);
        continue;
      }
      const nfx = nx & 31;
      const nfy = ny & 31;
      if ((bits[(s << 5) + nfy] >>> nfx) & 1) continue;
      if (d >= 4 && !(mask.fineWater(nx, y) && mask.fineWater(x, ny))) continue;
      const nlocal = (nfy << 5) | nfx;
      const other = s === block ? penalty[nlocal] : mask.penalty(s)[nlocal];
      const length = d >= 4 ? stepD : d & 1 ? FINE_KM : stepX;
      this.relaxFine(
        ((COARSE_PAGES + s) << 10) | nlocal,
        g + length * 0.5 * (mu + 1 + PENALTY_GAIN * other),
        d,
        nx,
        ny,
      );
    }
  }

  private push(f: number, g: number, node: number): void {
    if (this.heapSize === this.heapF.length) {
      const size = this.heapSize * 2;
      const nf = new Float64Array(size);
      const ng = new Float32Array(size);
      const nn = new Int32Array(size);
      nf.set(this.heapF);
      ng.set(this.heapG);
      nn.set(this.heapN);
      this.heapF = nf;
      this.heapG = ng;
      this.heapN = nn;
    }
    const heapF = this.heapF;
    const heapG = this.heapG;
    const heapN = this.heapN;
    let i = this.heapSize++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapF[parent] <= f) break;
      heapF[i] = heapF[parent];
      heapG[i] = heapG[parent];
      heapN[i] = heapN[parent];
      i = parent;
    }
    heapF[i] = f;
    heapG[i] = g;
    heapN[i] = node;
  }

  private pop(): void {
    const heapF = this.heapF;
    const heapG = this.heapG;
    const heapN = this.heapN;
    const size = --this.heapSize;
    if (size === 0) return;
    const f = heapF[size];
    const g = heapG[size];
    const node = heapN[size];
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= size) break;
      if (child + 1 < size && heapF[child + 1] < heapF[child]) child++;
      if (heapF[child] >= f) break;
      heapF[i] = heapF[child];
      heapG[i] = heapG[child];
      heapN[i] = heapN[child];
      i = child;
    }
    heapF[i] = f;
    heapG[i] = g;
    heapN[i] = node;
  }
}
