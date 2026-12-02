/**
 * The locales of the translation batch. This is a stand-in for the sibling plumbing PR's `locales` list; replace
 * this constant with an import from it once that list is merged.
 */
export interface BatchLocale {
  /** Directory and file name under `shared/content-i18n/`. */
  code: string;
  /** The XLIFF `target-language`, the same value as the page's hreflang. */
  xliffLanguage: string;
  /** The language's name in English, used in the machine-draft prompt. */
  name: string;
}

export const BATCH_LOCALES: readonly BatchLocale[] = [
  { code: 'zh', xliffLanguage: 'zh-Hans', name: 'Simplified Chinese' },
  { code: 'es', xliffLanguage: 'es', name: 'Spanish' },
  { code: 'id', xliffLanguage: 'id', name: 'Indonesian' },
  { code: 'pt', xliffLanguage: 'pt', name: 'Portuguese (one neutral text for Brazil and Portugal)' },
  { code: 'fr', xliffLanguage: 'fr', name: 'French' },
  { code: 'ja', xliffLanguage: 'ja', name: 'Japanese' },
  { code: 'ru', xliffLanguage: 'ru', name: 'Russian' },
  { code: 'de', xliffLanguage: 'de', name: 'German' },
];

export function findLocale(code: string): BatchLocale {
  const locale = BATCH_LOCALES.find((entry) => entry.code === code);
  if (!locale) {
    throw new Error(`Unknown locale "${code}". Known locales: ${BATCH_LOCALES.map((entry) => entry.code).join(', ')}`);
  }
  return locale;
}
