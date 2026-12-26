import { readFileSync } from 'node:fs';
import { SeaRouter } from '../src/searoute/router.ts';
import { createLandIndex, distanceKm, inspectRoute } from './searoute-land.mjs';

const PORTS = {
  lisbon: [-9.14, 38.7], porto: [-8.7, 41.14], bilbao: [-3.05, 43.35], southampton: [-1.4, 50.89], dover: [1.33, 51.125],
  calais: [1.86, 50.97], rotterdam: [4.05, 51.98], copenhagen: [12.6, 55.7], oslo: [10.74, 59.9], bergen: [5.32, 60.39],
  stockholm: [18.1, 59.34], helsinki: [24.96, 60.16], tallinn: [24.77, 59.45], riga: [24.1, 57.0], gdansk: [18.67, 54.4],
  reykjavik: [-21.93, 64.15], dublin: [-6.2, 53.34], barcelona: [2.18, 41.37], marseille: [5.36, 43.3], genoa: [8.92, 44.4],
  naples: [14.26, 40.84], palermo: [13.37, 38.13], venice: [12.33, 45.43], split: [16.43, 43.5], dubrovnik: [18.08, 42.66],
  piraeus: [23.635, 37.94], heraklion: [25.14, 35.34], istanbul: [28.98, 41.01], odesa: [30.75, 46.49], valletta: [14.52, 35.9],
  tunis: [10.3, 36.81], algiers: [3.07, 36.77], alexandria: [29.87, 31.2], haifa: [35.0, 32.82], limassol: [33.05, 34.67],
  casablanca: [-7.6, 33.6], dakar: [-17.42, 14.68], capetown: [18.43, -33.9], durban: [31.03, -29.87], mombasa: [39.65, -4.07],
  jeddah: [39.17, 21.48], dubai: [55.27, 25.27], mumbai: [72.83, 18.93], colombo: [79.84, 6.94], singapore: [103.85, 1.26],
  laemchabang: [100.88, 13.08], hongkong: [114.17, 22.28], shanghai: [121.8, 31.2], busan: [129.05, 35.1], tokyo: [139.78, 35.62],
  manila: [120.96, 14.58], jakarta: [106.88, -6.1], bali: [115.21, -8.74], perth: [115.74, -32.05], sydney: [151.22, -33.86],
  auckland: [174.77, -36.84], suva: [178.43, -18.14], honolulu: [-157.87, 21.3], papeete: [-149.57, -17.54], anchorage: [-149.9, 61.2],
  vancouver: [-123.1, 49.29], seattle: [-122.34, 47.6], sanfrancisco: [-122.4, 37.81], losangeles: [-118.26, 33.73],
  panamacity: [-79.53, 8.95], lima: [-77.15, -12.05], valparaiso: [-71.63, -33.03], ushuaia: [-68.3, -54.81],
  buenosaires: [-58.37, -34.6], rio: [-43.17, -22.9], recife: [-34.87, -8.05], colon: [-79.9, 9.36], cartagena: [-75.55, 10.4],
  havana: [-82.35, 23.14], miami: [-80.17, 25.77], nassau: [-77.34, 25.08], newyork: [-74.02, 40.68], halifax: [-63.57, 44.64],
  nuuk: [-51.72, 64.18], sanjuan: [-66.11, 18.47], tromso: [18.96, 69.65], longyearbyen: [15.63, 78.23], murmansk: [33.05, 69.0],
};

const limit = Number(process.argv[2] ?? 260);
const topology = JSON.parse(readFileSync(new URL('../node_modules/world-atlas/land-10m.json', import.meta.url), 'utf8'));
const buildStarted = performance.now();
const router = new SeaRouter(topology);
console.log(`mask build ${(performance.now() - buildStarted).toFixed(0)} ms`);
const land = createLandIndex();
const control = { pause: async () => {}, aborted: () => false };
const names = Object.keys(PORTS);
const pairs = [];
for (let i = 0; i < names.length; i++) {
  for (let j = 0; j < names.length; j++) {
    if (i !== j && distanceKm(PORTS[names[i]], PORTS[names[j]]) < 900) pairs.push([names[i], names[j]]);
  }
}
let seed = 12345;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
while (pairs.length < limit) {
  const a = names[Math.floor(random() * names.length)];
  const b = names[Math.floor(random() * names.length)];
  if (a !== b) pairs.push([a, b]);
}

const failures = [];
const rejected = [];
const timings = [];
let repaired = 0;
for (const [a, b] of pairs.slice(0, limit)) {
  const from = PORTS[a];
  const to = PORTS[b];
  const label = `${a}-${b}`;
  let output;
  const started = performance.now();
  try {
    output = await router.route(from, to, control);
  } catch (error) {
    rejected.push(`${label}: ${error.message} (${(performance.now() - started).toFixed(0)} ms)`);
    continue;
  }
  const ms = performance.now() - started;
  const stats = output.stats;
  const points = [];
  for (let i = 0; i < output.points.length; i += 2) points.push([output.points[i], output.points[i + 1]]);
  const report = inspectRoute(land, points, from, to, 0.2);
  const allowance = Math.max(3, Math.max(stats.hopFromKm, stats.hopToKm) * 1.1 + 1);
  const greatCircle = distanceKm(from, to);
  const problems = [];
  if (points.length > 3000) problems.push(`points ${points.length}`);
  if (report.maxSpacing > 20.5) problems.push(`spacing ${report.maxSpacing.toFixed(1)}`);
  if (report.maxLngJump > 180) problems.push(`lng jump ${report.maxLngJump.toFixed(1)}`);
  if (report.worstLandKm > allowance) problems.push(`land ${report.worstLandKm.toFixed(1)} km from port (allowed ${allowance.toFixed(1)}) ${JSON.stringify(report.offenders.slice(0, 2))}`);
  if (report.length < greatCircle * 0.999) problems.push(`shorter than great circle`);
  if (distanceKm(points[0], from) > 0.001 || distanceKm(points[points.length - 1], to) > 0.001) problems.push('endpoints');
  if (problems.length > 0) failures.push(`${label}: ${problems.join('; ')}`);
  if (stats.attempts > 1) repaired++;
  timings.push({ label, ms, km: report.length, factor: report.length / greatCircle, expanded: stats.expanded + stats.guideExpanded, attempts: stats.attempts });
}

timings.sort((x, y) => y.ms - x.ms);
const total = timings.reduce((sum, item) => sum + item.ms, 0);
console.log(`routes ${timings.length}, rejected ${rejected.length}, failures ${failures.length}, multi-attempt ${repaired}`);
console.log(`time mean ${(total / Math.max(1, timings.length)).toFixed(0)} ms, median ${timings[Math.floor(timings.length / 2)]?.ms.toFixed(0)} ms, max ${timings[0]?.ms.toFixed(0)} ms`);
console.log('slowest:');
for (const item of timings.slice(0, 12)) console.log(`  ${item.label.padEnd(28)} ${item.ms.toFixed(0).padStart(6)} ms ${item.km.toFixed(0).padStart(6)} km x${item.factor.toFixed(2)} expanded ${item.expanded} attempts ${item.attempts}`);
const detours = [...timings].sort((x, y) => y.factor - x.factor).slice(0, 10);
console.log('largest detours:');
for (const item of detours) console.log(`  ${item.label.padEnd(28)} ${item.km.toFixed(0).padStart(6)} km x${item.factor.toFixed(2)}`);
if (rejected.length > 0) console.log(`rejected:\n  ${rejected.join('\n  ')}`);
if (failures.length > 0) {
  console.error(`FAILED:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log('PASS');
