import { readFileSync } from 'node:fs';
import { launch } from './lib/browser.mjs';

const trip = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { browser, page, errors } = await launch({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:5173/dev/ui.html');
await page.waitForFunction(() => window.__data, null, { timeout: 30000 });
const result = await page.evaluate(async (raw) => {
  const parsed = window.__data.parseTrip(raw);
  if (!parsed) return { parsed: false };
  const started = performance.now();
  const route = await window.__data.resolveRoute(parsed);
  return {
    parsed: true,
    stops: parsed.stops.length,
    legs: parsed.legs.length,
    seconds: (performance.now() - started) / 1000,
    totalKm: route.reduce((sum, leg) => sum + leg.distanceKm, 0),
    rows: route.map((leg, i) => `${String(i + 1).padStart(2)} ${leg.mode.padEnd(5)} ${leg.routed ? 'routed' : 'direct'} ${Math.round(leg.distanceKm).toString().padStart(5)} km  ${leg.from.name} -> ${leg.to.name}`),
  };
}, trip);
console.log(result.parsed, result.stops, 'stops', result.legs, 'legs', Math.round(result.totalKm), 'km', result.seconds?.toFixed(1), 's');
console.log(result.rows?.join('\n'));
console.log('errors', JSON.stringify(errors.slice(0, 5)));
await browser.close();
