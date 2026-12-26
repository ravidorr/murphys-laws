/**
 * How this visit arrived and which page it started on, attached to the analytics events so a traffic source and a
 * landing page can be tied to what the visitor did. Kept for the browser tab's session, in session storage only once
 * the visitor has allowed analytics; before that it is held in memory and sent nowhere.
 *
 * The source classes and host lists match the daily report's (backend/scripts/report-visitors.ts). The report counts
 * browser visitors per day from the server's log, with or without consent, so it is a rough cross-check, not the same
 * population.
 */
import { onConsentChange } from './consent.ts';
import { canLoad } from './third-party.ts';

export const ENTRY_STORAGE_KEY = 'murphys_entry';
const LANDING_PATH_MAX_LENGTH = 80;

const SOURCES = ['direct', 'search', 'ai_assistant', 'social', 'this_site', 'other_site'] as const;
export type EntrySource = (typeof SOURCES)[number];

export type EntryContext = {
  entry_source: EntrySource;
  landing_path: string;
};

const OWN_HOST = /^(www\.)?murphys-laws\.com$/;
// AI assistants are tested before search engines: gemini.google.com would pass for Google.
const AI_HOST = /(^|\.)(chatgpt\.com|chat\.openai\.com|perplexity\.ai|claude\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/;
const SEARCH_HOST =
  /^(www\.)?google\.(com?\.)?[a-z]{2,3}$|^com\.google\.android\.googlequicksearchbox$|(^|\.)(bing\.com|duckduckgo\.com|search\.yahoo\.com|yandex\.(ru|com)|ecosia\.org|search\.brave\.com|baidu\.com|startpage\.com|qwant\.com)$/;
const SOCIAL_HOST =
  /(^|\.)(facebook\.com|instagram\.com|t\.co|twitter\.com|x\.com|reddit\.com|linkedin\.com|lnkd\.in|youtube\.com|whatsapp\.com|pinterest\.com|t\.me|news\.ycombinator\.com)$/;

export function classifyReferrer(referrer: string): EntrySource {
  if (!referrer) return 'direct';
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return 'other_site';
  }
  if (OWN_HOST.test(host)) return 'this_site';
  if (AI_HOST.test(host)) return 'ai_assistant';
  if (SEARCH_HOST.test(host)) return 'search';
  if (SOCIAL_HOST.test(host)) return 'social';
  return 'other_site';
}

let entry: EntryContext | null = null;
let stopListening: (() => void) | null = null;

function readStored(): EntryContext | null {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(ENTRY_STORAGE_KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return null;
    const { entry_source: source, landing_path: path } = value as Record<string, unknown>;
    if (!SOURCES.includes(source as EntrySource) || typeof path !== 'string') return null;
    return { entry_source: source as EntrySource, landing_path: path };
  } catch {
    return null;
  }
}

function store(context: EntryContext): void {
  if (!canLoad('analytics')) return;
  try {
    window.sessionStorage.setItem(ENTRY_STORAGE_KEY, JSON.stringify(context));
  } catch {
    // Storage is unavailable or full: the context then lasts for this page load only.
  }
}

/** Call once at startup, before the app changes the address. */
export function captureEntryContext(): void {
  const context = (canLoad('analytics') ? readStored() : null) ?? {
    entry_source: classifyReferrer(document.referrer),
    landing_path: window.location.pathname.slice(0, LANDING_PATH_MAX_LENGTH),
  };
  entry = context;
  store(context);
  stopListening?.();
  stopListening = onConsentChange(() => store(context));
}

/** Properties for an analytics event: none until captured, and none without analytics consent. */
export function getEntryProperties(): Partial<EntryContext> {
  return entry && canLoad('analytics') ? { ...entry } : {};
}

/** For tests: forget what was captured. */
export function resetEntryContextForTesting(): void {
  entry = null;
  stopListening?.();
  stopListening = null;
}
