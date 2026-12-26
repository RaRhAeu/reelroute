import '@fontsource-variable/outfit';
import flagFontUrl from 'country-flag-emoji-polyfill/dist/TwemojiCountryFlags.woff2?url';

const FLAG_FAMILY = 'Twemoji Country Flags';
const FLAG_RANGE = 'U+1F1E6-1F1FF';

export const FONT_FAMILY = `"${FLAG_FAMILY}", "Outfit Variable", system-ui, -apple-system, "Segoe UI", sans-serif`;

const flagFont = new FontFace(FLAG_FAMILY, `url("${flagFontUrl}") format("woff2")`, { unicodeRange: FLAG_RANGE });
document.fonts.add(flagFont);

export async function loadFonts(): Promise<void> {
  await Promise.all([
    flagFont.load(),
    ...[400, 500, 600, 700].map((weight) => document.fonts.load(`${weight} 16px "Outfit Variable"`)),
  ]);
}
