import { FONT_FAMILY } from '../fonts';
import { formatNumber, t } from '../i18n';
import type { Trip } from '../types';

const EMOJI_FAMILY = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji"';
const ELLIPSIS = '\u2026';
const HUD_SAMPLE = [
  t.hud.stop,
  t.hud.ofTheWorld,
  ...Object.values(t.hud.units),
  ...Object.values(t.hud.travelled),
  ...[1, 2, 5].flatMap((count) => [t.hud.countries(count), t.hud.cities(count)]),
];

export function font(weight: number, size: number): string {
  return `${weight} ${size}px ${FONT_FAMILY}, ${EMOJI_FAMILY}`;
}

export async function prepareHud(trip: Trip): Promise<void> {
  const sample = [
    trip.settings.title,
    trip.settings.subtitle,
    ...trip.stops.map((stop) => stop.name),
    ...trip.stops.map((stop) => flagEmoji(stop.countryCode) ?? ''),
    `${formatNumber(1234567890.5, 1)}%${ELLIPSIS}`,
    ...HUD_SAMPLE,
  ].join(' ');
  await Promise.all([500, 600, 700].map((weight) => document.fonts.load(font(weight, 16), sample)));
}

export function capBaseline(top: number, height: number, size: number): number {
  return top + height / 2 + size * 0.35;
}

export function flagEmoji(code: string | undefined): string | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(upper)) return null;
  return String.fromCodePoint(...Array.from(upper, (char) => 0x1f1e6 + char.charCodeAt(0) - 65));
}

export function fitText(ctx: CanvasRenderingContext2D, value: string, maxWidth: number): string {
  const text = value.trim().replace(/\s+/g, ' ');
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    const candidate = chars.slice(0, middle).join('').trimEnd() + ELLIPSIS;
    if (ctx.measureText(candidate).width <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return chars.slice(0, low).join('').trimEnd() + ELLIPSIS;
}

function breakLines(ctx: CanvasRenderingContext2D, words: string[], maxWidth: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export interface TextBlock {
  lines: string[];
  size: number;
  weight: number;
  lineHeight: number;
  width: number;
}

export function fitBlock(
  ctx: CanvasRenderingContext2D,
  value: string,
  weight: number,
  maxSize: number,
  minSize: number,
  maxWidth: number,
  maxLines: number,
  leading: number,
): TextBlock | null {
  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const steps = 12;
  let lines: string[] = [];
  let size = minSize;
  for (let step = 0; step <= steps; step += 1) {
    size = maxSize + ((minSize - maxSize) * step) / steps;
    ctx.font = font(weight, size);
    lines = breakLines(ctx, words, maxWidth);
    const fits = lines.length <= maxLines && lines.every((line) => ctx.measureText(line).width <= maxWidth);
    if (fits) break;
  }
  if (lines.length > maxLines) {
    const head = lines.slice(0, maxLines - 1);
    const tail = lines.slice(maxLines - 1).join(' ');
    lines = [...head, tail];
  }
  lines = lines.map((line) => fitText(ctx, line, maxWidth));
  const width = Math.max(...lines.map((line) => ctx.measureText(line).width));
  return { lines, size, weight, lineHeight: size * leading, width };
}
