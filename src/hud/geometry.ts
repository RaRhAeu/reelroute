import type { HudView } from '../types';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function fract(value: number): number {
  return value - Math.floor(value);
}

export function easeOutCubic(value: number): number {
  const x = clamp01(value);
  return 1 - (1 - x) ** 3;
}

export function easeOutBack(value: number): number {
  const x = clamp01(value);
  const overshoot = 1.9;
  return 1 + (overshoot + 1) * (x - 1) ** 3 + overshoot * (x - 1) ** 2;
}

export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

export function inflate(rect: Rect, amount: number): Rect {
  return { x: rect.x - amount, y: rect.y - amount, w: rect.w + amount * 2, h: rect.h + amount * 2 };
}

export function clampInto(rect: Rect, bounds: Rect): Rect {
  const maxX = Math.max(bounds.x, bounds.x + bounds.w - rect.w);
  const maxY = Math.max(bounds.y, bounds.y + bounds.h - rect.h);
  return { x: clamp(rect.x, bounds.x, maxX), y: clamp(rect.y, bounds.y, maxY), w: rect.w, h: rect.h };
}

export function nearestPoint(rect: Rect, x: number, y: number): { x: number; y: number } {
  return { x: clamp(x, rect.x, rect.x + rect.w), y: clamp(y, rect.y, rect.y + rect.h) };
}

export function stageScale(view: HudView): number {
  return Math.min(view.width, view.height) / 540;
}

export function safeArea(view: HudView): Rect {
  const ratio = view.height / view.width;
  let top = 0.07;
  let bottom = 0.07;
  let side = 0.04;
  if (ratio >= 1.5) {
    top = 0.13;
    bottom = 0.19;
    side = 0.055;
  } else if (ratio >= 1.1) {
    top = 0.06;
    bottom = 0.065;
    side = 0.055;
  } else if (ratio >= 0.9) {
    top = 0.055;
    bottom = 0.055;
    side = 0.055;
  }
  const x = view.width * side;
  const y = view.height * top;
  return { x, y, w: view.width - x * 2, h: view.height - y - view.height * bottom };
}
