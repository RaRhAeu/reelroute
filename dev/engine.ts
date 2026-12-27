import * as THREE from 'three';
import { createEngine } from '../src/engine';
import { ASPECTS, MAP_CITIES, STAGE_PIXEL_RATIO } from '../src/types';
import type { AspectId, Engine, FrameState, Leg, LngLat, MapStyleId, ResolvedLeg, Stop, TransportMode, Trip, TripSettings } from '../src/types';

declare global {
  interface Window {
    __engine: Engine;
    __trip: Trip;
    __route: ResolvedLeg[];
    __ready: boolean;
    __frame: FrameState | null;
    __setTime: (t: number) => FrameState;
    __customCar: THREE.Object3D;
  }
}

const DEG = Math.PI / 180;
const RADIUS_KM = 6371.0088;

function stop(id: string, name: string, lng: number, lat: number, countryCode = ''): Stop {
  return { id, name, lng, lat, countryCode };
}

function distanceKm(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLng = (b[0] - a[0]) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLng / 2) ** 2;
  return 2 * RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function vector(p: LngLat): [number, number, number] {
  const c = Math.cos(p[1] * DEG);
  return [Math.cos(p[0] * DEG) * c, Math.sin(p[0] * DEG) * c, Math.sin(p[1] * DEG)];
}

function arc(a: LngLat, b: LngLat, pieces: number): LngLat[] {
  const va = vector(a);
  const vb = vector(b);
  const omega = Math.acos(Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2])));
  const out: LngLat[] = [];
  let previous = a[0];
  for (let i = 0; i <= pieces; i++) {
    const f = i / pieces;
    const ka = omega < 1e-9 ? 1 - f : Math.sin((1 - f) * omega) / Math.sin(omega);
    const kb = omega < 1e-9 ? f : Math.sin(f * omega) / Math.sin(omega);
    const x = va[0] * ka + vb[0] * kb;
    const y = va[1] * ka + vb[1] * kb;
    const z = va[2] * ka + vb[2] * kb;
    let lng = Math.atan2(y, x) / DEG;
    lng += Math.round((previous - lng) / 360) * 360;
    previous = lng;
    out.push([lng, Math.atan2(z, Math.hypot(x, y)) / DEG]);
  }
  return out;
}

function road(a: LngLat, b: LngLat, wiggle: number): LngLat[] {
  const pieces = Math.max(24, Math.min(600, Math.round(distanceKm(a, b) / 1.5)));
  const base = arc(a, b, pieces);
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy) || 1;
  return base.map((p, i) => {
    const f = i / pieces;
    const envelope = Math.sin(Math.PI * f);
    const offset = (Math.sin(f * 21) * 0.6 + Math.sin(f * 7.3 + 1) * 1 + Math.sin(f * 47) * 0.25) * wiggle * length * envelope;
    return [p[0] + (-dy / length) * offset, p[1] + (dx / length) * offset] as LngLat;
  });
}

function pathLength(coords: LngLat[]): number {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) sum += distanceKm(coords[i - 1], coords[i]);
  return sum;
}

function bowed(a: LngLat, b: LngLat): LngLat[] {
  const direct = distanceKm(a, b);
  const pieces = Math.max(24, Math.round(direct / 60));
  const base = arc(a, b, pieces);
  const sideKm = Math.min(700, direct * 0.18);
  return base.map((p, i) => {
    const f = i / pieces;
    const before = base[Math.max(0, i - 1)];
    const after = base[Math.min(pieces, i + 1)];
    const scale = Math.cos(p[1] * DEG);
    const dx = (after[0] - before[0]) * scale;
    const dy = after[1] - before[1];
    const length = Math.hypot(dx, dy) || 1;
    const offset = (Math.sin(Math.PI * f) * sideKm) / 111.195;
    return [p[0] + ((-dy / length) * offset) / Math.max(0.2, scale), p[1] + (dx / length) * offset] as LngLat;
  });
}

function resolve(stops: Stop[], legs: Leg[], bow: boolean): ResolvedLeg[] {
  return legs.map((leg, i) => {
    const from = stops[i];
    const to = stops[i + 1];
    const a: LngLat = [from.lng, from.lat];
    const b: LngLat = [to.lng, to.lat];
    const air = leg.mode === 'plane' || leg.mode === 'boat';
    if (bow && leg.mode === 'plane') {
      return { mode: leg.mode, from, to, coords: bowed(a, b), distanceKm: distanceKm(a, b), routed: false };
    }
    const coords = air ? arc(a, b, Math.max(8, Math.round(distanceKm(a, b) / 60))) : road(a, b, 0.035);
    return { mode: leg.mode, from, to, coords, distanceKm: pathLength(coords), routed: !air };
  });
}

const PLACES: Record<string, Stop> = {
  warsaw: stop('waw', 'Warsaw', 21.0122, 52.2297, 'PL'),
  lisbon: stop('lis', 'Lisbon', -9.1393, 38.7223, 'PT'),
  porto: stop('opo', 'Porto', -8.6291, 41.1579, 'PT'),
  newyork: stop('nyc', 'New York', -74.006, 40.7128, 'US'),
  tokyo: stop('tyo', 'Tokyo', 139.6917, 35.6895, 'JP'),
  honolulu: stop('hnl', 'Honolulu', -157.8583, 21.3069, 'US'),
  losangeles: stop('lax', 'Los Angeles', -118.2437, 34.0522, 'US'),
  sydney: stop('syd', 'Sydney', 151.2093, -33.8688, 'AU'),
  santiago: stop('scl', 'Santiago', -70.6693, -33.4489, 'CL'),
  krakow: stop('krk', 'Krakow', 19.945, 50.0647, 'PL'),
  wieliczka: stop('wie', 'Wieliczka', 20.0647, 49.9871, 'PL'),
  zakopane: stop('zak', 'Zakopane', 19.9496, 49.2992, 'PL'),
  tromso: stop('tos', 'Tromso', 18.9553, 69.6492, 'NO'),
  reykjavik: stop('rek', 'Reykjavik', -21.9426, 64.1466, 'IS'),
  fiji: stop('nan', 'Nadi', 177.4414, -17.7765, 'FJ'),
  samoa: stop('apw', 'Apia', -171.7514, -13.8507, 'WS'),
  gdansk: stop('gdn', 'Gdansk', 18.6466, 54.352, 'PL'),
  istanbul: stop('ist', 'Istanbul', 28.9784, 41.0082, 'TR'),
  dubai: stop('dxb', 'Dubai', 55.2708, 25.2048, 'AE'),
  bangkok: stop('bkk', 'Bangkok', 100.5018, 13.7563, 'TH'),
  hanoi: stop('han', 'Hanoi', 105.8342, 21.0278, 'VN'),
  danang: stop('dad', 'Da Nang', 108.2022, 16.0544, 'VN'),
  saigon: stop('sgn', 'Ho Chi Minh City', 106.6297, 10.8231, 'VN'),
};

type Scenario = { stops: Stop[]; modes: TransportMode[]; custom?: boolean[]; bow?: boolean };

function many(): Scenario {
  const stops: Stop[] = [];
  const modes: TransportMode[] = [];
  const cycle: TransportMode[] = ['car', 'train', 'plane', 'car', 'boat', 'walk'];
  const requested = Number(new URLSearchParams(location.search).get('stops') ?? '34');
  const count = Number.isFinite(requested) && requested >= 2 ? Math.floor(requested) : 34;
  for (let i = 0; i < count; i++) {
    const angle = i * 0.55;
    const radius = 2 + i * 0.75 * (33 / (count - 1));
    stops.push(stop(`m${i}`, `Stop ${i + 1}`, 10 + Math.cos(angle) * radius * 1.5, 47 + Math.sin(angle) * radius * 0.8));
    if (i > 0) modes.push(cycle[i % cycle.length]);
  }
  return { stops, modes };
}

const SCENARIOS: Record<string, () => Scenario> = {
  default: () => ({ stops: [PLACES.warsaw, PLACES.lisbon, PLACES.porto, PLACES.newyork], modes: ['plane', 'car', 'plane'] }),
  antimeridian: () => ({ stops: [PLACES.tokyo, PLACES.honolulu, PLACES.losangeles], modes: ['plane', 'plane'] }),
  dateline: () => ({ stops: [PLACES.fiji, PLACES.samoa], modes: ['boat'] }),
  shortcar: () => ({ stops: [PLACES.krakow, PLACES.wieliczka], modes: ['car'] }),
  longflight: () => ({ stops: [PLACES.sydney, PLACES.santiago, PLACES.warsaw], modes: ['plane', 'plane'] }),
  north: () => ({ stops: [PLACES.warsaw, PLACES.tromso, PLACES.reykjavik], modes: ['plane', 'plane'] }),
  cars: () => ({ stops: [PLACES.warsaw, PLACES.krakow, PLACES.zakopane], modes: ['car', 'car'], custom: [false, true] }),
  mixed: () => ({ stops: [PLACES.warsaw, PLACES.krakow, PLACES.wieliczka, PLACES.lisbon], modes: ['train', 'walk', 'plane'] }),
  arcs: () => ({ stops: [PLACES.warsaw, PLACES.lisbon, PLACES.newyork, PLACES.tokyo], modes: ['plane', 'plane', 'plane'], bow: true }),
  asia: () => ({
    stops: [
      PLACES.warsaw,
      PLACES.krakow,
      PLACES.zakopane,
      PLACES.krakow,
      PLACES.warsaw,
      PLACES.gdansk,
      PLACES.warsaw,
      PLACES.istanbul,
      PLACES.dubai,
      PLACES.bangkok,
      PLACES.hanoi,
      PLACES.danang,
      PLACES.saigon,
      PLACES.bangkok,
      PLACES.warsaw,
      PLACES.lisbon,
      PLACES.porto,
      PLACES.warsaw,
    ],
    modes: ['train', 'car', 'car', 'train', 'train', 'train', 'plane', 'plane', 'plane', 'plane', 'train', 'car', 'plane', 'plane', 'plane', 'car', 'plane'],
  }),
  single: () => ({ stops: [PLACES.lisbon], modes: [] }),
  empty: () => ({ stops: [], modes: [] }),
  many,
};

function customCar(): THREE.Object3D {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 1), new THREE.MeshStandardMaterial({ color: '#ff2d95', metalness: 0.4, roughness: 0.35 }));
  body.position.y = 0.14;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.13, 0.45), new THREE.MeshStandardMaterial({ color: '#141821', metalness: 0.6, roughness: 0.2 }));
  cabin.position.set(0, 0.28, -0.06);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.3, 12), new THREE.MeshStandardMaterial({ color: '#ffe14a' }));
  nose.rotation.x = Math.PI / 2;
  nose.position.set(0, 0.3, 0.38);
  group.add(body, cabin, nose);
  return group;
}

const params = new URLSearchParams(location.search);
const scenarioName = params.get('trip') ?? 'default';
const scenario = (SCENARIOS[scenarioName] ?? SCENARIOS.default)();
const aspect = (params.get('aspect') ?? '9:16') as AspectId;
const number = (key: string, fallback: number): number => {
  const value = params.get(key);
  return value === null || value === '' || Number.isNaN(Number(value)) ? fallback : Number(value);
};

const settings: TripSettings = {
  title: 'Sample trip',
  subtitle: scenarioName,
  mapStyle: (params.get('style') ?? 'satellite') as MapStyleId,
  aspect,
  lineColor: params.get('line') ?? '#ffd23f',
  lineWidth: number('width', 4),
  vehicleScale: number('vehicle', 1),
  speed: number('speed', 1),
  pitch: number('pitch', 40),
  zoomOffset: number('zoom', 0),
  rotateCamera: params.get('rotate') !== '0',
  showTitle: true,
  showLabels: true,
  showFlags: true,
  showDistance: true,
  showSummary: true,
  summarySections: [],
  showMapBorders: (params.get('borders') ?? params.get('labels')) !== '0',
  showMapCountries: (params.get('countries') ?? params.get('labels')) !== '0',
  mapCities: MAP_CITIES.find((value) => value === params.get('cities')) ?? (params.get('labels') !== '0' ? 'all' : 'none'),
  carColor: params.get('car') ?? (scenarioName === 'cars' ? '#1f6feb' : '#ffffff'),
  customCarYaw: 0,
  units: 'km',
  fps: 30,
  targetDuration: 0,
};

const legs: Leg[] = scenario.modes.map((mode, i) => ({ id: `leg${i}`, mode, customVehicle: scenario.custom?.[i] === true }));
const trip: Trip = { stops: scenario.stops, legs, settings };
const route = resolve(trip.stops, trip.legs, scenario.bow === true);

const size = ASPECTS[aspect] ?? ASPECTS['9:16'];
const stageElement = document.getElementById('stage') as HTMLDivElement;
const overlay = document.getElementById('overlay') as HTMLDivElement;
const info = document.getElementById('info') as HTMLPreElement;
const scrub = document.getElementById('scrub') as HTMLInputElement;
const playButton = document.getElementById('play') as HTMLButtonElement;
const markersToggle = document.getElementById('markers') as HTMLInputElement;
markersToggle.checked = params.get('markers') === '1';
stageElement.style.width = `${size.width / STAGE_PIXEL_RATIO}px`;
stageElement.style.height = `${size.height / STAGE_PIXEL_RATIO}px`;

let playing = false;
let time = 0;
let last = 0;

function show(frame: FrameState): void {
  window.__frame = frame;
  scrub.max = String(frame.duration || 1);
  scrub.value = String(frame.t);
  const stopsText = frame.stops
    .map((s) => `${s.index} ${s.stop.name.padEnd(12)} ${s.x.toFixed(0)},${s.y.toFixed(0)} ${s.visible ? 'vis' : '---'} r=${s.reveal.toFixed(2)}${s.active ? ' *' : ''}`)
    .join('\n');
  info.textContent = `t ${frame.t.toFixed(2)} / ${frame.duration.toFixed(2)}\nphase ${frame.phase} leg ${frame.legIndex} p=${frame.legProgress.toFixed(3)} mode ${frame.mode}\nkm ${frame.traveledKm.toFixed(1)} / ${frame.totalKm.toFixed(1)} title ${frame.titleOpacity.toFixed(2)}\n${stopsText}`;
  overlay.replaceChildren();
  if (!markersToggle.checked) return;
  for (const s of frame.stops) {
    if (!s.visible || s.reveal <= 0) continue;
    const marker = document.createElement('div');
    marker.className = s.active ? 'marker active' : 'marker';
    marker.style.left = `${s.x}px`;
    marker.style.top = `${s.y}px`;
    marker.style.opacity = String(s.reveal);
    const label = document.createElement('span');
    label.textContent = s.stop.name;
    marker.append(label);
    overlay.append(marker);
  }
}

async function main(): Promise<void> {
  const engine = await createEngine({ container: document.getElementById('map') as HTMLDivElement, size });
  window.__engine = engine;
  window.__trip = trip;
  window.__route = route;
  window.__customCar = customCar();
  if (params.get('custom') !== '0') engine.setCustomModel('car', window.__customCar);
  await engine.setTrip(trip, route);
  window.__setTime = (t: number): FrameState => {
    time = t;
    const frame = engine.seek(t);
    show(frame);
    return frame;
  };
  window.__setTime(number('t', 0));
  await engine.settle();
  window.__ready = true;

  scrub.addEventListener('input', () => {
    playing = false;
    playButton.textContent = 'Play';
    window.__setTime(Number(scrub.value));
  });
  markersToggle.addEventListener('change', () => window.__setTime(time));
  playButton.addEventListener('click', () => {
    playing = !playing;
    playButton.textContent = playing ? 'Pause' : 'Play';
    if (playing && time >= engine.duration) time = 0;
    last = performance.now();
  });
  const tick = (now: number): void => {
    if (playing) {
      time = Math.min(engine.duration, time + (now - last) / 1000);
      last = now;
      window.__setTime(time);
      if (time >= engine.duration) {
        playing = false;
        playButton.textContent = 'Play';
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  if (params.get('play') === '1') playButton.click();
}

void main();
