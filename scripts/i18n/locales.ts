import { LOCALES } from '../../shared/i18n/locales.ts';

/**
 * The locales of the translation batch: the site's own list (`shared/i18n/locales.ts`) plus the language's English
 * name, which only the machine-draft prompt needs.
 */
export interface BatchLocale {
  /** Directory and file name under `shared/content-i18n/`. */
  code: string;
  /** The XLIFF `target-language`, the same value as the page's hreflang. */
  xliffLanguage: string;
  /** The language's name in English, used in the machine-draft prompt. */
  name: string;
}

const ENGLISH_NAMES: Record<string, string> = {
  zh: 'Simplified Chinese',
  es: 'Spanish',
  id: 'Indonesian',
  pt: 'Portuguese (one neutral text for Brazil and Portugal)',
  fr: 'French',
  ja: 'Japanese',
  ru: 'Russian',
  de: 'German',
};

export const BATCH_LOCALES: readonly BatchLocale[] = LOCALES.map((locale) => ({
  code: locale.code,
  xliffLanguage: locale.hreflang,
  name: ENGLISH_NAMES[locale.code]!,
}));

export function findLocale(code: string): BatchLocale {
  const locale = BATCH_LOCALES.find((entry) => entry.code === code);
  if (!locale) {
    throw new Error(`Unknown locale "${code}". Known locales: ${BATCH_LOCALES.map((entry) => entry.code).join(', ')}`);
  }
  return locale;
}
