import { t } from '../i18n';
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
    `${t.attribution.mapData} `,
    link(t.attribution.osm, OSM_URL),
    ' \u00b7 ',
    link('OpenMapTiles', OPENMAPTILES_URL),
    ' \u00b7 ',
    link('OpenFreeMap', OPENFREEMAP_URL),
    ` \u00b7 ${t.attribution.imagery} `,
    link(MOSAIC_CREDIT, MOSAIC_URL),
    DETAIL_CREDIT ? ` \u00b7 ${DETAIL_CREDIT}` : null,
    ` \u00b7 ${t.attribution.searchBy} `,
    link('Photon', PHOTON_URL),
    ` \u00b7 ${t.attribution.poweredBy} `,
    link('Geoapify', ROUTING_URL, 'noopener'),
    ' \u00b7 ',
    link(t.attribution.licences, `${import.meta.env.BASE_URL}${NOTICES_PATH}`),
  );
}
