// What the law page's Law Not Found state adds to its message: a search box started with the words of the
// missing address, and a few suggested laws. A chunk of its own (law-detail.ts imports it when the state first
// shows), so this code stays out of the initial bundle.

import { fetchLaws, fetchTopVoted } from '../utils/api.ts';
import { SearchAutocomplete } from '../components/search-autocomplete.ts';
import { renderNotFoundLaws, NOT_FOUND_LAW_COUNT } from '@utils/not-found-content.ts';
import type { SearchFilters, SearchSurface } from '../types/app.ts';

/**
 * The words of a law address, to start a search with when no law has it: "anything-that-can-go-wrong" gives
 * "anything that can go wrong". An id names no words, so it gives ''. Exported for testing.
 */
export function getLawIdSearchTerms(lawId: string): string {
  if (!lawId) return '';
  let decoded = lawId;
  try {
    decoded = decodeURIComponent(lawId);
  } catch {
    // A malformed escape keeps the address as it came
  }
  if (/^\s*\d+\s*$/.test(decoded)) return '';
  return decoded.replace(/[\s_+-]+/g, ' ').trim();
}

/**
 * Search words in a missing law's address (its slug), so the Law Not Found state can suggest laws close to it:
 * the words of `getLawIdSearchTerms` without short words, numbers and anything past the fifth word.
 * Empty for a numeric ID, which says nothing about the law. Exported for testing.
 */
export function getLawSearchWords(lawId: string): string {
  return getLawIdSearchTerms(lawId)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2 && !/^\d+$/.test(word))
    .slice(0, 5)
    .join(' ');
}

// The Law Not Found state's markup lives here, not in the law page template, so the initial bundle does not carry it
const NOT_FOUND_HTML = '<div class="card card--section"><div class="card-body"><div class="empty-state"><div class="empty-state-icon"><span class="icon" data-icon="searchOff" aria-hidden="true"></span></div><h2 class="empty-state-title"><span class="accent-text">Law</span> Not Found</h2><p class="empty-state-text">The law you\'re looking for doesn\'t exist or may have been removed. But don\'t worry, there are plenty more laws where that came from.</p><p class="not-found-quote">"If anything can go wrong, it will... including this link."</p><div class="not-found-search"><form action="/browse" method="get" role="search" class="not-found-search-form" aria-label="Search the archive" data-law-not-found-search><input type="search" name="q" class="form-control" placeholder="Search laws..." aria-label="Search laws"><button type="submit" class="btn"><span class="icon" data-icon="search" aria-hidden="true"></span><span class="btn-text">Search</span></button></form></div><div class="not-found-actions"><button type="button" class="btn" data-action="retry-law"><span class="icon" data-icon="refresh" aria-hidden="true"></span><span class="btn-text">Try Again</span></button><a href="/" class="btn outline" data-nav="home"><span class="icon" data-icon="home" aria-hidden="true"></span><span class="btn-text">Go Home</span></a><button type="button" class="btn" data-nav="browse"><span class="btn-text">Browse All Laws</span><span class="icon" data-icon="list" aria-hidden="true"></span></button></div></div><section class="not-found-laws-section" aria-labelledby="law-not-found-laws-title" data-not-found-laws-section hidden><h3 id="law-not-found-laws-title" class="not-found-laws-title"><span class="accent-text">Try</span> one of these laws instead</h3><div class="not-found-laws" data-not-found-laws></div></section></div></div>';

export interface NotFoundExtras {
  /** Renders the Law Not Found state with its search box, then adds the suggested laws once loaded. The caller hydrates the icons. */
  show: () => void;
  /** Removes the search box's autocomplete listener. Safe to repeat. */
  cleanup: () => void;
}

interface NotFoundExtrasOptions {
  el: HTMLElement;
  lawId: string;
  onNavigate: (page: string, param?: string) => void;
  onSearch?: (filters: SearchFilters, surface?: SearchSurface) => void;
  /** True while the Law Not Found state is on screen: a retry may have hidden it, or the view may be gone. */
  isShown: () => boolean;
  isUnmounted: () => boolean;
}

export function createNotFoundExtras({ el, lawId, onNavigate, onSearch, isShown, isUnmounted }: NotFoundExtrasOptions): NotFoundExtras {
  // A missing law is a dead end, so the state suggests a few laws: ones that match the words in the missing
  // law's address, or the top-voted laws when there are none. Loaded once per view, so a retry doesn't fetch
  // them again, unless the API failed: then the next attempt asks again. Suggestions are a bonus: if the API
  // fails, the section stays hidden and the failure is logged.
  let suggestedLawsHtml: Promise<string> | null = null;

  async function loadSuggestedLaws(): Promise<string> {
    const words = getLawSearchWords(lawId);
    if (words) {
      try {
        const { data } = await fetchLaws({ q: words, limit: NOT_FOUND_LAW_COUNT, sort: 'relevance' });
        if (data.length > 0) return renderNotFoundLaws(data);
      } catch (error) {
        // The top-voted laws may still load
        console.error('Law Not Found suggestions failed to load', error);
      }
    }
    try {
      const { data } = await fetchTopVoted(NOT_FOUND_LAW_COUNT);
      return renderNotFoundLaws(data);
    } catch (error) {
      console.error('Law Not Found suggestions failed to load', error);
      return '';
    }
  }

  function showSuggestedLaws() {
    const request = (suggestedLawsHtml ??= loadSuggestedLaws());
    void request.then((html) => {
      if (!html && suggestedLawsHtml === request) suggestedLawsHtml = null;
      if (!html || !isShown()) return;
      const section = el.querySelector('[data-not-found] [data-not-found-laws-section]');
      const list = section?.querySelector('[data-not-found-laws]');
      /* v8 ignore start -- @preserve; NOT_FOUND_HTML always holds the section and its list */
      if (!section || !list) return;
      /* v8 ignore stop */
      list.innerHTML = html;
      section.removeAttribute('hidden');
    });
  }

  // The search is started with the words of the address the visitor followed, so an outdated link can still
  // lead to the law they meant. Suggestions come from the same autocomplete as the header.
  let searchCleanup: (() => void) | null = null;

  function cleanup() {
    searchCleanup?.();
    searchCleanup = null;
  }

  function setUpSearch() {
    // `show` has just rendered the box, and it never renders into a view that is gone
    const input = el.querySelector<HTMLInputElement>('[data-law-not-found-search] input[name="q"]')!;
    input.value = getLawIdSearchTerms(lawId);
    searchCleanup = SearchAutocomplete({
      inputElement: input,
      listboxId: 'law-not-found-search-listbox',
      onSelect: (law) => {
        onNavigate('law', String(law.id));
      },
    }).cleanup;
    input.form!.addEventListener('submit', (e) => {
      e.preventDefault();
      const query = input.value.trim();
      if (query && onSearch) onSearch({ q: query }, 'law_not_found');
      else onNavigate('browse');
    });
  }

  return {
    show() {
      cleanup();
      const state = el.querySelector('[data-not-found]');
      /* v8 ignore next -- @preserve; the component template always holds the state's container */
      if (!state || isUnmounted()) return;
      state.innerHTML = NOT_FOUND_HTML;
      setUpSearch();
      showSuggestedLaws();
    },
    cleanup,
  };
}
