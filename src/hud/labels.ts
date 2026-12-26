import { t } from '../i18n';
import type { StopFrame } from '../types';
import { type Rect, clampInto, inflate, overlapArea } from './geometry';
import { fitText, flagEmoji, font } from './text';

export const FLAG_SCALE = 1.16;

export interface Chip {
  stop: StopFrame;
  rect: Rect;
  name: string;
  flag: string | null;
  flagWidth: number;
  fontSize: number;
  weight: number;
  padX: number;
  gap: number;
  active: boolean;
}

export interface Obstacle {
  rect: Rect;
  weight: number;
  owner: number | null;
}

interface Option {
  rect: Rect;
  ideal: Rect;
  order: number;
}

interface ChipMetrics {
  height: number;
  fontSize: number;
  weight: number;
  padX: number;
  gap: number;
  maxText: number;
}

function metricsFor(active: boolean, scale: number, safe: Rect): ChipMetrics {
  if (active) {
    return {
      height: 34 * scale,
      fontSize: 16 * scale,
      weight: 700,
      padX: 13 * scale,
      gap: 6 * scale,
      maxText: Math.min(safe.w * 0.58, 250 * scale),
    };
  }
  return {
    height: 25 * scale,
    fontSize: 12.5 * scale,
    weight: 600,
    padX: 10 * scale,
    gap: 4.5 * scale,
    maxText: Math.min(safe.w * 0.42, 170 * scale),
  };
}

function candidates(x: number, y: number, w: number, h: number, reach: number, scale: number): Rect[] {
  const diagonal = reach * 0.62;
  const lift = reach + h + 6 * scale;
  const far = reach + 26 * scale;
  const high = lift + h + 6 * scale;
  const points: [number, number][] = [
    [x + reach, y - h / 2],
    [x - reach - w, y - h / 2],
    [x - w / 2, y - reach - h],
    [x - w / 2, y + reach],
    [x + diagonal, y - diagonal - h],
    [x - diagonal - w, y - diagonal - h],
    [x + diagonal, y + diagonal],
    [x - diagonal - w, y + diagonal],
    [x - w / 2, y - lift - h],
    [x - w / 2, y + lift],
    [x + reach, y - lift - h],
    [x - reach - w, y - lift - h],
    [x + reach, y + lift],
    [x - reach - w, y + lift],
    [x + far, y - h / 2],
    [x - far - w, y - h / 2],
    [x - w / 2, y - high - h],
    [x - w / 2, y + high],
    [x + far, y - lift - h],
    [x - far - w, y - lift - h],
    [x + far, y + lift],
    [x - far - w, y + lift],
  ];
  return points.map(([px, py]) => ({ x: px, y: py, w, h }));
}

export function placeChips(
  ctx: CanvasRenderingContext2D,
  stops: StopFrame[],
  showFlags: boolean,
  safe: Rect,
  scale: number,
  markerRadius: (stop: StopFrame) => number,
  fixed: Obstacle[],
): Chip[] {
  const ordered = [...stops].sort((a, b) => Number(b.active) - Number(a.active) || a.index - b.index);
  const obstacles: Obstacle[] = [...fixed];
  for (const stop of stops) {
    const radius = markerRadius(stop) + 3 * scale;
    obstacles.push({
      rect: { x: stop.x - radius, y: stop.y - radius, w: radius * 2, h: radius * 2 },
      weight: 4,
      owner: stop.index,
    });
  }
  const chips: Chip[] = [];
  for (const stop of ordered) {
    const metrics = metricsFor(stop.active, scale, safe);
    ctx.font = font(metrics.weight, metrics.fontSize);
    const flag = showFlags ? flagEmoji(stop.stop.countryCode) : null;
    ctx.font = font(metrics.weight, metrics.fontSize * FLAG_SCALE);
    const flagWidth = flag ? ctx.measureText(flag).width : 0;
    ctx.font = font(metrics.weight, metrics.fontSize);
    const name = fitText(ctx, stop.stop.name || t.hud.stop, metrics.maxText);
    const textWidth = ctx.measureText(name).width;
    const w = Math.ceil(metrics.padX * 2 + textWidth + (flag ? flagWidth + metrics.gap : 0));
    const h = metrics.height;
    const reach = markerRadius(stop) + 8 * scale;
    const margin = 3 * scale;
    const clearance = 6 * scale;
    const base: Option[] = candidates(stop.x, stop.y, w, h, reach, scale).map((ideal, order) => ({
      rect: clampInto(ideal, safe),
      ideal,
      order,
    }));
    const options: Option[] = [...base];
    for (const option of base) {
      const padded = inflate(option.rect, margin);
      for (const obstacle of obstacles) {
        if (overlapArea(padded, obstacle.rect) <= 0) continue;
        const blocker = obstacle.rect;
        const moved: Rect[] = [
          { ...option.rect, x: blocker.x - w - clearance },
          { ...option.rect, x: blocker.x + blocker.w + clearance },
          { ...option.rect, y: blocker.y - h - clearance },
          { ...option.rect, y: blocker.y + blocker.h + clearance },
        ];
        for (const rect of moved) {
          options.push({ rect: clampInto(rect, safe), ideal: option.ideal, order: option.order + 0.5 });
        }
      }
    }
    let best: Rect | null = null;
    let bestCost = Infinity;
    for (const option of options) {
      const { rect, ideal } = option;
      const shift = Math.hypot(rect.x - ideal.x, rect.y - ideal.y);
      const padded = inflate(rect, margin);
      let cost = option.order * 5 * scale * scale + shift * 3 * scale;
      for (const obstacle of obstacles) {
        const area = overlapArea(padded, obstacle.rect);
        if (area > 0) cost += area * (obstacle.owner === stop.index ? 8 : obstacle.weight) + 40 * scale * scale;
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = rect;
      }
    }
    const rect = best ?? base[0].rect;
    obstacles.push({ rect, weight: 3, owner: null });
    chips.push({
      stop,
      rect,
      name,
      flag,
      flagWidth,
      fontSize: metrics.fontSize,
      weight: metrics.weight,
      padX: metrics.padX,
      gap: metrics.gap,
      active: stop.active,
    });
  }
  return chips;
}
