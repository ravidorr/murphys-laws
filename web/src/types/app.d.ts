/** A law record returned by the API */
export interface Law {
  id: number;
  text: string;
  title?: string;
  attribution?: string;
  category_id?: number | null;
  category_ids?: number[];
  category_slug?: string;
  category_name?: string;
  /** Editorial "In context" copy from the law's primary category (categories.law_context). */
  category_context?: string | null;
  slug?: string;
  upvotes?: number;
  downvotes?: number;
  score?: number;
  created_at?: string;
  updated_at?: string;
  author?: string;
  attributions?: Attribution[];
  submittedBy?: string;
  last_voted_at?: string;
  similarity?: number;
  match_type?: 'exact' | 'fuzzy';
  editorial?: LawEditorial;
  /** Single-law reads: published corollaries of this law, in the order they were linked (the original bullet order for imported laws). */
  corollaries?: Corollary[];
  /** Single-law reads: the published law this one is a corollary of, or null. */
  corollary_of?: CorollaryParent | null;
  /** List rows: id of the published law this one is a corollary of, or null. */
  corollary_of_id?: number | null;
  /** List rows: true when the law has an editorial note; absent otherwise. */
  has_editorial?: boolean;
}

/** A corollary as listed on its parent's law page. */
export interface Corollary {
  id: number;
  slug?: string | null;
  title: string | null;
  text: string;
  upvotes: number;
  downvotes: number;
}

/** The law a corollary belongs to, as shown in the corollary's banner and breadcrumb. */
export interface CorollaryParent {
  id: number;
  slug?: string | null;
  title: string | null;
  text: string;
}

/** A source behind a law's origin text. */
export interface LawSource {
  label: string;
  url: string;
  /** What the source backs up. */
  supports?: string;
}

export interface LawEditorial {
  explanation: string;
  practical_example: string;
  source_label: string;
  source_url: string;
  reviewed_at: string;
  /** Present only while no person has checked the explanation and example: the day an assistant wrote them (migration 030). */
  editorial_assistant_written_at?: string;
  /** Present only while no person has checked the origin text and sources. */
  origin_assistant_written_at?: string;
  /** Present only for laws with origin research (migration 027). */
  origin_status?: 'documented' | 'disputed' | 'unknown';
  origin_summary?: string;
  origin_caveat?: string;
  earliest_known?: string;
  sources?: LawSource[];
}

/** Attribution payload returned by the API */
export interface Attribution {
  name?: string | null;
  contact_type?: 'email' | 'url' | 'text' | null;
  contact_value?: string | null;
  note?: string | null;
}

/** A category record returned by the API. The primary display field is `title`. */
export interface Category {
  id: number;
  /** Primary display name from the API (e.g. "Murphy's Laws") */
  title: string;
  /** @deprecated Legacy alias for `title` -- prefer `title` in new code */
  name?: string;
  slug: string;
  description?: string;
  law_count?: number;
}

/** An HTMLElement with an optional cleanup method, used by components */
export interface CleanableElement extends HTMLElement {
  cleanup?: () => void;
}

/** Route information parsed from the current URL */
export interface RouteInfo {
  name: string;
  param: string | null;
}

/** Navigation callback signature */
export type OnNavigate = (page: string, param?: string) => void;

/** Paginated API response */
export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

/** Non-paginated list response */
export interface ListResponse<T> {
  data: T[];
}

/** Related-laws response from the API */
export interface RelatedLawsResponse {
  data: Law[];
  law_id: number;
}

/** Vote response from the API */
export interface VoteResponse {
  upvotes: number;
  downvotes: number;
}

/** Vote type */
export type VoteType = 'up' | 'down';

/** Theme preference */
export type Theme = 'light' | 'dark' | 'auto';

/** Effective (resolved) theme */
export type EffectiveTheme = 'light' | 'dark';

/** Feature flag definition */
export interface FeatureFlagDef {
  envKey: string;
  default: boolean;
  storageKey: string;
}

/** Feature state info (for debugging) */
export interface FeatureState {
  enabled: boolean;
  source: 'localStorage' | 'environment' | 'default' | 'unknown';
}

/** Search filters object */
export interface SearchFilters {
  q?: string;
  category_id?: string | number;
  attribution?: string;
}

/** Where an archive search started (reported to analytics as search_surface) */
export type SearchSurface = 'header' | 'home' | 'browse' | 'browse_advanced' | 'category_detail' | 'direct_url' | 'law_not_found';

/** Favorite law stored in localStorage */
export interface FavoriteLaw {
  /** number | string because DOM getAttribute() returns strings, while API returns numbers */
  id: number | string;
  text: string;
  title: string;
  attribution?: string;
  category_id?: number;
  category_slug?: string;
  savedAt: number;
}

/**
 * Route render function signature. On the first render, `prerendered` is the static page's main
 * element, detached from the page, so a view can fall back to it when its data fails to load.
 */
export type RouteRenderFn = (context: { param?: string | null; prerendered?: HTMLElement | null }) => HTMLElement;
