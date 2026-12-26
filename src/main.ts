import { Player } from './app/player';
import { createDemoTrip, createTripStore, STORAGE_KEY, takeLinkedTrip } from './data';
import { loadFonts } from './fonts';
import { language } from './i18n';
import { setupTelegram } from './telegram';
import { mountApp } from './ui';

declare global {
  interface Window {
    __reelroute?: { store: ReturnType<typeof createTripStore>; player: Player };
  }
}

function isFirstVisit(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

async function start(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;
  document.documentElement.lang = language;
  await loadFonts();
  const firstVisit = isFirstVisit();
  const store = createTripStore();
  const linkedTrip = takeLinkedTrip();
  if (linkedTrip) {
    store.set(linkedTrip);
  } else if (firstVisit || new URLSearchParams(window.location.search).has('demo')) {
    store.set(createDemoTrip());
  }
  const player = new Player(store);
  const shell = mountApp(root, store, player);
  setupTelegram();
  window.__reelroute = { store, player };
  await player.attach(shell);
}

void start();
