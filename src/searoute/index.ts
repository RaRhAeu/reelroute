import type { LngLat } from '../types';
import type { RouteStats, WorkerReply, WorkerRequest } from './protocol.ts';

export type SeaRouteStats = RouteStats & { maskMs: number };

export interface SeaRouteResult {
  points: LngLat[];
  stats: SeaRouteStats;
}

export interface SeaLandRaster {
  cells: Uint8Array;
  width: number;
  height: number;
}

export class SeaRouteError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'SeaRouteError';
    this.code = code;
  }
}

interface Pending {
  resolve(reply: WorkerReply): void;
  reject(error: Error): void;
}

interface Job {
  id: number;
  promise: Promise<SeaRouteResult>;
  waiters: number;
  settled: boolean;
}

const CACHE_LIMIT = 256;
const KEPT_ERRORS = new Set(['no-route', 'no-sea', 'invalid']);

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();
const jobs = new Map<string, Job>();

function fail(error: Error): void {
  const waiting = [...pending.values()];
  pending.clear();
  if (worker) worker.terminate();
  worker = null;
  for (const entry of waiting) entry.reject(error);
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const created = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  created.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    const entry = pending.get(reply.id);
    if (!entry) return;
    pending.delete(reply.id);
    if (reply.type === 'error') entry.reject(new SeaRouteError(reply.code, reply.message));
    else entry.resolve(reply);
  };
  created.onerror = (event) => {
    event.preventDefault();
    fail(new SeaRouteError('failed', `Sea route worker failed: ${event.message || 'unknown error'}`));
  };
  created.onmessageerror = () => {
    fail(new SeaRouteError('failed', 'Sea route worker sent an unreadable message'));
  };
  worker = created;
  return created;
}

function request(message: WorkerRequest): Promise<WorkerReply> {
  return new Promise((resolve, reject) => {
    pending.set(message.id, { resolve, reject });
    try {
      ensureWorker().postMessage(message);
    } catch (error) {
      pending.delete(message.id);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function abortError(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason;
  if (reason instanceof Error) return reason;
  return new DOMException('Sea route request was aborted', 'AbortError');
}

function keyOf(from: LngLat, to: LngLat): string {
  return `${from[0]},${from[1]};${to[0]},${to[1]}`;
}

function trimCache(): void {
  if (jobs.size <= CACHE_LIMIT) return;
  for (const [key, job] of jobs) {
    if (jobs.size <= CACHE_LIMIT) break;
    if (job.settled && job.waiters === 0) jobs.delete(key);
  }
}

function startJob(key: string, from: LngLat, to: LngLat): Job {
  const id = nextId++;
  const origin: [number, number] = [from[0], from[1]];
  const target: [number, number] = [to[0], to[1]];
  const promise = request({ type: 'route', id, from: origin, to: target }).then((reply) => {
    if (reply.type !== 'route') throw new SeaRouteError('failed', 'Sea route worker sent an unexpected reply');
    const flat = reply.points;
    const points: LngLat[] = [];
    for (let i = 0; i < flat.length; i += 2) points.push([flat[i], flat[i + 1]]);
    const last = points.length - 1;
    points[0] = [origin[0], origin[1]];
    const turns = Math.round((points[last][0] - target[0]) / 360);
    points[last] = [target[0] + 360 * turns, target[1]];
    return { points, stats: { ...reply.stats, maskMs: reply.maskMs } };
  });
  const job: Job = { id, promise, waiters: 0, settled: false };
  jobs.set(key, job);
  promise.then(
    () => {
      job.settled = true;
      trimCache();
    },
    (error: unknown) => {
      job.settled = true;
      const kept = error instanceof SeaRouteError && KEPT_ERRORS.has(error.code);
      if (!kept && jobs.get(key) === job) jobs.delete(key);
      trimCache();
    },
  );
  return job;
}

export function seaRouteDetailed(from: LngLat, to: LngLat, signal?: AbortSignal): Promise<SeaRouteResult> {
  if (signal?.aborted) return Promise.reject(abortError(signal));
  const key = keyOf(from, to);
  const job = jobs.get(key) ?? startJob(key, from, to);
  job.waiters++;
  return new Promise((resolve, reject) => {
    let finished = false;
    const onAbort = (): void => {
      if (finished) return;
      finished = true;
      job.waiters--;
      if (job.waiters === 0 && !job.settled) {
        if (jobs.get(key) === job) jobs.delete(key);
        const entry = pending.get(job.id);
        if (entry) {
          pending.delete(job.id);
          worker?.postMessage({ type: 'cancel', id: job.id } satisfies WorkerRequest);
          entry.reject(abortError(signal));
        }
      }
      reject(abortError(signal));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    job.promise.then(
      (result) => {
        if (finished) return;
        finished = true;
        job.waiters--;
        signal?.removeEventListener('abort', onAbort);
        resolve({ points: result.points.map((point): LngLat => [point[0], point[1]]), stats: { ...result.stats } });
      },
      (error: unknown) => {
        if (finished) return;
        finished = true;
        job.waiters--;
        signal?.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

export async function seaRoute(from: LngLat, to: LngLat, signal?: AbortSignal): Promise<LngLat[]> {
  const result = await seaRouteDetailed(from, to, signal);
  return result.points;
}

export async function preloadSeaRoute(): Promise<number> {
  const reply = await request({ type: 'warm', id: nextId++ });
  if (reply.type !== 'warm') throw new SeaRouteError('failed', 'Sea route worker sent an unexpected reply');
  return reply.maskMs;
}

export async function seaLandRaster(
  west: number,
  south: number,
  east: number,
  north: number,
  width: number,
  height: number,
): Promise<SeaLandRaster> {
  const reply = await request({ type: 'raster', id: nextId++, west, south, east, north, width, height });
  if (reply.type !== 'raster') throw new SeaRouteError('failed', 'Sea route worker sent an unexpected reply');
  return { cells: reply.cells, width: reply.width, height: reply.height };
}
