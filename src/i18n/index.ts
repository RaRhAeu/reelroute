import { en } from './en';
import type { Messages } from './en';
import { language } from './language';
import type { LanguageId } from './language';
import { pl } from './pl';
import { ru } from './ru';

const CATALOGUES: Record<LanguageId, Messages> = { en, pl, ru };

export const t: Messages = CATALOGUES[language];

export { countryName, formatNumber } from './format';
export { language, LANGUAGE_PARAM, LANGUAGES, setLanguage } from './language';
export type { LanguageId } from './language';
