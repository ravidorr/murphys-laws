/**
 * Pendo Track Events helper.
 *
 * Sends client-side Track Events through the Pendo agent (`window.pendo.track`).
 * The agent attaches the visitor, account, URL and timestamp itself, so callers
 * only pass event-specific properties. Calls are no-ops when the agent is not
 * loaded (local dev, tests, blocked script) and never throw into app code.
 */
import type { SearchFilters } from '../types/app.d.ts';
import { getEntryProperties } from './entry-context.ts';

/**
 * Track Event names registered in Pendo. Pendo matches these exactly
 * (case-sensitive), so never rename them without updating Pendo too.
 */
export type PendoTrackEventName =
  | 'search_performed'
  | 'search_no_results'
  | 'search_result_opened'
  | 'search_suggestion_selected'
  | 'categories_filtered'
  | 'law_voted'
  | 'law_vote_failed'
  | 'law_shared'
  | 'law_not_found'
  | 'law_load_failed'
  | 'law_favorite_toggled'
  | 'related_law_opened'
  | 'favorites_cleared'
  | 'favorites_viewed'
  | 'favorite_law_opened'
  | 'calculator_viewed'
  | 'calculator_used'
  | 'calculator_result_shared'
  | 'law_submitted'
  | 'law_submission_failed'
  | 'law_corollary_added'
  | 'law_corollary_submitted'
  | 'law_corollary_submission_failed'
  | 'law_duplicate_detected'
  | 'law_source_suggested'
  | 'law_source_suggestion_failed'
  | 'email_signup_requested'
  | 'email_signup_failed'
  | 'experiment_exposed'
  | 'home_law_opened'
  | 'content_exported'
  | 'content_export_failed'
  | 'export_format_selected'
  | 'export_menu_dismissed'
  | 'pwa_install_prompt_responded'
  | 'pwa_installed'
  | 'theme_changed'
  | 'article_cta_clicked';

export type PendoPropertyValue = string | number | boolean | null | undefined;
export type PendoTrackProperties = Record<string, PendoPropertyValue>;

// Bound individual string values; this does not enforce a total serialized payload limit.
const MAX_STRING_LENGTH = 100;

function truncate(value: string): string {
  return value.length > MAX_STRING_LENGTH ? value.slice(0, MAX_STRING_LENGTH) : value;
}

/**
 * Send a Track Event to Pendo. Empty (null/undefined) and non-finite values are
 * dropped and long strings are truncated.
 */
export function trackPendoEvent(name: PendoTrackEventName, properties: PendoTrackProperties = {}): void {
  /* v8 ignore start -- SSR guard: window is always defined in the browser/jsdom */
  const pendo = typeof window !== 'undefined' ? window.pendo : undefined;
  /* v8 ignore stop */
  if (!pendo || typeof pendo.track !== 'function') return;

  const payload: Record<string, string | number | boolean> = { ...getEntryProperties() };
  Object.entries(properties).forEach(([key, value]) => {
    if (value === null || value === undefined) return;
    if (typeof value === 'number' && !Number.isFinite(value)) return;
    payload[key] = typeof value === 'string' ? truncate(value) : value;
  });

  try {
    pendo.track(name, payload);
  } catch {
    // Analytics must never break the user flow.
  }
}

/** Current path without query string, for events that need page context as a property. */
export function getPagePath(): string {
  /* v8 ignore start -- SSR guard: window is always defined in the browser/jsdom */
  return typeof window !== 'undefined' ? window.location.pathname : '';
  /* v8 ignore stop */
}

/** Normalizes free text for local comparisons; do not send its return value to Pendo. */
export function normalizeQuery(query: string | null | undefined): string {
  return truncate((query ?? '').trim().replace(/\s+/g, ' ').toLowerCase());
}

/** Privacy-safe metadata for a free-text query. */
export function getQueryProperties(query: string | null | undefined): Pick<PendoTrackProperties, 'query_length' | 'query_token_count'> {
  const normalized = (query ?? '').trim().replace(/\s+/g, ' ');
  return {
    query_length: normalized.length,
    query_token_count: normalized ? normalized.split(' ').length : 0,
  };
}

/** Search context shared by the search_* events. */
export function getSearchProperties(filters: SearchFilters, sort: string): PendoTrackProperties {
  const query = filters.q ?? '';
  const categoryId = filters.category_id;
  return {
    ...getQueryProperties(query),
    category_id: categoryId !== undefined && categoryId !== '' ? String(categoryId) : undefined,
    attribution: filters.attribution || undefined,
    sort,
  };
}

/** Message of a caught error, for an error_message property. */
export function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Ordered rules mapping the user-facing messages from utils/request.ts (and the
// API's JSON error bodies) to a stable error type.
const REQUEST_ERROR_TYPES: ReadonlyArray<readonly [RegExp, string]> = [
  [/rate limit/i, 'rate_limited'],
  [/timed out|timeout/i, 'timeout'],
  [/network error|failed to fetch|load failed/i, 'network'],
  [/invalid response|non-json/i, 'invalid_response'],
  [/server encountered an error|internal server error/i, 'server_error'],
  [/not found|couldn't find/i, 'not_found'],
  [/already listed|repeats the law|most a law can have/i, 'duplicate_or_full'],
  [/permission/i, 'forbidden'],
  [/must be|is required|invalid/i, 'validation'],
];

/** Classify a failed API request for analytics (e.g. 'rate_limited', 'timeout', 'validation'). */
export function getRequestErrorType(error: unknown): string {
  const message = getErrorMessage(error);
  const match = REQUEST_ERROR_TYPES.find(([pattern]) => pattern.test(message));
  return match ? match[1] : 'unknown';
}
