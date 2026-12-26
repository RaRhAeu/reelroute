import { createDemoTrip } from '../data';
import { ASPECTS, STAGE_PIXEL_RATIO } from '../types';
import type { AspectId, PlaybackSnapshot, Trip, TripStore } from '../types';
import { h, setHidden, setText } from './dom';
import { icon } from './icons';

const PREVIEW_PADDING = 26;
const COMPACT_PREVIEW_PADDING = 10;
const COMPACT_PREVIEW_SIZE = 480;
const HINT_MS = 3200;
const IDLE_MS = 2200;

export interface Preview {
  el: HTMLElement;
  stage: HTMLElement;
  stageFrame: HTMLElement;
  syncTrip(trip: Trip): void;
  syncPlayback(snapshot: PlaybackSnapshot): void;
  fit(): void;
}

export function createPreview(store: TripStore, onExitRecord: () => void): Preview {
  const stage = h('div', { class: 'rr-stage' });
  const stageFrame = h('div', { class: 'rr-stage-frame' }, stage);
  const emptyTitle = h('h2', { class: 'rr-empty__title' });
  const emptyText = h('p', { class: 'rr-empty__text' });
  const emptyDemo = h('button', { class: 'rr-btn rr-btn--accent rr-empty__demo', attrs: { type: 'button' } }, icon('spark', 16), h('span', { class: 'rr-btn__label', text: 'Load demo trip' }));
  const empty = h('div', { class: 'rr-empty' }, h('span', { class: 'rr-empty__icon' }, icon('pin', 26)), emptyTitle, emptyText, emptyDemo);
  const viewport = h('div', { class: 'rr-preview__viewport' }, stageFrame, empty);
  const formatChip = h('span', { class: 'rr-chip rr-chip--format' });
  const sizeChip = h('span', { class: 'rr-chip rr-chip--size' });
  const fpsChip = h('span', { class: 'rr-chip rr-chip--fps' });
  const scaleChip = h('span', { class: 'rr-chip rr-chip--scale' });
  const bar = h('div', { class: 'rr-preview__bar' }, h('span', { class: 'rr-preview__heading', text: 'Preview' }), formatChip, sizeChip, fpsChip, h('span', { class: 'rr-preview__spacer' }), scaleChip);
  const hint = h(
    'div',
    { class: 'rr-record-hint' },
    h('span', { class: 'rr-record-hint__keys', text: 'Space  play / pause   ·   F  fullscreen   ·   Esc  exit' }),
    h('span', { class: 'rr-record-hint__touch', text: 'Tap the video to show the exit button' }),
  );
  const exitRecord = h('button', { class: 'rr-record-exit', attrs: { type: 'button', 'aria-label': 'Exit record mode' } }, icon('close', 20));
  const el = h('main', { class: 'rr-preview' }, bar, viewport, hint, exitRecord);

  let aspect: AspectId = '9:16';
  let recordMode = false;
  let hintTimer = 0;
  let idleTimer = 0;

  const fit = (): void => {
    const size = ASPECTS[aspect];
    const width = size.width / STAGE_PIXEL_RATIO;
    const height = size.height / STAGE_PIXEL_RATIO;
    const compact = Math.min(viewport.clientWidth, viewport.clientHeight) < COMPACT_PREVIEW_SIZE;
    const padding = recordMode ? 0 : compact ? COMPACT_PREVIEW_PADDING : PREVIEW_PADDING;
    const availableWidth = Math.max(40, viewport.clientWidth - padding * 2);
    const availableHeight = Math.max(40, viewport.clientHeight - padding * 2);
    const scale = Math.min(availableWidth / width, availableHeight / height);
    stageFrame.style.width = `${width}px`;
    stageFrame.style.height = `${height}px`;
    stageFrame.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(5)})`;
    stageFrame.style.setProperty('--rr-stage-scale', scale.toFixed(5));
    stageFrame.dataset.scale = scale.toFixed(5);
    stageFrame.dataset.aspect = aspect;
    setText(scaleChip, `${Math.round(scale * 100)}%`);
  };

  const markActive = (): void => {
    el.classList.remove('is-idle');
    window.clearTimeout(idleTimer);
    if (recordMode) {
      idleTimer = window.setTimeout(() => el.classList.add('is-idle'), IDLE_MS);
    }
  };

  el.addEventListener('mousemove', markActive);
  el.addEventListener('pointerdown', markActive);
  exitRecord.addEventListener('click', onExitRecord);
  emptyDemo.addEventListener('click', () => store.set(createDemoTrip()));
  window.addEventListener('resize', fit);
  new ResizeObserver(fit).observe(viewport);

  return {
    el,
    stage,
    stageFrame,
    fit,
    syncTrip(trip) {
      const size = ASPECTS[trip.settings.aspect];
      setText(formatChip, trip.settings.aspect);
      setText(sizeChip, `${size.width} × ${size.height}`);
      setText(fpsChip, `${trip.settings.fps} fps`);
      const count = trip.stops.length;
      setHidden(empty, count >= 2);
      setText(emptyTitle, count === 0 ? 'Your route starts here' : 'One more stop to go');
      setText(
        emptyText,
        count === 0
          ? 'Add at least two places in the Route tab and the camera will fly the whole trip for you.'
          : `${trip.stops[0].name || 'Your first stop'} is on the map. Add a second place to draw the first leg.`,
      );
      setHidden(emptyDemo, count !== 0);
      if (trip.settings.aspect !== aspect) {
        aspect = trip.settings.aspect;
        fit();
      }
    },
    syncPlayback(snapshot) {
      if (snapshot.recordMode === recordMode) {
        return;
      }
      recordMode = snapshot.recordMode;
      window.clearTimeout(hintTimer);
      hint.classList.toggle('is-visible', recordMode);
      if (recordMode) {
        hintTimer = window.setTimeout(() => hint.classList.remove('is-visible'), HINT_MS);
      }
      markActive();
      fit();
      requestAnimationFrame(fit);
    },
  };
}
