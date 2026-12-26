import { language, LANGUAGES, setLanguage, t } from '../i18n';
import type { LanguageId } from '../i18n';
import type { PlaybackSnapshot } from '../types';
import { h } from './dom';
import { icon } from './icons';

export interface LanguageSelect {
  el: HTMLElement;
  syncPlayback(snapshot: PlaybackSnapshot): void;
}

export function createLanguageSelect(): LanguageSelect {
  const select = h(
    'select',
    { class: 'rr-lang__select', attrs: { 'aria-label': t.language.label } },
    ...LANGUAGES.map(({ id, name }) => h('option', { text: name, attrs: { value: id, lang: id } })),
  );
  select.value = language;
  const code = h('span', { class: 'rr-lang__code', text: language.toUpperCase(), attrs: { 'aria-hidden': 'true' } });
  const el = h('div', { class: 'rr-lang', title: t.language.label }, code, icon('down', 12), select);
  select.addEventListener('change', () => {
    if (!setLanguage(select.value as LanguageId)) {
      select.value = language;
    }
  });
  return {
    el,
    syncPlayback(snapshot) {
      const busy = snapshot.exporting || snapshot.exportAction === 'save';
      if (select.disabled !== busy) {
        select.disabled = busy;
        el.title = busy ? t.language.busy : t.language.label;
      }
    },
  };
}
