import { language, t } from '../i18n';
import type { PlaceResult } from '../types';
import { wrapLongitude } from './geo';

const PHOTON_URL = 'https://photon.komoot.io/api/';
const PHOTON_REVERSE_URL = 'https://photon.komoot.io/reverse';
const GEOAPIFY_URL = 'https://api.geoapify.com/v1/geocode/autocomplete';
const GEOAPIFY_REVERSE_URL = 'https://api.geoapify.com/v1/geocode/reverse';
const GEOAPIFY_KEY = (import.meta.env.VITE_GEOAPIFY_KEY ?? '').trim();
const RESULT_LIMIT = 6;
const REQUEST_TIMEOUT_MS = 9000;
const REVERSE_TIMEOUT_MS = 3500;

interface PhotonProperties {
  name?: string;
  street?: string;
  housenumber?: string;
  city?: string;
  district?: string;
  county?: string;
  state?: string;
  country?: string;
  countrycode?: string;
  type?: string;
  osm_value?: string;
}

interface PhotonFeature {
  properties?: PhotonProperties;
  geometry?: { coordinates?: unknown };
}

interface GeoapifyItem {
  lat?: number;
  lon?: number;
  name?: string;
  address_line1?: string;
  city?: string;
  state?: string;
  country?: string;
  country_code?: string;
  result_type?: string;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

async function fetchJson(url: string, signal: AbortSignal | undefined, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const forward = (): void => controller.abort();
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  signal?.addEventListener('abort', forward, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!response.ok) {
      throw new Error(`Request failed with status ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (isAbort(error)) {
      throw new Error('Request timed out');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forward);
  }
}

function humanize(value: string | undefined): string {
  if (!value) {
    return '';
  }
  const spaced = value.replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function placeKind(value: string | undefined): string {
  return language === 'en' ? humanize(value) : (t.search.kinds[value ?? ''] ?? '');
}

function describe(kind: string, name: string, parts: Array<string | undefined>): string {
  const seen = new Set<string>([name.toLowerCase()]);
  const region: string[] = [];
  for (const part of parts) {
    if (!part) {
      continue;
    }
    const key = part.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    region.push(part);
  }
  const place = region.join(', ');
  if (kind && place) {
    return `${kind} · ${place}`;
  }
  return kind || place;
}

function fromPhoton(feature: PhotonFeature): PlaceResult | null {
  const props = feature.properties ?? {};
  const coordinates = feature.geometry?.coordinates;
  if (!Array.isArray(coordinates)) {
    return null;
  }
  const lng = coordinates[0];
  const lat = coordinates[1];
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }
  const street = props.street ? [props.street, props.housenumber].filter(Boolean).join(' ') : undefined;
  const name = props.name ?? street ?? props.city ?? props.county ?? props.state ?? props.country;
  if (!name) {
    return null;
  }
  const kind = placeKind(props.type && props.type !== 'other' ? props.type : props.osm_value);
  const result: PlaceResult = {
    name,
    description: describe(kind, name, [props.city, props.state, props.country]),
    lng,
    lat,
  };
  if (props.country) {
    result.country = props.country;
  }
  if (props.countrycode) {
    result.countryCode = props.countrycode.toUpperCase();
  }
  return result;
}

function fromGeoapify(item: GeoapifyItem): PlaceResult | null {
  const { lon: lng, lat } = item;
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }
  const name = item.name ?? item.address_line1 ?? item.city;
  if (!name) {
    return null;
  }
  const result: PlaceResult = {
    name,
    description: describe(placeKind(item.result_type), name, [item.city, item.state, item.country]),
    lng,
    lat,
  };
  if (item.country) {
    result.country = item.country;
  }
  if (item.country_code) {
    result.countryCode = item.country_code.toUpperCase();
  }
  return result;
}

function unique(results: PlaceResult[]): PlaceResult[] {
  const seen = new Set<string>();
  const out: PlaceResult[] = [];
  for (const result of results) {
    const key = `${result.name.toLowerCase()}|${result.description.toLowerCase()}|${result.lat.toFixed(2)},${result.lng.toFixed(2)}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push(result);
  }
  return out.slice(0, RESULT_LIMIT);
}

async function searchPhoton(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const url = `${PHOTON_URL}?q=${encodeURIComponent(query)}&limit=${RESULT_LIMIT}&lang=en`;
  const data = (await fetchJson(url, signal, REQUEST_TIMEOUT_MS)) as { features?: PhotonFeature[] };
  if (!Array.isArray(data.features)) {
    throw new Error('Unexpected geocoder response');
  }
  return unique(data.features.map(fromPhoton).filter((item): item is PlaceResult => item !== null));
}

async function searchGeoapify(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  if (!GEOAPIFY_KEY) {
    throw new Error('Geocoder is not configured');
  }
  const url = `${GEOAPIFY_URL}?text=${encodeURIComponent(query)}&limit=${RESULT_LIMIT}&lang=${language}&format=json&apiKey=${encodeURIComponent(GEOAPIFY_KEY)}`;
  const data = (await fetchJson(url, signal, REQUEST_TIMEOUT_MS)) as { results?: GeoapifyItem[] };
  if (!Array.isArray(data.results)) {
    throw new Error('Unexpected geocoder response');
  }
  return unique(data.results.map(fromGeoapify).filter((item): item is PlaceResult => item !== null));
}

export function parseCoordinates(query: string): { lat: number; lng: number } | null {
  const match = /^\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*(?:,|;|\s)\s*([+-]?\d+(?:\.\d+)?)\s*°?\s*$/.exec(query);
  if (!match) {
    return null;
  }
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 360) {
    return null;
  }
  return { lat, lng: wrapLongitude(lng) };
}

function formatCoordinate(value: number): string {
  return String(Number(value.toFixed(5)));
}

async function reversePhoton(lat: number, lng: number, signal?: AbortSignal): Promise<PlaceResult | null> {
  const url = `${PHOTON_REVERSE_URL}?lon=${lng}&lat=${lat}&lang=en`;
  const data = (await fetchJson(url, signal, REVERSE_TIMEOUT_MS)) as { features?: PhotonFeature[] };
  return Array.isArray(data.features) ? (data.features.map(fromPhoton).find((item) => item !== null) ?? null) : null;
}

async function reverseGeoapify(lat: number, lng: number, signal?: AbortSignal): Promise<PlaceResult | null> {
  const url = `${GEOAPIFY_REVERSE_URL}?lat=${lat}&lon=${lng}&lang=${language}&format=json&apiKey=${encodeURIComponent(GEOAPIFY_KEY)}`;
  const data = (await fetchJson(url, signal, REVERSE_TIMEOUT_MS)) as { results?: GeoapifyItem[] };
  return Array.isArray(data.results) ? (data.results.map(fromGeoapify).find((item) => item !== null) ?? null) : null;
}

async function findNearby(lat: number, lng: number, signal?: AbortSignal): Promise<PlaceResult | null> {
  if (language === 'en' || !GEOAPIFY_KEY) {
    return reversePhoton(lat, lng, signal);
  }
  try {
    const nearby = await reverseGeoapify(lat, lng, signal);
    if (nearby) {
      return nearby;
    }
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
  }
  return reversePhoton(lat, lng, signal);
}

async function searchCoordinates(lat: number, lng: number, signal?: AbortSignal): Promise<PlaceResult[]> {
  const label = `${formatCoordinate(lat)}, ${formatCoordinate(lng)}`;
  const direct: PlaceResult = { name: label, description: t.search.exactCoordinates, lng, lat };
  try {
    const nearby = await findNearby(lat, lng, signal);
    if (!nearby) {
      return [direct];
    }
    const locality = nearby.description.includes(' · ') ? nearby.description.split(' · ')[1] : nearby.description;
    const named: PlaceResult = {
      name: nearby.name,
      description: `${t.search.atCoordinates(label)}${locality ? ` · ${locality}` : ''}`,
      lng,
      lat,
    };
    if (nearby.country) {
      named.country = nearby.country;
      direct.country = nearby.country;
    }
    if (nearby.countryCode) {
      named.countryCode = nearby.countryCode;
      direct.countryCode = nearby.countryCode;
    }
    return [direct, named];
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return [direct];
  }
}

async function searchLocalized(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  try {
    const localized = await searchGeoapify(query, signal);
    if (localized.length > 0) {
      return localized;
    }
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
  }
  return searchPhoton(query, signal);
}

export async function searchPlaces(query: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const coordinates = parseCoordinates(trimmed);
  if (coordinates) {
    return searchCoordinates(coordinates.lat, coordinates.lng, signal);
  }
  if (language !== 'en') {
    return searchLocalized(trimmed, signal);
  }
  let primary: PlaceResult[] = [];
  try {
    primary = await searchPhoton(trimmed, signal);
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return searchGeoapify(trimmed, signal);
  }
  if (primary.length > 0) {
    return primary;
  }
  try {
    return await searchGeoapify(trimmed, signal);
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return primary;
  }
}
