import { FONT_FAMILY, loadFonts } from '../fonts';
import type { PlaybackApi, PlaybackSnapshot, Trip, TripStore } from '../types';
import { createAttribution } from './attribution';
import { h, isTextEntry } from './dom';
import { createPreview } from './preview';
import { createSidebar } from './sidebar';
import { createSupportPrompt } from './support';
import { createTransport } from './transport';
import { createViewSwitch } from './views';
import './styles.css';

export interface AppShell {
  stage: HTMLElement;
  stageFrame: HTMLElement;
}

export function mountApp(root: HTMLElement, store: TripStore, playback: PlaybackApi): AppShell {
  void loadFonts().catch(() => undefined);
  const sidebar = createSidebar(store, playback);
  const preview = createPreview(store, () => playback.exitRecordMode());
  const supportPrompt = createSupportPrompt();
  const transport = createTransport(playback, supportPrompt.open);
  const views = createViewSwitch((view) => {
    app.dataset.view = view;
  });
  const app = h('div', { class: 'rr-app' }, sidebar.el, preview.el, transport.el, createAttribution(), views.el, supportPrompt.el);
  app.style.setProperty('--rr-font', FONT_FAMILY);
  views.select(store.get().stops.length >= 2 ? 'preview' : 'trip');
  root.replaceChildren(app);

  const syncTrip = (trip: Trip): void => {
    app.style.setProperty('--rr-route', trip.settings.lineColor);
    app.dataset.aspect = trip.settings.aspect;
    app.dataset.stops = String(trip.stops.length);
    sidebar.syncTrip(trip);
    preview.syncTrip(trip);
    transport.syncTrip(trip);
  };

  let recordMode = false;
  const syncPlayback = (snapshot: PlaybackSnapshot): void => {
    if (snapshot.recordMode !== recordMode) {
      recordMode = snapshot.recordMode;
      app.classList.toggle('rr-app--record', recordMode);
      document.documentElement.classList.toggle('rr-record', recordMode);
      if (recordMode && document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
    }
    sidebar.syncPlayback(snapshot);
    preview.syncPlayback(snapshot);
    transport.syncPlayback(snapshot);
    views.syncPlayback(snapshot);
  };

  store.subscribe(syncTrip);
  playback.subscribe(syncPlayback);
  syncTrip(store.get());
  syncPlayback(playback.snapshot());
  preview.fit();

  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || supportPrompt.el.open) {
      return;
    }
    const snapshot = playback.snapshot();
    if (event.key === 'Escape') {
      if (snapshot.recordMode) {
        event.preventDefault();
        playback.exitRecordMode();
      }
      return;
    }
    if (isTextEntry(event.target)) {
      return;
    }
    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault();
      if (event.repeat) {
        return;
      }
      if (event.target instanceof HTMLElement && event.target !== document.body) {
        event.target.blur();
      }
      if (snapshot.ready && !snapshot.exporting) {
        playback.toggle();
      }
      return;
    }
    if ((event.key === 'f' || event.key === 'F') && snapshot.recordMode) {
      event.preventDefault();
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => undefined);
      } else {
        void document.documentElement.requestFullscreen().catch(() => undefined);
      }
    }
  });

  return { stage: preview.stage, stageFrame: preview.stageFrame };
}
