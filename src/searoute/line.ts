import { DEG, EARTH_KM, RAD } from './geo.ts';
import { CH, COARSE_PER_DEG, CW, FH, FINE_KM, FINE_PER_DEG, FW, LAND, PENALTY_GAIN, type SeaMask, WATER } from './mask.ts';

const COARSE_DEG_KM = (RAD * EARTH_KM) / COARSE_PER_DEG;

export class LineTracer {
  private readonly mask: SeaMask;

  constructor(mask: SeaMask) {
    this.mask = mask;
  }

  trace(
    lng1: number,
    lat1: number,
    lng2: number,
    lat2: number,
    skipStart: number,
    skipEnd: number,
    limit: number,
  ): number {
    const mask = this.mask;
    const state = mask.state;
    const p1 = lat1 * RAD;
    const p2 = lat2 * RAD;
    const l1 = lng1 * RAD;
    const l2 = lng2 * RAD;
    const ax = Math.cos(p1) * Math.cos(l1);
    const ay = Math.cos(p1) * Math.sin(l1);
    const az = Math.sin(p1);
    const bx = Math.cos(p2) * Math.cos(l2);
    const by = Math.cos(p2) * Math.sin(l2);
    const bz = Math.sin(p2);
    const dot = ax * bx + ay * by + az * bz;
    let ex = bx - dot * ax;
    let ey = by - dot * ay;
    let ez = bz - dot * az;
    const norm = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const total = Math.atan2(norm, dot) * EARTH_KM;
    if (total < 1e-4 || norm < 1e-12) return 0;
    ex /= norm;
    ey /= norm;
    ez /= norm;
    const endFree = total - skipEnd;
    let s = 0;
    let lng = lng1;
    let lat = lat1;
    let weight = s < skipStart || s > endFree ? 1 : this.weight(lng, lat);
    if (weight === Infinity) return Infinity;
    let cost = 0;
    while (s < total) {
      const u = (lng + 180) * COARSE_PER_DEG;
      const v = (90 - lat) * COARSE_PER_DEG;
      const cx = Math.min(CW - 1, Math.max(0, Math.floor(u)));
      const cy = Math.min(CH - 1, Math.max(0, Math.floor(v)));
      let step: number;
      if (state[cy * CW + cx] === WATER) {
        const fu = u - cx;
        const fv = v - cy;
        const dLng = Math.min(fu, 1 - fu) * mask.coarseCosMin[cy];
        const dLat = Math.min(fv, 1 - fv);
        step = Math.max(0, Math.min(dLng, dLat)) * COARSE_DEG_KM + 0.03;
      } else {
        step = FINE_KM * 0.7 * Math.max(0.2, mask.coarseCosLat[cy]);
      }
      let next = s + step;
      if (next > total) next = total;
      const theta = next / EARTH_KM;
      const ct = Math.cos(theta);
      const st = Math.sin(theta);
      const x = ct * ax + st * ex;
      const y = ct * ay + st * ey;
      const z = ct * az + st * ez;
      const nextLng = next === total ? lng2 : Math.atan2(y, x) * DEG;
      const nextLat = next === total ? lat2 : Math.atan2(z, Math.sqrt(x * x + y * y)) * DEG;
      const exempt = next <= skipStart || s >= endFree;
      const nextWeight = next < skipStart || next > endFree ? 1 : this.weight(nextLng, nextLat);
      if (nextWeight === Infinity) return Infinity;
      cost += (next - s) * 0.5 * (weight + nextWeight);
      if (cost > limit) return Infinity;
      if (!exempt && this.crosses(lng, lat, nextLng, nextLat)) return Infinity;
      s = next;
      lng = nextLng;
      lat = nextLat;
      weight = nextWeight;
    }
    return cost;
  }

  private weight(lng: number, lat: number): number {
    const mask = this.mask;
    let x = Math.floor((lng + 180) * FINE_PER_DEG);
    let y = Math.floor((90 - lat) * FINE_PER_DEG);
    if (x < 0) x += FW;
    else if (x >= FW) x -= FW;
    if (y < 0) y = 0;
    else if (y >= FH) y = FH - 1;
    const s = mask.state[(y >> 5) * CW + (x >> 5)];
    if (s === WATER) return 1;
    if (s === LAND) return Infinity;
    if ((mask.bits[(s << 5) + (y & 31)] >>> (x & 31)) & 1) return Infinity;
    return 1 + PENALTY_GAIN * mask.penalty(s)[((y & 31) << 5) | (x & 31)];
  }

  private crosses(x1: number, y1: number, x2: number, y2: number): boolean {
    const span = x2 - x1;
    if (span > 180) return this.crossesPlain(x1, y1, x2 - 360, y2) || this.crossesPlain(x1 + 360, y1, x2, y2);
    if (span < -180) return this.crossesPlain(x1, y1, x2 + 360, y2) || this.crossesPlain(x1 - 360, y1, x2, y2);
    return this.crossesPlain(x1, y1, x2, y2);
  }

  private crossesPlain(x1: number, y1: number, x2: number, y2: number): boolean {
    const mask = this.mask;
    const state = mask.state;
    const cxa = Math.max(0, Math.floor(((x1 < x2 ? x1 : x2) + 180) * COARSE_PER_DEG));
    const cxb = Math.min(CW - 1, Math.floor(((x1 < x2 ? x2 : x1) + 180) * COARSE_PER_DEG));
    const cya = Math.max(0, Math.floor((90 - (y1 < y2 ? y2 : y1)) * COARSE_PER_DEG));
    const cyb = Math.min(CH - 1, Math.floor((90 - (y1 < y2 ? y1 : y2)) * COARSE_PER_DEG));
    const edges = mask.edges;
    const edgeStart = mask.edgeStart;
    const edgeList = mask.edgeList;
    const dx = x2 - x1;
    const dy = y2 - y1;
    for (let cy = cya; cy <= cyb; cy++) {
      for (let cx = cxa; cx <= cxb; cx++) {
        const s = state[cy * CW + cx];
        if (s < 0) continue;
        const end = edgeStart[s + 1];
        for (let k = edgeStart[s]; k < end; k++) {
          const o = edgeList[k] << 2;
          const ex0 = edges[o];
          const ey0 = edges[o + 1];
          const ex1 = edges[o + 2];
          const ey1 = edges[o + 3];
          const ux = ex1 - ex0;
          const uy = ey1 - ey0;
          const d1 = ux * (y1 - ey0) - uy * (x1 - ex0);
          const d2 = ux * (y2 - ey0) - uy * (x2 - ex0);
          if (d1 > 0 === d2 > 0) continue;
          const d3 = dx * (ey0 - y1) - dy * (ex0 - x1);
          const d4 = dx * (ey1 - y1) - dy * (ex1 - x1);
          if (d3 > 0 !== d4 > 0) return true;
        }
      }
    }
    return false;
  }
}
