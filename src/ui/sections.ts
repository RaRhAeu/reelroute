import { createId } from '../data';
import { t } from '../i18n';
import { MAX_SUMMARY_SECTIONS, SUMMARY_SECTION_COUNT_LENGTH, SUMMARY_SECTION_LABEL_LENGTH } from '../types';
import type { SummarySection, Trip, TripStore } from '../types';
import { h, reconcileChildren } from './dom';
import { icon } from './icons';

export interface SummarySections {
  el: HTMLElement;
  sync(trip: Trip): void;
}

interface SectionRow {
  el: HTMLElement;
  sync(section: SummarySection): void;
}

interface SectionFieldConfig {
  name: string;
  className: string;
  label: string;
  placeholder: string;
  maxLength: number;
  onInput(value: string): void;
}

function sectionField(config: SectionFieldConfig): HTMLInputElement {
  const input = h('input', {
    class: `rr-input ${config.className}`,
    attrs: {
      type: 'text',
      placeholder: config.placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      maxlength: String(config.maxLength),
      'aria-label': config.label,
    },
    data: { setting: config.name },
  });
  input.addEventListener('input', () => config.onInput(input.value));
  return input;
}

function fill(input: HTMLInputElement, value: string): void {
  if (input.value !== value && document.activeElement !== input) {
    input.value = value;
  }
}

function createRow(store: TripStore, id: string): SectionRow {
  const edit = (mutate: (section: SummarySection) => void): void => {
    store.update((draft) => {
      const section = draft.settings.summarySections.find((candidate) => candidate.id === id);
      if (section) {
        mutate(section);
      }
    });
  };
  const label = sectionField({
    name: 'sectionLabel',
    className: 'rr-section__label',
    label: t.look.sectionLabel,
    placeholder: t.look.sectionLabelPlaceholder,
    maxLength: SUMMARY_SECTION_LABEL_LENGTH,
    onInput: (value) => edit((section) => { section.label = value; }),
  });
  const count = sectionField({
    name: 'sectionCount',
    className: 'rr-section__count',
    label: t.look.sectionCount,
    placeholder: t.look.sectionCountPlaceholder,
    maxLength: SUMMARY_SECTION_COUNT_LENGTH,
    onInput: (value) => edit((section) => { section.count = value; }),
  });
  const remove = h('button', { class: 'rr-iconbtn rr-iconbtn--danger rr-section__remove', title: t.look.removeSection, attrs: { type: 'button', 'aria-label': t.look.removeSection } }, icon('close', 15));
  remove.addEventListener('click', () => {
    store.update((draft) => {
      draft.settings.summarySections = draft.settings.summarySections.filter((candidate) => candidate.id !== id);
    });
  });
  const el = h('div', { class: 'rr-section', data: { section: id } }, label, count, remove);
  return {
    el,
    sync(section) {
      fill(label, section.label);
      fill(count, section.count);
    },
  };
}

export function createSummarySections(store: TripStore): SummarySections {
  const rows = new Map<string, SectionRow>();
  const list = h('div', { class: 'rr-sections__list' });
  const add = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-add-section', attrs: { type: 'button' } }, icon('plus', 16), h('span', { class: 'rr-btn__label', text: t.look.addSection }));
  add.addEventListener('click', () => {
    const id = createId('section');
    store.update((draft) => {
      draft.settings.summarySections.push({ id, label: '', count: '' });
    });
    rows.get(id)?.el.querySelector('input')?.focus();
  });
  const el = h('div', { class: 'rr-sections' }, list, add);
  return {
    el,
    sync(trip) {
      const sections = trip.settings.summarySections;
      const live = new Set(sections.map((section) => section.id));
      for (const id of [...rows.keys()]) {
        if (!live.has(id)) {
          rows.delete(id);
        }
      }
      const desired = sections.map((section) => {
        const row = rows.get(section.id) ?? createRow(store, section.id);
        rows.set(section.id, row);
        row.sync(section);
        return row.el;
      });
      reconcileChildren(list, desired);
      add.disabled = sections.length >= MAX_SUMMARY_SECTIONS;
    },
  };
}
