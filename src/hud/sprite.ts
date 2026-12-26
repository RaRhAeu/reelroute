import { t } from '../i18n';
import type { VehicleSprite } from '../types';

const DEG = Math.PI / 180;
const FORMAT = 'reelroute-car-sprites';

interface SpriteRow {
  elevation: number;
  count: number;
  image: HTMLImageElement;
}

export interface SpritePack {
  name: string;
  credit: string;
  frame: number;
  body: number;
  columns: number;
  rows: SpriteRow[];
}

let active: SpritePack | null = null;

function positive(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(t.errors.carInvalid(label));
  return value;
}

async function readRow(raw: unknown): Promise<SpriteRow> {
  const entry = (raw ?? {}) as Record<string, unknown>;
  const source = entry.image;
  if (typeof source !== 'string' || !source.startsWith('data:image/')) throw new Error(t.errors.carImages);
  if (typeof entry.elevation !== 'number' || !Number.isFinite(entry.elevation)) throw new Error(t.errors.carElevation);
  const image = new Image();
  image.src = source;
  await image.decode();
  return { elevation: entry.elevation, count: Math.round(positive(entry.count, t.errors.carFields.count)), image };
}

export async function parseSpritePack(file: Blob): Promise<SpritePack> {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await file.text()) as Record<string, unknown>;
  } catch {
    throw new Error(t.errors.carJson);
  }
  if (raw === null || typeof raw !== 'object' || raw.format !== FORMAT) throw new Error(t.errors.carFormat);
  if (!Array.isArray(raw.rows) || raw.rows.length === 0) throw new Error(t.errors.carNoPictures);
  const rows = await Promise.all(raw.rows.map(readRow));
  return {
    name: typeof raw.name === 'string' ? raw.name : '',
    credit: typeof raw.credit === 'string' ? raw.credit : '',
    frame: positive(raw.frame, t.errors.carFields.frame),
    body: positive(raw.body, t.errors.carFields.body),
    columns: Math.round(positive(raw.columns, t.errors.carFields.columns)),
    rows,
  };
}

export function setCarSprites(pack: SpritePack | null): void {
  active = pack;
}

function forwardAngle(yaw: number, elevation: number): number {
  return Math.atan2(-Math.cos(yaw * DEG) * Math.sin(elevation * DEG), Math.sin(yaw * DEG));
}

function nearestRow(pack: SpritePack, elevation: number): SpriteRow {
  let best = pack.rows[0];
  for (const row of pack.rows) {
    if (Math.abs(row.elevation - elevation) < Math.abs(best.elevation - elevation)) best = row;
  }
  return best;
}

export function drawSprite(ctx: CanvasRenderingContext2D, sprite: VehicleSprite): void {
  const pack = active;
  if (!pack || !(sprite.length > 0)) return;
  const row = nearestRow(pack, sprite.elevation);
  const step = 360 / row.count;
  const index = ((Math.round(sprite.yaw / step) % row.count) + row.count) % row.count;
  let residual = forwardAngle(sprite.yaw, sprite.elevation) - forwardAngle(index * step, row.elevation);
  residual = Math.atan2(Math.sin(residual), Math.cos(residual));
  const size = (pack.frame * sprite.length) / pack.body;
  ctx.save();
  ctx.translate(sprite.x, sprite.y);
  ctx.rotate(sprite.roll + residual);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    row.image,
    (index % pack.columns) * pack.frame,
    Math.floor(index / pack.columns) * pack.frame,
    pack.frame,
    pack.frame,
    -size / 2,
    -size / 2,
    size,
    size,
  );
  ctx.restore();
}
