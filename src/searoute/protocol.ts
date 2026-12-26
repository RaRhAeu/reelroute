export interface RouteStats {
  direct: boolean;
  expanded: number;
  guideExpanded: number;
  gridNodes: number;
  vertices: number;
  points: number;
  lengthKm: number;
  greatCircleKm: number;
  hopFromKm: number;
  hopToKm: number;
  toleranceFromKm: number;
  toleranceToKm: number;
  attempts: number;
  searchMs: number;
  smoothMs: number;
  totalMs: number;
}

export interface RouteRequest {
  type: 'route';
  id: number;
  from: [number, number];
  to: [number, number];
}

export interface CancelRequest {
  type: 'cancel';
  id: number;
}

export interface RasterRequest {
  type: 'raster';
  id: number;
  west: number;
  south: number;
  east: number;
  north: number;
  width: number;
  height: number;
}

export interface WarmRequest {
  type: 'warm';
  id: number;
}

export type WorkerRequest = RouteRequest | CancelRequest | RasterRequest | WarmRequest;

export interface RouteReply {
  type: 'route';
  id: number;
  points: Float64Array;
  stats: RouteStats;
  maskMs: number;
}

export interface RasterReply {
  type: 'raster';
  id: number;
  cells: Uint8Array;
  width: number;
  height: number;
}

export interface WarmReply {
  type: 'warm';
  id: number;
  maskMs: number;
}

export interface ErrorReply {
  type: 'error';
  id: number;
  code: string;
  message: string;
}

export type WorkerReply = RouteReply | RasterReply | WarmReply | ErrorReply;
