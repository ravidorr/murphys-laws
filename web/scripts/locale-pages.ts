import fs from 'node:fs/promises';
import path from 'node:path';
import { buildAlternates, pagePath, renderHreflangLinks, type Alternate } from '../../shared/i18n/alternates.ts';
import type { TranslationRecord } from '../../shared/i18n/translations.ts';
import type { LocalePagesManifest } from '../src/components/language-switcher.ts';
import { splitLocalePath, type Locale } from '../../shared/i18n/locales.ts';

const HREFLANG_LINK = /[ \t]*<link rel="alternate" hreflang="[^"]*" href="[^"]*">\n?/g;

/**
 * Replaces the template's en and x-default link pair with a page's hreflang cluster. `null` removes every
 * alternate, for a page that must not be offered as one (a noindex translation).
 */
export function applyHreflang(html: string, alternates: readonly Alternate[] | null): string {
  const links = alternates ? `  ${renderHreflangLinks(alternates)}\n` : '';
  let inserted = false;
  return html.replace(HREFLANG_LINK, () => {
    if (inserted) return '';
    inserted = true;
    return links;
  });
}

/** Sets <html lang> and og:locale for a translated page. */
export function applyLocaleHead(html: string, locale: Locale): string {
  return html
    .replace(/<html lang="[^"]*"/, `<html lang="${locale.htmlLang}"`)
    .replace(/([ \t]*)(<meta property="og:url" )/, `$1<meta property="og:locale" content="${locale.ogLocale}">\n$1$2`);
}

/** Puts JSON data in a script element of the head, for the app to read (`<` is escaped so the text can never close the script). */
export function injectJsonScript(html: string, id: string, data: unknown): string {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return html.replace('</head>', () => `  <script type="application/json" id="${id}">${json}</script>\n</head>`);
}

/**
 * Which live locales have which page, for the language switcher. A draft locale is never listed. The empty slug is
 * the home page and the language hubs. Null when no live locale has a page, so nothing is added to the pages.
 */
export function buildLocaleManifest(records: readonly TranslationRecord[]): LocalePagesManifest | null {
  const live = records.filter((record) => record.locale.status === 'live');
  if (live.length === 0) return null;
  const pages: Record<string, string[]> = { '': [] };
  const codes = new Set<string>();
  for (const { locale, slug } of live) {
    (pages[slug] ??= []).push(locale.code);
    codes.add(locale.code);
  }
  pages[''] = [...codes];
  const locales = [...new Map(live.map(({ locale }) => [locale.code, locale])).values()]
    .map(({ code, nativeName, htmlLang, hreflang }) => ({ code, nativeName, htmlLang, hreflang }));
  return { locales, pages };
}

export interface PlannedPage {
  /** Slug of the English page; empty for a language hub. */
  slug: string;
  /** Absolute path of the page: "/examples", "/es/examples" or, for a hub, "/es". */
  path: string;
  alternates: readonly Alternate[];
  indexable: boolean;
  locale?: Locale;
}

function hrefs(alternates: readonly Alternate[]): string {
  return alternates.map(({ hreflang, href }) => `${hreflang} ${href}`).sort().join('\n');
}

function readAlternates(html: string): Alternate[] {
  return [...html.matchAll(/<link rel="alternate" hreflang="([^"]*)" href="([^"]*)">/g)].map((m) => ({ hreflang: m[1]!, href: m[2]! }));
}

async function readPage(distDir: string, pagePathname: string): Promise<string | null> {
  return fs.readFile(path.join(distDir, pagePathname, 'index.html'), 'utf-8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

/**
 * Build-time assertions on the locale output. Returns the failures (an empty list means the build is consistent):
 * every hreflang target exists in dist, the cluster is reciprocal, each translation is its own canonical, the sitemap
 * alternates match files, no noindex page is in the sitemap or in a cluster, and every language switcher link
 * (the manifest) goes to a live locale and to a page that exists.
 */
export async function checkLocaleOutput(
  { distDir, siteUrl, pages, sitemapXml, locales, manifest = null }: { distDir: string; siteUrl: string; pages: readonly PlannedPage[]; sitemapXml: string; locales: readonly Locale[]; manifest?: LocalePagesManifest | null }
): Promise<string[]> {
  const failures: string[] = [];
  const toPath = (url: string): string => url.slice(siteUrl.length);

  for (const page of pages) {
    const html = await readPage(distDir, page.path);
    if (html === null) {
      failures.push(`${page.path}: page is not in dist`);
      continue;
    }
    const isNoindex = /<meta name="robots" content="noindex/.test(html);
    if (page.locale && page.indexable === isNoindex) failures.push(`${page.path}: noindex state does not match the plan`);
    if (page.locale && !html.includes(`<link rel="canonical" href="${siteUrl}${page.path}">`)) failures.push(`${page.path}: not its own canonical`);
    if (page.locale && !new RegExp(`<html lang="${page.locale.htmlLang}"`).test(html)) failures.push(`${page.path}: <html lang> is not ${page.locale.htmlLang}`);
    const found = readAlternates(html);
    if (page.indexable) {
      if (hrefs(found) !== hrefs(page.alternates)) failures.push(`${page.path}: hreflang links differ from its cluster (not reciprocal)`);
      for (const { href } of page.alternates) {
        if (await readPage(distDir, toPath(href)) === null) failures.push(`${page.path}: hreflang target ${href} is not in dist`);
      }
    } else if (page.locale && found.length > 0) {
      failures.push(`${page.path}: a noindex page must carry no hreflang alternates`);
    }
  }

  const sitemapLocs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => toPath(m[1]!));
  for (const loc of sitemapLocs) {
    if (!splitLocalePath(loc, locales)) continue;
    const html = await readPage(distDir, loc);
    if (html === null) failures.push(`sitemap: ${loc} is not in dist`);
    else if (/<meta name="robots" content="noindex/.test(html)) failures.push(`sitemap: ${loc} is noindex`);
  }
  for (const [, href] of sitemapXml.matchAll(/<xhtml:link [^>]*href="([^"]+)"/g)) {
    if (await readPage(distDir, toPath(href!)) === null) failures.push(`sitemap: alternate ${href} is not in dist`);
  }
  const indexable = new Set(pages.filter((page) => page.indexable).map((page) => page.path));
  for (const page of pages.filter((candidate) => candidate.locale && candidate.indexable)) {
    if (!sitemapLocs.includes(page.path)) failures.push(`${page.path}: indexable translation is missing from the sitemap`);
  }
  for (const loc of sitemapLocs) {
    if (splitLocalePath(loc, locales) && !indexable.has(loc)) failures.push(`sitemap: ${loc} is not an indexable page of the plan`);
  }
  for (const [slug, codes] of Object.entries(manifest?.pages ?? {})) {
    for (const code of codes) {
      const locale = locales.find((candidate) => candidate.code === code);
      if (!locale || locale.status !== 'live') failures.push(`switcher: "${code}" is not a live locale`);
      else if (await readPage(distDir, pagePath(slug, locale)) === null) failures.push(`switcher: ${pagePath(slug, locale)} is not in dist`);
    }
    if (codes.length > 0 && await readPage(distDir, pagePath(slug)) === null) failures.push(`switcher: ${pagePath(slug)} is not in dist`);
  }
  return failures;
}

export interface TranslationSitemapEntry {
  locale: Locale;
  slug: string;
  lastmod?: string;
  alternates: readonly Alternate[];
}

export interface LocalePlan {
  alternatesBySlug: Map<string, Alternate[]>;
  pages: PlannedPage[];
  translationEntries: TranslationSitemapEntry[];
  /** The locales that get a hub page (/<code>): the ones with at least one built translation. */
  hubs: { locale: Locale; indexable: boolean; records: TranslationRecord[] }[];
}

/**
 * Plans every page of the locale output from the resolved translations: the hreflang cluster of each English slug
 * (only indexable translations join it), a PlannedPage for each English and translated page, and the sitemap
 * entries of the indexable translations (lastmod is the review date). Each locale with a built translation also gets a
 * hub (/<code>) that lists them: indexable when the locale is live and one of its pages is, with no hreflang cluster
 * (the hub has no English counterpart to pair with).
 */
export function planLocalePages(siteUrl: string, englishSlugs: readonly string[], records: readonly TranslationRecord[]): LocalePlan {
  const alternatesBySlug = new Map<string, Alternate[]>();
  const pages: PlannedPage[] = [];
  const translationEntries: TranslationSitemapEntry[] = [];
  for (const slug of englishSlugs) {
    const own = records.filter((record) => record.slug === slug);
    const indexable = own.filter((record) => record.state === 'indexable');
    const alternates = buildAlternates(siteUrl, slug, indexable.map(({ locale }) => ({ locale, slug })));
    alternatesBySlug.set(slug, alternates);
    pages.push({ slug, path: pagePath(slug), alternates, indexable: true });
    for (const record of own) {
      const isIndexable = record.state === 'indexable';
      pages.push({ slug, path: pagePath(slug, record.locale), alternates: isIndexable ? alternates : [], indexable: isIndexable, locale: record.locale });
      if (isIndexable) translationEntries.push({ locale: record.locale, slug, lastmod: record.data['reviewed_on'] || undefined, alternates });
    }
  }
  const hubs = [...new Map(records.map(({ locale }) => [locale.code, locale])).values()].map((locale) => {
    const own = records.filter((record) => record.locale.code === locale.code);
    const indexable = own.some((record) => record.state === 'indexable');
    pages.push({ slug: '', path: pagePath('', locale), alternates: [], indexable, locale });
    if (indexable) translationEntries.push({ locale, slug: '', alternates: [] });
    return { locale, indexable, records: own };
  });
  return { alternatesBySlug, pages, translationEntries, hubs };
}
