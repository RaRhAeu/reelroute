import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl';
import type { Stop, TripSettings } from '../types';
import { clamp } from './geo';
import { pathCoordinates } from './path';
import type { LegPath } from './path';

export const ROUTE_SOURCE = 'rr-route';
export const STOPS_SOURCE = 'rr-stops';
const GHOST = 'rr-route-ghost';
const CASING_DONE = 'rr-route-casing-done';
const CASING_ACTIVE = 'rr-route-casing-active';
const LINE_DONE = 'rr-route-done';
const LINE_ACTIVE = 'rr-route-active';
const STOP_DOTS = 'rr-stops-dots';
export const ROUTE_LAYER_IDS = [GHOST, CASING_DONE, CASING_ACTIVE, LINE_DONE, LINE_ACTIVE, STOP_DOTS];
const CASING_COLOR = 'rgb(6,10,22)';
const CLEAR = 'rgba(0,0,0,0)';
const PAST_ON_DARK = '#c3cad8';
const PAST_ON_LIGHT = '#5d6677';
const PAST_OPACITY = 0.5;
const PAST_CASING = 0.4;
const PAST_WIDTH = 0.7;
const PAST_DOT = 0.55;

function emptyCollection(): { type: 'FeatureCollection'; features: [] } {
  return { type: 'FeatureCollection', features: [] };
}

function stateFlag(name: string, on: number): ExpressionSpecification {
  return ['case', ['boolean', ['feature-state', name], false], on, 0];
}

function past(name: string, from: number, to: number): ExpressionSpecification {
  return ['interpolate', ['linear'], ['number', ['feature-state', name], 0], 0, from, 1, to];
}

function gradient(color: string, progress: number): ExpressionSpecification {
  const p = clamp(progress, 0.000001, 1.5);
  return ['step', ['line-progress'], color, p, CLEAR];
}

export interface RouteFrame {
  doneLegs: number;
  activeLeg: number;
  activeProgress: number;
  ghost: number;
  reveals: number[];
  pastLegs: number[];
  pastStops: number[];
}

export class RouteLayers {
  private legCount = 0;
  private stopCount = 0;
  private color = '#ffffff';
  private width = 4;
  private pastColor = PAST_ON_DARK;
  private legStates: string[] = [];
  private stopStates: string[] = [];
  private lastGradient = '';

  constructor(private readonly map: MapLibreMap) {}

  add(beforeId: string | undefined, dark: boolean, settings: TripSettings): void {
    const map = this.map;
    this.color = settings.lineColor;
    this.width = clamp(settings.lineWidth, 0.5, 40);
    this.pastColor = dark ? PAST_ON_DARK : PAST_ON_LIGHT;
    map.addSource(ROUTE_SOURCE, { type: 'geojson', data: emptyCollection(), lineMetrics: true, tolerance: 0.2, buffer: 64 });
    map.addSource(STOPS_SOURCE, { type: 'geojson', data: emptyCollection() });
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    map.addLayer(
      {
        id: GHOST,
        type: 'line',
        source: ROUTE_SOURCE,
        filter: ['==', ['get', 'air'], 1],
        layout: round,
        paint: {
          'line-color': dark ? '#ffffff' : '#1d2536',
          'line-width': this.ghostWidth(),
          'line-dasharray': [0.01, 2.6],
          'line-opacity': ['*', 0.8, ['number', ['feature-state', 'g'], 0]],
        },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: CASING_DONE,
        type: 'line',
        source: ROUTE_SOURCE,
        layout: round,
        paint: {
          'line-color': CASING_COLOR,
          'line-width': this.casingWidth(),
          'line-blur': 2,
          'line-opacity': ['*', stateFlag('d', 0.5), past('p', 1, PAST_CASING)],
        },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: CASING_ACTIVE,
        type: 'line',
        source: ROUTE_SOURCE,
        layout: round,
        paint: {
          'line-width': this.casingWidth(),
          'line-blur': 2,
          'line-opacity': stateFlag('a', 0.5),
          'line-gradient': gradient(CASING_COLOR, 0),
        },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: LINE_DONE,
        type: 'line',
        source: ROUTE_SOURCE,
        layout: round,
        paint: {
          'line-color': this.doneColor(),
          'line-width': this.doneWidth(),
          'line-opacity': ['*', stateFlag('d', 1), past('p', 1, PAST_OPACITY)],
        },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: LINE_ACTIVE,
        type: 'line',
        source: ROUTE_SOURCE,
        layout: round,
        paint: { 'line-width': this.width, 'line-opacity': stateFlag('a', 1), 'line-gradient': gradient(this.color, 0) },
      },
      beforeId,
    );
    map.addLayer(
      {
        id: STOP_DOTS,
        type: 'circle',
        source: STOPS_SOURCE,
        paint: {
          'circle-radius': this.dotRadiusExpression(),
          'circle-color': '#ffffff',
          'circle-stroke-color': CASING_COLOR,
          'circle-stroke-width': 1.5,
          'circle-opacity': ['*', ['number', ['feature-state', 'r'], 0], past('q', 1, PAST_DOT)],
          'circle-stroke-opacity': ['*', 0.7, ['number', ['feature-state', 'r'], 0], past('q', 1, PAST_DOT)],
          'circle-pitch-alignment': 'map',
        },
      },
      beforeId,
    );
    this.legStates = [];
    this.stopStates = [];
    this.lastGradient = '';
  }

  private ghostWidth(): number {
    return Math.max(1.6, this.width * 0.6);
  }

  private casingWidth(): number {
    return this.width + 4;
  }

  private dotRadius(): number {
    return Math.max(2.5, this.width * 0.95);
  }

  private dotRadiusExpression(): ExpressionSpecification {
    return ['*', this.dotRadius(), ['number', ['feature-state', 'r'], 0], past('q', 1, PAST_WIDTH)];
  }

  private doneColor(): ExpressionSpecification {
    return ['interpolate', ['linear'], ['number', ['feature-state', 'p'], 0], 0, this.color, 1, this.pastColor];
  }

  private doneWidth(): ExpressionSpecification {
    return past('p', this.width, this.width * PAST_WIDTH);
  }

  setData(paths: LegPath[], stops: Stop[]): void {
    const route = this.map.getSource<GeoJSONSource>(ROUTE_SOURCE);
    const dots = this.map.getSource<GeoJSONSource>(STOPS_SOURCE);
    if (!route || !dots) return;
    route.setData({
      type: 'FeatureCollection',
      features: paths.map((path, i) => ({
        type: 'Feature',
        id: i + 1,
        properties: { air: path.mode === 'plane' ? 1 : 0 },
        geometry: { type: 'LineString', coordinates: pathCoordinates(path) },
      })),
    });
    dots.setData({
      type: 'FeatureCollection',
      features: stops.map((stop, i) => ({
        type: 'Feature',
        id: i + 1,
        properties: {},
        geometry: { type: 'Point', coordinates: [stop.lng, stop.lat] },
      })),
    });
    this.legCount = paths.length;
    this.stopCount = stops.length;
    this.legStates = [];
    this.stopStates = [];
    this.lastGradient = '';
  }

  applySettings(settings: TripSettings): void {
    const map = this.map;
    if (!map.getLayer(LINE_DONE)) return;
    const color = settings.lineColor;
    const width = clamp(settings.lineWidth, 0.5, 40);
    if (color === this.color && width === this.width) return;
    this.color = color;
    this.width = width;
    map.setPaintProperty(LINE_DONE, 'line-color', this.doneColor());
    map.setPaintProperty(LINE_DONE, 'line-width', this.doneWidth());
    map.setPaintProperty(LINE_ACTIVE, 'line-width', width);
    map.setPaintProperty(CASING_DONE, 'line-width', this.casingWidth());
    map.setPaintProperty(CASING_ACTIVE, 'line-width', this.casingWidth());
    map.setPaintProperty(GHOST, 'line-width', this.ghostWidth());
    map.setPaintProperty(STOP_DOTS, 'circle-radius', this.dotRadiusExpression());
    this.lastGradient = '';
  }

  update(frame: RouteFrame): void {
    const map = this.map;
    if (!map.getLayer(LINE_ACTIVE)) return;
    for (let i = 0; i < this.legCount; i++) {
      const done = i < frame.doneLegs;
      const active = i === frame.activeLeg;
      const ghost = active ? Math.round(frame.ghost * 100) / 100 : 0;
      const faded = Math.round((frame.pastLegs[i] ?? 0) * 50) / 50;
      const key = `${done ? 1 : 0}${active ? 1 : 0}${ghost}|${faded}`;
      if (this.legStates[i] === key) continue;
      this.legStates[i] = key;
      map.setFeatureState({ source: ROUTE_SOURCE, id: i + 1 }, { d: done, a: active, g: ghost, p: faded });
    }
    if (frame.activeLeg >= 0) {
      const key = `${this.color}|${frame.activeProgress}`;
      if (key !== this.lastGradient) {
        this.lastGradient = key;
        map.setPaintProperty(LINE_ACTIVE, 'line-gradient', gradient(this.color, frame.activeProgress), { validate: false });
        map.setPaintProperty(CASING_ACTIVE, 'line-gradient', gradient(CASING_COLOR, frame.activeProgress), { validate: false });
      }
    }
    for (let i = 0; i < this.stopCount; i++) {
      const reveal = Math.round((frame.reveals[i] ?? 0) * 100) / 100;
      const faded = Math.round((frame.pastStops[i] ?? 0) * 50) / 50;
      const key = `${reveal}|${faded}`;
      if (this.stopStates[i] === key) continue;
      this.stopStates[i] = key;
      map.setFeatureState({ source: STOPS_SOURCE, id: i + 1 }, { r: reveal, q: faded });
    }
  }
}
