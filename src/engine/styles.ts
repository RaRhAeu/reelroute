import type { ExpressionSpecification, FilterSpecification, LayerSpecification, SkySpecification, StyleSpecification } from 'maplibre-gl';
import { DETAIL_CREDIT, MOSAIC_CREDIT } from '../attribution';
import { language } from '../i18n';
import type { MapStyleId, Trip } from '../types';

const STYLE_BASE = 'https://tiles.openfreemap.org/styles/';
const MOSAIC_TILES =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg';
const MOSAIC_MAX_TILE_ZOOM = 8;
const MOSAIC_MIN_VIEW_KM = 100;
const DETAIL_TILES = (import.meta.env.VITE_SATELLITE_DETAIL_TILES ?? '').trim();
const DETAIL_MAX_ZOOM = Number(import.meta.env.VITE_SATELLITE_DETAIL_MAXZOOM) || 18;
const SEA_COLOR = '#0d2147';
const DETAIL_START_ZOOM = 11;
const DETAIL_FULL_ZOOM = 12.5;
const VECTOR_STYLE: Record<MapStyleId, string> = {
  satellite: 'liberty',
  streets: 'liberty',
  light: 'positron',
  dark: 'dark',
};
const FALLBACK_BACKGROUND: Record<MapStyleId, string> = {
  satellite: '#0d2147',
  streets: '#f1ede6',
  light: '#f2f3f0',
  dark: '#0c0c0c',
};

const CAPITAL_STOP_RADIUS_M = 20000;
const COUNTRY: ExpressionSpecification = ['==', ['get', 'class'], 'country'];
const CAPITAL: ExpressionSpecification = ['all', ['==', ['get', 'class'], 'city'], ['==', ['get', 'capital'], 2]];

export interface PlaceLayer {
  id: string;
  filter: FilterSpecification | undefined;
}

export interface PreparedStyle {
  style: StyleSpecification;
  borderLayerIds: string[];
  placeLayers: PlaceLayer[];
  detailLayerIds: string[];
  routeBeforeId: string | undefined;
  dark: boolean;
}

export interface LayerState {
  id: string;
  visible: boolean;
  filter?: FilterSpecification;
}

const NAME_FIELD = /"name[:_"]/;

function localizeLabels(layers: LayerSpecification[]): void {
  if (language === 'en') return;
  const localized: ExpressionSpecification = ['coalesce', ['get', `name:${language}`], ['get', 'name:latin'], ['get', 'name']];
  for (const layer of layers) {
    if (layer.type !== 'symbol') continue;
    const field = layer.layout?.['text-field'];
    if (field === undefined || !NAME_FIELD.test(JSON.stringify(field))) continue;
    layer.layout = { ...layer.layout, 'text-field': localized };
  }
}

const cache = new Map<string, Promise<StyleSpecification | null>>();

function fetchStyle(name: string): Promise<StyleSpecification | null> {
  const cached = cache.get(name);
  if (cached) return cached;
  const request = fetch(STYLE_BASE + name)
    .then((response) => (response.ok ? (response.json() as Promise<StyleSpecification>) : null))
    .catch(() => null)
    .then((style) => {
      if (!style) cache.delete(name);
      return style;
    });
  cache.set(name, request);
  return request;
}

function sky(dark: boolean): SkySpecification {
  return {
    'sky-color': dark ? '#0a1024' : '#3f7fd0',
    'horizon-color': dark ? '#1b2a4d' : '#cfe4f7',
    'fog-color': dark ? '#141d33' : '#e6eff7',
    'sky-horizon-blend': 0.7,
    'horizon-fog-blend': 0.6,
    'fog-ground-blend': 0.85,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 4.5, 0.9, 8, 0],
  };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sourceLayerOf(layer: LayerSpecification): string {
  const value = (layer as { 'source-layer'?: string })['source-layer'];
  return value ?? '';
}

function filterOf(layer: LayerSpecification): FilterSpecification | undefined {
  return (layer as { filter?: FilterSpecification }).filter;
}

function shownPlaces(trip: Trip): ExpressionSpecification[] {
  const { showMapCountries, mapCities } = trip.settings;
  const shown: ExpressionSpecification[] = [];
  if (showMapCountries) shown.push(COUNTRY);
  if (mapCities === 'all') shown.push(['!', COUNTRY]);
  if (mapCities === 'capitals') {
    const stops = trip.stops.map((stop) => [stop.lng, stop.lat]);
    shown.push(
      stops.length === 0
        ? CAPITAL
        : ['all', CAPITAL, ['>', ['distance', { type: 'MultiPoint', coordinates: stops }], CAPITAL_STOP_RADIUS_M]],
    );
  }
  return shown;
}

export function layerStates(prepared: PreparedStyle, trip: Trip): LayerState[] {
  const { showMapBorders, mapCities } = trip.settings;
  const shown = shownPlaces(trip);
  const allowed = ['any', ...shown] as ExpressionSpecification;
  const states: LayerState[] = [];
  for (const id of prepared.borderLayerIds) states.push({ id, visible: showMapBorders });
  for (const id of prepared.detailLayerIds) states.push({ id, visible: mapCities === 'all' });
  for (const { id, filter } of prepared.placeLayers) {
    states.push({ id, visible: shown.length > 0, filter: filter === undefined ? allowed : (['all', filter, allowed] as FilterSpecification) });
  }
  return states;
}

function withMapLabels(prepared: PreparedStyle, trip: Trip): PreparedStyle {
  localizeLabels(prepared.style.layers);
  const states = new Map(layerStates(prepared, trip).map((state) => [state.id, state]));
  for (const layer of prepared.style.layers) {
    const state = states.get(layer.id);
    if (!state) continue;
    setVisibility(layer, state.visible);
    if (state.filter !== undefined) (layer as { filter?: FilterSpecification }).filter = state.filter;
  }
  return prepared;
}

function setVisibility(layer: LayerSpecification, visible: boolean): void {
  if (layer.type === 'background') return;
  const layout = { ...(layer.layout ?? {}) } as Record<string, unknown>;
  layout.visibility = visible ? 'visible' : 'none';
  (layer as { layout?: unknown }).layout = layout;
}

function fallbackStyle(id: MapStyleId): PreparedStyle {
  const dark = id === 'dark' || id === 'satellite';
  return {
    style: {
      version: 8,
      projection: { type: 'globe' },
      sky: sky(dark),
      transition: { duration: 0, delay: 0 },
      sources: {},
      layers: [{ id: 'background', type: 'background', paint: { 'background-color': FALLBACK_BACKGROUND[id] } }],
    },
    borderLayerIds: [],
    placeLayers: [],
    detailLayerIds: [],
    routeBeforeId: undefined,
    dark,
  };
}

function satelliteStyle(base: StyleSpecification | null): PreparedStyle {
  const detailed = DETAIL_TILES.length > 0;
  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': SEA_COLOR } },
    {
      id: 'imagery',
      type: 'raster',
      source: 'imagery',
      ...(detailed ? { maxzoom: DETAIL_FULL_ZOOM + 0.5 } : {}),
      paint: {
        'raster-fade-duration': 0,
        'raster-resampling': 'linear',
      },
    },
  ];
  const style: StyleSpecification = {
    version: 8,
    projection: { type: 'globe' },
    sky: sky(true),
    transition: { duration: 0, delay: 0 },
    sources: {
      imagery: {
        type: 'raster',
        tiles: [MOSAIC_TILES],
        tileSize: 128,
        maxzoom: MOSAIC_MAX_TILE_ZOOM,
        attribution: MOSAIC_CREDIT,
      },
    },
    layers,
  };
  if (detailed) {
    style.sources['imagery-detail'] = {
      type: 'raster',
      tiles: [DETAIL_TILES],
      tileSize: 128,
      maxzoom: DETAIL_MAX_ZOOM,
      attribution: DETAIL_CREDIT,
    };
    layers.push({
      id: 'imagery-detail',
      type: 'raster',
      source: 'imagery-detail',
      minzoom: DETAIL_START_ZOOM,
      paint: {
        'raster-fade-duration': 0,
        'raster-resampling': 'linear',
        'raster-opacity': ['interpolate', ['linear'], ['zoom'], DETAIL_START_ZOOM, 0, DETAIL_FULL_ZOOM, 1],
        'raster-saturation': -0.12,
        'raster-brightness-max': 0.9,
      },
    });
  }
  const borderLayerIds: string[] = [];
  const placeLayers: PlaceLayer[] = [];
  let routeBeforeId: string | undefined;
  if (base) {
    const vectorSource = base.sources.openmaptiles;
    if (vectorSource) {
      style.sources.openmaptiles = clone(vectorSource);
      style.glyphs = base.glyphs;
      layers.push({
        id: 'sea',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: {
          'fill-color': SEA_COLOR,
          'fill-antialias': true,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], DETAIL_START_ZOOM - 1, 1, DETAIL_FULL_ZOOM, 0.84],
        },
      });
      layers.push({
        id: 'shore',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'water',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': SEA_COLOR,
          'line-width': ['interpolate', ['linear'], ['zoom'], 1, 1.2, 8, 2.4, 13, 3],
          'line-blur': ['interpolate', ['linear'], ['zoom'], 1, 1.2, 8, 2.4, 13, 3],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], DETAIL_START_ZOOM - 1, 0.7, DETAIL_FULL_ZOOM, 0.3],
        },
      });
      for (const original of base.layers) {
        const sourceLayer = sourceLayerOf(original);
        if (original.type === 'line' && original.id === 'boundary_2') {
          const layer = clone(original);
          layer.paint = { 'line-color': 'rgba(255,255,255,0.55)', 'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.5, 6, 1.1, 12, 2] };
          layers.push(layer);
          borderLayerIds.push(layer.id);
          if (!routeBeforeId) routeBeforeId = layer.id;
        }
        if (original.type === 'symbol' && sourceLayer === 'place') {
          const layer = clone(original);
          const layout = { ...(layer.layout ?? {}) } as Record<string, unknown>;
          for (const key of Object.keys(layout)) if (key.startsWith('icon-')) delete layout[key];
          layout['text-anchor'] = 'center';
          layout['text-offset'] = [0, 0];
          layer.layout = layout as typeof layer.layout;
          layer.paint = {
            'text-color': '#ffffff',
            'text-halo-color': 'rgba(6,10,20,0.85)',
            'text-halo-width': 1.4,
            'text-halo-blur': 0.6,
          };
          layers.push(layer);
          placeLayers.push({ id: layer.id, filter: filterOf(layer) });
        }
      }
    }
  }
  return { style, borderLayerIds, placeLayers, detailLayerIds: [], routeBeforeId, dark: true };
}

export async function prepareStyle(id: MapStyleId, trip: Trip): Promise<PreparedStyle> {
  const base = await fetchStyle(VECTOR_STYLE[id] ?? 'liberty');
  if (id === 'satellite') return withMapLabels(satelliteStyle(base), trip);
  if (!base) return fallbackStyle(id);
  const style = clone(base);
  const dark = id === 'dark';
  style.projection = { type: 'globe' };
  style.sky = sky(dark);
  style.transition = { duration: 0, delay: 0 };
  const borderLayerIds: string[] = [];
  const placeLayers: PlaceLayer[] = [];
  const detailLayerIds: string[] = [];
  let routeBeforeId: string | undefined;
  for (const layer of style.layers) {
    const sourceLayer = sourceLayerOf(layer);
    if (layer.type === 'line' && sourceLayer === 'boundary') borderLayerIds.push(layer.id);
    if (layer.type !== 'symbol') continue;
    if (sourceLayer !== 'place') {
      detailLayerIds.push(layer.id);
      continue;
    }
    placeLayers.push({ id: layer.id, filter: filterOf(layer) });
    if (!routeBeforeId) routeBeforeId = layer.id;
  }
  return withMapLabels({ style, borderLayerIds, placeLayers, detailLayerIds, routeBeforeId, dark }, trip);
}

export function minViewKm(id: MapStyleId): number {
  return id === 'satellite' && DETAIL_TILES.length === 0 ? MOSAIC_MIN_VIEW_KM : 0;
}

export function emptyStyle(): StyleSpecification {
  return { version: 8, projection: { type: 'globe' }, sky: sky(true), sources: {}, layers: [] };
}
