import {
  DETAIL_CREDIT,
  MOSAIC_CREDIT,
  MOSAIC_URL,
  NOTICES_PATH,
  OPENFREEMAP_URL,
  OPENMAPTILES_URL,
  OSM_URL,
  PHOTON_URL,
  ROUTING_URL,
} from '../attribution';
import { h } from './dom';

function link(label: string, href: string, rel = 'noopener noreferrer'): HTMLAnchorElement {
  return h('a', { text: label, attrs: { href, target: '_blank', rel } });
}

export function createAttribution(): HTMLElement {
  return h(
    'footer',
    { class: 'rr-attribution' },
    'Map data ',
    link('\u00a9 OpenStreetMap contributors', OSM_URL),
    ' \u00b7 ',
    link('OpenMapTiles', OPENMAPTILES_URL),
    ' \u00b7 ',
    link('OpenFreeMap', OPENFREEMAP_URL),
    ' \u00b7 Imagery: ',
    link(MOSAIC_CREDIT, MOSAIC_URL),
    DETAIL_CREDIT ? ` \u00b7 ${DETAIL_CREDIT}` : null,
    ' \u00b7 Search by ',
    link('Photon', PHOTON_URL),
    ' \u00b7 Powered by ',
    link('Geoapify', ROUTING_URL, 'noopener'),
    ' \u00b7 ',
    link('Licences', `${import.meta.env.BASE_URL}${NOTICES_PATH}`),
  );
}
