// Web application constants

declare const process: { env: Record<string, string | undefined> } | undefined;

// Pagination
export const LAWS_PER_PAGE = 25;

// Component sizing (prevent layout shift)
export const LAW_CARD_MIN_HEIGHT = 400; // px - Space for 3 law cards (~120px each) + title (~40px)
export const LAW_CARD_ITEM_HEIGHT = 120; // px - Approximate height of each law card
export const WIDGET_CARD_COUNT = 3; // Number of laws to display in widget cards

// Site metadata
export const SITE_NAME = "Murphy's Law Archive";

/** Editorial display-name overrides for category slugs (cleaner titles without changing URLs) */
export const CATEGORY_DISPLAY_NAME_OVERRIDES: Record<string, string> = {
  'murphys-4x4-car-laws': "Murphy's 4x4 & Off-Road Laws",
  'murphys-helicopters-warfare-laws': "Murphy's Helicopter & Warfare Laws",
  'murphys-unformatted-character-sheets-laws': "Murphy's RPG Character Sheet Laws",
};

export function getCategoryDisplayName(slug: string, apiTitle: string): string {
  return CATEGORY_DISPLAY_NAME_OVERRIDES[slug] ?? apiTitle;
}

// Environment variable helper for Vite and Node.js (opts for testing)
export function getEnvVar(
  viteKey: string,
  nodeKey: string,
  defaultValue: string,
  opts?: { viteEnv?: Record<string, string | undefined>; nodeEnv?: Record<string, string | undefined> }
): string {
  const viteEnv = opts?.viteEnv ?? (import.meta.env as Record<string, string | undefined> | undefined);
  /* v8 ignore start -- Vite always provides import.meta.env; callers can inject viteEnv in tests. */
  if (viteEnv) {
    const value = viteEnv[viteKey];
    if (value !== undefined) return value;
  }
  /* v8 ignore stop */
  /* v8 ignore start -- Node-based SSG tooling always provides process.env; callers can inject nodeEnv in tests. */
  const nodeEnv = opts?.nodeEnv ?? (typeof process !== 'undefined' && process.env ? process.env : undefined);
  /* v8 ignore stop */
  if (nodeEnv) {
    const value = nodeEnv[nodeKey];
    if (value !== undefined) return value;
  }
  return defaultValue;
}

export const SITE_URL = getEnvVar('VITE_SITE_URL', 'SITE_URL', 'https://murphys-laws.com');
/**
 * Meta descriptions for the calculator pages. Single source for the prerendered
 * meta tags, the runtime metadata, and the JSON-LD. Keep unique, 150-160 characters.
 */
export const CALCULATOR_META_DESCRIPTIONS = {
  sodsLaw: "Rate urgency, complexity, importance, skill, and frequency to get an instant Sod's Law risk score for any task. Free, no signup needed, and results in seconds.",
  butteredToast: "Adjust fall height, gravity, overhang, butter, friction, and inertia to see the odds your buttered toast lands butter-side down. Free, instant simulator."
} as const;
/**
 * Head title and meta description of the Crane's Law article. The prerendered page (ssg.ts) and the app (main.ts)
 * both read them, because the app replaces the prerendered description once it runs and Google indexes that.
 */
export const CRANES_LAW_PAGE = {
  title: "Crane's Law: No Free Lunch",
  description: "Crane's Law means there is no such thing as a free lunch. Where the name comes from, the saloon origin of the saying, and its link to Murphy's Law."
} as const;
/**
 * Search-result snippets (head title and meta description) of the home page and of the two articles that earn most of
 * the impressions. `title` is the whole <title>, with no site-name suffix, because it is already near the length at which
 * a result truncates. The prerender (ssg.ts, web/index.html) and the app (main.ts and the views) all read or mirror these,
 * because the app replaces the prerendered tags once it runs and Google indexes that. tests/search-snippets.test.ts
 * pins all three places to the same text.
 */
export const HOME_PAGE_SNIPPET = {
  title: "Murphy's Law: Searchable Archive of Laws and Calculators",
  description: "Anything that can go wrong, will. Search thousands of Murphy's Laws, read the law of the day, and try the Sod's Law and buttered toast calculators."
} as const;
/** The site-wide description in the WebSite and home CollectionPage JSON-LD: always the home page meta description. */
export const SITE_DEFAULT_DESCRIPTION: string = HOME_PAGE_SNIPPET.description;
export const ORIGIN_STORY_SNIPPET = {
  title: "Origin of Murphy's Law: Who Coined It and When (1949)",
  description: "Captain Edward A. Murphy Jr. coined it in 1949 at Project MX981, after all 16 rocket-sled accelerometers were fitted wrong. Read the full story and timeline."
} as const;
export const SODS_LAW_VS_MURPHYS_SNIPPET = {
  title: "Sod's Law vs Murphy's Law: What's the Difference?",
  description: "Sod's Law is the British cousin of Murphy's Law: bad timing and everyday irritation rather than failure by design. See how they differ, then test your luck."
} as const;
export const SITE_DEFAULT_SOCIAL_IMAGE = `${SITE_URL}/social/home.png`;
export const SOCIAL_IMAGE_SOD = `${SITE_URL}/social/sods-calculator.png`;
export const SOCIAL_IMAGE_TOAST = `${SITE_URL}/social/buttered-toast-calculator.png`;

// API endpoints
export const API_BASE_URL = getEnvVar('VITE_API_URL', 'API_URL', '');
export const API_SHARE_CALCULATION_ENDPOINT = '/api/v1/share-calculation';

// Fetch defaults
export const DEFAULT_FETCH_HEADERS: Record<string, string> = {
  'Accept': 'application/json'
};

// Abort fetches that hang past this — browsers can otherwise wait ~60s on a
// dead connection, which lets duplicate widget fetches pile up across SPA
// navigations and surfaces as a delayed wave of NetworkErrors.
export const FETCH_TIMEOUT_MS = 10_000;

// Search autocomplete
export const SEARCH_AUTOCOMPLETE_DEBOUNCE_DELAY = 240; // ms

// Loading messages - randomly selected for variety
export const LOADING_MESSAGES = [
  // Playfully pessimistic
  'Loading... (what could go wrong?)',
  'Loading... (fingers crossed)',
  'Loading... (hopefully)',

  // Self-aware irony
  'Loading... (Murphy says this takes longer)',
  'Loading... (of course this is the slow part)',
  'Loading... (ironically, this is taking a while)',

  // Short & witty
  'Loading... probably',
  'Almost there... maybe',
  'Loading... predictably slow',

  // Murphy-themed
  'Loading... (what could possibly delay this?)',
  'Loading... (Murphy is watching)',
  'Loading... (this better work)',
  'Loading... (nothing ever goes smoothly)',
  'Loading... (naturally, this takes a moment)'
];

/**
 * Get a random loading message
 * @returns {string} A random loading message
 */
export function getRandomLoadingMessage(): string {
  // Index always valid: non-empty const array
  return LOADING_MESSAGES[Math.floor(Math.random() * LOADING_MESSAGES.length)]!;
}
