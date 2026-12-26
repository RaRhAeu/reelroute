import { language, LANGUAGE_PARAM } from '../i18n';
import type { Trip } from '../types';
import { parseTrip } from './trip';

const TRIP_PARAM = 'trip';

export function tripLink(trip: Trip): string {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = new URLSearchParams({ [TRIP_PARAM]: JSON.stringify(trip), [LANGUAGE_PARAM]: language }).toString();
  return url.toString();
}

export function takeLinkedTrip(): Trip | null {
  const encoded = new URLSearchParams(window.location.hash.slice(1)).get(TRIP_PARAM);
  if (encoded === null) {
    return null;
  }
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
  try {
    return parseTrip(JSON.parse(encoded));
  } catch {
    return null;
  }
}
