import { language } from './language';
import type { LanguageId } from './language';

const LOCALES: Record<LanguageId, string> = { en: 'en-US', pl: 'pl-PL', ru: 'ru-RU' };

export interface PluralForms {
  one: string;
  few?: string;
  many?: string;
  other: string;
}

const numberFormats = new Map<string, Intl.NumberFormat>();
const pluralRules = new Intl.PluralRules(LOCALES[language]);
const regionNames = new Intl.DisplayNames([LOCALES[language]], { type: 'region', fallback: 'none' });

export function formatNumber(value: number, decimals = 0, minDecimals = decimals): string {
  const key = `${minDecimals}:${decimals}`;
  let format = numberFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[language], {
      minimumFractionDigits: minDecimals,
      maximumFractionDigits: decimals,
      useGrouping: 'always',
    });
    numberFormats.set(key, format);
  }
  return format.format(value + 0);
}

export function plural(count: number, forms: PluralForms): string {
  const category = pluralRules.select(count);
  if (category === 'one') return forms.one;
  if (category === 'few') return forms.few ?? forms.other;
  if (category === 'many') return forms.many ?? forms.other;
  return forms.other;
}

export function countryName(code: string | undefined, fallback: string | undefined): string | undefined {
  if (!code || !/^[A-Za-z]{2}$/.test(code)) return fallback;
  return regionNames.of(code.toUpperCase()) ?? fallback;
}
