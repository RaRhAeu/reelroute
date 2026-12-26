import type { FrameState, HudExtras, HudView, StopFrame, Trip } from '../types';
import { type Rgb, INK, WHITE, css, luminance, parseColor } from './color';
import { drawCredit } from './credit';
import { type Rect, clamp01, clampInto, easeOutBack, easeOutCubic, fract, nearestPoint, safeArea, stageScale } from './geometry';
import { type Chip, FLAG_SCALE, type Obstacle, placeChips } from './labels';
import { clearShadow, drawDistance, drawTitle, layoutDistance, layoutTitle, panelShadow } from './panels';
import { drawSprite } from './sprite';
import { drawSummary, summaryFade } from './summary';
import { capBaseline, font } from './text';

export { parseSpritePack, setCarSprites } from './sprite';
export { prepareHud } from './text';

function markerRadius(stop: StopFrame, scale: number): number {
  return (stop.active ? 7.5 : 5.5) * scale;
}

function markerGrowth(stop: StopFrame): number {
  return easeOutBack(stop.reveal / 0.7);
}

function chipPresence(stop: StopFrame): number {
  return easeOutCubic((stop.reveal - 0.2) / 0.8) * clamp01(stop.label);
}

function drawPulse(ctx: CanvasRenderingContext2D, stop: StopFrame, t: number, accent: Rgb, scale: number): void {
  const radius = markerRadius(stop, scale);
  const strength = clamp01(stop.reveal) * clamp01(stop.label);
  for (let ring = 0; ring < 2; ring += 1) {
    const phase = fract(t * 0.7 + ring * 0.5);
    const fade = (1 - phase) ** 2 * strength;
    const size = radius + 2 * scale + phase * 19 * scale;
    ctx.beginPath();
    ctx.arc(stop.x, stop.y, size, 0, Math.PI * 2);
    ctx.fillStyle = css(accent, 0.3 * fade);
    ctx.fill();
    ctx.lineWidth = 1.5 * scale;
    ctx.strokeStyle = css(WHITE, 0.75 * fade);
    ctx.stroke();
  }
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  stop: StopFrame,
  accent: Rgb,
  scale: number,
  ratio: number,
): void {
  const radius = markerRadius(stop, scale) * markerGrowth(stop);
  if (radius <= 0) return;
  ctx.save();
  ctx.globalAlpha = clamp01(stop.reveal * 4) * clamp01(stop.label);
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 6 * scale * ratio;
  ctx.shadowOffsetY = 1.5 * scale * ratio;
  ctx.fillStyle = css(WHITE);
  ctx.beginPath();
  ctx.arc(stop.x, stop.y, radius + 2 * scale, 0, Math.PI * 2);
  ctx.fill();
  clearShadow(ctx);
  ctx.strokeStyle = css(INK, 0.4);
  ctx.lineWidth = scale;
  ctx.beginPath();
  ctx.arc(stop.x, stop.y, radius + 2.5 * scale, 0, Math.PI * 2);
  ctx.stroke();
  const pale = luminance(accent) > 0.72;
  ctx.fillStyle = css(accent);
  ctx.beginPath();
  ctx.arc(stop.x, stop.y, radius, 0, Math.PI * 2);
  ctx.fill();
  if (pale) {
    ctx.strokeStyle = css(INK, 0.55);
    ctx.lineWidth = scale;
    ctx.stroke();
  }
  ctx.fillStyle = pale ? css(INK) : css(WHITE);
  ctx.beginPath();
  ctx.arc(stop.x, stop.y, radius * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLeader(ctx: CanvasRenderingContext2D, chip: Chip, presence: number, scale: number): void {
  const { stop, rect } = chip;
  const radius = markerRadius(stop, scale) + 2 * scale;
  const anchor = nearestPoint(rect, stop.x, stop.y);
  const dx = anchor.x - stop.x;
  const dy = anchor.y - stop.y;
  const distance = Math.hypot(dx, dy);
  if (distance < radius + 13 * scale) return;
  const startX = stop.x + (dx / distance) * radius;
  const startY = stop.y + (dy / distance) * radius;
  ctx.save();
  ctx.globalAlpha = presence;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(anchor.x, anchor.y);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.lineWidth = 4 * scale;
  ctx.stroke();
  ctx.strokeStyle = css(WHITE, 0.95);
  ctx.lineWidth = 1.75 * scale;
  ctx.stroke();
  ctx.restore();
}

function drawChip(
  ctx: CanvasRenderingContext2D,
  chip: Chip,
  presence: number,
  accent: Rgb,
  safe: Rect,
  scale: number,
  ratio: number,
): void {
  const { stop } = chip;
  const centerX = chip.rect.x + chip.rect.w / 2;
  const centerY = chip.rect.y + chip.rect.h / 2;
  const dx = stop.x - centerX;
  const dy = stop.y - centerY;
  const distance = Math.hypot(dx, dy) || 1;
  const travel = (1 - presence) * 10 * scale;
  const rect = clampInto(
    { ...chip.rect, x: chip.rect.x + (dx / distance) * travel, y: chip.rect.y + (dy / distance) * travel },
    safe,
  );
  ctx.save();
  ctx.globalAlpha = presence * (chip.active ? 1 : 0.9);
  panelShadow(ctx, scale, ratio, chip.active ? 0.42 : 0.34);
  ctx.fillStyle = chip.active ? css(WHITE) : css(INK, 0.88);
  ctx.beginPath();
  ctx.roundRect(rect.x, rect.y, rect.w, rect.h, rect.h / 2);
  ctx.fill();
  clearShadow(ctx);
  const border = (chip.active ? 2 : 1) * scale;
  ctx.lineWidth = border;
  ctx.strokeStyle = chip.active ? css(accent) : 'rgba(255, 255, 255, 0.18)';
  ctx.beginPath();
  ctx.roundRect(rect.x + border / 2, rect.y + border / 2, rect.w - border, rect.h - border, (rect.h - border) / 2);
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = font(chip.weight, chip.fontSize);
  const baseline = capBaseline(rect.y, rect.h, chip.fontSize);
  let x = rect.x + chip.padX;
  if (chip.flag) {
    ctx.font = font(chip.weight, chip.fontSize * FLAG_SCALE);
    ctx.fillStyle = '#000000';
    ctx.fillText(chip.flag, x, baseline + chip.fontSize * 0.07);
    x += chip.flagWidth + chip.gap;
    ctx.font = font(chip.weight, chip.fontSize);
  }
  ctx.fillStyle = chip.active ? css(INK) : css(WHITE, 0.94);
  ctx.fillText(chip.name, x, baseline);
  ctx.restore();
}

function onStage(stop: StopFrame, view: HudView, margin: number): boolean {
  return stop.x >= -margin && stop.x <= view.width + margin && stop.y >= -margin && stop.y <= view.height + margin;
}

function placeKey(stop: StopFrame): string {
  return `${stop.stop.lng.toFixed(3)},${stop.stop.lat.toFixed(3)}`;
}

function uniquePlaces(stops: StopFrame[]): StopFrame[] {
  const chosen = new Map<string, StopFrame>();
  for (const stop of stops) {
    const key = placeKey(stop);
    const current = chosen.get(key);
    if (!current || stop.active || (!current.active && stop.index > current.index)) chosen.set(key, stop);
  }
  return [...chosen.values()];
}

export function drawHud(
  ctx: CanvasRenderingContext2D,
  frame: FrameState,
  trip: Trip,
  view: HudView,
  extras: HudExtras = { summarySeconds: null, credit: null },
): void {
  const ratio = view.pixelRatio;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, view.width * ratio, view.height * ratio);
  ctx.save();
  ctx.scale(ratio, ratio);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.direction = 'ltr';
  ctx.letterSpacing = '0px';
  ctx.setLineDash([]);
  clearShadow(ctx);

  const { settings } = trip;
  const scale = stageScale(view);
  const safe: Rect = safeArea(view);
  const accent = parseColor(ctx, settings.lineColor);
  const radiusOf = (stop: StopFrame): number => markerRadius(stop, scale);
  const fade = summaryFade(extras.summarySeconds);
  const stops = uniquePlaces(frame.stops.filter((stop) => stop.visible && stop.reveal > 0 && stop.label > 0 && onStage(stop, view, 24 * scale)))
    .sort((a, b) => Number(a.active) - Number(b.active) || a.index - b.index);

  const title = frame.titleOpacity > 0.01 ? layoutTitle(ctx, trip, safe, scale) : null;
  const distance = layoutDistance(ctx, frame, trip, safe, scale);
  const fixed: Obstacle[] = [];
  if (title) fixed.push({ rect: title.rect, weight: 3, owner: null });
  if (distance) fixed.push({ rect: distance.rect, weight: 3, owner: null });
  const chips = settings.showLabels && fade > 0
    ? placeChips(ctx, stops, settings.showFlags, safe, scale, radiusOf, fixed).sort(
        (a, b) => Number(a.active) - Number(b.active) || a.stop.index - b.stop.index,
      )
    : [];

  if (frame.sprite) drawSprite(ctx, frame.sprite);
  if (fade >= 1) for (const stop of stops) if (stop.active) drawPulse(ctx, stop, frame.t, accent, scale);
  for (const chip of chips) drawLeader(ctx, chip, chipPresence(chip.stop) * fade, scale);
  for (const stop of stops) drawMarker(ctx, fade >= 1 ? stop : { ...stop, active: false }, accent, scale, ratio);
  for (const chip of chips) {
    const presence = chipPresence(chip.stop) * fade;
    if (presence > 0) drawChip(ctx, chip, presence, accent, safe, scale, ratio);
  }
  if (title) drawTitle(ctx, title, frame.titleOpacity, accent, scale, ratio);
  if (distance && fade > 0) {
    ctx.save();
    ctx.globalAlpha = fade;
    drawDistance(ctx, distance, frame, trip, accent, scale, ratio);
    ctx.restore();
  }
  if (extras.summarySeconds !== null) drawSummary(ctx, trip, frame.totalKm, extras.summarySeconds, safe, accent, scale, ratio);
  if (extras.credit) drawCredit(ctx, extras.credit, view, scale, ratio, settings.mapStyle === 'satellite' || settings.mapStyle === 'dark');
  ctx.restore();
}
