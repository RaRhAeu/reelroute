const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

const ICONS = {
  plane: `<path fill="currentColor" d="M12 2.4c.95 0 1.6 1.05 1.6 2.5v4.2l7 4.3v2.1l-7-2.1v4.1l2.3 1.7v1.9L12 20.1l-3.9 1v-1.9l2.3-1.7v-4.1l-7 2.1v-2.1l7-4.3V4.9c0-1.45.65-2.5 1.6-2.5z" transform="rotate(45 12 12)"/>`,
  car: `<g ${STROKE}><path d="M5.4 16.3H3.9a1 1 0 0 1-1-1v-2.4a1 1 0 0 1 .75-.97l1.85-.48 1.7-3.3a1.8 1.8 0 0 1 1.6-.98h6.1c.6 0 1.17.3 1.5.8l2.3 3.45 1.65.42a1 1 0 0 1 .75.97v2.5a1 1 0 0 1-1 1h-1.4"/><path d="M9.6 16.3h4.9"/><circle cx="7.5" cy="16.4" r="2"/><circle cx="16.6" cy="16.4" r="2"/><path d="M6 11.3h12.2"/></g>`,
  train: `<g ${STROKE}><rect x="5.5" y="3" width="13" height="14" rx="3.2"/><path d="M5.5 10.5h13"/><path d="M9.2 6.6h5.6"/><path d="M8.7 17l-2.2 4"/><path d="M15.3 17l2.2 4"/><circle cx="9" cy="13.7" r=".6" fill="currentColor"/><circle cx="15" cy="13.7" r=".6" fill="currentColor"/></g>`,
  boat: `<g ${STROKE}><path d="M3.2 13.4h17.6l-2 4.9a1.6 1.6 0 0 1-1.48 1H6.68a1.6 1.6 0 0 1-1.48-1l-2-4.9z"/><path d="M7.2 13.4V9.2h9.6v4.2"/><path d="M12 9.2V4.6"/><path d="M12 4.6h3.4"/><path d="M10 11.3h4"/></g>`,
  walk: `<g ${STROKE}><circle cx="13.2" cy="4.4" r="1.7" fill="currentColor" stroke="none"/><path d="M11.9 8.2l-3.2 1.7-1.3 3.2"/><path d="M11.9 8.2l-1.2 5.6 3.3 2.9.9 4.3"/><path d="M12 8.3l2.5 3.5 3 1.1"/><path d="M10.5 14.6l-1.3 3.2-2.5 3"/></g>`,
  play: `<path fill="currentColor" d="M7.4 5.1c0-.9.98-1.45 1.75-.98l11.1 6.8c.74.45.74 1.52 0 1.97l-11.1 6.8c-.77.47-1.75-.08-1.75-.98V5.1z"/>`,
  pause: `<g fill="currentColor"><rect x="6.2" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.6" y="4.5" width="4.2" height="15" rx="1.2"/></g>`,
  restart: `<g ${STROKE}><path d="M4.2 4.6v5h5"/><path d="M4.6 9.4A8 8 0 1 1 4 12.9"/></g>`,
  grip: `<g fill="currentColor"><circle cx="9" cy="6" r="1.4"/><circle cx="15" cy="6" r="1.4"/><circle cx="9" cy="12" r="1.4"/><circle cx="15" cy="12" r="1.4"/><circle cx="9" cy="18" r="1.4"/><circle cx="15" cy="18" r="1.4"/></g>`,
  up: `<g ${STROKE}><path d="M6.5 14.5l5.5-5.5 5.5 5.5"/></g>`,
  down: `<g ${STROKE}><path d="M6.5 9.5l5.5 5.5 5.5-5.5"/></g>`,
  close: `<g ${STROKE}><path d="M6.5 6.5l11 11"/><path d="M17.5 6.5l-11 11"/></g>`,
  plus: `<g ${STROKE}><path d="M12 5.5v13"/><path d="M5.5 12h13"/></g>`,
  search: `<g ${STROKE}><circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.6 15.6l4.6 4.6"/></g>`,
  download: `<g ${STROKE}><path d="M12 4v11"/><path d="M7.5 10.8L12 15.3l4.5-4.5"/><path d="M4.5 19.5h15"/></g>`,
  upload: `<g ${STROKE}><path d="M12 15.5v-11"/><path d="M7.5 8.7L12 4.2l4.5 4.5"/><path d="M4.5 19.5h15"/></g>`,
  film: `<g ${STROKE}><rect x="3.5" y="5" width="12.5" height="14" rx="2.6"/><path d="M16 10.4l4.5-2.6v8.4L16 13.6"/></g>`,
  record: `<g ${STROKE}><path d="M4 8.2V6.4A2.4 2.4 0 0 1 6.4 4h1.8"/><path d="M15.8 4h1.8A2.4 2.4 0 0 1 20 6.4v1.8"/><path d="M20 15.8v1.8a2.4 2.4 0 0 1-2.4 2.4h-1.8"/><path d="M8.2 20H6.4A2.4 2.4 0 0 1 4 17.6v-1.8"/><circle cx="12" cy="12" r="3.1" fill="currentColor" stroke="none"/></g>`,
  rotate: `<g ${STROKE}><path d="M19.8 4.6v5h-5"/><path d="M19.4 9.4A8 8 0 1 0 20 12.9"/></g>`,
  trash: `<g ${STROKE}><path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.8 7l.8 11.3a1.8 1.8 0 0 0 1.8 1.7h5.2a1.8 1.8 0 0 0 1.8-1.7L17.2 7"/></g>`,
  spark: `<g ${STROKE}><path d="M12 3.5l1.9 5.2a2 2 0 0 0 1.2 1.2l5.2 1.9-5.2 1.9a2 2 0 0 0-1.2 1.2L12 20.1l-1.9-5.2a2 2 0 0 0-1.2-1.2l-5.2-1.9 5.2-1.9a2 2 0 0 0 1.2-1.2L12 3.5z"/></g>`,
  pin: `<g ${STROKE}><path d="M12 21s6.5-5.6 6.5-11a6.5 6.5 0 0 0-13 0c0 5.4 6.5 11 6.5 11z"/><circle cx="12" cy="10" r="2.3"/></g>`,
  cube: `<g ${STROKE}><path d="M12 3.2l7.6 4.3v9L12 20.8l-7.6-4.3v-9L12 3.2z"/><path d="M4.6 7.6L12 11.9l7.4-4.3"/><path d="M12 11.9v8.7"/></g>`,
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 18): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false" class="rr-icon rr-icon--${name}">${ICONS[name]}</svg>`;
  return template.content.firstElementChild as SVGSVGElement;
}

export function logoMark(size = 30): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true" focusable="false" class="rr-logo"><rect x="8.5" y="2.5" width="15" height="27" rx="4.5" fill="none" stroke="currentColor" stroke-width="1.8" opacity=".5"/><path d="M3.8 23.5c7 0 6.4-6.6 12.2-7.5s5.4-7.5 12.2-7.5" fill="none" stroke="var(--rr-accent)" stroke-width="2.4" stroke-linecap="round"/><circle cx="3.8" cy="23.5" r="2.3" fill="var(--rr-accent)"/><circle cx="28.2" cy="8.5" r="2.3" fill="var(--rr-accent)"/></svg>`;
  return template.content.firstElementChild as SVGSVGElement;
}
