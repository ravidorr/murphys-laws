import fs from 'node:fs';
import path from 'node:path';
import { FRONT_MATTER_FIELDS, OPTIONAL_FRONT_MATTER_FIELDS, parseFrontMatter } from './front-matter.ts';
import { ARCHIVE_SIZE_PLACEHOLDER, hashSourceText } from './source-hash.ts';
import { findLocale, splitLocalePath, type Locale } from './locales.ts';

/** A stale translation that a pull request allowlists may stay allowlisted for this long; the check then fails until it is updated. */
export const STALE_GRACE_DAYS = 30;

/** First path segments the app serves that are not content pages, so a translation may link to them. */
export const APP_ROUTE_PREFIXES: readonly string[] = [
  'law', 'category', 'calculator', 'browse', 'categories', 'submit', 'favorites', 'search', 'api', 'embed',
  'openapi.json', 'robots.txt', 'llms.txt', 'llms-full.txt', 'sitemap.xml', 'rss.xml'
];

export interface EnglishPage {
  slug: string;
  /** File name under shared/content/. */
  file: string;
  /** Current raw English markdown. */
  raw: string;
}

export interface TranslationFile {
  /** Directory the file was found in (a locale code, which may not be a listed locale). */
  dir: string;
  fileName: string;
  raw: string;
}

/** shared/content-i18n/stale-allowlist.json: "<code>/<file>" -> the date (YYYY-MM-DD) the pull request allowlisted it. */
export type StaleAllowlist = Record<string, string>;

export type TranslationState = 'indexable' | 'noindex' | 'withdrawn';

export interface TranslationRecord {
  locale: Locale;
  fileName: string;
  slug: string;
  data: Record<string, string>;
  body: string;
  state: TranslationState;
  /** Why a page is not indexable, for logs. */
  reason?: string;
}

export interface TranslationContext {
  locales: readonly Locale[];
  english: readonly EnglishPage[];
  allowlist?: StaleAllowlist;
  /** Today, YYYY-MM-DD. Only the check reads it; the build never reads the clock, so its output is deterministic. */
  today?: string;
  /** Allowlist keys other than translated pages that exist (`<code>/chrome.json`), so the allowlist check accepts them. */
  extraKnown?: readonly string[];
}

/** Reads every <root>/<dir>/*.md. Directories and files are returned sorted so a build is deterministic. */
export function readTranslationFiles(root: string): TranslationFile[] {
  if (!fs.existsSync(root)) return [];
  const files: TranslationFile[] = [];
  for (const dirEntry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!dirEntry.isDirectory()) continue;
    const dir = path.join(root, dirEntry.name);
    for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.md')).sort()) {
      files.push({ dir: dirEntry.name, fileName: name, raw: fs.readFileSync(path.join(dir, name), 'utf-8') });
    }
  }
  return files;
}

export function readStaleAllowlist(root: string): StaleAllowlist {
  const file = path.join(root, 'stale-allowlist.json');
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8')) as StaleAllowlist;
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
}

export function daysBetween(from: string, to: string): number {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The {{...}} placeholders left in a text, other than the one the generator fills in. */
export function leftoverPlaceholders(text: string): string[] {
  return (text.match(/\{\{[^}]*\}\}/g) ?? []).filter((token) => !/^\{\{\s*ARCHIVE_SIZE\s*\}\}$/.test(token));
}

/** Internal links ("/path") of a markdown text, without query and fragment. Protocol-relative and external links are skipped. */
export function internalLinks(markdown: string): string[] {
  const links: string[] = [];
  for (const match of markdown.matchAll(/\]\((\/(?!\/)[^)\s]*)[^)]*\)/g)) {
    links.push(match[1]!.replace(/[?#].*$/, '').replace(/(.)\/$/, '$1'));
  }
  return links;
}

/**
 * Decides what the build does with a translation file.
 *  withdrawn: not built at all (unknown locale or page, no front matter, or stale and not allowlisted), so the
 *             English page stands alone and /<code>/<slug> is a real 404.
 *  noindex:   built with noindex, no sitemap entry, no hreflang alternate (draft locale or review pending).
 *  indexable: built, canonical to itself, in the sitemap and in the hreflang cluster. Needs a live locale, a reviewer
 *             (`reviewed_by`, the service's QA) and a native reader (`native_reviewed_by` and `native_reviewed_on`).
 */
export function resolveTranslation(file: TranslationFile, context: TranslationContext): TranslationRecord | null {
  const locale = findLocale(file.dir, context.locales);
  if (!locale) return null;
  const { data, body, hasFrontMatter } = parseFrontMatter(file.raw);
  const page = context.english.find((candidate) => candidate.file === (data['source_file'] ?? file.fileName));
  if (!hasFrontMatter || !page || data['locale'] !== locale.code || data['slug'] !== page.slug || !data['title'] || !data['description']) return null;

  const base = { locale, fileName: file.fileName, slug: page.slug, data, body };
  if (data['source_hash'] !== hashSourceText(page.raw) && context.allowlist?.[`${locale.code}/${file.fileName}`] === undefined) {
    return { ...base, state: 'withdrawn', reason: 'stale: the English source changed' };
  }
  if (locale.status !== 'live') return { ...base, state: 'noindex', reason: `locale ${locale.code} is ${locale.status}` };
  const reviewer = (data['reviewed_by'] ?? '').trim();
  if (reviewer === '' || reviewer.toLowerCase() === 'pending') return { ...base, state: 'noindex', reason: 'review pending' };
  if (!data['native_reviewed_by']?.trim() || !data['native_reviewed_on']?.trim()) return { ...base, state: 'noindex', reason: 'native review pending' };
  return { ...base, state: 'indexable' };
}

/** Every translation the build will render: skipped files and withdrawn pages are left out, so they are never built. */
export function resolveTranslations(files: readonly TranslationFile[], context: TranslationContext): TranslationRecord[] {
  return files.flatMap((file) => {
    const record = resolveTranslation(file, context);
    return record && record.state !== 'withdrawn' ? [record] : [];
  });
}

/** One message per file the build leaves out, so a typo in a translation never makes it vanish without a trace. */
export function describeSkippedTranslations(files: readonly TranslationFile[], context: TranslationContext): string[] {
  return files.flatMap((file) => {
    const record = resolveTranslation(file, context);
    if (record === null) return [`${file.dir}/${file.fileName}: skipped (unknown locale, malformed front matter, unknown page or empty title/description)`];
    return record.state === 'withdrawn' ? [`${file.dir}/${file.fileName}: withdrawn (${record.reason})`] : [];
  });
}

export interface TranslationProblem {
  file: string;
  message: string;
}

/**
 * Everything a pull request must fix before a translation merges: the checks of scripts/check-translations.ts.
 * The build is more forgiving (it withdraws a page); CI is strict.
 */
export function checkTranslations(files: readonly TranslationFile[], context: TranslationContext & { today: string }): TranslationProblem[] {
  const problems: TranslationProblem[] = [];
  const allowlist = context.allowlist ?? {};
  const known = new Set([
    ...files.filter((file) => findLocale(file.dir, context.locales)).map((file) => `${file.dir}/${file.fileName}`),
    ...(context.extraKnown ?? [])
  ]);
  const englishSlugs = new Set(context.english.map((page) => page.slug));
  // A link may only name a translated page the build will render (not skipped, not withdrawn)
  const slugsOfLocale = (code: string): Set<string> => new Set(
    files.filter((file) => file.dir === code).flatMap((file) => {
      const record = resolveTranslation(file, context);
      return record && record.state !== 'withdrawn' ? [record.slug] : [];
    })
  );

  for (const [key, since] of Object.entries(allowlist)) {
    if (!known.has(key)) problems.push({ file: key, message: 'allowlist entry names a translation that does not exist' });
    if (typeof since !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(since) || !(daysBetween(since, context.today) >= 0)) {
      problems.push({ file: key, message: 'allowlist date must be a past or present YYYY-MM-DD' });
    }
  }

  for (const file of files) {
    const id = `${file.dir}/${file.fileName}`;
    const report = (message: string): void => { problems.push({ file: id, message }); };
    const locale = findLocale(file.dir, context.locales);
    if (!locale) {
      report(`directory "${file.dir}" is not a locale in shared/i18n/locales.ts`);
      continue;
    }
    const { data, body, hasFrontMatter } = parseFrontMatter(file.raw);
    if (!hasFrontMatter) {
      report('missing front matter');
      continue;
    }
    for (const field of FRONT_MATTER_FIELDS) {
      if ((data[field] ?? '') === '' && !OPTIONAL_FRONT_MATTER_FIELDS.includes(field)) report(`front matter field "${field}" is missing or empty`);
    }
    for (const field of Object.keys(data)) {
      if (!(FRONT_MATTER_FIELDS as readonly string[]).includes(field)) report(`unknown front matter field "${field}"`);
    }
    if (data['locale'] !== undefined && data['locale'] !== locale.code) report(`locale "${data['locale']}" does not match its directory "${locale.code}"`);
    if (data['reviewed_on'] && !/^\d{4}-\d{2}-\d{2}$/.test(data['reviewed_on'])) report('reviewed_on must be YYYY-MM-DD or empty');
    if (data['reviewed_by'] && data['reviewed_by'].toLowerCase() !== 'pending' && !data['reviewed_on']) report('a reviewed page needs reviewed_on');
    if (data['native_reviewed_on'] && !/^\d{4}-\d{2}-\d{2}$/.test(data['native_reviewed_on'])) report('native_reviewed_on must be YYYY-MM-DD or empty');
    if (data['native_reviewed_by'] && !data['native_reviewed_on']) report('a page read by a native speaker needs native_reviewed_on');
    if (data['native_reviewed_on'] && !data['native_reviewed_by']) report('native_reviewed_on needs native_reviewed_by');
    if (locale.status === 'live') {
      for (const field of ['native_reviewed_by', 'native_reviewed_on'] as const) {
        if (!data[field]) report(`a page of the live locale ${locale.code} needs ${field}`);
      }
    }

    const page = context.english.find((candidate) => candidate.file === (data['source_file'] ?? ''));
    if (!page) {
      if (data['source_file']) report(`source_file "${data['source_file']}" is not an English content page`);
    } else {
      if (file.fileName !== page.file) report(`file name must equal source_file "${page.file}"`);
      if (data['slug'] !== undefined && data['slug'] !== page.slug) report(`slug "${data['slug']}" must be "${page.slug}"`);
      if (data['source_hash'] !== hashSourceText(page.raw)) {
        const since = allowlist[id];
        if (since === undefined) report('stale: the English source changed (update the translation or allowlist it in stale-allowlist.json)');
        else if (daysBetween(since, context.today) > STALE_GRACE_DAYS) report(`stale allowlist entry is older than ${STALE_GRACE_DAYS} days: update the translation`);
      }
    }

    for (const token of leftoverPlaceholders(`${data['title'] ?? ''}\n${data['description'] ?? ''}\n${body}`)) {
      report(`leftover placeholder ${token} (only ${ARCHIVE_SIZE_PLACEHOLDER} is allowed)`);
    }
    for (const link of internalLinks(body)) {
      const target = splitLocalePath(link, context.locales);
      const resolves = target
        ? slugsOfLocale(target.locale.code).has(target.slug)
        : link === '/' || englishSlugs.has(link.slice(1)) || APP_ROUTE_PREFIXES.includes(link.split('/')[1]!);
      if (!resolves) report(`internal link ${link} does not resolve`);
    }
  }
  return problems;
}
