import { createDemoTrip, parseTrip } from '../data';
import { formatNumber, t } from '../i18n';
import { ASPECTS, MAP_STYLES } from '../types';
import type { AspectId, MapCitiesId, MapStyleId, PlaybackApi, PlaybackSnapshot, Trip, TripSettings, TripStore } from '../types';
import { confirmButton, group, row, segmented, slider, swatches, textField, toggle } from './controls';
import type { Control } from './controls';
import { h, setHidden, setText } from './dom';
import { icon, logoMark } from './icons';
import { addStop, createItinerary } from './itinerary';
import { createLanguageSelect } from './language';
import { createPlaceSearch } from './search';
import { createSummarySections } from './sections';
import { createSupport } from './support';

type TabId = 'route' | 'look' | 'camera' | 'vehicle';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'route', label: t.tabs.route },
  { id: 'look', label: t.tabs.look },
  { id: 'camera', label: t.tabs.camera },
  { id: 'vehicle', label: t.tabs.vehicle },
];

const MAP_STYLE_LABELS: Record<MapStyleId, string> = t.look.mapStyles;

const ASPECT_LABELS: Record<AspectId, string> = t.look.aspects;

const ROUTE_COLORS = [
  { value: '#ff5630', label: t.colors.orange },
  { value: '#ff2d6f', label: t.colors.pink },
  { value: '#ffb400', label: t.colors.amber },
  { value: '#f4ff3a', label: t.colors.lemon },
  { value: '#25e07b', label: t.colors.mint },
  { value: '#19d3ff', label: t.colors.cyan },
  { value: '#4f7cff', label: t.colors.cobalt },
  { value: '#b26bff', label: t.colors.violet },
  { value: '#ffffff', label: t.colors.white },
];

const CAR_COLORS = [
  { value: '#ffffff', label: t.colors.white },
  { value: '#c9ced6', label: t.colors.silver },
  { value: '#4a5059', label: t.colors.graphite },
  { value: '#111318', label: t.colors.black },
  { value: '#d62839', label: t.colors.red },
  { value: '#1f6feb', label: t.colors.blue },
  { value: '#f6c21c', label: t.colors.yellow },
  { value: '#1f8a5b', label: t.colors.green },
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
  const fixed = formatNumber(value, digits);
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
  const languageSelect = createLanguageSelect();
  const brand = h(
    'header',
    { class: 'rr-brand' },
    logoMark(30),
    h('div', { class: 'rr-brand__text' }, h('span', { class: 'rr-brand__name', text: 'Reelroute' }), h('span', { class: 'rr-brand__tag', text: t.brand.tag })),
    summary,
    languageSelect.el,
  );

  const itinerary = createItinerary(store);
  const sections = createSummarySections(store);
  const search = createPlaceSearch({
    id: 'rr-search',
    placeholder: t.route.addStopPlaceholder,
    label: t.route.addStop,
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

  const demoButton = confirmButton(icon('spark', 16), t.file.demo, t.file.demoConfirm, 'rr-btn rr-btn--ghost rr-btn-demo', () => {
    store.set(createDemoTrip());
    setFileStatus(t.file.demoLoaded);
  });
  const clearButton = confirmButton(icon('trash', 16), t.file.clear, t.file.clearConfirm, 'rr-btn rr-btn--ghost rr-btn--danger rr-btn-clear', () => {
    store.update((draft) => {
      draft.stops = [];
      draft.legs = [];
      draft.settings.title = '';
      draft.settings.subtitle = '';
      draft.settings.summarySections = [];
    });
    setFileStatus(t.file.cleared);
  });

  const importInput = h('input', { class: 'rr-file-input rr-import-input', attrs: { type: 'file', accept: '.json,application/json', tabindex: '-1' } });
  const importButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-import', attrs: { type: 'button' } }, icon('upload', 16), h('span', { class: 'rr-btn__label', text: t.file.importJson }));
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
        setFileStatus(t.file.imported(trip.stops.length, file.name));
      })
      .catch(() => {
        setFileStatus(t.file.invalid(file.name), 'error');
      });
  });

  const exportButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-export-json', attrs: { type: 'button' } }, icon('download', 16), h('span', { class: 'rr-btn__label', text: t.file.exportJson }));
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
    setFileStatus(t.file.saved(name));
  });

  const title = textField({ name: 'title', label: t.route.title, placeholder: t.route.titlePlaceholder, maxLength: 80, onInput: (value) => patch((s) => { s.title = value; }) });
  const subtitle = textField({ name: 'subtitle', label: t.route.subtitle, placeholder: t.route.subtitlePlaceholder, maxLength: 120, onInput: (value) => patch((s) => { s.subtitle = value; }) });

  const routePanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'route' } },
    group(t.route.trip, bind(title, (s) => s.title), bind(subtitle, (s) => s.subtitle)),
    group(t.route.stops, itinerary.el, search.el),
    group(
      t.file.title,
      h('div', { class: 'rr-btn-grid' }, demoButton.el, clearButton.el, importButton, exportButton, importInput),
      fileStatus,
    ),
  );

  const lookPanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'look' } },
    group(
      t.look.mapStyle,
      bind(
        segmented<MapStyleId>({
          name: 'mapStyle',
          label: t.look.mapStyle,
          variant: 'card',
          options: MAP_STYLES.map((style) => ({ value: style, label: MAP_STYLE_LABELS[style], content: h('span', { class: `rr-map-thumb rr-map-thumb--${style}` }) })),
          onSelect: (value) => patch((s) => { s.mapStyle = value; }),
        }),
        (s) => s.mapStyle,
      ),
    ),
    group(
      t.look.format,
      bind(
        segmented<AspectId>({
          name: 'aspect',
          label: t.look.videoFormat,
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
      t.look.routeLine,
      bind(swatches({ name: 'lineColor', label: t.look.routeColor, colors: ROUTE_COLORS, onPick: (value) => patch((s) => { s.lineColor = value; }) }), (s) => s.lineColor),
      bind(slider({ name: 'lineWidth', label: t.look.lineWidth, min: 1, max: 12, step: 0.5, format: (v) => `${formatNumber(v, 1, 0)} px`, onInput: (value) => patch((s) => { s.lineWidth = value; }) }), (s) => s.lineWidth),
    ),
    group(
      t.look.elements,
      bind(toggle({ name: 'showTitle', label: t.look.titleCard, hint: t.look.titleCardHint, onChange: (value) => patch((s) => { s.showTitle = value; }) }), (s) => s.showTitle),
      bind(toggle({ name: 'showLabels', label: t.look.stopLabels, hint: t.look.stopLabelsHint, onChange: (value) => patch((s) => { s.showLabels = value; }) }), (s) => s.showLabels),
      bind(toggle({ name: 'showFlags', label: t.look.flags, hint: t.look.flagsHint, onChange: (value) => patch((s) => { s.showFlags = value; }) }), (s) => s.showFlags),
      bind(toggle({ name: 'showDistance', label: t.look.distance, hint: t.look.distanceHint, onChange: (value) => patch((s) => { s.showDistance = value; }) }), (s) => s.showDistance),
      bind(toggle({ name: 'showSummary', label: t.look.summary, hint: t.look.summaryHint, onChange: (value) => patch((s) => { s.showSummary = value; }) }), (s) => s.showSummary),
    ),
    group(t.look.sections, sections.el, h('p', { class: 'rr-note', text: t.look.sectionsNote })),
    group(
      t.look.mapDetails,
      bind(toggle({ name: 'showMapBorders', label: t.look.borders, hint: t.look.bordersHint, onChange: (value) => patch((s) => { s.showMapBorders = value; }) }), (s) => s.showMapBorders),
      bind(toggle({ name: 'showMapCountries', label: t.look.countries, hint: t.look.countriesHint, onChange: (value) => patch((s) => { s.showMapCountries = value; }) }), (s) => s.showMapCountries),
      row(
        t.look.cities,
        bind(
          segmented<MapCitiesId>({
            name: 'mapCities',
            label: t.look.citiesLabel,
            options: [
              { value: 'none', label: t.look.citiesNone, title: t.look.citiesNoneHint },
              { value: 'capitals', label: t.look.citiesCapitals, title: t.look.citiesCapitalsHint },
              { value: 'all', label: t.look.citiesAll, title: t.look.citiesAllHint },
            ],
            onSelect: (value) => patch((s) => { s.mapCities = value; }),
          }),
          (s) => s.mapCities,
        ),
      ),
    ),
    group(
      t.look.units,
      row(
        t.look.distanceIn,
        bind(
          segmented<'km' | 'mi'>({
            name: 'units',
            label: t.look.distanceUnits,
            options: [
              { value: 'km', label: t.look.kilometres },
              { value: 'mi', label: t.look.miles },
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
      t.camera.pace,
      bind(slider({ name: 'speed', label: t.camera.speed, min: 0.25, max: 4, step: 0.05, format: (v) => `${formatNumber(v, 2)}×`, onInput: (value) => patch((s) => { s.speed = value; }) }), (s) => s.speed),
      h('p', { class: 'rr-note', text: t.camera.speedNote }),
    ),
    group(
      t.camera.length,
      bind(
        segmented<string>({
          name: 'targetDurationPreset',
          label: t.camera.length,
          options: [
            { value: '0', label: t.camera.auto },
            { value: '15', label: t.camera.seconds(15) },
            { value: '30', label: t.camera.seconds(30) },
            { value: '60', label: t.camera.seconds(60) },
            { value: '90', label: t.camera.seconds(90) },
          ],
          onSelect: (value) => patch((s) => { s.targetDuration = Number(value); }),
        }),
        (s) => String(s.targetDuration),
      ),
      bind(slider({ name: 'targetDuration', label: t.camera.customLength, min: 0, max: 300, step: 1, format: (v) => (v <= 0 ? t.camera.auto : t.camera.seconds(Math.round(v))), onInput: (value) => patch((s) => { s.targetDuration = Math.round(value); }) }), (s) => s.targetDuration),
      h('p', { class: 'rr-note', text: t.camera.lengthNote }),
    ),
    group(
      t.camera.camera,
      bind(slider({ name: 'pitch', label: t.camera.pitch, min: 0, max: 75, step: 1, format: (v) => `${Math.round(v)}°`, onInput: (value) => patch((s) => { s.pitch = value; }) }), (s) => s.pitch),
      bind(slider({ name: 'zoomOffset', label: t.camera.zoomOffset, min: -3, max: 3, step: 0.1, format: (v) => signed(v, 1), onInput: (value) => patch((s) => { s.zoomOffset = Math.round(value * 10) / 10; }) }), (s) => s.zoomOffset),
      bind(toggle({ name: 'rotateCamera', label: t.camera.rotate, hint: t.camera.rotateHint, onChange: (value) => patch((s) => { s.rotateCamera = value; }) }), (s) => s.rotateCamera),
    ),
    group(
      t.camera.frameRate,
      row(
        t.camera.exportAt,
        bind(
          segmented<'30' | '60'>({
            name: 'fps',
            label: t.camera.frameRate,
            options: [
              { value: '30', label: t.camera.fps(30) },
              { value: '60', label: t.camera.fps(60) },
            ],
            onSelect: (value) => patch((s) => { s.fps = value === '60' ? 60 : 30; }),
          }),
          (s) => (s.fps === 60 ? '60' : '30'),
        ),
      ),
    ),
  );

  const modelInput = h('input', { class: 'rr-file-input rr-model-input', attrs: { type: 'file', accept: '.glb,.gltf,.json,model/gltf-binary,model/gltf+json,application/json', tabindex: '-1' } });
  const modelButtonLabel = h('span', { class: 'rr-btn__label', text: t.vehicle.useModel });
  const modelButton = h('button', { class: 'rr-btn rr-btn--solid rr-btn-model', attrs: { type: 'button' } }, icon('cube', 16), modelButtonLabel);
  const modelName = h('span', { class: 'rr-model__name' });
  const modelYaw = h('span', { class: 'rr-model__yaw' });
  const modelFile = h('div', { class: 'rr-model__file' }, icon('cube', 18), h('div', { class: 'rr-model__meta' }, modelName, modelYaw));
  const modelEmpty = h('p', { class: 'rr-note rr-model__empty', text: t.vehicle.empty });
  const modelUsage = h('p', { class: 'rr-note rr-model__usage' });
  const modelError = h('p', { class: 'rr-note rr-model__error', attrs: { role: 'alert' }, data: { tone: 'error' } });
  const rotateButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-rotate', attrs: { type: 'button' } }, icon('rotate', 16), h('span', { class: 'rr-btn__label', text: t.vehicle.rotateModel }));
  const removeButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn--danger rr-btn-remove-model', attrs: { type: 'button' } }, icon('trash', 16), h('span', { class: 'rr-btn__label', text: t.vehicle.removeModel }));
  let modelBusy = false;
  let loadedModel: string | null = null;
  setHidden(modelError, true);

  const paintModel = (): void => {
    const has = loadedModel !== null;
    setHidden(modelFile, !has);
    setHidden(modelEmpty, has);
    setText(modelName, loadedModel ?? '');
    itinerary.setCustomCarAvailable(has);
    setText(modelButtonLabel, modelBusy ? t.vehicle.loadingModel : has ? t.vehicle.replaceModel : t.vehicle.useModel);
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
        modelError.textContent = file ? t.vehicle.loadFailed(file.name, reason) : t.vehicle.removeFailed(reason);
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
    setText(modelYaw, t.vehicle.turned(Math.round(trip.settings.customCarYaw)));
    modelYaw.dataset.yaw = String(trip.settings.customCarYaw);
    const carLegs = trip.legs.filter((leg) => leg.mode === 'car');
    const mine = carLegs.filter((leg) => leg.customVehicle === true).length;
    if (carLegs.length === 0) {
      setText(modelUsage, t.vehicle.noCarLegs);
    } else {
      setText(modelUsage, t.vehicle.usage(mine, carLegs.length));
    }
  });

  const vehiclePanel = h(
    'div',
    { class: 'rr-panel', data: { panel: 'vehicle' } },
    group(
      t.vehicle.all,
      bind(slider({ name: 'vehicleScale', label: t.vehicle.size, min: 0.4, max: 3, step: 0.05, format: (v) => `${formatNumber(v, 2)}×`, onInput: (value) => patch((s) => { s.vehicleScale = value; }) }), (s) => s.vehicleScale),
    ),
    h(
      'section',
      { class: 'rr-group rr-carcard', data: { car: 'default' } },
      h('div', { class: 'rr-carcard__head' }, h('span', { class: 'rr-carcard__badge' }, icon('car', 18)), h('div', {}, h('h3', { class: 'rr-carcard__title', text: t.vehicle.defaultCar }), h('p', { class: 'rr-carcard__sub', text: t.vehicle.defaultCarHint }))),
      h('span', { class: 'rr-field__label', text: t.vehicle.bodyColor }),
      bind(swatches({ name: 'carColor', label: t.vehicle.carBodyColor, colors: CAR_COLORS, onPick: (value) => patch((s) => { s.carColor = value; }) }), (s) => s.carColor),
    ),
    h(
      'section',
      { class: 'rr-group rr-carcard', data: { car: 'custom' } },
      h('div', { class: 'rr-carcard__head' }, h('span', { class: 'rr-carcard__badge rr-carcard__badge--mine' }, icon('cube', 18)), h('div', {}, h('h3', { class: 'rr-carcard__title', text: t.vehicle.myCar }), h('p', { class: 'rr-carcard__sub', text: t.vehicle.myCarHint }))),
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
  const tabs = h('nav', { class: 'rr-tabs', attrs: { role: 'tablist', 'aria-label': t.tabs.label } });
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
      sections.sync(trip);
      const count = trip.stops.length;
      setText(summary, t.brand.stops(count));
      demoButton.setNeedsConfirm(count > 0);
      clearButton.el.disabled = count === 0 && trip.settings.title.length === 0 && trip.settings.subtitle.length === 0 && trip.settings.summarySections.length === 0;
    },
    syncPlayback(snapshot) {
      languageSelect.syncPlayback(snapshot);
      if (snapshot.customCarName !== loadedModel) {
        loadedModel = snapshot.customCarName;
        paintModel();
      }
    },
  };
}
