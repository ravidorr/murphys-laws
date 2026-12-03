import type { Locale } from './locales.ts';

export interface Alternate {
  hreflang: string;
  href: string;
}

export interface TranslatedPageRef {
  locale: Locale;
  /** Slug of the translated page; the same slug as the English page, under the locale prefix. */
  slug: string;
}

/** The path of a page: "/examples" in English, "/es/examples" for a locale. The empty slug is the home page, "/", or a language hub, "/es". */
export function pagePath(slug: string, locale?: Locale): string {
  if (!locale) return `/${slug}`;
  return slug === '' ? `/${locale.code}` : `/${locale.code}/${slug}`;
}

/**
 * The hreflang cluster of a page: "en", every indexable translation passed in, and "x-default" (the English page).
 * Callers pass only translations that are live, reviewed and current, so a draft or unreviewed page is never
 * listed. Every page of the cluster, the English one and each translation, carries this same set (reciprocal).
 */
export function buildAlternates(baseUrl: string, englishSlug: string, indexableTranslations: readonly TranslatedPageRef[]): Alternate[] {
  const english = `${baseUrl}${pagePath(englishSlug)}`;
  return [
    { hreflang: 'en', href: english },
    ...indexableTranslations.map(({ locale, slug }) => ({ hreflang: locale.hreflang, href: `${baseUrl}${pagePath(slug, locale)}` })),
    { hreflang: 'x-default', href: english }
  ];
}

export function renderHreflangLinks(alternates: readonly Alternate[]): string {
  return alternates.map(({ hreflang, href }) => `<link rel="alternate" hreflang="${hreflang}" href="${href}">`).join('\n  ');
}

/** The xhtml:link children of a sitemap <url>; empty when the page has no translation (only en and x-default). */
export function renderSitemapAlternates(alternates: readonly Alternate[]): string {
  if (alternates.length <= 2) return '';
  return alternates.map(({ hreflang, href }) => `\n    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${href}"/>`).join('');
}
