/**
 * The single list of translated locales. The router, the static site generator, the sitemap and hreflang
 * builders, the translation check and (later) the language switcher all read this list, so adding a language
 * means adding one entry here, a content directory under shared/content-i18n/<code>/ and its strings, with no new
 * route, nginx rule or code path. Nothing else names a locale.
 *
 * A `draft` locale builds its pages as noindex, with no sitemap entry and no hreflang alternate, so a language
 * can be prepared in production without being exposed. `live` locales are indexable once a page is reviewed.
 */

export type LocaleStatus = 'draft' | 'live';

export interface Locale {
  /** URL path prefix and directory name under shared/content-i18n/ (/es/examples). */
  code: string;
  /** The language's name in that language, for the switcher. */
  nativeName: string;
  /** Value of <html lang>. */
  htmlLang: string;
  /** Value of og:locale (language_TERRITORY). */
  ogLocale: string;
  /** Value of hreflang in link alternates and sitemap alternates. */
  hreflang: string;
  status: LocaleStatus;
}

export const LOCALES: readonly Locale[] = [
  { code: 'zh', nativeName: '简体中文', htmlLang: 'zh-Hans', ogLocale: 'zh_CN', hreflang: 'zh-Hans', status: 'draft' },
  { code: 'es', nativeName: 'Español', htmlLang: 'es', ogLocale: 'es_ES', hreflang: 'es', status: 'draft' },
  { code: 'id', nativeName: 'Bahasa Indonesia', htmlLang: 'id', ogLocale: 'id_ID', hreflang: 'id', status: 'draft' },
  { code: 'pt', nativeName: 'Português', htmlLang: 'pt', ogLocale: 'pt_BR', hreflang: 'pt', status: 'draft' },
  { code: 'fr', nativeName: 'Français', htmlLang: 'fr', ogLocale: 'fr_FR', hreflang: 'fr', status: 'draft' },
  { code: 'ja', nativeName: '日本語', htmlLang: 'ja', ogLocale: 'ja_JP', hreflang: 'ja', status: 'draft' },
  { code: 'ru', nativeName: 'Русский', htmlLang: 'ru', ogLocale: 'ru_RU', hreflang: 'ru', status: 'draft' },
  { code: 'de', nativeName: 'Deutsch', htmlLang: 'de', ogLocale: 'de_DE', hreflang: 'de', status: 'draft' }
];

export function localeCodes(locales: readonly Locale[] = LOCALES): string[] {
  return locales.map((locale) => locale.code);
}

export function findLocale(code: string, locales: readonly Locale[] = LOCALES): Locale | undefined {
  return locales.find((locale) => locale.code === code);
}

/** A regular expression that matches a locale-prefixed path ("/es/examples") and captures the code and the rest. */
export function localePathPattern(locales: readonly Locale[] = LOCALES): RegExp {
  const alternation = localeCodes(locales).map((code) => code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`^/(${alternation})(?:/(.*))?$`);
}

export interface LocalePath {
  locale: Locale;
  /** The page slug after the prefix, without a leading or trailing slash ("examples/tech"); "" for "/es". */
  slug: string;
}

/** Splits "/es/examples/tech" into its locale and slug; null when the path does not start with a listed locale. */
export function splitLocalePath(pathname: string, locales: readonly Locale[] = LOCALES): LocalePath | null {
  if (locales.length === 0) return null;
  const match = pathname.match(localePathPattern(locales));
  if (!match) return null;
  const locale = findLocale(match[1]!, locales)!;
  return { locale, slug: (match[2] ?? '').replace(/\/+$/, '') };
}
