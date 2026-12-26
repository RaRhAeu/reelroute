import { t } from '../i18n';
import type { ExportAction, PlaybackApi, PlaybackSnapshot, Trip } from '../types';
import { h, setHidden, setText } from './dom';
import { formatDistance, formatTime } from './format';
import { icon } from './icons';

export interface Transport {
  el: HTMLElement;
  syncTrip(trip: Trip): void;
  syncPlayback(snapshot: PlaybackSnapshot): void;
}

const EXPORT_LABELS: Record<ExportAction, string> = t.transport.actions;

function clampProgress(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

export function createTransport(playback: PlaybackApi, onExportStart: () => void): Transport {
  const scrubber = h('input', {
    class: 'rr-range rr-scrubber',
    attrs: { type: 'range', min: '0', max: '1', step: '0.001', value: '0', 'aria-label': t.transport.timeline },
  });
  const playIcon = icon('play', 20);
  const pauseIcon = icon('pause', 20);
  const playButton = h('button', { class: 'rr-play', title: t.transport.playHint, attrs: { type: 'button', 'aria-label': t.transport.play } }, playIcon, pauseIcon);
  const restartButton = h('button', { class: 'rr-iconbtn rr-iconbtn--lg rr-restart', title: t.transport.restart, attrs: { type: 'button', 'aria-label': t.transport.restart } }, icon('restart', 18));
  const current = h('span', { class: 'rr-time__current', text: '0:00.0' });
  const total = h('span', { class: 'rr-time__duration', text: '0:00.0' });
  const time = h('div', { class: 'rr-time' }, current, h('span', { class: 'rr-time__sep', text: '/' }), total);
  const distanceValue = h('span', { class: 'rr-distance__value', text: formatDistance(0, 'km') });
  const distance = h('div', { class: 'rr-distance', title: t.transport.distanceHint }, h('span', { class: 'rr-distance__label', text: t.transport.distance }), distanceValue);
  const spinner = h('span', { class: 'rr-spinner rr-status__spinner', attrs: { 'aria-hidden': 'true' } });
  const statusText = h('span', { class: 'rr-status__text' });
  const status = h('div', { class: 'rr-status', attrs: { role: 'status', 'aria-live': 'polite' } }, spinner, statusText);

  const recordButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn-record', title: t.transport.recordHint, attrs: { type: 'button' } }, icon('record', 17), h('span', { class: 'rr-btn__label', text: t.transport.record }));
  const exportLabel = h('span', { class: 'rr-btn__label', text: EXPORT_LABELS.render });
  const exportFill = h('span', { class: 'rr-btn-export__fill', attrs: { 'aria-hidden': 'true' } });
  const exportButton = h('button', { class: 'rr-btn rr-btn--accent rr-btn-export', attrs: { type: 'button' } }, exportFill, icon('film', 17), exportLabel);
  const cancelButton = h('button', { class: 'rr-btn rr-btn--ghost rr-btn--danger rr-btn-cancel', attrs: { type: 'button' } }, icon('close', 16), h('span', { class: 'rr-btn__label', text: t.transport.cancel }));

  const el = h(
    'footer',
    { class: 'rr-transport' },
    h('div', { class: 'rr-transport__scrub' }, scrubber),
    h(
      'div',
      { class: 'rr-transport__row' },
      h('div', { class: 'rr-transport__controls' }, restartButton, playButton),
      time,
      distance,
      status,
      h('div', { class: 'rr-transport__actions' }, recordButton, cancelButton, exportButton),
    ),
  );

  let last: PlaybackSnapshot | null = null;
  let units: 'km' | 'mi' = 'km';
  let stopCount = 0;
  let scrubbing = false;
  let resumeAfterScrub = false;
  let localMessage: string | null = null;
  let localMessageTimer = 0;

  const paintScrubber = (value: number, max: number): void => {
    const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
    scrubber.style.setProperty('--rr-fill', `${(ratio * 100).toFixed(3)}%`);
  };

  const render = (snapshot: PlaybackSnapshot): void => {
    const duration = Number.isFinite(snapshot.duration) && snapshot.duration > 0 ? snapshot.duration : 0;
    const busy = !snapshot.ready || snapshot.exporting;
    const max = duration > 0 ? duration : 1;
    if (scrubber.max !== String(max)) {
      scrubber.max = String(max);
    }
    if (!scrubbing) {
      const value = Math.min(max, Math.max(0, snapshot.time));
      scrubber.value = String(value);
      paintScrubber(value, max);
    }
    setText(current, formatTime(Math.min(snapshot.time, duration)));
    setText(total, formatTime(duration));
    setText(distanceValue, formatDistance(snapshot.totalKm, units));
    if (el.classList.contains('is-playing') !== snapshot.playing) {
      el.classList.toggle('is-playing', snapshot.playing);
      playButton.setAttribute('aria-label', snapshot.playing ? t.transport.pause : t.transport.play);
      playButton.title = snapshot.playing ? t.transport.pauseHint : t.transport.playHint;
    }
    playButton.disabled = busy;
    restartButton.disabled = busy;
    scrubber.disabled = busy;
    recordButton.disabled = busy;
    exportButton.disabled = busy;
    el.classList.toggle('is-exporting', snapshot.exporting);
    el.classList.toggle('is-waiting', !snapshot.ready);
    setHidden(cancelButton, !snapshot.exporting);
    if (snapshot.exporting) {
      const progress = clampProgress(snapshot.exportProgress);
      exportFill.style.transform = `scaleX(${progress.toFixed(4)})`;
      setText(exportLabel, t.transport.rendering(Math.round(progress * 100)));
      exportButton.dataset.progress = String(Math.round(progress * 100));
    } else {
      exportFill.style.transform = 'scaleX(0)';
      setText(exportLabel, EXPORT_LABELS[snapshot.exportAction]);
      delete exportButton.dataset.progress;
    }
    setHidden(spinner, !snapshot.routing);
    let message = snapshot.message ?? localMessage;
    if (!message) {
      if (snapshot.routing) {
        message = t.transport.routing;
      } else if (stopCount < 2) {
        message = stopCount === 0 ? t.transport.addTwo : t.transport.addOne;
      } else if (!snapshot.ready) {
        message = t.transport.preparing;
      } else {
        message = '';
      }
    }
    setText(statusText, message);
    status.title = message;
  };

  const refresh = (): void => {
    render(last ?? playback.snapshot());
  };

  const showLocalMessage = (message: string): void => {
    localMessage = message;
    window.clearTimeout(localMessageTimer);
    localMessageTimer = window.setTimeout(() => {
      localMessage = null;
      refresh();
    }, 6000);
    refresh();
  };

  playButton.addEventListener('click', () => playback.toggle());
  restartButton.addEventListener('click', () => playback.restart());
  recordButton.addEventListener('click', () => playback.enterRecordMode());
  cancelButton.addEventListener('click', () => playback.cancelExport());
  exportButton.addEventListener('click', () => {
    if (playback.snapshot().exportAction === 'render') {
      onExportStart();
    }
    playback.exportVideo().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      const reason = error instanceof Error && error.message ? error.message : t.transport.unknownError;
      showLocalMessage(t.player.exportFailed(reason));
    });
  });

  const endScrub = (): void => {
    if (!scrubbing) {
      return;
    }
    scrubbing = false;
    if (resumeAfterScrub) {
      resumeAfterScrub = false;
      playback.play();
    }
  };
  scrubber.addEventListener('pointerdown', () => {
    if (scrubber.disabled) {
      return;
    }
    scrubbing = true;
    resumeAfterScrub = playback.snapshot().playing;
    if (resumeAfterScrub) {
      playback.pause();
    }
  });
  scrubber.addEventListener('input', () => {
    const value = Number(scrubber.value);
    paintScrubber(value, Number(scrubber.max));
    playback.seek(value);
  });
  scrubber.addEventListener('change', endScrub);
  window.addEventListener('pointerup', endScrub);
  window.addEventListener('pointercancel', endScrub);

  return {
    el,
    syncTrip(trip) {
      units = trip.settings.units;
      stopCount = trip.stops.length;
      refresh();
    },
    syncPlayback(snapshot) {
      last = snapshot;
      render(snapshot);
    },
  };
}
