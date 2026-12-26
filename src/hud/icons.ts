import type { TransportMode } from '../types';

const PLANE =
  'M12 2 C13.2 2 13.8 3.6 13.8 5.5 V9.2 L21.5 14 V16 L13.8 13.8 V18.2 L16.2 20 V21.5 L12 20.4 L7.8 21.5 V20 L10.2 18.2 V13.8 L2.5 16 V14 L10.2 9.2 V5.5 C10.2 3.6 10.8 2 12 2 Z';
const CAR_BODY =
  'M2.2 15.6 V13.4 C2.2 12.5 2.8 11.8 3.7 11.6 L7 11 L9.6 8.5 C10.1 8 10.8 7.7 11.5 7.7 H14.8 C15.6 7.7 16.4 8 17 8.5 L19.6 10.9 L20.6 11.1 C21.4 11.3 22 12 22 12.9 V15.6 C22 16.1 21.6 16.5 21.1 16.5 H3.1 C2.6 16.5 2.2 16.1 2.2 15.6 Z';
const CAR_WINDOW = 'M10.6 9.2 H14.5 C14.9 9.2 15.3 9.35 15.6 9.6 L17 10.9 H8.9 L10.1 9.45 C10.23 9.3 10.4 9.2 10.6 9.2 Z';
const BOAT_HULL = 'M2.6 14.8 H21.4 L18.7 19.3 C18.5 19.7 18.1 19.9 17.7 19.9 H6.3 C5.9 19.9 5.5 19.7 5.3 19.3 Z';
const BOAT_MAIN_SAIL = 'M12.9 2.6 L19.6 12.9 H12.9 Z';
const BOAT_FRONT_SAIL = 'M11.1 5.8 V12.9 H5.4 Z';
const WALK_TORSO = 'M12.6 8.4 L11.4 14';
const WALK_LEGS = 'M15 21.4 L14.2 17.2 L11.4 14 L9.8 17.6 L7.4 21.2';
const WALK_ARMS = 'M8.4 13.4 L9.2 10.6 L12.6 8.6 L15.2 11.6 L17.8 12.4';
const ROUTE_CURVE = 'M6.4 17.2 C6.4 9.4 17.6 14.8 17.6 6.8';

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawPlane(ctx: CanvasRenderingContext2D): void {
  ctx.translate(12, 12);
  ctx.rotate(Math.PI / 4);
  ctx.scale(1.06, 1.06);
  ctx.translate(-12, -11.8);
  ctx.fill(new Path2D(PLANE));
}

function drawCar(ctx: CanvasRenderingContext2D, color: string, cutout: string): void {
  ctx.translate(0, -0.4);
  ctx.fill(new Path2D(CAR_BODY));
  ctx.fillStyle = cutout;
  ctx.fill(new Path2D(CAR_WINDOW));
  circle(ctx, 7, 16.4, 3);
  circle(ctx, 17.3, 16.4, 3);
  ctx.fillStyle = color;
  circle(ctx, 7, 16.4, 1.95);
  circle(ctx, 17.3, 16.4, 1.95);
}

function drawTrain(ctx: CanvasRenderingContext2D, color: string, cutout: string): void {
  ctx.beginPath();
  ctx.roundRect(5.5, 2.4, 13, 15.4, 3.2);
  ctx.fill();
  ctx.fillStyle = cutout;
  ctx.beginPath();
  ctx.roundRect(7.7, 4.9, 8.6, 5.3, 1.3);
  ctx.fill();
  circle(ctx, 9, 14, 1.2);
  circle(ctx, 15, 14, 1.2);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.moveTo(8.8, 18.6);
  ctx.lineTo(6.8, 21.6);
  ctx.moveTo(15.2, 18.6);
  ctx.lineTo(17.2, 21.6);
  ctx.stroke();
}

function drawBoat(ctx: CanvasRenderingContext2D): void {
  ctx.translate(0, 0.4);
  ctx.fill(new Path2D(BOAT_HULL));
  ctx.fill(new Path2D(BOAT_MAIN_SAIL));
  ctx.fill(new Path2D(BOAT_FRONT_SAIL));
}

function drawWalk(ctx: CanvasRenderingContext2D): void {
  circle(ctx, 13.2, 4.4, 2.15);
  ctx.lineWidth = 2.1;
  ctx.stroke(new Path2D(WALK_TORSO));
  ctx.stroke(new Path2D(WALK_LEGS));
  ctx.lineWidth = 1.9;
  ctx.stroke(new Path2D(WALK_ARMS));
}

function drawRoute(ctx: CanvasRenderingContext2D): void {
  ctx.lineWidth = 1.9;
  ctx.stroke(new Path2D(ROUTE_CURVE));
  circle(ctx, 6.4, 18, 2.4);
  circle(ctx, 17.6, 6, 2.4);
}

export function drawModeIcon(
  ctx: CanvasRenderingContext2D,
  mode: TransportMode | null,
  centerX: number,
  centerY: number,
  size: number,
  color: string,
  cutout: string,
): void {
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.scale(size / 24, size / 24);
  ctx.translate(-12, -12);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (mode === 'plane') drawPlane(ctx);
  else if (mode === 'car') drawCar(ctx, color, cutout);
  else if (mode === 'train') drawTrain(ctx, color, cutout);
  else if (mode === 'boat') drawBoat(ctx);
  else if (mode === 'walk') drawWalk(ctx);
  else drawRoute(ctx);
  ctx.restore();
}
