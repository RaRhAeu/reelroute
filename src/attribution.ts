import { ROAD_MODES } from './types';
import type { MapStyleId, ResolvedLeg } from './types';

export type CreditVariant = 'short' | 'full';

export const OSM_URL = 'https://www.openstreetmap.org/copyright';
export const OPENMAPTILES_URL = 'https://openmaptiles.org/';
export const OPENFREEMAP_URL = 'https://openfreemap.org/';
export const MOSAIC_URL = 'https://www.earthdata.nasa.gov/gibs';
export const PHOTON_URL = 'https://photon.komoot.io/';
export const ROUTING_URL = 'https://www.geoapify.com/';
export const NOTICES_PATH = 'THIRD-PARTY-NOTICES.txt';

export const OSM_CREDIT = '\u00a9 OpenStreetMap';
export const OSM_CREDIT_FULL = '\u00a9 OpenStreetMap contributors \u00b7 openstreetmap.org/copyright';
export const OPENMAPTILES_CREDIT = '\u00a9 OpenMapTiles';
export const MOSAIC_CREDIT = 'NASA Blue Marble';
export const ROUTING_CREDIT = 'Powered by Geoapify';
export const DETAIL_CREDIT = (import.meta.env.VITE_SATELLITE_DETAIL_ATTRIBUTION ?? '').trim();

function usesRoadRouting(route: ResolvedLeg[]): boolean {
  return route.some((leg) => leg.routed && ROAD_MODES.includes(leg.mode));
}

export function videoCredit(mapStyle: MapStyleId, route: ResolvedLeg[], variant: CreditVariant): string[] {
  const credits = [variant === 'full' ? OSM_CREDIT_FULL : OSM_CREDIT, OPENMAPTILES_CREDIT];
  if (usesRoadRouting(route)) credits.push(ROUTING_CREDIT);
  if (mapStyle === 'satellite') {
    credits.push(MOSAIC_CREDIT);
    if (DETAIL_CREDIT) credits.push(DETAIL_CREDIT);
  }
  return credits;
}
