import { createDemoTrip, parseTrip } from '../data';
import { ASPECTS, MAP_STYLES } from '../types';
import type { AspectId, MapCitiesId, MapStyleId, PlaybackApi, PlaybackSnapshot, Trip, TripSettings, TripStore } from '../types';
import { confirmButton, group, row, segmented, slider, swatches, textField, toggle } from './controls';
import type { Control } from './controls';
import { h, setHidden, setText } from './dom';
import { icon, logoMark } from './icons';
import { addStop, createItinerary } from './itinerary';
import { createPlaceSearch } from './search';
import { createSupport } from './support';

type TabId = 'route' | 'look' | 'camera' | 'vehicle';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'route', label: 'Route' },
  { id: 'look', label: 'Look' },
  { id: 'camera', label: 'Camera' },
  { id: 'vehicle', label: 'Vehicle' },
];

const MAP_STYLE_LABELS: Record<MapStyleId, string> = {
  satellite: 'Satellite',
  streets: 'Streets',
  light: 'Light',
  dark: 'Dark',
};

const ASPECT_LABELS: Record<AspectId, string> = {
  '9:16': 'Reel',
  '4:5': 'Portrait',
  '1:1': 'Square',
  '16:9': 'Wide',
};

const ROUTE_COLORS = [
  { value: '#ff5630', label: 'Signal orange' },
  { value: '#ff2d6f', label: 'Hot pink' },
  { value: '#ffb400', label: 'Amber' },
  { value: '#f4ff3a', label: 'Lemon' },
  { value: '#25e07b', label: 'Mint' },
  { value: '#19d3ff', label: 'Cyan' },
  { value: '#4f7cff', label: 'Cobalt' },
  { value: '#b26bff', label: 'Violet' },
  { value: '#ffffff', label: 'White' },
];

const CAR_COLORS = [
  { value: '#ffffff', label: 'White' },
  { value: '#c9ced6', label: 'Silver' },
  { value: '#4a5059', label: 'Graphite' },
  { value: '#111318', label: 'Black' },
  { value: '#d62839', label: 'Red' },
  { value: '#1f6feb', label: 'Blue' },
  { value: '#f6c21c', label: 'Yellow' },
  { value: '#1f8a5b', label: 'Green' },
];

export interface Sidebar {
  el: HTMLElement;
  syncTrip(trip: Trip): void;
  syncPlayback(snapshot: PlaybackSnapshot): void;
}

function aspectGlyph(aspect: AspectId): HTMLElement {
  const size = ASPECTS[aspect];
  const longest = Math.max(size.width, size.height);
  const glyph = h('span', { class: 'rr-aspect-glyph' });
  glyph.style.width = `${Math.round((size.width / longest) * 26)}px`;
  glyph.style.height = `${Math.round((size.height / longest) * 26)}px`;
  return glyph;
}

function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug.slice(0, 48) : 'reelroute-trip';
}

function signed(value: number, digits: number): string {
  const fixed = value.toFixed(digits);
  return value > 0 ? `+${fixed}` : fixed;
}

export function createSidebar(store: TripStore, playback: PlaybackApi): Sidebar {
  const syncers: Array<(trip: Trip) => void> = [];
  const bind = <T>(control: Control<T>, read: (settings: TripSettings) => T): HTMLElement => {
    syncers.push((trip) => control.set(read(trip.settings)));
    return control.el;
  };
  const patch = (mutate: (settings: TripSettings) => void): void => {
    store.update((draft) => mutate(draft.settings));
  };

  const summary = h('span', { class: 'rr-brand__summary' });
  const brand = h(
    'header',
    { class: 'rr-brand' },
    logoMark(30),
    h('div', { class: 'rr-brand__text' }, h('span', { class: 'rr-brand__name', text: 'Reelroute' }), h('span', { class: 'rr-brand__tag', text: 'Animated trip maps for vertical video' })),
    summary,
  );

  const itinerary = createItinerary(store);
  const search = createPlaceSearch({
    id: 'rr-search',
    placeholder: 'Add a stop: city, airport, address or lat, lng',
    label: 'Add a stop',
    onPick: (place) => {
      addStop(store, place);
      panels.scrollTo({ top: panels.scrollHeight });
    },
  });

  const fileStatus = h('p', { class: 'rr-note rr-file-status', attrs: { role: 'status' } });
  const setFileStatus = (message: string, tone: 'ok' | 'error' = 'ok'): void => {
    fileStatus.textContent = message;
    fileStatus.dataset.tone = tone;
    setHidden(fileStatus, message.length === 0);
  };
  setFileStatus('');

  const demoButton = confirmButton(icon('spark', 16), 'Load demo trip', 'Replace current trip?', 'rr-btn rr-btn--ghost rr-btn-demo', () => {
    store.set(createDemoTrip());
    setFileStatus('Demo trip loaded.');
  });
  const clearButton = confirmButton(icon('trash', 16), 'Clear trip', 'Click again to clear', 'rr-btn rr-btn--ghost rr-btn--danger rr-btn-clear', () => {
    store.update((draft) => {
      draft.stops = [];
      draft.legs = [];
      draft.settings.title = '';
      draft.settings.subtitle = '';
    });
    setFileStatus('Trip cleared. Your look and camera settings were kept.');
  });

  const importInput = h('input', { class: 'rr-file-input rr-import-input', attrs: { type: 'file', accept: '.json,application/json', tabindex: '-1' } });
  const importButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-import', attrs: { type: 'button' } }, icon('upload', 16), h('span', { class: 'rr-btn__label', text: 'Import JSON' }));
  importButton.addEventListener('click', () => importInput.click());
  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) {
      return;
    }
    file
      .text()
      .then((content) => {
        const trip = parseTrip(JSON.parse(content));
        if (!trip) {
          throw new Error('not a trip');
        }
        store.set(trip);
        setFileStatus(`Imported ${trip.stops.length} ${trip.stops.length === 1 ? 'stop' : 'stops'} from ${file.name}.`);
      })
      .catch(() => {
        setFileStatus(`${file.name} is not a Reelroute trip file.`, 'error');
      });
  });

  const exportButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-export-json', attrs: { type: 'button' } }, icon('download', 16), h('span', { class: 'rr-btn__label', text: 'Export JSON' }));
  exportButton.addEventListener('click', () => {
    const trip = store.get();
    const blob = new Blob([JSON.stringify(trip, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const name = `${slugify(trip.settings.title)}.json`;
    const link = h('a', { attrs: { href: url, download: name } });
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    setFileStatus(`Saved ${name}.`);
  });

  const title = textField({ name: 'title', label: 'Title', placeholder: 'Name your trip', maxLength: 80, onInput: (value) => patch((s) => { s.title = value; }) });
  const subtitle = textField({ name: 'subtitle', label: 'Subtitle', placeholder: 'Dates, season or a short note', maxLength: 120, onInput: (value) => patch((s) => { s.subtitle = value; }) });

  const routePanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'route' } },
    group('Trip', bind(title, (s) => s.title), bind(subtitle, (s) => s.subtitle)),
    group('Stops', itinerary.el, search.el),
    group(
      'Trip file',
      h('div', { class: 'rr-btn-grid' }, demoButton.el, clearButton.el, importButton, exportButton, importInput),
      fileStatus,
    ),
  );

  const lookPanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'look' } },
    group(
      'Map style',
      bind(
        segmented<MapStyleId>({
          name: 'mapStyle',
          label: 'Map style',
          variant: 'card',
          options: MAP_STYLES.map((style) => ({ value: style, label: MAP_STYLE_LABELS[style], content: h('span', { class: `rr-map-thumb rr-map-thumb--${style}` }) })),
          onSelect: (value) => patch((s) => { s.mapStyle = value; }),
        }),
        (s) => s.mapStyle,
      ),
    ),
    group(
      'Format',
      bind(
        segmented<AspectId>({
          name: 'aspect',
          label: 'Video format',
          variant: 'card',
          options: (Object.keys(ASPECTS) as AspectId[]).map((aspect) => ({
            value: aspect,
            label: `${aspect} ${ASPECT_LABELS[aspect]}`,
            title: `${ASPECTS[aspect].width} × ${ASPECTS[aspect].height} px`,
            content: h('span', { class: 'rr-aspect-box' }, aspectGlyph(aspect)),
          })),
          onSelect: (value) => patch((s) => { s.aspect = value; }),
        }),
        (s) => s.aspect,
      ),
    ),
    group(
      'Route line',
      bind(swatches({ name: 'lineColor', label: 'Route color', colors: ROUTE_COLORS, onPick: (value) => patch((s) => { s.lineColor = value; }) }), (s) => s.lineColor),
      bind(slider({ name: 'lineWidth', label: 'Line width', min: 1, max: 12, step: 0.5, format: (v) => `${v} px`, onInput: (value) => patch((s) => { s.lineWidth = value; }) }), (s) => s.lineWidth),
    ),
    group(
      'On-screen elements',
      bind(toggle({ name: 'showTitle', label: 'Title card', hint: 'Trip title and subtitle', onChange: (value) => patch((s) => { s.showTitle = value; }) }), (s) => s.showTitle),
      bind(toggle({ name: 'showLabels', label: 'Stop labels', hint: 'Place names next to each stop', onChange: (value) => patch((s) => { s.showLabels = value; }) }), (s) => s.showLabels),
      bind(toggle({ name: 'showFlags', label: 'Country flags', hint: 'Flag beside each stop label', onChange: (value) => patch((s) => { s.showFlags = value; }) }), (s) => s.showFlags),
      bind(toggle({ name: 'showDistance', label: 'Distance counter', hint: 'Running total while travelling', onChange: (value) => patch((s) => { s.showDistance = value; }) }), (s) => s.showDistance),
      bind(toggle({ name: 'showSummary', label: 'Trip summary', hint: 'End card with countries, cities and distance', onChange: (value) => patch((s) => { s.showSummary = value; }) }), (s) => s.showSummary),
    ),
    group(
      'Map details',
      bind(toggle({ name: 'showMapBorders', label: 'Country borders', hint: 'Border lines drawn on the map', onChange: (value) => patch((s) => { s.showMapBorders = value; }) }), (s) => s.showMapBorders),
      bind(toggle({ name: 'showMapCountries', label: 'Country names', hint: 'Country labels drawn on the map', onChange: (value) => patch((s) => { s.showMapCountries = value; }) }), (s) => s.showMapCountries),
      row(
        'City names',
        bind(
          segmented<MapCitiesId>({
            name: 'mapCities',
            label: 'City names on the map',
            options: [
              { value: 'none', label: 'Off', title: 'No city names on the map' },
              { value: 'capitals', label: 'Capitals', title: 'Only capital cities that are not stops on the trip' },
              { value: 'all', label: 'All', title: 'Every city, town and other map label' },
            ],
            onSelect: (value) => patch((s) => { s.mapCities = value; }),
          }),
          (s) => s.mapCities,
        ),
      ),
    ),
    group(
      'Units',
      row(
        'Distance in',
        bind(
          segmented<'km' | 'mi'>({
            name: 'units',
            label: 'Distance units',
            options: [
              { value: 'km', label: 'Kilometres' },
              { value: 'mi', label: 'Miles' },
            ],
            onSelect: (value) => patch((s) => { s.units = value; }),
          }),
          (s) => s.units,
        ),
      ),
    ),
  );

  const cameraPanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'camera' } },
    group(
      'Pace',
      bind(slider({ name: 'speed', label: 'Speed', min: 0.25, max: 4, step: 0.05, format: (v) => `${v.toFixed(2)}×`, onInput: (value) => patch((s) => { s.speed = value; }) }), (s) => s.speed),
      h('p', { class: 'rr-note', text: 'Higher speed makes a shorter video. Long trips usually look best between 1× and 2×.' }),
    ),
    group(
      'Video length',
      bind(
        segmented<string>({
          name: 'targetDurationPreset',
          label: 'Video length',
          options: [
            { value: '0', label: 'Auto' },
            { value: '15', label: '15 s' },
            { value: '30', label: '30 s' },
            { value: '60', label: '60 s' },
            { value: '90', label: '90 s' },
          ],
          onSelect: (value) => patch((s) => { s.targetDuration = Number(value); }),
        }),
        (s) => String(s.targetDuration),
      ),
      bind(slider({ name: 'targetDuration', label: 'Custom length', min: 0, max: 300, step: 1, format: (v) => (v <= 0 ? 'Auto' : `${Math.round(v)} s`), onInput: (value) => patch((s) => { s.targetDuration = Math.round(value); }) }), (s) => s.targetDuration),
      h('p', { class: 'rr-note', text: 'Fits the whole trip into this length by speeding the animation up or slowing it down, for both playback and export. Auto keeps the natural pace, which gets long for trips with many stops.' }),
    ),
    group(
      'Camera',
      bind(slider({ name: 'pitch', label: 'Pitch', min: 0, max: 75, step: 1, format: (v) => `${Math.round(v)}°`, onInput: (value) => patch((s) => { s.pitch = value; }) }), (s) => s.pitch),
      bind(slider({ name: 'zoomOffset', label: 'Zoom offset', min: -3, max: 3, step: 0.1, format: (v) => signed(v, 1), onInput: (value) => patch((s) => { s.zoomOffset = Math.round(value * 10) / 10; }) }), (s) => s.zoomOffset),
      bind(toggle({ name: 'rotateCamera', label: 'Rotate camera', hint: 'Turn the view to follow the direction of travel', onChange: (value) => patch((s) => { s.rotateCamera = value; }) }), (s) => s.rotateCamera),
    ),
    group(
      'Frame rate',
      row(
        'Export at',
        bind(
          segmented<'30' | '60'>({
            name: 'fps',
            label: 'Frame rate',
            options: [
              { value: '30', label: '30 fps' },
              { value: '60', label: '60 fps' },
            ],
            onSelect: (value) => patch((s) => { s.fps = value === '60' ? 60 : 30; }),
          }),
          (s) => (s.fps === 60 ? '60' : '30'),
        ),
      ),
    ),
  );

  const modelInput = h('input', { class: 'rr-file-input rr-model-input', attrs: { type: 'file', accept: '.glb,.gltf,.json,model/gltf-binary,model/gltf+json,application/json', tabindex: '-1' } });
  const modelButtonLabel = h('span', { class: 'rr-btn__label', text: 'Use my own 3D model' });
  const modelButton = h('button', { class: 'rr-btn rr-btn--solid rr-btn-model', attrs: { type: 'button' } }, icon('cube', 16), modelButtonLabel);
  const modelName = h('span', { class: 'rr-model__name' });
  const modelYaw = h('span', { class: 'rr-model__yaw' });
  const modelFile = h('div', { class: 'rr-model__file' }, icon('cube', 18), h('div', { class: 'rr-model__meta' }, modelName, modelYaw));
  const modelEmpty = h('p', { class: 'rr-note rr-model__empty', text: 'No model loaded. Legs set to "My car" use the default car in white until a model is added.' });
  const modelUsage = h('p', { class: 'rr-note rr-model__usage' });
  const modelError = h('p', { class: 'rr-note rr-model__error', attrs: { role: 'alert' }, data: { tone: 'error' } });
  const rotateButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-rotate', attrs: { type: 'button' } }, icon('rotate', 16), h('span', { class: 'rr-btn__label', text: 'Rotate model 90°' }));
  const removeButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn--danger rr-btn-remove-model', attrs: { type: 'button' } }, icon('trash', 16), h('span', { class: 'rr-btn__label', text: 'Remove model' }));
  let modelBusy = false;
  let loadedModel: string | null = null;
  setHidden(modelError, true);

  const paintModel = (): void => {
    const has = loadedModel !== null;
    setHidden(modelFile, !has);
    setHidden(modelEmpty, has);
    setText(modelName, loadedModel ?? '');
    itinerary.setCustomCarAvailable(has);
    setText(modelButtonLabel, modelBusy ? 'Loading model…' : has ? 'Replace 3D model' : 'Use my own 3D model');
    modelButton.disabled = modelBusy;
    rotateButton.disabled = !has || modelBusy;
    removeButton.disabled = !has || modelBusy;
  };

  const applyModel = (file: File | null): void => {
    modelBusy = true;
    setHidden(modelError, true);
    paintModel();
    playback
      .setCustomCarModel(file)
      .catch((error: unknown) => {
        const reason = error instanceof Error && error.message ? ` ${error.message}` : '';
        modelError.textContent = file ? `Could not load ${file.name}.${reason}` : `Could not remove the model.${reason}`;
        setHidden(modelError, false);
      })
      .finally(() => {
        modelBusy = false;
        loadedModel = playback.snapshot().customCarName;
        paintModel();
      });
  };

  paintModel();
  modelButton.addEventListener('click', () => modelInput.click());
  modelInput.addEventListener('change', () => {
    const file = modelInput.files?.[0];
    modelInput.value = '';
    if (file) {
      applyModel(file);
    }
  });
  rotateButton.addEventListener('click', () => patch((s) => { s.customCarYaw = (((s.customCarYaw + 90) % 360) + 360) % 360; }));
  removeButton.addEventListener('click', () => applyModel(null));

  syncers.push((trip) => {
    setText(modelYaw, `Turned ${Math.round(trip.settings.customCarYaw)}°`);
    modelYaw.dataset.yaw = String(trip.settings.customCarYaw);
    const carLegs = trip.legs.filter((leg) => leg.mode === 'car');
    const mine = carLegs.filter((leg) => leg.customVehicle === true).length;
    if (carLegs.length === 0) {
      setText(modelUsage, 'This trip has no car legs yet. Pick the car icon between two stops in the Route tab.');
    } else {
      setText(modelUsage, `${mine} of ${carLegs.length} car ${carLegs.length === 1 ? 'leg is' : 'legs are'} set to "My car". Choose per leg in the Route tab.`);
    }
  });

  const vehiclePanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'vehicle' } },
    group(
      'All vehicles',
      bind(slider({ name: 'vehicleScale', label: 'Vehicle size', min: 0.4, max: 3, step: 0.05, format: (v) => `${v.toFixed(2)}×`, onInput: (value) => patch((s) => { s.vehicleScale = value; }) }), (s) => s.vehicleScale),
    ),
    h(
      'section',
      { class: 'rr-group rr-carcard', data: { car: 'default' } },
      h('div', { class: 'rr-carcard__head' }, h('span', { class: 'rr-carcard__badge' }, icon('car', 18)), h('div', {}, h('h3', { class: 'rr-carcard__title', text: 'Default car' }), h('p', { class: 'rr-carcard__sub', text: 'Built-in boxy car for any car leg' }))),
      h('span', { class: 'rr-field__label', text: 'Body color' }),
      bind(swatches({ name: 'carColor', label: 'Car body color', colors: CAR_COLORS, onPick: (value) => patch((s) => { s.carColor = value; }) }), (s) => s.carColor),
    ),
    h(
      'section',
      { class: 'rr-group rr-carcard', data: { car: 'custom' } },
      h('div', { class: 'rr-carcard__head' }, h('span', { class: 'rr-carcard__badge rr-carcard__badge--mine' }, icon('cube', 18)), h('div', {}, h('h3', { class: 'rr-carcard__title', text: 'My car' }), h('p', { class: 'rr-carcard__sub', text: 'Your own GLB or glTF model, kept on this device' }))),
      modelFile,
      modelEmpty,
      modelError,
      h('div', { class: 'rr-btn-stack' }, modelButton, h('div', { class: 'rr-btn-grid' }, rotateButton, removeButton), modelInput),
      modelUsage,
    ),
  );

  const panelEls: Record<TabId, HTMLElement> = { route: routePanel, look: lookPanel, camera: cameraPanel, vehicle: vehiclePanel };
  const panels = h('div', { class: 'rr-panels' }, routePanel, lookPanel, cameraPanel, vehiclePanel);
  const tabButtons = new Map<TabId, HTMLButtonElement>();
  const tabs = h('nav', { class: 'rr-tabs', attrs: { role: 'tablist', 'aria-label': 'Editor sections' } });
  const selectTab = (id: TabId): void => {
    for (const tab of TABS) {
      const active = tab.id === id;
      tabButtons.get(tab.id)?.classList.toggle('is-active', active);
      tabButtons.get(tab.id)?.setAttribute('aria-selected', String(active));
      setHidden(panelEls[tab.id], !active);
    }
    panels.scrollTop = 0;
  };
  for (const tab of TABS) {
    const button = h('button', { class: 'rr-tab', text: tab.label, attrs: { type: 'button', role: 'tab', 'aria-selected': 'false' }, data: { tab: tab.id } });
    button.addEventListener('click', () => selectTab(tab.id));
    tabButtons.set(tab.id, button);
    tabs.append(button);
  }
  selectTab('route');

  const el = h('aside', { class: 'rr-sidebar' }, brand, tabs, panels, createSupport());

  return {
    el,
    syncTrip(trip) {
      for (const syncer of syncers) {
        syncer(trip);
      }
      itinerary.sync(trip);
      const count = trip.stops.length;
      setText(summary, count === 0 ? 'No stops' : `${count} ${count === 1 ? 'stop' : 'stops'}`);
      demoButton.setNeedsConfirm(count > 0);
      clearButton.el.disabled = count === 0 && trip.settings.title.length === 0 && trip.settings.subtitle.length === 0;
    },
    syncPlayback(snapshot) {
      if (snapshot.customCarName !== loadedModel) {
        loadedModel = snapshot.customCarName;
        paintModel();
      }
    },
  };
}
