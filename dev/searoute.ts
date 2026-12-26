import {
  preloadSeaRoute,
  seaLandRaster,
  seaRoute,
  seaRouteDetailed,
  type SeaRouteStats,
} from '../src/searoute';
import type { LngLat } from '../src/types';

interface BenchCase {
  label: string;
  from: LngLat;
  to: LngLat;
}

interface BenchResult {
  name: string;
  from: LngLat;
  to: LngLat;
  points: LngLat[] | null;
  stats: SeaRouteStats | null;
  wallMs: number;
  error: string | null;
  errorCode: string | null;
}

interface Bench {
  cases: Record<string, BenchCase>;
  results: Record<string, BenchResult>;
  ready: boolean;
  run(name: string): Promise<BenchResult>;
  runCustom(from: LngLat, to: LngLat, name?: string): Promise<BenchResult>;
  show(name: string): Promise<void>;
  seaRoute: typeof seaRoute;
  seaRouteDetailed: typeof seaRouteDetailed;
  preloadSeaRoute: typeof preloadSeaRoute;
}

declare global {
  interface Window {
    __searoute: Bench;
  }
}

const CASES: Record<string, BenchCase> = {
  'nice-ajaccio': { label: 'Nice to Ajaccio', from: [7.285, 43.695], to: [8.739, 41.92] },
  'barcelona-palma': { label: 'Barcelona to Palma', from: [2.18, 41.37], to: [2.638, 39.555] },
  'lisbon-new-york': { label: 'Lisbon to New York', from: [-9.14, 38.7], to: [-74.02, 40.68] },
  'marseille-tunis': { label: 'Marseille to Tunis', from: [5.36, 43.3], to: [10.3, 36.81] },
  'piraeus-santorini': { label: 'Athens (Piraeus) to Santorini', from: [23.635, 37.94], to: [25.43, 36.39] },
  'dover-calais': { label: 'Dover to Calais', from: [1.33, 51.125], to: [1.86, 50.97] },
  'genoa-barcelona': { label: 'Genoa to Barcelona', from: [8.92, 44.4], to: [2.18, 41.37] },
  'naples-palermo': { label: 'Naples to Palermo', from: [14.26, 40.84], to: [13.37, 38.13] },
  'venice-dubrovnik': { label: 'Venice to Dubrovnik', from: [12.33, 45.43], to: [18.08, 42.66] },
  'southampton-bilbao': { label: 'Southampton to Bilbao', from: [-1.4, 50.89], to: [-3.05, 43.35] },
  'miami-havana': { label: 'Miami to Havana', from: [-80.17, 25.77], to: [-82.35, 23.14] },
  'tokyo-los-angeles': { label: 'Tokyo to Los Angeles', from: [139.78, 35.62], to: [-118.26, 33.73] },
  'cape-town-perth': { label: 'Cape Town to Perth', from: [18.43, -33.9], to: [115.74, -32.05] },
  'stockholm-helsinki': { label: 'Stockholm to Helsinki', from: [18.1, 59.34], to: [24.96, 60.16] },
  'istanbul-odesa': { label: 'Istanbul to Odesa', from: [28.98, 41.01], to: [30.75, 46.49] },
  'athens-centre-santorini': { label: 'Athens city centre to Santorini', from: [23.73, 37.98], to: [25.43, 36.39] },
  'piraeus-patras': { label: 'Piraeus to Patras', from: [23.635, 37.94], to: [21.73, 38.25] },
  'hamburg-oslo': { label: 'Hamburg to Oslo', from: [9.97, 53.54], to: [10.74, 59.9] },
  'sydney-auckland': { label: 'Sydney to Auckland', from: [151.22, -33.86], to: [174.77, -36.84] },
  'seattle-anchorage': { label: 'Seattle to Anchorage', from: [-122.34, 47.6], to: [-149.9, 61.2] },
  'singapore-rotterdam': { label: 'Singapore to Rotterdam', from: [103.85, 1.26], to: [4.3, 51.92] },
  'mumbai-marseille': { label: 'Mumbai to Marseille (Suez)', from: [72.82, 18.93], to: [5.36, 43.29] },
  'panama-city-colon': { label: 'Panama City to Colon (Panama canal)', from: [-79.52, 8.95], to: [-79.9, 9.36] },
  'new-york-los-angeles': { label: 'New York to Los Angeles (Panama canal)', from: [-74.02, 40.68], to: [-118.27, 33.72] },
  'suva-apia': { label: 'Suva to Apia', from: [178.43, -18.14], to: [-171.76, -13.83] },
  'baku-aktau': { label: 'Baku to Aktau', from: [49.87, 40.37], to: [51.2, 43.6] },
  'inland-prague': { label: 'Prague to Stockholm (inland)', from: [14.42, 50.08], to: [18.1, 59.34] },
  'caspian-baku-istanbul': { label: 'Baku to Istanbul (enclosed sea)', from: [49.87, 40.37], to: [28.98, 41.01] },
};

const canvas = document.getElementById('view') as HTMLCanvasElement;
const select = document.getElementById('case') as HTMLSelectElement;
const rerun = document.getElementById('rerun') as HTMLButtonElement;
const statsBox = document.getElementById('stats') as HTMLPreElement;
const context = canvas.getContext('2d') as CanvasRenderingContext2D;
const results: Record<string, BenchResult> = {};
let drawToken = 0;

function parsePair(value: string | null): LngLat | null {
  if (!value) return null;
  const parts = value.split(',').map(Number);
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
  return [parts[0], parts[1]];
}

async function compute(name: string, from: LngLat, to: LngLat): Promise<BenchResult> {
  const started = performance.now();
  const result: BenchResult = {
    name,
    from,
    to,
    points: null,
    stats: null,
    wallMs: 0,
    error: null,
    errorCode: null,
  };
  try {
    const route = await seaRouteDetailed(from, to);
    result.points = route.points;
    result.stats = route.stats;
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: unknown }).code;
    result.errorCode = typeof code === 'string' ? code : null;
  }
  result.wallMs = performance.now() - started;
  results[name] = result;
  return result;
}

function describe(result: BenchResult): string {
  const lines = [`${result.name}`, `from ${result.from.join(', ')}  to ${result.to.join(', ')}`];
  if (result.error || !result.stats || !result.points) {
    lines.push(`rejected: ${result.error ?? 'unknown'}`, `wall ${result.wallMs.toFixed(0)} ms`);
    return lines.join('\n');
  }
  const stats = result.stats;
  lines.push(
    `length ${stats.lengthKm.toFixed(0)} km  great circle ${stats.greatCircleKm.toFixed(0)} km  x${(stats.lengthKm / stats.greatCircleKm).toFixed(3)}`,
    `points ${result.points.length}  vertices ${stats.vertices}  grid nodes ${stats.gridNodes}${stats.direct ? '  direct' : ''}`,
    `expanded ${stats.expanded}  guide ${stats.guideExpanded}  attempts ${stats.attempts}`,
    `port hops ${stats.hopFromKm.toFixed(2)} / ${stats.hopToKm.toFixed(2)} km`,
    `wall ${result.wallMs.toFixed(0)} ms  worker ${stats.totalMs.toFixed(0)} ms  search ${stats.searchMs.toFixed(0)} ms  smooth ${stats.smoothMs.toFixed(0)} ms`,
    `mask build ${stats.maskMs.toFixed(0)} ms`,
  );
  return lines.join('\n');
}

async function draw(result: BenchResult): Promise<void> {
  const token = ++drawToken;
  const width = Math.max(320, Math.floor(window.innerWidth));
  const height = Math.max(240, Math.floor(window.innerHeight));
  canvas.width = width;
  canvas.height = height;
  statsBox.textContent = describe(result);
  statsBox.classList.toggle('error', result.error !== null);
  let line: LngLat[] = result.points ?? [];
  if (line.length === 0) {
    const shift = Math.round((result.from[0] - result.to[0]) / 360) * 360;
    line = [result.from, [result.to[0] + shift, result.to[1]]];
  }
  let west = Infinity;
  let east = -Infinity;
  let south = Infinity;
  let north = -Infinity;
  for (const point of line) {
    west = Math.min(west, point[0]);
    east = Math.max(east, point[0]);
    south = Math.min(south, point[1]);
    north = Math.max(north, point[1]);
  }
  const zoom = Number(new URLSearchParams(window.location.search).get('pad') ?? '0.18');
  const padLng = Math.max(0.15, (east - west) * zoom);
  const padLat = Math.max(0.15, (north - south) * zoom);
  west -= padLng;
  east += padLng;
  south -= padLat;
  north += padLat;
  const stretch = Math.max(0.1, Math.cos((((south + north) / 2) * Math.PI) / 180));
  const spanLng = east - west;
  const spanLat = north - south;
  const wanted = (width / (height - Math.min(0.3 * height, 170))) * (1 / stretch);
  if (spanLng / spanLat < wanted) {
    const grow = (spanLat * wanted - spanLng) / 2;
    west -= grow;
    east += grow;
  } else {
    const grow = (spanLng / wanted - spanLat) / 2;
    south -= grow;
    north += grow;
  }
  const reserved = Math.min(0.3, 170 / height);
  south -= ((north - south) * reserved) / (1 - reserved);
  south = Math.max(-90, south);
  north = Math.min(90, north);
  const raster = await seaLandRaster(west, south, east, north, width, height);
  if (token !== drawToken) return;
  const image = context.createImageData(width, height);
  const cells = raster.cells;
  for (let i = 0; i < cells.length; i++) {
    const o = i * 4;
    if (cells[i]) {
      image.data[o] = 58;
      image.data[o + 1] = 68;
      image.data[o + 2] = 62;
    } else {
      image.data[o] = 14;
      image.data[o + 1] = 30;
      image.data[o + 2] = 52;
    }
    image.data[o + 3] = 255;
  }
  context.putImageData(image, 0, 0);
  const px = (lng: number): number => ((lng - west) / (east - west)) * width;
  const py = (lat: number): number => ((north - lat) / (north - south)) * height;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (result.points) {
    context.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    context.lineWidth = 5;
    context.beginPath();
    result.points.forEach((point, index) => {
      if (index === 0) context.moveTo(px(point[0]), py(point[1]));
      else context.lineTo(px(point[0]), py(point[1]));
    });
    context.stroke();
    context.strokeStyle = '#ffc857';
    context.lineWidth = 2.2;
    context.stroke();
    if (result.points.length <= 400) {
      context.fillStyle = '#ffffff';
      for (const point of result.points) {
        context.beginPath();
        context.arc(px(point[0]), py(point[1]), 1.6, 0, Math.PI * 2);
        context.fill();
      }
    }
  } else {
    context.setLineDash([8, 8]);
    context.strokeStyle = '#ff7b6b';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(px(line[0][0]), py(line[0][1]));
    context.lineTo(px(line[1][0]), py(line[1][1]));
    context.stroke();
    context.setLineDash([]);
  }
  const ends: [LngLat, string][] = [
    [line[0], '#4ade80'],
    [line[line.length - 1], '#f87171'],
  ];
  for (const [point, color] of ends) {
    context.fillStyle = color;
    context.strokeStyle = '#0b1420';
    context.lineWidth = 2;
    context.beginPath();
    context.arc(px(point[0]), py(point[1]), 6, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
}

async function run(name: string): Promise<BenchResult> {
  const entry = CASES[name];
  if (!entry) throw new Error(`Unknown sea route case: ${name}`);
  const result = await compute(name, entry.from, entry.to);
  if (select.value !== name) select.value = name;
  await draw(result);
  return result;
}

async function runCustom(from: LngLat, to: LngLat, name = 'custom'): Promise<BenchResult> {
  const result = await compute(name, from, to);
  await draw(result);
  return result;
}

async function show(name: string): Promise<void> {
  const result = results[name];
  if (result) await draw(result);
}

for (const [name, entry] of Object.entries(CASES)) {
  const option = document.createElement('option');
  option.value = name;
  option.textContent = entry.label;
  select.append(option);
}

const bench: Bench = {
  cases: CASES,
  results,
  ready: false,
  run,
  runCustom,
  show,
  seaRoute,
  seaRouteDetailed,
  preloadSeaRoute,
};
window.__searoute = bench;

select.addEventListener('change', () => {
  void run(select.value);
});
rerun.addEventListener('click', () => {
  void run(select.value);
});
window.addEventListener('resize', () => {
  const current = results[select.value] ?? results.custom;
  if (current) void draw(current);
});

const params = new URLSearchParams(window.location.search);
const customFrom = parsePair(params.get('from'));
const customTo = parsePair(params.get('to'));
const initial = params.get('case') ?? 'nice-ajaccio';

async function start(): Promise<void> {
  if (params.get('idle') === '1') {
    statsBox.textContent = 'idle';
  } else if (customFrom && customTo) {
    await runCustom(customFrom, customTo);
  } else {
    await run(CASES[initial] ? initial : 'nice-ajaccio');
  }
  bench.ready = true;
}

void start();
