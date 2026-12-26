import { searchPlaces } from '../data';
import type { PlaceResult } from '../types';
import { h, setHidden } from './dom';
import { flagEmoji } from './format';
import { icon } from './icons';

const DEBOUNCE_MS = 260;
const MIN_QUERY = 2;

export type SearchState = 'idle' | 'loading' | 'results' | 'empty' | 'error';

export interface PlaceSuggestionsConfig {
  input: HTMLInputElement;
  id: string;
  freeText: boolean;
  emptyNote: (query: string) => string;
  errorNote: string;
  onPick: (place: PlaceResult) => void;
  onState: (state: SearchState) => void;
}

export interface PlaceSuggestions {
  panel: HTMLElement;
  state(): SearchState;
  reset(): void;
  setOpen(open: boolean): void;
  pickActive(): boolean;
  pickFirstWhenReady(): void;
}

export interface PlaceSearchConfig {
  id: string;
  placeholder: string;
  label: string;
  onPick: (place: PlaceResult) => void;
  onDismiss?: () => void;
}

export interface PlaceSearch {
  el: HTMLElement;
  input: HTMLInputElement;
  clear(): void;
}

export function createPlaceSuggestions(config: PlaceSuggestionsConfig): PlaceSuggestions {
  const { input, id } = config;
  const list = h('div', { class: 'rr-search__list', attrs: { role: 'listbox', id: `${id}-list` } });
  const note = h('div', { class: 'rr-search__note', attrs: { role: 'status' } });
  const panel = h('div', { class: 'rr-search__panel', data: { state: 'idle' } }, list, note);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', `${id}-list`);
  input.setAttribute('aria-autocomplete', 'list');
  setHidden(panel, true);
  setHidden(list, true);
  setHidden(note, true);

  let controller: AbortController | null = null;
  let timer = 0;
  let results: PlaceResult[] = [];
  let active = -1;
  let state: SearchState = 'idle';
  let pickWhenReady = false;

  const setOpen = (open: boolean): void => {
    setHidden(panel, !open);
    input.setAttribute('aria-expanded', String(open));
  };

  const setActive = (index: number): void => {
    active = index;
    Array.from(list.children).forEach((child, position) => {
      const selected = position === index;
      child.classList.toggle('is-active', selected);
      child.setAttribute('aria-selected', String(selected));
      if (selected) {
        child.scrollIntoView({ block: 'nearest' });
      }
    });
    if (index >= 0) {
      input.setAttribute('aria-activedescendant', `${id}-option-${index}`);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const setState = (next: SearchState, message = ''): void => {
    state = next;
    panel.dataset.state = next;
    setOpen(next !== 'idle');
    note.textContent = message;
    setHidden(note, message.length === 0);
    setHidden(list, next !== 'results');
    config.onState(next);
  };

  const cancel = (): void => {
    window.clearTimeout(timer);
    controller?.abort();
    controller = null;
    pickWhenReady = false;
  };

  const clearResults = (): void => {
    results = [];
    list.replaceChildren();
    setActive(-1);
  };

  const reset = (): void => {
    cancel();
    clearResults();
    setState('idle');
  };

  const pick = (index: number): boolean => {
    const place = results[index];
    if (!place) {
      return false;
    }
    config.onPick(place);
    reset();
    return true;
  };

  const renderResults = (): void => {
    list.replaceChildren(
      ...results.map((place, index) => {
        const flag = flagEmoji(place.countryCode);
        const option = h(
          'div',
          { class: 'rr-search__option', attrs: { role: 'option', id: `${id}-option-${index}`, 'aria-selected': 'false' }, data: { index: String(index) } },
          h('span', { class: 'rr-search__flag', text: flag }, flag ? null : icon('pin', 15)),
          h(
            'span',
            { class: 'rr-search__text' },
            h('span', { class: 'rr-search__name', text: place.name }),
            h('span', { class: 'rr-search__desc', text: place.description }),
          ),
        );
        option.addEventListener('mousedown', (event) => event.preventDefault());
        option.addEventListener('click', () => pick(index));
        option.addEventListener('mousemove', () => {
          if (!config.freeText && active !== index) {
            setActive(index);
          }
        });
        return option;
      }),
    );
  };

  const run = async (query: string): Promise<void> => {
    const current = new AbortController();
    controller = current;
    try {
      const found = await searchPlaces(query, current.signal);
      if (controller !== current) {
        return;
      }
      controller = null;
      results = found;
      if (found.length === 0) {
        list.replaceChildren();
        setActive(-1);
        setState('empty', config.emptyNote(query));
        pickWhenReady = false;
        return;
      }
      renderResults();
      setState('results');
      setActive(config.freeText ? -1 : 0);
      if (pickWhenReady) {
        pickWhenReady = false;
        pick(0);
      }
    } catch {
      if (controller !== current) {
        return;
      }
      controller = null;
      clearResults();
      pickWhenReady = false;
      setState('error', config.errorNote);
    }
  };

  input.addEventListener('input', () => {
    cancel();
    clearResults();
    const query = input.value.trim();
    if (query.length < MIN_QUERY) {
      setState('idle');
      return;
    }
    setState('loading', 'Searching places…');
    timer = window.setTimeout(() => {
      void run(query);
    }, DEBOUNCE_MS);
  });

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return;
    }
    if (state !== 'results' || results.length === 0) {
      return;
    }
    event.preventDefault();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    if (active < 0) {
      setActive(step > 0 ? 0 : results.length - 1);
      return;
    }
    setActive((active + step + results.length) % results.length);
  });

  return {
    panel,
    state: () => state,
    reset,
    setOpen,
    pickActive: () => state === 'results' && active >= 0 && pick(active),
    pickFirstWhenReady: () => {
      if (state === 'loading') {
        pickWhenReady = true;
      }
    },
  };
}

export function createPlaceSearch(config: PlaceSearchConfig): PlaceSearch {
  const input = h('input', {
    class: 'rr-search__input',
    attrs: {
      type: 'text',
      placeholder: config.placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      'aria-label': config.label,
    },
  });
  const spinner = h('span', { class: 'rr-spinner rr-search__spinner', attrs: { 'aria-hidden': 'true' } });
  const clearButton = h('button', { class: 'rr-iconbtn rr-search__clear', title: 'Clear search', attrs: { type: 'button', 'aria-label': 'Clear search' } }, icon('close', 14));
  const el = h(
    'div',
    { class: 'rr-search', data: { state: 'idle' } },
    h('div', { class: 'rr-search__box' }, h('span', { class: 'rr-search__icon' }, icon('search', 16)), input, spinner, clearButton),
  );

  const clear = (): void => {
    input.value = '';
    suggestions.reset();
  };

  const paint = (state: SearchState): void => {
    el.dataset.state = state;
    setHidden(spinner, state !== 'loading');
    setHidden(clearButton, input.value.length === 0 || state === 'loading');
  };

  const suggestions = createPlaceSuggestions({
    input,
    id: config.id,
    freeText: false,
    emptyNote: (query) => `No places match "${query}". Try a different spelling or paste coordinates.`,
    errorNote: 'Place search is unreachable right now. Check your connection and type again.',
    onPick: (place) => {
      input.value = '';
      config.onPick(place);
      input.focus();
    },
    onState: paint,
  });
  el.append(suggestions.panel);

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!suggestions.pickActive()) {
        suggestions.pickFirstWhenReady();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (suggestions.state() === 'idle') {
        input.blur();
        config.onDismiss?.();
        return;
      }
      clear();
    }
  });

  input.addEventListener('blur', () => {
    window.setTimeout(() => {
      if (!el.contains(document.activeElement) && suggestions.state() !== 'loading') {
        suggestions.setOpen(false);
      }
    }, 120);
  });

  input.addEventListener('focus', () => {
    if (suggestions.state() !== 'idle') {
      suggestions.setOpen(true);
    }
  });

  clearButton.addEventListener('mousedown', (event) => event.preventDefault());
  clearButton.addEventListener('click', () => {
    clear();
    input.focus();
  });

  paint('idle');
  return { el, input, clear };
}
