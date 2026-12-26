import { seaRoute } from '../searoute';
import { ROAD_MODES } from '../types';
import type { LngLat, ResolvedLeg, Stop, TransportMode, Trip } from '../types';
import { flightArc, greatCircle, haversineKm, interpolateGreatCircle, pathLengthKm, pinEndpoints, simplifyPath } from './geo';

const ROUTING_URL = 'https://api.geoapify.com/v1/routing';
const ROUTING_KEY = (import.meta.env.VITE_GEOAPIFY_KEY ?? '').trim();
const ROUTING_TIMEOUT_MS = 25000;
const ROUTING_RETRY_DELAY_MS = 700;
const WALK_PROFILE_MAX_KM = 95;
const ENDPOINT_NUDGES_KM = [1.5, 8];
const NUDGE_MIN_SPAN_RATIO = 4;
const ROAD_MAX_POINTS = 3000;
const SEA_MAX_POINTS = 3000;
const ROUTE_CONCURRENCY = 2;
const MAX_SNAP_KM = 30;

type RoadGeometry = LngLat[] | null;

const roadCache = new Map<string, RoadGeometry>();
const roadRequests = new Map<string, Promise<RoadGeometry>>();
const seaCache = new Map<string, LngLat[]>();

function abortError(): DOMException {
  return new DOMException('Aborted', 'AbortError');
}

function roadKey(from: Stop, to: Stop): string {
  return `${from.lng.toFixed(5)},${from.lat.toFixed(5)};${to.lng.toFixed(5)},${to.lat.toFixed(5)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isCoordinateList(value: unknown): value is LngLat[] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.every(
      (point) =>
        Array.isArray(point) &&
        typeof point[0] === 'number' &&
        typeof point[1] === 'number' &&
        Number.isFinite(point[0]) &&
        Number.isFinite(point[1]),
    )
  );
}

interface RouteGeometry {
  type?: string;
  coordinates?: unknown;
}

function routeCoordinates(geometry: RouteGeometry | undefined): unknown {
  const coordinates = geometry?.coordinates;
  if (geometry?.type === 'MultiLineString' && Array.isArray(coordinates)) {
    return coordinates.flat();
  }
  return coordinates;
}

type RoutingProfile = 'drive' | 'walk';

async function requestPath(profile: RoutingProfile, from: LngLat, to: LngLat): Promise<RoadGeometry> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROUTING_TIMEOUT_MS);
  try {
    const waypoints = `${from[1].toFixed(5)},${from[0].toFixed(5)}|${to[1].toFixed(5)},${to[0].toFixed(5)}`;
    const url = `${ROUTING_URL}?waypoints=${encodeURIComponent(waypoints)}&mode=${profile}&apiKey=${encodeURIComponent(ROUTING_KEY)}`;
    const response = await fetch(url, { signal: controller.signal });
    if (response.status === 400) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Routing server responded with ${response.status}`);
    }
    const data = (await response.json()) as { features?: Array<{ geometry?: RouteGeometry }> };
    const coordinates = routeCoordinates(data.features?.[0]?.geometry);
    if (!isCoordinateList(coordinates)) {
      return null;
    }
    return simplifyPath(
      coordinates.map((point) => [point[0], point[1]] as LngLat),
      ROAD_MAX_POINTS - 2,
    );
  } finally {
    clearTimeout(timer);
  }
}

async function requestRoad(from: Stop, to: Stop): Promise<RoadGeometry> {
  if (!ROUTING_KEY) {
    return null;
  }
  const start: LngLat = [from.lng, from.lat];
  const end: LngLat = [to.lng, to.lat];
  const driven = await requestPath('drive', start, end);
  if (driven) {
    return driven;
  }
  const directKm = haversineKm(start, end);
  if (directKm <= WALK_PROFILE_MAX_KM) {
    const walked = await requestPath('walk', start, end);
    if (walked) {
      return walked;
    }
  }
  for (const nudgeKm of ENDPOINT_NUDGES_KM) {
    if (directKm < nudgeKm * NUDGE_MIN_SPAN_RATIO) {
      continue;
    }
    const share = nudgeKm / directKm;
    const nudged = await requestPath('drive', interpolateGreatCircle(start, end, share), interpolateGreatCircle(start, end, 1 - share));
    if (nudged) {
      return nudged;
    }
  }
  return null;
}

async function loadRoad(key: string, from: Stop, to: Stop): Promise<RoadGeometry> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await delay(ROUTING_RETRY_DELAY_MS);
    }
    try {
      const geometry = await requestRoad(from, to);
      roadCache.set(key, geometry);
      return geometry;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Routing request failed');
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    return Promise.reject(abortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

async function roadGeometry(from: Stop, to: Stop, signal?: AbortSignal): Promise<RoadGeometry> {
  const key = roadKey(from, to);
  if (roadCache.has(key)) {
    return roadCache.get(key) ?? null;
  }
  let request = roadRequests.get(key);
  if (!request) {
    request = loadRoad(key, from, to).finally(() => {
      roadRequests.delete(key);
    });
    request.catch(() => undefined);
    roadRequests.set(key, request);
  }
  try {
    return await raceAbort(request, signal);
  } catch (error) {
    if (signal?.aborted) {
      throw abortError();
    }
    return null;
  }
}

function assembleRoad(geometry: LngLat[], from: LngLat, to: LngLat): LngLat[] {
  const joinKm = 0.003;
  const inner = geometry.slice();
  if (inner.length > 0 && haversineKm(inner[0], from) < joinKm) {
    inner.shift();
  }
  if (inner.length > 0 && haversineKm(inner[inner.length - 1], to) < joinKm) {
    inner.pop();
  }
  const path: LngLat[] = [[from[0], from[1]], ...inner.map((point) => [point[0], point[1]] as LngLat), [to[0], to[1]]];
  return pinEndpoints(path, from, to);
}

async function seaPath(from: Stop, to: Stop, signal?: AbortSignal): Promise<LngLat[] | null> {
  const key = roadKey(from, to);
  const cached = seaCache.get(key);
  if (cached) {
    return cached;
  }
  const start: LngLat = [from.lng, from.lat];
  const end: LngLat = [to.lng, to.lat];
  try {
    const raw = await seaRoute(start, end, signal);
    if (signal?.aborted) {
      throw abortError();
    }
    if (!isCoordinateList(raw)) {
      return null;
    }
    const points = raw.map((point) => [point[0], point[1]] as LngLat);
    const capped = points.length > SEA_MAX_POINTS ? simplifyPath(pinEndpoints(points, start, end), SEA_MAX_POINTS) : points;
    const path = pinEndpoints(capped, start, end);
    seaCache.set(key, path);
    return path;
  } catch (error) {
    if (signal?.aborted) {
      throw abortError();
    }
    return null;
  }
}

async function resolveLeg(mode: TransportMode, from: Stop, to: Stop, signal?: AbortSignal): Promise<ResolvedLeg> {
  const start: LngLat = [from.lng, from.lat];
  const end: LngLat = [to.lng, to.lat];
  let coords: LngLat[] | null = null;
  if (ROAD_MODES.includes(mode) && haversineKm(start, end) > 0.001) {
    const geometry = await roadGeometry(from, to, signal);
    const snapped =
      geometry !== null &&
      haversineKm(geometry[0], start) <= MAX_SNAP_KM &&
      haversineKm(geometry[geometry.length - 1], end) <= MAX_SNAP_KM;
    if (geometry && snapped) {
      coords = assembleRoad(geometry, start, end);
    }
  }
  if (mode === 'boat' && haversineKm(start, end) > 0.001) {
    const sea = await seaPath(from, to, signal);
    coords = sea === null ? null : sea.map((point) => [point[0], point[1]] as LngLat);
  }
  if (coords !== null) {
    return { mode, from, to, coords, distanceKm: pathLengthKm(coords), routed: true };
  }
  if (mode === 'plane') {
    return { mode, from, to, coords: flightArc(start, end), distanceKm: haversineKm(start, end), routed: false };
  }
  const path = greatCircle(start, end);
  return { mode, from, to, coords: path, distanceKm: pathLengthKm(path), routed: false };
}

export function clearRouteCache(): void {
  roadCache.clear();
  seaCache.clear();
}

export async function resolveRoute(trip: Trip, signal?: AbortSignal): Promise<ResolvedLeg[]> {
  if (signal?.aborted) {
    throw abortError();
  }
  const count = Math.max(0, trip.stops.length - 1);
  const results: ResolvedLeg[] = new Array<ResolvedLeg>(count);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < count) {
      const index = cursor;
      cursor += 1;
      if (signal?.aborted) {
        throw abortError();
      }
      const mode = trip.legs[index]?.mode ?? 'plane';
      results[index] = await resolveLeg(mode, trip.stops[index], trip.stops[index + 1], signal);
    }
  };
  await Promise.all(Array.from({ length: Math.min(ROUTE_CONCURRENCY, count) }, () => worker()));
  return results;
}
