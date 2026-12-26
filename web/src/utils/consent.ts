/**
 * Visitor consent for tracking. Nothing that tracks a visitor (Google Analytics, Pendo, Sentry, Google
 * AdSense) loads until the visitor has chosen, and only the categories they allowed ever load.
 *
 * The choice is kept in this browser's local storage (not a cookie) under CONSENT_STORAGE_KEY. With no
 * stored choice, or one that is unreadable, from an older format, older than a year or dated in the future,
 * the visitor has not chosen and nothing loads. A choice made on the current page also applies to that page
 * when storage cannot be written, and wins over a stored value, which would then be stale.
 */

export type ConsentCategory = 'analytics' | 'advertising';

export interface ConsentChoice {
  /** Google Analytics, Pendo and Sentry error and performance reports. */
  analytics: boolean;
  /** Google AdSense. */
  advertising: boolean;
}

export const CONSENT_STORAGE_KEY = 'murphys_consent';
export const CONSENT_VERSION = 1;
/** A choice is asked for again after a year. */
export const CONSENT_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

/** Cookie names the services set on this site; removed when the visitor withdraws (cookies Google sets on its own domains cannot be reached from the page). */
const ANALYTICS_COOKIES = [/^_ga$/, /^_ga_/, /^_gid$/, /^_gat/, /^_pendo_/];
const ADVERTISING_COOKIES = [/^__gads$/, /^__gpi$/, /^__eoi$/, /^FCCDCF$/, /^FCNEC$/, /^__gsas$/];
/** Local and session storage keys of the analytics group (Pendo's, the site's own random visitor ID and the entry context); removed when the visitor withdraws. AdSense keeps none on this site that the page can name. */
const ANALYTICS_STORAGE = [/^_pendo_/, /^pendo/i, /^murphys_visitor_id$/, /^murphys_entry$/];

/** Reloads the page when a service that already loaded is withdrawn; replaceable so tests can observe it. */
export const pageActions = {
  reload(): void {
    window.location.reload();
  },
};

type Listener = (choice: ConsentChoice, previous: ConsentChoice | null) => void;

let memoryChoice: ConsentChoice | null = null;
/** The last choice this page knew of, so a change made in another tab can be reported with what it replaced. */
let lastKnownChoice: ConsentChoice | null = null;
const listeners = new Set<Listener>();
const loaded = new Set<ConsentCategory>();

function readStorage(): string | null {
  try {
    return window.localStorage.getItem(CONSENT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStorage(value: string): void {
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, value);
  } catch {
    // Storage is unavailable (private mode, blocked) or full: the choice then lasts for this page only. A
    // stale earlier choice that is still readable must not outlive it (a reload would read it back and start
    // tracking again), so it is removed, which leaves "no choice": nothing loads and the visitor is asked again.
    try {
      window.localStorage.removeItem(CONSENT_STORAGE_KEY);
    } catch {
      // Nothing more can be done here.
    }
  }
}

function parseStored(raw: string | null, now: number): ConsentChoice | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Record<string, unknown>;
    if (record.v !== CONSENT_VERSION) return null;
    if (typeof record.analytics !== 'boolean' || typeof record.advertising !== 'boolean') return null;
    if (typeof record.ts !== 'number' || now - record.ts > CONSENT_MAX_AGE_MS || record.ts > now + 60_000) return null;
    return { analytics: record.analytics, advertising: record.advertising };
  } catch {
    return null;
  }
}

/** The visitor's choice, or null when they have not made one (or it has expired). */
export function getConsent(now: number = Date.now()): ConsentChoice | null {
  // A choice made on this page wins over what is stored: if the write failed, the stored value is stale.
  return memoryChoice ?? parseStored(readStorage(), now);
}

export function hasConsent(category: ConsentCategory): boolean {
  return getConsent()?.[category] === true;
}

export function onConsentChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** A loader calls this once it has started a category, so a later withdrawal knows a page reload is needed. */
export function markLoaded(category: ConsentCategory): void {
  loaded.add(category);
}

export function wasLoaded(category: ConsentCategory): boolean {
  return loaded.has(category);
}

function expireCookie(name: string): void {
  const host = window.location.hostname;
  const domains = ['', `; domain=${host}`, `; domain=.${host.replace(/^www\./, '')}`];
  for (const domain of domains) {
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
  }
}

function removeMatchingStorageKeys(storage: Storage, patterns: RegExp[]): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null) keys.push(key);
  }
  for (const key of keys) {
    if (patterns.some((pattern) => pattern.test(key))) storage.removeItem(key);
  }
}

/** Removes the cookies (and, for analytics, the storage keys) of a category that this site can reach. Never throws. */
export function clearTrackingData(category: ConsentCategory): void {
  const cookiePatterns = category === 'analytics' ? ANALYTICS_COOKIES : ADVERTISING_COOKIES;
  try {
    for (const entry of document.cookie.split(';')) {
      const name = entry.split('=')[0]?.trim();
      if (name && cookiePatterns.some((pattern) => pattern.test(name))) expireCookie(name);
    }
  } catch {
    // Cookies unavailable.
  }
  if (category !== 'analytics') return;
  for (const getStorage of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      removeMatchingStorageKeys(getStorage(), ANALYTICS_STORAGE);
    } catch {
      // Storage unavailable.
    }
  }
}

/**
 * Records the visitor's choice and tells listeners. A category that was loaded on this page and is now
 * refused cannot be unloaded from a running page, so its data is removed and `reloadNeeded` is true: the
 * caller reloads the page so it comes back without the service.
 */
/** True when saving this choice would withdraw a group that has already loaded on this page, which reloads it. */
export function wouldReload(choice: ConsentChoice): boolean {
  return (['analytics', 'advertising'] as const).some((category) => !choice[category] && loaded.has(category));
}

function notifyListeners(next: ConsentChoice, previous: ConsentChoice | null): void {
  for (const listener of [...listeners]) {
    try {
      listener(next, previous);
    } catch (error) {
      // One failing service must not stop the others, the withdrawal or the reload that follows.
      console.error('A consent listener failed', error);
    }
  }
}

export function setConsent(choice: ConsentChoice, now: number = Date.now()): { reloadNeeded: boolean } {
  const previous = getConsent(now);
  const next: ConsentChoice = { analytics: choice.analytics, advertising: choice.advertising };
  memoryChoice = next;
  lastKnownChoice = next;
  writeStorage(JSON.stringify({ v: CONSENT_VERSION, ...next, ts: now }));

  const reloadNeeded = withdrawRefused(next);
  notifyListeners(next, previous);
  return { reloadNeeded };
}

/**
 * Removes the cookies and storage of every refused category, always, not only when an earlier choice allowed
 * it (that choice may have expired or been cleared while the cookies stayed). True when a refused category had
 * already loaded on this page.
 */
function withdrawRefused(choice: ConsentChoice | null): boolean {
  let reloadNeeded = false;
  for (const category of ['analytics', 'advertising'] as const) {
    if (choice?.[category] !== true) {
      clearTrackingData(category);
      if (loaded.has(category)) reloadNeeded = true;
    }
  }
  return reloadNeeded;
}

/** Reloads now when this tab is in the background (the visitor is using the tab that changed the choice), else when it next is. */
function reloadWhenHidden(): void {
  if (document.hidden) {
    pageActions.reload();
    return;
  }
  const onVisibilityChange = () => {
    if (!document.hidden) return;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    pageActions.reload();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
}

/**
 * Another tab changed the choice: follow it here. A group the choice now allows is started, as if it had been
 * allowed here. A category this page already loaded and the choice now refuses is removed and the page
 * reloads (not while the visitor is looking at this tab, so nothing they are typing is lost), so a withdrawal
 * in one tab stops tracking in every open tab.
 */
function followOtherTabs(event: StorageEvent): void {
  if (event.key !== CONSENT_STORAGE_KEY && event.key !== null) return;
  const previous = lastKnownChoice;
  const stored = parseStored(readStorage(), Date.now());
  memoryChoice = stored;
  lastKnownChoice = stored;
  if (stored) notifyListeners(stored, previous);
  if (withdrawRefused(stored)) reloadWhenHidden();
}

if (typeof window !== 'undefined') {
  lastKnownChoice = parseStored(readStorage(), Date.now());
  window.addEventListener('storage', followOtherTabs);
}

/** For tests: forget everything held in memory. */
export function resetConsentForTesting(): void {
  memoryChoice = null;
  lastKnownChoice = null;
  listeners.clear();
  loaded.clear();
}
