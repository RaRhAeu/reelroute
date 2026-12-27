import { t } from '../i18n';
import { ASPECTS, MAP_CITIES, MAP_STYLES, MAX_SUMMARY_SECTIONS, SUMMARY_SECTION_COUNT_LENGTH, SUMMARY_SECTION_LABEL_LENGTH, TRANSPORT_MODES } from '../types';
import type { AspectId, Leg, MapCitiesId, MapStyleId, Stop, SummarySection, TransportMode, Trip, TripSettings, TripStore } from '../types';
import { wrapLongitude } from './geo';

export const STORAGE_KEY = 'reelroute.trip.v1';
const DEFAULTS_KEY = 'reelroute.defaults.v2';
const LEGACY_CAR_COLOR = '#ffffff';

let idCounter = 0;

export function createId(prefix = 'id'): string {
  idCounter += 1;
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}${idCounter.toString(36)}${random}`;
}

function defaultSettings(): TripSettings {
  return {
    title: '',
    subtitle: '',
    mapStyle: 'satellite',
    aspect: '9:16',
    lineColor: '#ff5630',
    lineWidth: 4,
    vehicleScale: 1,
    speed: 1,
    targetDuration: 0,
    pitch: 50,
    zoomOffset: 0,
    rotateCamera: true,
    showTitle: true,
    showLabels: true,
    showFlags: true,
    showDistance: true,
    showSummary: true,
    summarySections: [],
    showMapBorders: true,
    showMapCountries: true,
    mapCities: 'capitals',
    carColor: '#d62839',
    customCarYaw: 0,
    units: 'km',
    fps: 30,
  };
}

export function createDefaultTrip(): Trip {
  return { stops: [], legs: [], settings: defaultSettings() };
}

export function createDemoTrip(): Trip {
  const places: Array<[string, string, string, number, number]> = [
    [t.demo.places.lisbon, 'Portugal', 'PT', -9.1393, 38.7223],
    [t.demo.places.madrid, 'Spain', 'ES', -3.7038, 40.4168],
    [t.demo.places.barcelona, 'Spain', 'ES', 2.1686, 41.3874],
    [t.demo.places.valencia, 'Spain', 'ES', -0.3763, 39.4699],
    [t.demo.places.palma, 'Spain', 'ES', 2.6502, 39.5696],
  ];
  const modes: TransportMode[] = ['plane', 'train', 'car', 'boat'];
  return {
    stops: places.map(([name, country, countryCode, lng, lat], index) => ({
      id: `demo-stop-${index + 1}`,
      name,
      country,
      countryCode,
      lng,
      lat,
    })),
    legs: modes.map((mode, index) => ({ id: `demo-leg-${index + 1}`, mode })),
    settings: { ...defaultSettings(), title: t.demo.title, subtitle: t.demo.subtitle },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function hexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;
}

function oneOf<T extends string>(value: unknown, options: readonly T[], fallback: T): T {
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : fallback;
}

function sectionCount(value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value, '');
}

function sanitizeSummarySections(input: unknown): SummarySection[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const sections: SummarySection[] = [];
  for (const raw of input) {
    if (!isRecord(raw)) {
      continue;
    }
    let id = typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : createId('section');
    if (seen.has(id)) {
      id = createId('section');
    }
    seen.add(id);
    sections.push({
      id,
      label: text(raw.label, '').slice(0, SUMMARY_SECTION_LABEL_LENGTH),
      count: sectionCount(raw.count).slice(0, SUMMARY_SECTION_COUNT_LENGTH),
    });
  }
  return sections.slice(0, MAX_SUMMARY_SECTIONS);
}

function sanitizeSettings(input: unknown): TripSettings {
  const base = defaultSettings();
  const raw = isRecord(input) ? input : {};
  const mapStyle = oneOf<MapStyleId>(raw.mapStyle, MAP_STYLES, base.mapStyle);
  const legacyMapLabels = flag(raw.showMapLabels, true);
  return {
    title: text(raw.title, base.title),
    subtitle: text(raw.subtitle, base.subtitle),
    mapStyle,
    aspect: oneOf<AspectId>(raw.aspect, Object.keys(ASPECTS) as AspectId[], base.aspect),
    lineColor: hexColor(raw.lineColor, base.lineColor),
    lineWidth: finite(raw.lineWidth, base.lineWidth),
    vehicleScale: finite(raw.vehicleScale, base.vehicleScale),
    speed: finite(raw.speed, base.speed),
    targetDuration: Math.min(Math.max(Math.round(finite(raw.targetDuration, base.targetDuration)), 0), 600),
    pitch: finite(raw.pitch, base.pitch),
    zoomOffset: finite(raw.zoomOffset, base.zoomOffset),
    rotateCamera: flag(raw.rotateCamera, base.rotateCamera),
    showTitle: flag(raw.showTitle, base.showTitle),
    showLabels: flag(raw.showLabels, base.showLabels),
    showFlags: flag(raw.showFlags, base.showFlags),
    showDistance: flag(raw.showDistance, base.showDistance),
    showSummary: flag(raw.showSummary, base.showSummary),
    summarySections: sanitizeSummarySections(raw.summarySections),
    showMapBorders: flag(raw.showMapBorders, mapStyle === 'satellite' ? legacyMapLabels : base.showMapBorders),
    showMapCountries: flag(raw.showMapCountries, legacyMapLabels),
    mapCities: oneOf<MapCitiesId>(raw.mapCities, MAP_CITIES, legacyMapLabels ? base.mapCities : 'none'),
    carColor: hexColor(raw.carColor, base.carColor),
    customCarYaw: ((finite(raw.customCarYaw, base.customCarYaw) % 360) + 360) % 360,
    units: raw.units === 'mi' ? 'mi' : 'km',
    fps: raw.fps === 60 ? 60 : 30,
  };
}

function sanitizeStops(input: unknown): Stop[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const stops: Stop[] = [];
  for (const raw of input) {
    if (!isRecord(raw)) {
      continue;
    }
    const lng = raw.lng;
    const lat = raw.lat;
    if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat)) {
      continue;
    }
    let id = typeof raw.id === 'string' && raw.id.length > 0 ? raw.id : createId('stop');
    if (seen.has(id)) {
      id = createId('stop');
    }
    seen.add(id);
    const stop: Stop = {
      id,
      name: text(raw.name, ''),
      lng: wrapLongitude(lng),
      lat: Math.min(90, Math.max(-90, lat)),
    };
    if (typeof raw.country === 'string' && raw.country.length > 0) {
      stop.country = raw.country;
    }
    if (typeof raw.countryCode === 'string' && /^[a-zA-Z]{2}$/.test(raw.countryCode)) {
      stop.countryCode = raw.countryCode.toUpperCase();
    }
    stops.push(stop);
  }
  return stops;
}

function makeLeg(id: string, mode: TransportMode, customVehicle: boolean): Leg {
  const leg: Leg = { id, mode };
  if (mode === 'car' && customVehicle) {
    leg.customVehicle = true;
  }
  return leg;
}

function sanitizeLegs(input: unknown): Leg[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input.map((raw) => {
    const record = isRecord(raw) ? raw : {};
    return makeLeg(
      typeof record.id === 'string' && record.id.length > 0 ? record.id : '',
      oneOf<TransportMode>(record.mode, TRANSPORT_MODES, 'plane'),
      record.customVehicle === true,
    );
  });
}

function sameStopOrder(a: Stop[], b: Stop[]): boolean {
  return a.length === b.length && a.every((stop, index) => stop.id === b[index].id);
}

function sameLegs(a: Leg[], b: Leg[]): boolean {
  return a.length === b.length && a.every(
      (leg, index) =>
        leg.id === b[index].id &&
        leg.mode === b[index].mode &&
        (leg.customVehicle === true) === (b[index].customVehicle === true),
    );
}

function alignLegs(previous: Trip | null, stops: Stop[], legs: Leg[]): Leg[] {
  const needed = Math.max(0, stops.length - 1);
  const usedIds = new Set<string>();
  const claim = (id: string): string => {
    const next = id.length > 0 && !usedIds.has(id) ? id : createId('leg');
    usedIds.add(next);
    return next;
  };
  const positional =
    previous === null || sameStopOrder(previous.stops, stops) || !sameLegs(previous.legs, legs);
  if (positional) {
    return Array.from({ length: needed }, (_, index) => {
      const leg = legs[index];
      return leg ? makeLeg(claim(leg.id), leg.mode, leg.customVehicle === true) : makeLeg(claim(''), 'plane', false);
    });
  }
  const byPair = new Map<string, Leg>();
  const departing = new Map<string, Leg>();
  const arriving = new Map<string, Leg>();
  previous.legs.forEach((leg, index) => {
    const from = previous.stops[index];
    const to = previous.stops[index + 1];
    if (!from || !to) {
      return;
    }
    byPair.set(`${from.id}>${to.id}`, leg);
    departing.set(from.id, leg);
    arriving.set(to.id, leg);
  });
  const consumed = new Set<Leg>();
  const matched: Array<Leg | null> = Array.from({ length: needed }, (_, index) => {
    const from = stops[index].id;
    const to = stops[index + 1].id;
    const leg = byPair.get(`${from}>${to}`) ?? byPair.get(`${to}>${from}`) ?? null;
    if (leg === null || consumed.has(leg)) {
      return null;
    }
    consumed.add(leg);
    return leg;
  });
  return matched.map((leg, index) => {
    if (leg) {
      return makeLeg(claim(leg.id), leg.mode, leg.customVehicle === true);
    }
    const candidates = [arriving.get(stops[index + 1].id), departing.get(stops[index].id)];
    const inherited = candidates.find((candidate) => candidate !== undefined && !consumed.has(candidate));
    if (!inherited) {
      return makeLeg(claim(''), 'plane', false);
    }
    consumed.add(inherited);
    return makeLeg(claim(inherited.id), inherited.mode, inherited.customVehicle === true);
  });
}

function normalizeTrip(previous: Trip | null, input: unknown): Trip {
  const raw = isRecord(input) ? input : {};
  const stops = sanitizeStops(raw.stops);
  const legs = alignLegs(previous, stops, sanitizeLegs(raw.legs));
  return { stops, legs, settings: sanitizeSettings(raw.settings) };
}

export function parseTrip(input: unknown): Trip | null {
  if (!isRecord(input) || !Array.isArray(input.stops)) {
    return null;
  }
  return normalizeTrip(null, input);
}

function readStoredTrip(): Trip | null {
  try {
    const storage = globalThis.localStorage;
    const stored = storage?.getItem(STORAGE_KEY);
    const upgraded = storage?.getItem(DEFAULTS_KEY) === '1';
    storage?.setItem(DEFAULTS_KEY, '1');
    if (!stored) {
      return null;
    }
    const trip = parseTrip(JSON.parse(stored));
    if (trip && !upgraded && trip.settings.carColor === LEGACY_CAR_COLOR) {
      trip.settings.carColor = defaultSettings().carColor;
    }
    return trip;
  } catch {
    return null;
  }
}

function writeStoredTrip(trip: Trip): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(trip));
  } catch {
    return;
  }
}

export function createTripStore(initial?: Trip): TripStore {
  let current: Trip = initial
    ? normalizeTrip(null, structuredClone(initial))
    : (readStoredTrip() ?? createDefaultTrip());
  const listeners = new Set<(trip: Trip) => void>();

  const commit = (next: Trip): void => {
    current = next;
    writeStoredTrip(current);
    for (const listener of [...listeners]) {
      listener(current);
    }
  };

  return {
    get: () => current,
    set(trip) {
      commit(normalizeTrip(current, structuredClone(trip)));
    },
    update(mutator) {
      const draft = structuredClone(current);
      mutator(draft);
      commit(normalizeTrip(current, draft));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
