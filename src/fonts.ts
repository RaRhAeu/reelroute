import '@fontsource-variable/outfit';
import cyrillicFontUrl from '@fontsource-variable/montserrat/files/montserrat-cyrillic-wght-normal.woff2?url';
import flagFontUrl from 'country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url';
import { language } from './i18n';

const CYRILLIC_FAMILY = 'Montserrat Cyrillic';
const CYRILLIC_RANGE = 'U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116';
const FLAG_FAMILY = 'Twemoji Country Flags';
const FLAG_RANGE = 'U+1F1E6-1F1FF';

export const FONT_FAMILY = `"${FLAG_FAMILY}", "Outfit Variable", "${CYRILLIC_FAMILY}", system-ui, -apple-system, "Segoe UI", sans-serif`;

const flagFont = new FontFace(FLAG_FAMILY, `url("${flagFontUrl}") format("woff2")`, { unicodeRange: FLAG_RANGE });
document.fonts.add(flagFont);
const cyrillicFont = new FontFace(CYRILLIC_FAMILY, `url("${cyrillicFontUrl}") format("woff2")`, { weight: '100 900', unicodeRange: CYRILLIC_RANGE });
document.fonts.add(cyrillicFont);

export async function loadFonts(): Promise<void> {
  await Promise.all([
    flagFont.load(),
    language === 'ru' ? cyrillicFont.load() : null,
    ...[400, 500, 600, 700].map((weight) => document.fonts.load(`${weight} 16px "Outfit Variable"`)),
  ]);
}
