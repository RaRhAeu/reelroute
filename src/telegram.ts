interface TelegramWebApp {
  platform: string;
  isVersionAtLeast(version: string): boolean;
  ready(): void;
  expand(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  setBottomBarColor(color: string): void;
  disableVerticalSwipes(): void;
  openLink(url: string): void;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export function telegramWebApp(): TelegramWebApp | null {
  const webApp = window.Telegram?.WebApp;
  return webApp && webApp.platform !== 'unknown' ? webApp : null;
}

export function setupTelegram(): void {
  const webApp = telegramWebApp();
  if (!webApp) {
    return;
  }
  webApp.ready();
  webApp.expand();
  if (webApp.isVersionAtLeast('7.7')) {
    webApp.disableVerticalSwipes();
  }
  const color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;
  if (!color) {
    return;
  }
  if (webApp.isVersionAtLeast('6.9')) {
    webApp.setHeaderColor(color);
    webApp.setBackgroundColor(color);
  }
  if (webApp.isVersionAtLeast('7.10')) {
    webApp.setBottomBarColor(color);
  }
}
