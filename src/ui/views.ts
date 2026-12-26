import { t } from '../i18n';
import type { PlaybackSnapshot } from '../types';
import { h, setHidden } from './dom';
import { icon } from './icons';
import type { IconName } from './icons';

export type ViewId = 'trip' | 'preview';

const VIEWS: Array<{ id: ViewId; label: string; icon: IconName }> = [
  { id: 'trip', label: t.views.trip, icon: 'pin' },
  { id: 'preview', label: t.views.preview, icon: 'play' },
];

export interface ViewSwitch {
  el: HTMLElement;
  select(id: ViewId): void;
  syncPlayback(snapshot: PlaybackSnapshot): void;
}

export function createViewSwitch(onSelect: (id: ViewId) => void): ViewSwitch {
  const buttons = new Map<ViewId, HTMLButtonElement>();
  const busy = h('span', { class: 'rr-spinner rr-view__busy', attrs: { 'aria-hidden': 'true' } });
  const el = h('nav', { class: 'rr-views', attrs: { role: 'tablist', 'aria-label': t.views.label } });

  const select = (id: ViewId): void => {
    for (const view of VIEWS) {
      const active = view.id === id;
      buttons.get(view.id)?.classList.toggle('is-active', active);
      buttons.get(view.id)?.setAttribute('aria-selected', String(active));
    }
    onSelect(id);
  };

  for (const view of VIEWS) {
    const button = h(
      'button',
      { class: 'rr-view', attrs: { type: 'button', role: 'tab', 'aria-selected': 'false' }, data: { view: view.id } },
      h('span', { class: 'rr-view__icon' }, icon(view.icon, 20), view.id === 'preview' ? busy : null),
      h('span', { class: 'rr-view__label', text: view.label }),
    );
    button.addEventListener('click', () => select(view.id));
    buttons.set(view.id, button);
    el.append(button);
  }
  setHidden(busy, true);

  return {
    el,
    select,
    syncPlayback(snapshot) {
      setHidden(busy, !snapshot.routing);
    },
  };
}
