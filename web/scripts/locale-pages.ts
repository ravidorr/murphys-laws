import fs from 'node:fs/promises';
import path from 'node:path';
import { buildAlternates, pagePath, renderHreflangLinks, type Alternate } from '../../shared/i18n/alternates.ts';
import type { TranslationRecord } from '../../shared/i18n/translations.ts';
import { SAFE_PATH, type LocalePagesManifest } from '../src/components/language-switcher.ts';
import { SUGGEST_KEYS } from '../src/components/language-suggest.ts';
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
  if (!html.includes('</head>')) throw new Error(`Cannot add the "${id}" data: the template has no </head>`);
  return html.replace('</head>', () => `  <script type="application/json" id="${id}">${json}</script>\n</head>`);
}

/**
 * Which live locales have which page, for the language switcher. A draft locale is never listed, and neither is a page
 * that is built noindex (review pending, not yet reviewed): the switcher never links to a page search engines are told
 * to skip. The empty slug is the home page and the language hubs; a locale is on it once one of its pages is. Null when
 * no live locale has an indexable page, so nothing is added to the pages.
 */
export function buildLocaleManifest(records: readonly TranslationRecord[]): LocalePagesManifest | null {
  const live = records.filter((record) => record.locale.status === 'live' && record.state === 'indexable');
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

/**
 * The strings of the browser-language suggestion for every live locale in the manifest, written to
 * dist/locale-suggest.json (not into the pages, so their HTML is unchanged) and fetched only by a visitor who would
 * be offered a language. A locale that lacks any of the five strings, (or has stale strings, which the caller already filtered) is left out, so it
 * is never offered in English or half translated. Null when no locale qualifies.
 */
export function buildSuggestCatalog(manifest: LocalePagesManifest | null, stringsOf: (code: string) => Readonly<Record<string, string>> | undefined): Record<string, Record<string, string>> | null {
  if (!manifest) return null;
  const catalog: Record<string, Record<string, string>> = {};
  for (const { code } of manifest.locales) {
    const strings = stringsOf(code);
    if (strings && SUGGEST_KEYS.every((key) => typeof strings[key] === 'string' && strings[key] !== '')) {
      catalog[code] = Object.fromEntries(SUGGEST_KEYS.map((key) => [key, strings[key]!]));
    }
  }
  return Object.keys(catalog).length > 0 ? catalog : null;
}

/**
 * With a manifest, dist/locale-suggest.json must have all five strings of every locale in it. The page carries the manifest,
 * so a visitor who prefers a missing locale would fetch the file and get no card, and nothing in the browser would say why.
 */
export async function checkSuggestCatalog(distDir: string, manifest: LocalePagesManifest | null): Promise<string[]> {
  if (!manifest) return [];
  let catalog: Record<string, Record<string, unknown>>;
  try {
    catalog = JSON.parse(await fs.readFile(path.join(distDir, 'locale-suggest.json'), 'utf-8')) as Record<string, Record<string, unknown>>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return ['locale-suggest.json: missing, so no visitor would be offered a language'];
    return [`locale-suggest.json: not valid JSON (${(error as Error).message})`];
  }
  const failures: string[] = [];
  for (const { code } of manifest.locales) {
    const missing = SUGGEST_KEYS.filter((key) => typeof catalog[code]?.[key] !== 'string' || catalog[code][key] === '');
    if (missing.length > 0) failures.push(`locale-suggest.json: ${code} lacks ${missing.join(', ')}`);
  }
  return failures;
}

/**
 * The pages a translated page may link to in its own language, as a lookup from the page to the slugs. An indexable page
 * links only to indexable pages of its locale (it never sends readers and link value to a noindex page); a noindex page
 * links to every page of its locale that is built, since it is already out of the index.
 */
export function buildLinkTargets(records: readonly TranslationRecord[]): (record: TranslationRecord) => ReadonlySet<string> {
  const built = new Map<string, Set<string>>();
  const indexable = new Map<string, Set<string>>();
  for (const { locale, slug, state } of records) {
    if (!built.has(locale.code)) {
      built.set(locale.code, new Set());
      indexable.set(locale.code, new Set());
    }
    built.get(locale.code)!.add(slug);
    if (state === 'indexable') indexable.get(locale.code)!.add(slug);
  }
  return ({ locale, state }) => (state === 'indexable' ? indexable : built).get(locale.code)!;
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
      else {
        if (!manifest!.locales.some((entry) => entry.code === code)) failures.push(`switcher: "${code}" has pages but no entry in the manifest's locales`);
        // The switcher drops a link that is not a same-site path at runtime; a build that would produce one must fail instead
        if (!SAFE_PATH.test(pagePath(slug, locale))) failures.push(`switcher: ${pagePath(slug, locale)} is not a same-site path`);
        if (await readPage(distDir, pagePath(slug, locale)) === null) failures.push(`switcher: ${pagePath(slug, locale)} is not in dist`);
      }
    }
    if (codes.length > 0 && !SAFE_PATH.test(pagePath(slug))) failures.push(`switcher: ${pagePath(slug)} is not a same-site path`);
    if (codes.length > 0 && await readPage(distDir, pagePath(slug)) === null) failures.push(`switcher: ${pagePath(slug)} is not in dist`);
  }
  return failures;
}

/** Static pages that are copied as they are, not generated from the template. */
const STATIC_PAGES = new Set(['offline.html']);

/**
 * With a manifest, every page generated from the template (the home page, the law and category pages, the 404 page, ...)
 * carries it exactly once, because the language switcher works from whichever route the visitor lands on.
 */
export async function checkManifestEverywhere(distDir: string, manifest: LocalePagesManifest | null): Promise<string[]> {
  if (!manifest) return [];
  const failures: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.html') && !(dir === distDir && STATIC_PAGES.has(entry.name))) {
        const count = (await fs.readFile(full, 'utf-8')).split('id="locale-pages"').length - 1;
        if (count !== 1) failures.push(`${path.relative(distDir, full)}: carries the language switcher data ${count} times, expected once`);
      }
    }
  };
  await walk(distDir);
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
