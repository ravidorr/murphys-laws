import fs from 'node:fs/promises';
import path from 'node:path';
import { buildAlternates, pagePath, renderHreflangLinks, type Alternate } from '../../shared/i18n/alternates.ts';
import type { TranslationRecord } from '../../shared/i18n/translations.ts';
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

export interface PlannedPage {
  /** Slug of the English page. */
  slug: string;
  /** Absolute path of the page: "/examples" or "/es/examples". */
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
 * alternates match files, and no noindex page is in the sitemap or in a cluster.
 */
export async function checkLocaleOutput(
  { distDir, siteUrl, pages, sitemapXml, locales }: { distDir: string; siteUrl: string; pages: readonly PlannedPage[]; sitemapXml: string; locales: readonly Locale[] }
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
}

/**
 * Plans every page of the locale output from the resolved translations: the hreflang cluster of each English slug
 * (only indexable translations join it), a PlannedPage for each English and translated page, and the sitemap
 * entries of the indexable translations (lastmod is the review date).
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
  return { alternatesBySlug, pages, translationEntries };
}
