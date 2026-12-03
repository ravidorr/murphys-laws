import fs from 'node:fs';
import path from 'node:path';
import { formatChromeJson, placeholdersOf, type ChromeStrings } from './chrome.ts';
import { hashSourceText } from './source-hash.ts';
import { daysBetween, STALE_GRACE_DAYS, type StaleAllowlist, type TranslationProblem } from './translations.ts';
import type { Locale } from './locales.ts';

export const CHROME_ENGLISH_FILE = 'chrome.en.json';
export const CHROME_FILE = 'chrome.json';
/** `<code>/chrome.sources.json`: key -> hash of the English text the translation was made from (the per-key drift rule). */
export const CHROME_SOURCES_FILE = 'chrome.sources.json';

function parseStringMap(raw: string, label: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${(error as Error).message}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${label} must be a JSON object of key -> string`);
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') throw new Error(`${label}: "${key}" is not a string`);
  }
  return parsed as Record<string, string>;
}

/** shared/content-i18n/chrome.en.json; null when it does not exist. */
export function readChromeEnglish(root: string): Record<string, string> | null {
  const file = path.join(root, CHROME_ENGLISH_FILE);
  return fs.existsSync(file) ? parseStringMap(fs.readFileSync(file, 'utf-8'), file) : null;
}

/** Hash of the English text of every key: what a translation records in chrome.sources.json. */
export function chromeSourceHashes(english: ChromeStrings): Record<string, string> {
  return Object.fromEntries(Object.entries(english).map(([key, text]) => [key, hashSourceText(text)]));
}

export interface ChromeFiles {
  /** Locale directory. */
  dir: string;
  /** The translated strings; null when the directory has no chrome.json. */
  strings: Record<string, string> | null;
  /** Hash of the English text each string was made from; null when there is no chrome.sources.json. */
  sources: Record<string, string> | null;
  /** The reason a file could not be read (invalid JSON, not a string map); the other fields are then null. */
  error?: string;
  /** The raw text of chrome.json, to check it is in the canonical form. */
  raw: string | null;
}

/** Reads `<root>/<code>/chrome.json` and its sidecar for each code. A broken file is reported, not thrown. */
export function readChromeFiles(root: string, codes: readonly string[]): ChromeFiles[] {
  return codes.map((dir) => {
    const stringsFile = path.join(root, dir, CHROME_FILE);
    const sourcesFile = path.join(root, dir, CHROME_SOURCES_FILE);
    let raw: string | null = null;
    try {
      raw = fs.existsSync(stringsFile) ? fs.readFileSync(stringsFile, 'utf-8') : null;
      return {
        dir,
        raw,
        strings: raw === null ? null : parseStringMap(raw, `${dir}/${CHROME_FILE}`),
        sources: fs.existsSync(sourcesFile) ? parseStringMap(fs.readFileSync(sourcesFile, 'utf-8'), `${dir}/${CHROME_SOURCES_FILE}`) : null
      };
    } catch (error) {
      return { dir, raw, strings: null, sources: null, error: (error as Error).message };
    }
  });
}

/** Chrome files in a directory that is not a known locale (a typo in a locale code): `<dir>/chrome.json` and `<dir>/chrome.sources.json`. */
export function findStrayChromeFiles(root: string, codes: readonly string[]): string[] {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !codes.includes(entry.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => [CHROME_FILE, CHROME_SOURCES_FILE].filter((name) => fs.existsSync(path.join(root, entry.name, name))).map((name) => `${entry.name}/${name}`));
}

export interface ChromeStatus {
  /** English keys the locale has no (non-empty) string for. */
  missing: string[];
  /** Keys of the locale that English does not have. */
  extra: string[];
  /** Keys whose English text changed since the translation was made (or that have no recorded source). */
  stale: string[];
}

export function chromeStatus(english: ChromeStrings, files: Pick<ChromeFiles, 'strings' | 'sources'>): ChromeStatus {
  const strings = files.strings ?? {};
  const keys = Object.keys(english);
  return {
    missing: keys.filter((key) => !strings[key]),
    extra: Object.keys(strings).filter((key) => !Object.hasOwn(english, key)),
    stale: keys.filter((key) => strings[key] && files.sources?.[key] !== hashSourceText(english[key]!))
  };
}

/**
 * The strings a build may use for a locale: the keys that are present and current. A stale key is left out (the page
 * falls back to English for it) unless the locale's chrome is allowlisted as stale, like a stale page.
 */
export function effectiveChromeStrings(english: ChromeStrings, files: Pick<ChromeFiles, 'strings' | 'sources'>, allowStale = false): Record<string, string> {
  const { stale } = chromeStatus(english, files);
  const strings = files.strings ?? {};
  return Object.fromEntries(
    Object.keys(english).filter((key) => strings[key] && (allowStale || !stale.includes(key))).map((key) => [key, strings[key]!])
  );
}

export interface ChromeCheckContext {
  locales: readonly Locale[];
  english: ChromeStrings | null;
  files: readonly ChromeFiles[];
  allowlist?: StaleAllowlist;
  today: string;
}

/** The chrome checks of scripts/check-translations.ts: a stale or missing string is reported like a stale page. */
export function checkChrome({ locales, english, files, allowlist = {}, today }: ChromeCheckContext): TranslationProblem[] {
  const problems: TranslationProblem[] = [];
  if (!english) {
    // Without the English catalog nothing can be checked: translated strings must not be left unchecked silently
    for (const found of files.filter((entry) => entry.raw !== null)) {
      problems.push({ file: `${found.dir}/${CHROME_FILE}`, message: `${CHROME_ENGLISH_FILE} is missing, so these strings cannot be checked` });
    }
    return problems;
  }
  for (const locale of locales) {
    const id = `${locale.code}/${CHROME_FILE}`;
    const report = (message: string): void => { problems.push({ file: id, message }); };
    const found = files.find((entry) => entry.dir === locale.code);
    if (found?.error) {
      report(found.error);
      continue;
    }
    if (!found || found.strings === null) {
      if (found?.sources) problems.push({ file: `${locale.code}/${CHROME_SOURCES_FILE}`, message: `has no ${CHROME_FILE} next to it: remove it or import the strings again` });
      if (locale.status === 'live') report('a live locale needs its interface strings (chrome.json)');
      continue;
    }
    if (found.raw !== formatChromeJson(found.strings)) report('not in the canonical form (two-space JSON and a final newline): import it again');
    if (found.sources === null) report(`${CHROME_SOURCES_FILE} is missing: import the file again so each string records the English it was made from`);
    const { missing, extra, stale } = chromeStatus(english, found);
    // A draft locale's catalog may lag behind English: a new English string must not block work until every draft is imported again
    if (locale.status === 'live') for (const key of missing) report(`string "${key}" is missing (the page falls back to English)`);
    for (const key of extra) report(`string "${key}" is not an English chrome string`);
    for (const [key, text] of Object.entries(found.strings)) {
      if (/[<>]/.test(text)) report(`string "${key}" contains markup characters (< or >): interface strings are plain text`);
    }
    for (const key of Object.keys(found.strings).filter((candidate) => Object.hasOwn(english, candidate))) {
      if (placeholdersOf(found.strings[key]!).join() !== placeholdersOf(english[key]!).join()) report(`string "${key}" does not keep the placeholders of the English text`);
    }
    const since = allowlist[id];
    if (found.sources !== null && stale.length > 0) {
      if (since === undefined) report(`stale: the English text of ${stale.length} string(s) changed (${stale.slice(0, 3).join(', ')}${stale.length > 3 ? ', ...' : ''}); update them or allowlist "${id}" in stale-allowlist.json`);
      else if (daysBetween(since, today) > STALE_GRACE_DAYS) report(`stale allowlist entry is older than ${STALE_GRACE_DAYS} days: update the strings`);
    }
  }
  return problems;
}
