/**
 * Novus by Pendo agent bootstrap.
 *
 * `loadNovusAgent` stubs `window.pendo` and loads the agent, and `startNovusAgent` does so only on the
 * canonical production host and only after the visitor has allowed analytics, so nothing is requested or
 * stored before consent, and local, preview, Playwright and Lighthouse runs never initialize it.
 */

import { hasConsent, markLoaded } from './consent.ts';

export const CANONICAL_HOSTNAME = 'murphys-laws.com';

const NOVUS_METHODS = ['initialize', 'identify', 'updateOptions', 'pageLoad', 'track', 'trackAgent', 'clearSession'];

/** localStorage key holding this browser's random visitor id. */
export const VISITOR_ID_STORAGE_KEY = 'murphys_visitor_id';

// Not `_PENDO_T_…`: that prefix marks agent-generated anonymous ids, which Novus
// analytics (funnels, retention, usage totals) do not count as identified visitors.
const VISITOR_ID_PATTERN = /^murphy-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface TelemetryRuntime {
  isProd: boolean;
  mode: string;
  hostname: string | undefined;
}

export interface LocationTransform {
  attr: 'search' | 'hash';
  action: 'AllowOnlyKeys' | 'Replace';
  data: string[] | ((value: string) => string);
}

export interface NovusInitializeOptions {
  visitor?: { id: string };
  location?: { transforms: LocationTransform[] };
  [option: string]: unknown;
}

export interface NovusAgent {
  initialize?: (options?: NovusInitializeOptions) => void;
}

/**
 * Query parameters the app builds itself from fixed values: category id, sort field,
 * sort order and page number. Every other key is dropped from recorded URLs. That
 * deliberately removes `q` and `attribution` (free-text search typed by visitors, which
 * can contain personal or sensitive information) and the calculator-state parameters.
 */
export const ALLOWED_QUERY_KEYS = ['category_id', 'sort', 'order', 'page'];

/**
 * Legacy `#/route?query` links are rewritten to real paths by the router, but the
 * fragment can still be recorded first. Keep the route (`#/browse`) and drop any query
 * carried inside the fragment. Never throws: a throwing transform makes the SDK record
 * the untransformed URL.
 */
export function stripHashRouteQuery(hash: string): string {
  const value = String(hash ?? '');
  if (!value.startsWith('#/')) {
    return value;
  }
  const cut = value.indexOf('?');
  return cut === -1 ? value : value.slice(0, cut);
}

/**
 * Location API transforms, registered at initialize so they apply to every recorded URL.
 * `search` keeps only the allowlisted keys above. `hash` is rewritten rather than
 * cleared because the router still understands legacy `#/route` links.
 */
export const LOCATION_TRANSFORMS: LocationTransform[] = [
  { attr: 'search', action: 'AllowOnlyKeys', data: ALLOWED_QUERY_KEYS },
  { attr: 'hash', action: 'Replace', data: stripHashRouteQuery },
];

export function getTelemetryRuntime(): TelemetryRuntime {
  return {
    isProd: import.meta.env.PROD,
    mode: import.meta.env.MODE,
    hostname: typeof window !== 'undefined' ? window.location.hostname : undefined,
  };
}

/**
 * True only for the production build served from the canonical host (or the
 * production-mode test build). Shared by Sentry and the Novus agent.
 */
export function isCanonicalRuntime(runtime: TelemetryRuntime = getTelemetryRuntime()): boolean {
  return runtime.isProd && (runtime.mode === 'test' || runtime.hostname === CANONICAL_HOSTNAME);
}

function generateUuid(): string | null {
  if (typeof crypto === 'undefined') return null;
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto.getRandomValues !== 'function') return null;
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * This browser's stable, random visitor id, created on first use and kept in localStorage.
 * It identifies nothing about the person: it is generated here, never derived from
 * anything, and lives only in this browser. Giving visitors an id lets Novus count them
 * as identified, so funnels, retention and usage totals work for a site with no sign-in.
 *
 * Returns '' (the agent then falls back to its own anonymous id) when storage or
 * randomness is unavailable. An id that cannot be saved would change on every page load
 * and inflate visitor counts.
 */
export function getOrCreateVisitorId(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeLocalStorage(),
): string {
  if (!storage) return '';
  try {
    const stored = storage.getItem(VISITOR_ID_STORAGE_KEY);
    if (stored && VISITOR_ID_PATTERN.test(stored)) return stored;
    const uuid = generateUuid();
    if (!uuid) return '';
    const created = `murphy-${uuid}`;
    storage.setItem(VISITOR_ID_STORAGE_KEY, created);
    return created;
  } catch {
    // Storage can throw in private mode or when blocked.
    return '';
  }
}

/**
 * The visitor id the agent runs as, for the server to record a step that happens on a page with no agent (the
 * daily email confirmation). '' without analytics consent or off the canonical host, so no id is created or sent.
 */
export function getConsentedVisitorId(runtime: TelemetryRuntime = getTelemetryRuntime()): string {
  return hasConsent('analytics') && isCanonicalRuntime(runtime) ? getOrCreateVisitorId() : '';
}

function safeLocalStorage(): Storage | null {
  try {
    /* v8 ignore start -- SSR guard: window is always defined in the browser/jsdom */
    return typeof window !== 'undefined' ? window.localStorage : null;
    /* v8 ignore stop */
  } catch {
    return null;
  }
}

/**
 * Initialize the Novus agent once, as a pseudonymous visitor identified by a random id
 * kept in this browser (see getOrCreateVisitorId). The site has no sign-in, so there is
 * no identify() or clearSession() call. Location transforms keep visitor-typed query
 * text out of recorded URLs (they must be registered here: the install snippet does not
 * stub `pendo.location`).
 *
 * The visitor id is read only after the canonical-host check, so other hosts never
 * touch localStorage.
 *
 * @returns true when the agent was initialized, false when skipped.
 */
export function initializeNovusAgent(
  runtime: TelemetryRuntime = getTelemetryRuntime(),
  agent: NovusAgent | undefined = typeof window !== 'undefined' ? window.pendo : undefined,
  visitorId?: string,
): boolean {
  if (!isCanonicalRuntime(runtime) || typeof agent?.initialize !== 'function') {
    return false;
  }
  agent.initialize({
    visitor: { id: visitorId ?? getOrCreateVisitorId() },
    location: { transforms: LOCATION_TRANSFORMS },
  });
  return true;
}

/**
 * Defines the queueing `window.pendo` stub and adds the agent script (the vendor install snippet, moved out
 * of index.html so it cannot run before consent). Does nothing off the canonical host, or when the agent
 * is already present.
 *
 * @returns true when the script was added.
 */
export function loadNovusAgent(win: Window = window, doc: Document = document): boolean {
  // The agent key comes from the build (VITE_NOVUS_API_KEY, the NOVUS_API_KEY secret in deploy.yml), not from the
  // source, so a build without it (local, CI, previews) never loads the agent. The key still ends up in the
  // agent's script address in the page: the secret keeps it out of the repository, it does not hide it from visitors.
  const apiKey: string | undefined = import.meta.env.VITE_NOVUS_API_KEY;
  if (!apiKey || win.location.hostname !== CANONICAL_HOSTNAME) return false;
  const pendo = (win.pendo = win.pendo || {}) as Record<string, unknown> & { _q?: unknown[][] };
  if (pendo._q) return false;
  pendo._q = [];
  const queue = pendo._q;
  for (const method of NOVUS_METHODS) {
    pendo[method] = pendo[method] || ((...args: unknown[]) => {
      queue[method === 'initialize' ? 'unshift' : 'push']([method, ...args]);
    });
  }
  const script = doc.createElement('script');
  script.async = true;
  script.src = `https://cdn.pendo.io/agent/static/${apiKey}/pendo.js`;
  doc.head.appendChild(script);
  markLoaded('analytics');
  return true;
}

/** Loads and initializes the agent when the visitor has allowed analytics. */
export function startNovusAgent(
  runtime: TelemetryRuntime = getTelemetryRuntime(),
  win: Window = window,
  doc: Document = document,
): boolean {
  if (!hasConsent('analytics') || !isCanonicalRuntime(runtime)) return false;
  loadNovusAgent(win, doc);
  return initializeNovusAgent(runtime, win.pendo);
}
