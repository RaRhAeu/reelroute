import type { Trip } from '../types';
import { type Rgb, WHITE, css, luminance, mix } from './color';
import { type Rect, clamp01, easeOutCubic } from './geometry';
import { drawDarkPanel } from './panels';
import { font } from './text';

const KM_PER_MILE = 1.609344;
const WORLD_COUNTRIES = 195;
const CARD_DELAY_SECONDS = 0.6;
const CARD_FADE_SECONDS = 0.5;
const COUNT_DELAY_SECONDS = 0.85;
const COUNT_SECONDS = 1.3;
const COUNT_STAGGER_SECONDS = 0.12;

export interface TripStats {
  countries: number;
  cities: number;
  worldPercent: number;
}

interface SummaryCell {
  value: number;
  decimals: number;
  suffix: string;
  label: string;
}

export function tripStats(trip: Trip): TripStats {
  const countries = new Set<string>();
  const cities = new Set<string>();
  for (const stop of trip.stops) {
    const country = (stop.countryCode || stop.country || '').trim().toLowerCase();
    if (country) countries.add(country);
    cities.add(`${stop.name.trim().toLowerCase()}|${country}`);
  }
  return {
    countries: countries.size,
    cities: cities.size,
    worldPercent: (countries.size / WORLD_COUNTRIES) * 100,
  };
}

export function summaryFade(seconds: number | null): number {
  if (seconds === null) return 1;
  return 1 - clamp01(seconds / 0.6);
}

function formatValue(value: number, decimals: number): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export function drawSummary(
  ctx: CanvasRenderingContext2D,
  trip: Trip,
  totalKm: number,
  seconds: number,
  safe: Rect,
  accent: Rgb,
  scale: number,
  ratio: number,
): void {
  const presence = easeOutCubic(clamp01((seconds - CARD_DELAY_SECONDS) / CARD_FADE_SECONDS));
  if (presence <= 0) return;
  const stats = tripStats(trip);
  const miles = trip.settings.units === 'mi';
  const distance = miles ? totalKm / KM_PER_MILE : totalKm;
  const cells: SummaryCell[] = [
    { value: stats.countries, decimals: 0, suffix: '', label: stats.countries === 1 ? 'country' : 'countries' },
    { value: stats.worldPercent, decimals: stats.worldPercent < 10 ? 1 : 0, suffix: '%', label: 'of the world' },
    { value: stats.cities, decimals: 0, suffix: '', label: stats.cities === 1 ? 'city' : 'cities' },
    { value: distance, decimals: 0, suffix: '', label: miles ? 'miles travelled' : 'km travelled' },
  ];
  const heading = trip.settings.showTitle ? trip.settings.title.trim() : '';
  const pad = 20 * scale;
  const cellHeight = 70 * scale;
  const headingHeight = heading ? 34 * scale : 0;
  const w = Math.min(safe.w, 430 * scale);
  const h = pad * 2 + headingHeight + cellHeight * 2;
  const x = safe.x + (safe.w - w) / 2;
  const y = safe.y + safe.h - h + (1 - presence) * 26 * scale;
  const bright = luminance(accent) < 0.16 ? mix(accent, WHITE, 0.45) : accent;
  const numberSize = 31 * scale;
  const labelSize = 12.5 * scale;
  const columnWidth = (w - pad * 2) / 2;

  ctx.save();
  ctx.globalAlpha = presence;
  drawDarkPanel(ctx, { x, y, w, h }, 22 * scale, scale, ratio);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  if (heading) {
    ctx.font = font(600, 15 * scale);
    ctx.fillStyle = css(WHITE, 0.92);
    let text = heading;
    while (text.length > 1 && ctx.measureText(text).width > w - pad * 2) text = `${text.slice(0, -2).trimEnd()}\u2026`;
    ctx.fillText(text, x + pad, y + pad + 15 * scale);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x + pad, y + pad + headingHeight - 7 * scale, w - pad * 2, scale);
  }
  cells.forEach((cell, index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const cellX = x + pad + column * columnWidth;
    const cellY = y + pad + headingHeight + row * cellHeight;
    const progress = easeOutCubic(clamp01((seconds - COUNT_DELAY_SECONDS - index * COUNT_STAGGER_SECONDS) / COUNT_SECONDS));
    const shown = cell.value * progress;
    ctx.fillStyle = css(bright);
    ctx.beginPath();
    ctx.roundRect(cellX, cellY + 12 * scale, 3.5 * scale, cellHeight - 24 * scale, 2 * scale);
    ctx.fill();
    ctx.font = font(700, numberSize);
    ctx.fillStyle = css(WHITE);
    const digits = formatValue(progress >= 1 ? cell.value : shown, cell.decimals);
    const textX = cellX + 14 * scale;
    ctx.fillText(digits, textX, cellY + 39 * scale);
    if (cell.suffix) {
      const width = ctx.measureText(digits).width;
      ctx.font = font(600, numberSize * 0.62);
      ctx.fillStyle = css(WHITE, 0.82);
      ctx.fillText(cell.suffix, textX + width + 2 * scale, cellY + 39 * scale);
    }
    ctx.font = font(500, labelSize);
    ctx.fillStyle = css(WHITE, 0.66);
    ctx.fillText(cell.label, textX, cellY + 58 * scale);
  });
  ctx.restore();
}
