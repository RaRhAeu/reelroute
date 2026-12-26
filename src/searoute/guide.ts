import { EARTH_KM, RAD } from './geo.ts';
import { CH, COARSE_KM, CW, FINE_KM, FW, LAND, type SeaMask, SUB } from './mask.ts';

const DX = [1, 0, -1, 0, 1, -1, -1, 1];
const DY = [0, 1, 0, -1, 1, 1, -1, -1];
const CLOSED = 128;
const NEAR_KM = COARSE_KM * 3;
const HALF = SUB / 2;

export class Guide {
  expanded = 0;
  private readonly mask: SeaMask;
  private readonly cost = new Float32Array(CW * CH);
  private readonly info = new Uint8Array(CW * CH);
  private heapF = new Float64Array(1 << 16);
  private heapG = new Float32Array(1 << 16);
  private heapN = new Int32Array(1 << 16);
  private heapSize = 0;
  private target = -1;
  private sx = 0;
  private sy = 0;
  private sz = 0;

  constructor(mask: SeaMask) {
    this.mask = mask;
  }

  reset(goalCell: number, targetCell: number, targetLng: number, targetLat: number): void {
    this.cost.fill(Infinity);
    this.info.fill(0);
    this.heapSize = 0;
    this.expanded = 0;
    this.target = targetCell;
    const lng = targetLng * RAD;
    const lat = targetLat * RAD;
    this.sx = Math.cos(lat) * Math.cos(lng);
    this.sy = Math.cos(lat) * Math.sin(lng);
    this.sz = Math.sin(lat);
    this.cost[goalCell] = 0;
    this.push(0, 0, goalCell);
  }

  ready(): boolean {
    return (this.info[this.target] & CLOSED) !== 0;
  }

  drained(): boolean {
    return this.heapSize === 0;
  }

  advance(budget: number): void {
    let count = 0;
    while (count < budget && this.heapSize > 0 && !(this.info[this.target] & CLOSED)) {
      if (this.step()) count++;
    }
  }

  estimate(cell: number, u: number, v: number, cos: number): number {
    const info = this.info;
    if (!(info[cell] & CLOSED)) {
      while (this.heapSize > 0 && !(info[cell] & CLOSED)) this.step();
      if (!(info[cell] & CLOSED)) return Infinity;
    }
    const cost = this.cost;
    if (cost[cell] < NEAR_KM) return -1;
    const d = info[cell] & 7;
    const cy = (cell / CW) | 0;
    let px = cell - cy * CW - DX[d];
    const py = cy - DY[d];
    if (px < 0) px += CW;
    else if (px >= CW) px -= CW;
    let du = u - (px * SUB + HALF);
    if (du > FW / 2) du -= FW;
    else if (du < -FW / 2) du += FW;
    du *= cos;
    const dv = v - (py * SUB + HALF);
    return FINE_KM * Math.sqrt(du * du + dv * dv) + cost[py * CW + px];
  }

  private step(): boolean {
    const g = this.heapG[0];
    const cell = this.heapN[0];
    this.pop();
    const cost = this.cost;
    const info = this.info;
    if (g > cost[cell] || info[cell] & CLOSED) return false;
    info[cell] |= CLOSED;
    this.expanded++;
    const mask = this.mask;
    const state = mask.state;
    const cy = (cell / CW) | 0;
    const cx = cell - cy * CW;
    const cos = mask.coarseCosLat[cy];
    for (let d = 0; d < 8; d++) {
      const ny = cy + DY[d];
      if (ny < 0 || ny >= CH) continue;
      let nx = cx + DX[d];
      if (nx < 0) nx += CW;
      else if (nx >= CW) nx -= CW;
      const next = ny * CW + nx;
      if (state[next] === LAND || info[next] & CLOSED) continue;
      let length: number;
      if (d >= 4) {
        if (state[cy * CW + nx] === LAND && state[ny * CW + cx] === LAND) continue;
        const mid = 0.5 * (cos + mask.coarseCosLat[ny]);
        length = COARSE_KM * Math.sqrt(mid * mid + 1);
      } else {
        length = d & 1 ? COARSE_KM : COARSE_KM * cos;
      }
      const ng = Math.fround(g + length);
      if (ng >= cost[next]) continue;
      cost[next] = ng;
      info[next] = d;
      const dot =
        mask.coarseCosLat[ny] * (mask.coarseCosLng[nx] * this.sx + mask.coarseSinLng[nx] * this.sy) +
        mask.coarseSinLat[ny] * this.sz;
      this.push(ng + EARTH_KM * Math.acos(dot > 1 ? 1 : dot < -1 ? -1 : dot), ng, next);
    }
    return true;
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

export const FLOODING = 0;
export const REACHED = 1;
export const DRAINED = 2;

export class Flood {
  private readonly mask: SeaMask;
  private readonly seen = new Uint8Array(CW * CH);
  private queue = new Int32Array(1 << 16);
  private head = 0;
  private tail = 0;
  private target = -1;

  constructor(mask: SeaMask) {
    this.mask = mask;
  }

  reset(origin: number, target: number): void {
    this.seen.fill(0);
    this.head = 0;
    this.tail = 0;
    this.target = target;
    this.seen[origin] = 1;
    this.queue[this.tail++] = origin;
  }

  advance(budget: number): number {
    const state = this.mask.state;
    const seen = this.seen;
    if (seen[this.target]) return REACHED;
    let count = 0;
    while (count++ < budget) {
      if (this.head === this.tail) return DRAINED;
      const cell = this.queue[this.head++];
      const cy = (cell / CW) | 0;
      const cx = cell - cy * CW;
      for (let d = 0; d < 8; d++) {
        const ny = cy + DY[d];
        if (ny < 0 || ny >= CH) continue;
        let nx = cx + DX[d];
        if (nx < 0) nx += CW;
        else if (nx >= CW) nx -= CW;
        const next = ny * CW + nx;
        if (seen[next] || state[next] === LAND) continue;
        if (d >= 4 && state[cy * CW + nx] === LAND && state[ny * CW + cx] === LAND) continue;
        seen[next] = 1;
        if (next === this.target) return REACHED;
        if (this.tail === this.queue.length) {
          const grown = new Int32Array(this.queue.length * 2);
          grown.set(this.queue);
          this.queue = grown;
        }
        this.queue[this.tail++] = next;
      }
    }
    return FLOODING;
  }
}
