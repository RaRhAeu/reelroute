import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Object3D } from 'three';

export type TransportMode = 'plane' | 'car' | 'train' | 'boat' | 'walk';
export type MapStyleId = 'satellite' | 'streets' | 'light' | 'dark';
export type AspectId = '9:16' | '4:5' | '1:1' | '16:9';
export type MapCitiesId = 'none' | 'capitals' | 'all';
export type LngLat = [number, number];

export const TRANSPORT_MODES: TransportMode[] = ['plane', 'car', 'train', 'boat', 'walk'];
export const ROAD_MODES: TransportMode[] = ['car', 'walk'];
export const MAP_STYLES: MapStyleId[] = ['satellite', 'streets', 'light', 'dark'];
export const MAP_CITIES: MapCitiesId[] = ['none', 'capitals', 'all'];
export const ASPECTS: Record<AspectId, StageSize> = {
  '9:16': { width: 1080, height: 1920 },
  '4:5': { width: 1080, height: 1350 },
  '1:1': { width: 1080, height: 1080 },
  '16:9': { width: 1920, height: 1080 },
};
export const STAGE_PIXEL_RATIO = 2;
export const MAX_SUMMARY_SECTIONS = 4;
export const SUMMARY_SECTION_LABEL_LENGTH = 40;
export const SUMMARY_SECTION_COUNT_LENGTH = 12;

export interface Stop {
  id: string;
  name: string;
  country?: string;
  countryCode?: string;
  lng: number;
  lat: number;
}

export interface Leg {
  id: string;
  mode: TransportMode;
  customVehicle?: boolean;
}

export interface SummarySection {
  id: string;
  label: string;
  count: string;
}

export interface TripSettings {
  title: string;
  subtitle: string;
  mapStyle: MapStyleId;
  aspect: AspectId;
  lineColor: string;
  lineWidth: number;
  vehicleScale: number;
  speed: number;
  targetDuration: number;
  pitch: number;
  zoomOffset: number;
  rotateCamera: boolean;
  showTitle: boolean;
  showLabels: boolean;
  showFlags: boolean;
  showDistance: boolean;
  showSummary: boolean;
  summarySections: SummarySection[];
  showMapBorders: boolean;
  showMapCountries: boolean;
  mapCities: MapCitiesId;
  carColor: string;
  customCarYaw: number;
  units: 'km' | 'mi';
  fps: 30 | 60;
}

export interface Trip {
  stops: Stop[];
  legs: Leg[];
  settings: TripSettings;
}

export interface ResolvedLeg {
  mode: TransportMode;
  from: Stop;
  to: Stop;
  coords: LngLat[];
  distanceKm: number;
  routed: boolean;
}

export interface StageSize {
  width: number;
  height: number;
}

export type FramePhase = 'intro' | 'travel' | 'arrive' | 'outro';

export interface StopFrame {
  stop: Stop;
  index: number;
  x: number;
  y: number;
  visible: boolean;
  reveal: number;
  label: number;
  active: boolean;
}

export interface VehicleSprite {
  x: number;
  y: number;
  yaw: number;
  elevation: number;
  roll: number;
  length: number;
}

export interface FrameState {
  t: number;
  duration: number;
  phase: FramePhase;
  legIndex: number;
  legProgress: number;
  mode: TransportMode | null;
  traveledKm: number;
  totalKm: number;
  titleOpacity: number;
  stops: StopFrame[];
  sprite: VehicleSprite | null;
}

export interface EngineOptions {
  container: HTMLElement;
  size: StageSize;
}

export interface Engine {
  readonly map: MapLibreMap;
  readonly canvas: HTMLCanvasElement;
  readonly duration: number;
  setTrip(trip: Trip, route: ResolvedLeg[]): Promise<void>;
  setSize(size: StageSize): void;
  setCustomModel(mode: TransportMode, model: Object3D | null): void;
  seek(t: number): FrameState;
  settle(): Promise<void>;
  destroy(): void;
}

export interface VehicleOptions {
  color?: string;
}

export interface HudView {
  width: number;
  height: number;
  pixelRatio: number;
}

export interface HudCredit {
  lines: string[];
  opacity: number;
}

export interface HudExtras {
  summarySeconds: number | null;
  credit: HudCredit | null;
}

export interface ExportOptions {
  width: number;
  height: number;
  fps: number;
  duration: number;
  renderFrame(t: number, frameIndex: number): Promise<HTMLCanvasElement>;
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
  bitrate?: number;
}

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  codec: string;
}

export type ExportAction = 'render' | 'save' | 'browser';

export interface PlaybackSnapshot {
  time: number;
  duration: number;
  playing: boolean;
  ready: boolean;
  routing: boolean;
  exporting: boolean;
  exportProgress: number;
  exportAction: ExportAction;
  recordMode: boolean;
  totalKm: number;
  message: string | null;
  customCarName: string | null;
}

export interface PlaybackApi {
  play(): void;
  pause(): void;
  toggle(): void;
  restart(): void;
  seek(t: number): void;
  exportVideo(): Promise<void>;
  cancelExport(): void;
  enterRecordMode(): void;
  exitRecordMode(): void;
  setCustomCarModel(file: File | null): Promise<void>;
  snapshot(): PlaybackSnapshot;
  subscribe(listener: (snapshot: PlaybackSnapshot) => void): () => void;
}

export interface TripStore {
  get(): Trip;
  set(trip: Trip): void;
  update(mutator: (draft: Trip) => void): void;
  subscribe(listener: (trip: Trip) => void): () => void;
}

export interface PlaceResult {
  name: string;
  country?: string;
  countryCode?: string;
  description: string;
  lng: number;
  lat: number;
}
