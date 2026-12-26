export type LanguageId = 'en' | 'pl' | 'ru';

export const LANGUAGES: Array<{ id: LanguageId; name: string }> = [
  { id: 'en', name: 'English' },
  { id: 'pl', name: 'Polski' },
  { id: 'ru', name: 'Русский' },
];
export const LANGUAGE_PARAM = 'lang';

const LANGUAGE_KEY = 'reelroute.language.v1';
const DEFAULT_LANGUAGE: LanguageId = 'en';

function toLanguage(value: string | null): LanguageId | null {
  return LANGUAGES.find((entry) => entry.id === value)?.id ?? null;
}

function readStoredLanguage(): LanguageId | null {
  try {
    return toLanguage(window.localStorage.getItem(LANGUAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredLanguage(id: LanguageId): boolean {
  try {
    window.localStorage.setItem(LANGUAGE_KEY, id);
    return true;
  } catch {
    return false;
  }
}

function resolveLanguage(): LanguageId {
  const linked = toLanguage(new URLSearchParams(window.location.hash.slice(1)).get(LANGUAGE_PARAM));
  if (linked) {
    writeStoredLanguage(linked);
    return linked;
  }
  return readStoredLanguage() ?? DEFAULT_LANGUAGE;
}

export const language: LanguageId = resolveLanguage();

export function setLanguage(id: LanguageId): boolean {
  if (!writeStoredLanguage(id)) {
    return false;
  }
  const url = new URL(window.location.href);
  url.searchParams.delete('demo');
  const hash = new URLSearchParams(url.hash.slice(1));
  if (hash.has(LANGUAGE_PARAM)) {
    hash.delete(LANGUAGE_PARAM);
    url.hash = hash.toString();
  }
  window.history.replaceState(null, '', url);
  window.location.reload();
  return true;
}
