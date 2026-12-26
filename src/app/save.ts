import { tripLink } from '../data';
import { telegramWebApp } from '../telegram';
import type { Trip } from '../types';

export type SaveRoute = 'download' | 'share' | 'browser';

export function detectSaveRoute(): SaveRoute {
  const platform = telegramWebApp()?.platform;
  if (platform !== 'ios' && platform !== 'android') {
    return 'download';
  }
  const probe = new File([], 'video.mp4', { type: 'video/mp4' });
  return navigator.canShare?.({ files: [probe] }) ? 'share' : 'browser';
}

export function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = file.name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function openInBrowser(trip: Trip): void {
  telegramWebApp()?.openLink(tripLink(trip));
}
