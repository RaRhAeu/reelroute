import { createId } from '../data';
import { TRANSPORT_MODES } from '../types';
import type { Leg, Stop, TransportMode, Trip, TripStore } from '../types';
import { segmented } from './controls';
import type { Control } from './controls';
import { h, reconcileChildren, setHidden, setText } from './dom';
import { flagEmoji, formatCoordinates } from './format';
import { icon } from './icons';
import { createPlaceSearch, createPlaceSuggestions } from './search';

const MODE_LABELS: Record<TransportMode, string> = {
  plane: 'Plane',
  car: 'Car',
  train: 'Train',
  boat: 'Boat',
  walk: 'On foot',
};

type CarChoice = 'default' | 'custom';

interface StopPlace {
  name: string;
  country?: string;
  countryCode?: string;
  lng: number;
  lat: number;
}

interface StopRow {
  el: HTMLElement;
  node: HTMLElement;
  name: HTMLInputElement;
  flag: HTMLElement;
  meta: HTMLElement;
  up: HTMLButtonElement;
  down: HTMLButtonElement;
}

interface LegRow {
  el: HTMLElement;
  modes: Control<TransportMode>;
  car: Control<CarChoice>;
  add: HTMLButtonElement;
}

export interface Itinerary {
  el: HTMLElement;
  sync(trip: Trip): void;
  setCustomCarAvailable(available: boolean): void;
}

export function moveStop(store: TripStore, id: string, insertAt: number): void {
  store.update((draft) => {
    const from = draft.stops.findIndex((stop) => stop.id === id);
    if (from < 0) {
      return;
    }
    const target = Math.min(draft.stops.length - 1, Math.max(0, insertAt > from ? insertAt - 1 : insertAt));
    if (target === from) {
      return;
    }
    const [stop] = draft.stops.splice(from, 1);
    draft.stops.splice(target, 0, stop);
  });
}

export function createItinerary(store: TripStore): Itinerary {
  const list = h('div', { class: 'rr-stops', attrs: { role: 'list' } });
  const empty = h(
    'div',
    { class: 'rr-stops-empty' },
    icon('pin', 20),
    h('p', { text: 'No stops yet. Search for your starting point below, then keep adding places in the order you travelled.' }),
  );
  const el = h('div', { class: 'rr-itinerary' }, list, empty);
  const stopRows = new Map<string, StopRow>();
  const legRows = new Map<string, LegRow>();
  let draggingId: string | null = null;
  let insertLegId: string | null = null;
  let customCarAvailable = false;
  let lastTrip: Trip | null = null;

  const closeInsert = (): void => {
    if (insertLegId === null) {
      return;
    }
    legRows.get(insertLegId)?.add.setAttribute('aria-expanded', 'false');
    insertLegId = null;
    insert.clear();
    insert.el.remove();
  };

  const openInsert = (id: string): void => {
    closeInsert();
    const row = legRows.get(id);
    if (!row) {
      return;
    }
    insertLegId = id;
    row.add.setAttribute('aria-expanded', 'true');
    row.el.append(insert.el);
    insert.input.focus();
    insert.el.scrollIntoView({ block: 'nearest' });
  };

  const insert = createPlaceSearch({
    id: 'rr-insert-search',
    placeholder: 'Add a stop here: city, airport, address',
    label: 'Add a stop between these two',
    onPick: (place) => {
      const index = store.get().legs.findIndex((leg) => leg.id === insertLegId);
      closeInsert();
      if (index >= 0) {
        addStop(store, place, index + 1);
      }
    },
    onDismiss: closeInsert,
  });
  insert.el.classList.add('rr-search--insert');
  insert.input.addEventListener('blur', () => {
    if (insert.input.value.length === 0) {
      closeInsert();
    }
  });

  const clearDropMarks = (): void => {
    for (const row of stopRows.values()) {
      row.el.classList.remove('is-drop-before', 'is-drop-after');
    }
  };

  const dropIndex = (clientY: number): number => {
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.rr-stop'));
    let index = 0;
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (clientY > rect.top + rect.height / 2) {
        index += 1;
      }
    }
    return index;
  };

  list.addEventListener('dragover', (event) => {
    if (draggingId === null) {
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'move';
    }
    const rows = Array.from(list.querySelectorAll<HTMLElement>('.rr-stop'));
    const index = dropIndex(event.clientY);
    clearDropMarks();
    if (index < rows.length) {
      rows[index].classList.add('is-drop-before');
    } else if (rows.length > 0) {
      rows[rows.length - 1].classList.add('is-drop-after');
    }
  });

  list.addEventListener('drop', (event) => {
    if (draggingId === null) {
      return;
    }
    event.preventDefault();
    const id = draggingId;
    const index = dropIndex(event.clientY);
    draggingId = null;
    clearDropMarks();
    moveStop(store, id, index);
  });

  const createStopRow = (id: string): StopRow => {
    const grip = h(
      'span',
      { class: 'rr-stop__grip', title: 'Drag to reorder', attrs: { draggable: 'true', 'aria-hidden': 'true' } },
      icon('grip', 14),
    );
    const node = h('span', { class: 'rr-stop__node' });
    const name = h('input', {
      class: 'rr-stop__name',
      title: 'Rename this stop, or type a place and pick a result to move it there',
      attrs: { type: 'text', placeholder: 'Name this stop', autocomplete: 'off', spellcheck: 'false', maxlength: '80', 'aria-label': 'Stop name' },
    });
    const flag = h('span', { class: 'rr-stop__flag' });
    const meta = h('span', { class: 'rr-stop__country' });
    const up = h('button', { class: 'rr-iconbtn rr-stop__up', title: 'Move up', attrs: { type: 'button', 'aria-label': 'Move stop up' } }, icon('up', 15));
    const down = h('button', { class: 'rr-iconbtn rr-stop__down', title: 'Move down', attrs: { type: 'button', 'aria-label': 'Move stop down' } }, icon('down', 15));
    const remove = h('button', { class: 'rr-iconbtn rr-iconbtn--danger rr-stop__remove', title: 'Remove stop', attrs: { type: 'button', 'aria-label': 'Remove stop' } }, icon('close', 15));
    const el = h(
      'div',
      { class: 'rr-stop', attrs: { role: 'listitem' }, data: { stopId: id } },
      grip,
      h('span', { class: 'rr-stop__rail' }, node),
      h('div', { class: 'rr-stop__body' }, name, h('div', { class: 'rr-stop__meta' }, flag, meta)),
      h('div', { class: 'rr-stop__actions' }, up, down, remove),
    );
    name.addEventListener('input', () => {
      store.update((draft) => {
        const stop = draft.stops.find((item) => item.id === id);
        if (stop) {
          stop.name = name.value;
        }
      });
    });
    const suggestions = createPlaceSuggestions({
      input: name,
      id: `rr-stop-search-${id}`,
      freeText: true,
      emptyNote: (query) => `No places match "${query}". The stop keeps its location under this name.`,
      errorNote: 'Place search is unreachable right now. The stop keeps its location under this name.',
      onPick: (place) => {
        name.value = place.name;
        replaceStop(store, id, place);
        name.blur();
      },
      onState: (state) => {
        if (state === 'idle') {
          suggestions.panel.remove();
          return;
        }
        if (!suggestions.panel.isConnected) {
          el.append(suggestions.panel);
        }
        suggestions.panel.scrollIntoView({ block: 'nearest' });
      },
    });
    suggestions.panel.classList.add('rr-search__panel--stop');
    name.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        if (!suggestions.pickActive()) {
          name.blur();
        }
        return;
      }
      if (event.key === 'Escape') {
        if (suggestions.state() === 'idle') {
          name.blur();
          return;
        }
        event.stopPropagation();
        suggestions.reset();
      }
    });
    name.addEventListener('blur', () => suggestions.reset());
    up.addEventListener('click', () => {
      const index = store.get().stops.findIndex((stop) => stop.id === id);
      moveStop(store, id, index - 1);
    });
    down.addEventListener('click', () => {
      const index = store.get().stops.findIndex((stop) => stop.id === id);
      moveStop(store, id, index + 2);
    });
    remove.addEventListener('click', () => {
      store.update((draft) => {
        draft.stops = draft.stops.filter((stop) => stop.id !== id);
      });
    });
    grip.addEventListener('dragstart', (event) => {
      draggingId = id;
      el.classList.add('is-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
        event.dataTransfer.setDragImage(el, 16, 20);
      }
    });
    grip.addEventListener('dragend', () => {
      draggingId = null;
      el.classList.remove('is-dragging');
      clearDropMarks();
    });
    return { el, node, name, flag, meta, up, down };
  };

  const createLegRow = (id: string): LegRow => {
    const patchLeg = (patch: (leg: Leg) => void): void => {
      store.update((draft) => {
        const leg = draft.legs.find((item) => item.id === id);
        if (leg) {
          patch(leg);
        }
      });
    };
    const modes = segmented<TransportMode>({
      name: 'legMode',
      label: 'Transport for this leg',
      variant: 'icon',
      options: TRANSPORT_MODES.map((mode) => ({ value: mode, label: MODE_LABELS[mode], content: icon(mode, 17) })),
      onSelect: (mode) =>
        patchLeg((leg) => {
          leg.mode = mode;
          if (mode !== 'car') {
            delete leg.customVehicle;
          }
        }),
    });
    const car = segmented<CarChoice>({
      name: 'legCar',
      label: 'Which car drives this leg',
      variant: 'text',
      options: [
        { value: 'default', label: 'Default car', title: 'Use the built-in car with the default body color' },
        { value: 'custom', label: 'My car', title: 'Use your own 3D model from the Vehicle tab' },
      ],
      onSelect: (choice) =>
        patchLeg((leg) => {
          if (choice === 'custom' && leg.mode === 'car') {
            leg.customVehicle = true;
          } else {
            delete leg.customVehicle;
          }
        }),
    });
    car.el.classList.add('rr-leg__car');
    const add = h(
      'button',
      { class: 'rr-iconbtn rr-leg__add', title: 'Add a stop here', attrs: { type: 'button', 'aria-label': 'Add a stop here', 'aria-expanded': 'false' } },
      icon('plus', 15),
    );
    add.addEventListener('mousedown', (event) => event.preventDefault());
    add.addEventListener('click', () => {
      if (insertLegId === id) {
        closeInsert();
      } else {
        openInsert(id);
      }
    });
    const el = h(
      'div',
      { class: 'rr-leg', attrs: { role: 'listitem' }, data: { legId: id } },
      h('span', { class: 'rr-leg__rail' }),
      h('div', { class: 'rr-leg__body' }, modes.el, car.el),
      add,
    );
    return { el, modes, car, add };
  };

  const syncStop = (row: StopRow, stop: Stop, index: number, count: number): void => {
    setText(row.node, String(index + 1));
    if (row.name.value !== stop.name && document.activeElement !== row.name) {
      row.name.value = stop.name;
    }
    setText(row.flag, flagEmoji(stop.countryCode));
    setText(row.meta, stop.country ?? formatCoordinates(stop.lat, stop.lng));
    row.meta.title = formatCoordinates(stop.lat, stop.lng);
    row.up.disabled = index === 0;
    row.down.disabled = index === count - 1;
    row.el.classList.toggle('is-first', index === 0);
    row.el.classList.toggle('is-last', index === count - 1);
    row.el.dataset.index = String(index);
  };

  const sync = (trip: Trip): void => {
    lastTrip = trip;
    const desired: HTMLElement[] = [];
    const liveStops = new Set<string>();
    const liveLegs = new Set<string>();
    trip.stops.forEach((stop, index) => {
      let row = stopRows.get(stop.id);
      if (!row) {
        row = createStopRow(stop.id);
        stopRows.set(stop.id, row);
      }
      liveStops.add(stop.id);
      syncStop(row, stop, index, trip.stops.length);
      desired.push(row.el);
      const leg = trip.legs[index];
      if (leg && index < trip.stops.length - 1) {
        let legRow = legRows.get(leg.id);
        if (!legRow) {
          legRow = createLegRow(leg.id);
          legRows.set(leg.id, legRow);
        }
        liveLegs.add(leg.id);
        legRow.modes.set(leg.mode);
        legRow.car.set(leg.customVehicle === true ? 'custom' : 'default');
        setHidden(legRow.car.el, leg.mode !== 'car' || !customCarAvailable);
        legRow.el.dataset.mode = leg.mode;
        legRow.el.dataset.index = String(index);
        legRow.el.dataset.customVehicle = String(leg.customVehicle === true);
        desired.push(legRow.el);
      }
    });
    for (const id of Array.from(stopRows.keys())) {
      if (!liveStops.has(id)) {
        stopRows.delete(id);
      }
    }
    if (insertLegId !== null && !liveLegs.has(insertLegId)) {
      closeInsert();
    }
    for (const id of Array.from(legRows.keys())) {
      if (!liveLegs.has(id)) {
        legRows.delete(id);
      }
    }
    reconcileChildren(list, desired);
    setHidden(empty, trip.stops.length > 0);
    setHidden(list, trip.stops.length === 0);
  };

  const setCustomCarAvailable = (available: boolean): void => {
    if (available === customCarAvailable) {
      return;
    }
    customCarAvailable = available;
    if (lastTrip) {
      sync(lastTrip);
    }
  };

  return { el, sync, setCustomCarAvailable };
}

export function addStop(store: TripStore, place: StopPlace, index?: number): void {
  store.update((draft) => {
    const stop: Stop = { id: createId('stop'), name: place.name, lng: place.lng, lat: place.lat };
    if (place.country) {
      stop.country = place.country;
    }
    if (place.countryCode) {
      stop.countryCode = place.countryCode;
    }
    draft.stops.splice(index ?? draft.stops.length, 0, stop);
  });
}

export function replaceStop(store: TripStore, id: string, place: StopPlace): void {
  store.update((draft) => {
    const stop = draft.stops.find((item) => item.id === id);
    if (!stop) {
      return;
    }
    stop.name = place.name;
    stop.lng = place.lng;
    stop.lat = place.lat;
    if (place.country) {
      stop.country = place.country;
    } else {
      delete stop.country;
    }
    if (place.countryCode) {
      stop.countryCode = place.countryCode;
    } else {
      delete stop.countryCode;
    }
  });
}
