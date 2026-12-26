import { formatNumber, t } from '../i18n';
import type { FrameState, Trip } from '../types';
import { type Rgb, INK, WHITE, css, luminance, mix } from './color';
import { type Rect, clamp, clamp01 } from './geometry';
import { drawModeIcon } from './icons';
import { type TextBlock, capBaseline, fitBlock, font } from './text';

const KM_PER_MILE = 1.609344;
const GROUP_SEPARATOR = formatNumber(1000).charAt(1);

export interface TitleLayout {
  rect: Rect;
  title: TextBlock | null;
  subtitle: TextBlock | null;
  textX: number;
  padY: number;
  spacing: number;
}

export interface DistanceLayout {
  rect: Rect;
  digits: string;
  unit: string;
  cell: number;
  slot: number;
  numberSize: number;
  unitSize: number;
  unitWidth: number;
  ring: number;
  progress: number;
}

export function panelShadow(ctx: CanvasRenderingContext2D, scale: number, ratio: number, strength: number): void {
  ctx.shadowColor = `rgba(0, 0, 0, ${strength})`;
  ctx.shadowBlur = 14 * scale * ratio;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 3 * scale * ratio;
}

export function clearShadow(ctx: CanvasRenderingContext2D): void {
  ctx.shadowColor = 'rgba(0, 0, 0, 0)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
}

export function drawDarkPanel(
  ctx: CanvasRenderingContext2D,
  rect: Rect,
  radius: number,
  scale: number,
  ratio: number,
): void {
  ctx.save();
  panelShadow(ctx, scale, ratio, 0.38);
  ctx.fillStyle = css(INK, 0.9);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.w, rect.h, radius);
  ctx.fill();
  clearShadow(ctx);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = scale;
  ctx.beginPath();
  ctx.roundRect(rect.x + scale / 2, rect.y + scale / 2, rect.w - scale, rect.h - scale, Math.max(0, radius - scale / 2));
  ctx.stroke();
  ctx.restore();
}

export function layoutTitle(ctx: CanvasRenderingContext2D, trip: Trip, safe: Rect, scale: number): TitleLayout | null {
  const { settings } = trip;
  if (!settings.showTitle) return null;
  const inset = 30 * scale;
  const padRight = 20 * scale;
  const padY = 14 * scale;
  const spacing = 5 * scale;
  const maxCard = Math.min(safe.w, 500 * scale);
  const maxText = maxCard - inset - padRight;
  const title = fitBlock(ctx, settings.title, 700, 29 * scale, 18 * scale, maxText, 2, 1.16);
  const subtitle = fitBlock(ctx, settings.subtitle, 500, 15 * scale, 12 * scale, maxText, 2, 1.28);
  if (!title && !subtitle) return null;
  const textWidth = Math.max(title?.width ?? 0, subtitle?.width ?? 0);
  const w = Math.ceil(inset + textWidth + padRight);
  const blocks =
    (title ? title.lineHeight * title.lines.length : 0) +
    (subtitle ? subtitle.lineHeight * subtitle.lines.length : 0) +
    (title && subtitle ? spacing : 0);
  const h = Math.ceil(blocks + padY * 2);
  const x = safe.x + (safe.w - w) / 2;
  return { rect: { x, y: safe.y, w, h }, title, subtitle, textX: x + inset, padY, spacing };
}

function drawBlock(ctx: CanvasRenderingContext2D, block: TextBlock, x: number, top: number, color: string): number {
  ctx.font = font(block.weight, block.size);
  ctx.fillStyle = color;
  let y = top;
  for (const line of block.lines) {
    ctx.fillText(line, x, capBaseline(y, block.lineHeight, block.size));
    y += block.lineHeight;
  }
  return y;
}

export function drawTitle(
  ctx: CanvasRenderingContext2D,
  layout: TitleLayout,
  opacity: number,
  accent: Rgb,
  scale: number,
  ratio: number,
): void {
  const alpha = clamp01(opacity);
  if (alpha <= 0) return;
  const { rect } = layout;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(0, (1 - alpha) * 8 * scale);
  drawDarkPanel(ctx, rect, 16 * scale, scale, ratio);
  ctx.fillStyle = css(accent);
  ctx.beginPath();
  ctx.roundRect(rect.x + 14 * scale, rect.y + layout.padY, 4 * scale, rect.h - layout.padY * 2, 2 * scale);
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  let y = rect.y + layout.padY;
  if (layout.title) y = drawBlock(ctx, layout.title, layout.textX, y, css(WHITE)) + layout.spacing;
  if (layout.subtitle) drawBlock(ctx, layout.subtitle, layout.textX, y, css(WHITE, 0.74));
  ctx.restore();
}

function plainLength(digits: string): number {
  return digits.split(GROUP_SEPARATOR).join('').length;
}

function slotCells(value: number): number {
  const magnitude = Math.log10(Math.max(1, value));
  return magnitude + 1;
}

function slotSeparators(value: number): number {
  const magnitude = Math.log10(Math.max(1, value));
  let count = 0;
  for (let group = 1; group <= 6; group += 1) count += clamp01(magnitude - (group * 3 - 1));
  return count;
}

export function layoutDistance(
  ctx: CanvasRenderingContext2D,
  frame: FrameState,
  trip: Trip,
  safe: Rect,
  scale: number,
): DistanceLayout | null {
  const { settings } = trip;
  if (!settings.showDistance || !(frame.totalKm > 0)) return null;
  const factor = settings.units === 'mi' ? 1 / KM_PER_MILE : 1;
  const traveled = clamp(frame.traveledKm, 0, frame.totalKm);
  const shown = Math.round(traveled * factor);
  const digits = formatNumber(shown);
  const unit = t.hud.units[settings.units];
  const numberSize = 21 * scale;
  const unitSize = 13 * scale;
  ctx.font = font(700, numberSize);
  let cell = 0;
  for (let digit = 0; digit <= 9; digit += 1) cell = Math.max(cell, ctx.measureText(String(digit)).width);
  const separator = ctx.measureText(GROUP_SEPARATOR).width;
  const smooth = traveled * factor;
  const exact = plainLength(digits) * cell + (digits.length - plainLength(digits)) * separator;
  const slot = Math.max(exact, slotCells(smooth) * cell + slotSeparators(smooth) * separator);
  ctx.font = font(600, unitSize);
  const unitWidth = ctx.measureText(unit).width;
  const h = 46 * scale;
  const ring = 17 * scale;
  const w = 6 * scale + ring * 2 + 11 * scale + slot + 6 * scale + unitWidth + 18 * scale;
  const x = safe.x + (safe.w - w) / 2;
  const y = safe.y + safe.h - h;
  return {
    rect: { x, y, w, h },
    digits,
    unit,
    cell,
    slot,
    numberSize,
    unitSize,
    unitWidth,
    ring,
    progress: clamp01(traveled / frame.totalKm),
  };
}

export function drawDistance(
  ctx: CanvasRenderingContext2D,
  layout: DistanceLayout,
  frame: FrameState,
  trip: Trip,
  accent: Rgb,
  scale: number,
  ratio: number,
): void {
  const { rect, ring } = layout;
  ctx.save();
  drawDarkPanel(ctx, rect, rect.h / 2, scale, ratio);
  const centerX = rect.x + 6 * scale + ring;
  const centerY = rect.y + rect.h / 2;
  const bright = luminance(accent) < 0.16 ? mix(accent, WHITE, 0.45) : accent;
  const stroke = 3 * scale;
  ctx.lineWidth = stroke;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.17)';
  ctx.beginPath();
  ctx.arc(centerX, centerY, ring - stroke / 2, 0, Math.PI * 2);
  ctx.stroke();
  if (layout.progress > 0) {
    ctx.strokeStyle = css(bright);
    ctx.beginPath();
    ctx.arc(centerX, centerY, ring - stroke / 2, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * layout.progress);
    ctx.stroke();
  }
  const legMode = trip.legs[clamp(frame.legIndex, 0, Math.max(0, trip.legs.length - 1))]?.mode ?? null;
  drawModeIcon(ctx, frame.mode ?? legMode, centerX, centerY, 19 * scale, css(WHITE), css(INK));
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.font = font(700, layout.numberSize);
  ctx.fillStyle = css(WHITE);
  const baseline = capBaseline(rect.y, rect.h, layout.numberSize);
  const separator = ctx.measureText(GROUP_SEPARATOR).width;
  const slotRight = centerX + ring + 11 * scale + layout.slot;
  const plain = plainLength(layout.digits);
  const exact = plain * layout.cell + (layout.digits.length - plain) * separator;
  let cursor = slotRight - (layout.slot - exact) / 2;
  for (const char of Array.from(layout.digits).reverse()) {
    const width = char === GROUP_SEPARATOR ? separator : layout.cell;
    ctx.fillText(char, cursor - width / 2, baseline);
    cursor -= width;
  }
  ctx.textAlign = 'left';
  ctx.font = font(600, layout.unitSize);
  ctx.fillStyle = css(WHITE, 0.72);
  ctx.fillText(layout.unit, slotRight + 6 * scale, baseline);
  ctx.restore();
}
