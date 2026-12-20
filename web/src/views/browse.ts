// Browse view - displays all laws with pagination and search
// Refactored to use shared law card renderer

import templateHtml from '@views/templates/browse.html?raw';
import { fetchLaws, fetchTopVoted } from '../utils/api.ts';
import { renderLoadingHTML } from '../components/loading.ts';
import { getRandomLoadingMessage, LAWS_PER_PAGE, WIDGET_CARD_COUNT } from '../utils/constants.ts';
import { addVotingListeners } from '../utils/voting.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { renderLawCards } from '../utils/law-card-renderer.ts';
import { initSharePopovers } from '../components/social-share.ts';
import { renderPagination } from '../utils/pagination.ts';
import { updateSearchInfo, hasActiveFilters } from '../utils/search-info.ts';
import { AdvancedSearch } from '../components/advanced-search.ts';
import { TopVoted } from '../components/top-voted.ts';
import { Trending } from '../components/trending.ts';
import { RecentlyAdded } from '../components/recently-added.ts';
import { triggerAdSense } from '../utils/ads.ts';
import { setExportContent, clearExportContent, ContentType } from '../utils/export-context.ts';
import { Breadcrumb } from '../components/breadcrumb.ts';
import { handleCopyAction } from '../utils/copy-actions.ts';
import { handleNavClick, addNavigationListener } from '../utils/navigation.ts';
import { updatePageMetadata } from '../utils/dom.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import { trackPendoEvent, getSearchProperties } from '@utils/pendo.ts';
import { submitPrefillUrl } from '../utils/submit-prefill.ts';
import type { CleanableElement, OnNavigate, SearchFilters, SearchSurface, Law } from '../types/app.ts';

const BROWSE_TITLE = "Browse All Murphy's Laws | Murphy's Law Archive";
const BROWSE_DESCRIPTION =
  "Search and filter the complete collection of Murphy's Laws. Find corollaries, technology laws, and everyday observations about the perversity of the universe.";

/** Analytics markers kept on the browse history entry (set by main.ts search navigation). */
interface BrowseHistoryState {
  searchSurface?: SearchSurface;
  searchTracked?: boolean;
}

function getBrowseHistoryState(): BrowseHistoryState {
  const state: unknown = history.state;
  return state && typeof state === 'object' ? state as BrowseHistoryState : {};
}

function parseBrowseParams(search: string): { filters: SearchFilters; sort: string; order: string; page: number } {
  const params = new URLSearchParams(search);
  const q = params.get('q') ?? '';
  const categoryId = params.get('category_id');
  const attribution = params.get('attribution') ?? '';
  const sort = params.get('sort') ?? (q ? 'relevance' : 'score');
  const order = params.get('order') ?? 'desc';
  const page = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1);
  const filters: SearchFilters = { q };
  if (categoryId) filters.category_id = /^\d+$/.test(categoryId) ? parseInt(categoryId, 10) : categoryId;
  if (attribution) filters.attribution = attribution;
  return { filters, sort, order, page };
}

function buildBrowseSearch(filters: SearchFilters, sort: string, order: string, page: number): string {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.category_id !== undefined && filters.category_id !== '') params.set('category_id', String(filters.category_id));
  if (filters.attribution) params.set('attribution', filters.attribution);
  const defaultSort = filters.q ? 'relevance' : 'score';
  if (sort && sort !== defaultSort) params.set('sort', sort);
  if (order && order !== 'desc') params.set('order', order);
  if (page > 1) params.set('page', String(page));
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function Browse({ searchQuery = '', onNavigate }: { searchQuery?: string; onNavigate: OnNavigate }): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'container page';

  const initial = parseBrowseParams(location.search);
  let currentPage = initial.page;
  let totalLaws = 0;
  let laws: Law[] = [];
  let currentFilters: SearchFilters = searchQuery ? { ...initial.filters, q: searchQuery } : initial.filters;
  let currentSort = searchQuery ? 'relevance' : initial.sort;
  let currentOrder = initial.order;
  let loadGeneration = 0;

  // A search that arrives through the URL (header/home search box or a shared link) is reported once its
  // results load; the history entry is then marked so back/forward and reloads don't count it again.
  const historyState = getBrowseHistoryState();
  let pendingSearchSurface: SearchSurface | null = hasActiveFilters(currentFilters) && !historyState.searchTracked
    ? historyState.searchSurface ?? 'direct_url'
    : null;
  let retrySearchSurface: SearchSurface | null = null;

  function trackSearchPerformed(
    surface: SearchSurface,
    filters: SearchFilters,
    sort: string,
    order: string,
    resultsCount: number
  ) {
    const searchProperties = { ...getSearchProperties(filters, sort), search_surface: surface };
    trackPendoEvent('search_performed', { ...searchProperties, order, results_count: resultsCount });
    if (resultsCount === 0) {
      trackPendoEvent('search_no_results', searchProperties);
    }
    history.replaceState({ ...getBrowseHistoryState(), searchTracked: true }, '');
  }

  // Report a law opened from Browse: from a discovery card (Top Voted, Trending, Recently Added) with its 1-based
  // rank in that card, or from the results list with its 1-based rank across pages. The empty search suggestions are not reported.
  function trackResultOpened(lawCard: HTMLElement, openMethod: 'card_click' | 'title_link' | 'law_page_cue' | 'keyboard') {
    const discoveryCard = lawCard.closest<HTMLElement>('[data-browse-section]');
    if (discoveryCard) {
      trackPendoEvent('search_result_opened', {
        search_surface: 'browse',
        browse_section: discoveryCard.dataset.browseSection,
        law_id: lawCard.dataset.lawId,
        result_position: Array.from(discoveryCard.querySelectorAll('.law-card-mini')).indexOf(lawCard) + 1,
        open_method: openMethod,
      });
      return;
    }
    const resultsList = lawCard.closest('#browse-laws-list');
    if (!resultsList) return;
    const pageIndex = Array.from(resultsList.querySelectorAll('.law-card-mini')).indexOf(lawCard);
    trackPendoEvent('search_result_opened', {
      ...getSearchProperties(currentFilters, currentSort),
      search_surface: 'browse',
      browse_section: 'results',
      law_id: lawCard.dataset.lawId,
      result_position: (currentPage - 1) * LAWS_PER_PAGE + pageIndex + 1,
      page: currentPage,
      results_count: totalLaws,
      has_filters: hasActiveFilters(currentFilters),
      open_method: openMethod,
    });
  }

  // Render law cards
  function renderLaws(laws: Law[], query?: string) {
    if (!laws || laws.length === 0) {
      // Offer the search panel's Clear action right next to the message when there is something to clear
      const clearFiltersButton = hasActiveFilters(currentFilters)
        ? `<button type="button" class="btn outline" data-action="clear-filters">
              <span class="icon" data-icon="clear" aria-hidden="true"></span>
              <span class="btn-text">Clear filters</span>
            </button>`
        : '';
      return `
        <div class="empty-state">
          <span class="icon empty-state-icon" data-icon="searchOff" aria-hidden="true"></span>
          <p class="empty-state-title">Murphy spared these results</p>
          <p class="empty-state-text">Try adjusting your search filters or clearing them to see more results.</p>
          <div class="not-found-actions">
            ${clearFiltersButton}
            <button class="btn" data-nav="submit">
              <span class="btn-text">Submit a Law</span>
              <span class="icon" data-icon="send" aria-hidden="true"></span>
            </button>
          </div>
        </div>
      `;
    }

    // Use shared law card renderer with search highlighting (eliminates ~30 lines of duplicate HTML).
    // Each card shows the whole law, so the "Read the full law" cue tells searchers there is more to open.
    return renderLawCards(laws, { searchQuery: query, showLawPageCue: true });
  }

  // A search that finds nothing still offers a few laws to open, since the discovery widgets are hidden while
  // searching. They sit outside the results list, so opening one is not reported as a search result.
  function showEmptySuggestions(generation: number) {
    if (laws.length > 0 || !hasActiveFilters(currentFilters)) return;
    fetchTopVoted(WIDGET_CARD_COUNT)
      .then((data) => {
        if (generation !== loadGeneration) return;
        const suggestions = data && Array.isArray(data.data) ? data.data.slice(0, WIDGET_CARD_COUNT) : [];
        if (suggestions.length === 0) return;
        const section = el.querySelector<HTMLElement>('#browse-empty-suggestions')!;
        const list = section.querySelector<HTMLElement>('[data-empty-suggestions-list]')!;
        list.innerHTML = renderLawCards(suggestions);
        hydrateIcons(list);
        initSharePopovers(list);
        section.hidden = false;
      })
      // Suggestions are a bonus: if they can't load, the empty state stands on its own
      .catch(() => undefined);
  }

  // Title the results card for what it holds: search matches or the full archive
  function updateResultsTitle() {
    const resultsTitle = el.querySelector('#browse-results-title')!;
    resultsTitle.innerHTML = hasActiveFilters(currentFilters)
      ? '<span class="accent-text">Search</span> Results'
      : '<span class="accent-text">All</span> Laws';
  }

  // Scroll past the intro and Advanced Search form to the results (below the header when it is pinned) and move
  // focus there. A load that was replaced, a page that is no longer mounted, or a visitor who has already scrolled
  // away from the top where the router left the page all keep their own position.
  function revealResults(generation: number) {
    if (generation !== loadGeneration || !el.isConnected || window.scrollY > 0) return;
    const resultsCard = el.querySelector('#browse-all-laws-card')!;
    const header = document.querySelector('header.sticky');
    // Only a pinned header covers the results; where it scrolls away (the legacy display) there is nothing to clear
    const headerHeight = header && getComputedStyle(header).position === 'sticky'
      ? header.getBoundingClientRect().height
      : 0;
    window.scrollTo({ top: resultsCard.getBoundingClientRect().top + window.scrollY - headerHeight });
    el.querySelector<HTMLElement>('#browse-results-title')!.focus({ preventScroll: true });
  }

  // Render the page
  async function render() {
    updatePageMetadata({ title: BROWSE_TITLE, description: BROWSE_DESCRIPTION, path: '/browse' });
    el.innerHTML = templateHtml;
    updateResultsTitle();
    await updateSearchInfo(el.querySelector('#browse-search-info'), currentFilters);

    const breadcrumbContainer = el.querySelector('#browse-breadcrumb')!;
    const breadcrumb = Breadcrumb({
      items: [{ label: 'Browse All Murphy\'s Laws' }],
      onNavigate
    });
    breadcrumbContainer.replaceChildren(breadcrumb!);

    const loadingPlaceholder = el.querySelector<HTMLElement>('.loading-placeholder p')!;
    loadingPlaceholder.textContent = getRandomLoadingMessage();
  }

  async function updateDisplay() {
    const cardText = el.querySelector('#browse-laws-list')!;
    cardText.setAttribute('aria-busy', 'false');
    cardText.innerHTML = `
      ${renderLaws(laws, currentFilters.q)}
      ${renderPagination(currentPage, totalLaws, LAWS_PER_PAGE)}
    `;
    hydrateIcons(cardText);
    initSharePopovers(cardText as HTMLElement);

    const resultCountEl = el.querySelector('#browse-result-count') as HTMLElement;
    if (totalLaws > 0) {
      const start = (currentPage - 1) * LAWS_PER_PAGE + 1;
      const end = Math.min(currentPage * LAWS_PER_PAGE, totalLaws);
      resultCountEl.textContent = `Showing ${start}-${end} of ${totalLaws} laws`;
      resultCountEl.hidden = false;
    } else {
      resultCountEl.textContent = '';
      resultCountEl.hidden = true;
    }

    updateResultsTitle();
    await updateSearchInfo(el.querySelector('#browse-search-info'), currentFilters);
  }

  // Load laws for current page
  async function loadPage(page: number, isRetry = false) {
    if (isRetry && retrySearchSurface) {
      pendingSearchSurface = retrySearchSurface;
    }
    retrySearchSurface = null;
    currentPage = page;
    const generation = ++loadGeneration;
    const requestFilters = { ...currentFilters };
    const requestSort = currentSort;
    const requestOrder = currentOrder;
    const requestSearchSurface = pendingSearchSurface;
    const revealAfterLoad = requestSearchSurface === 'header' || requestSearchSurface === 'home' || requestSearchSurface === 'law_not_found';

    const cardText = el.querySelector('#browse-laws-list')!;
    cardText.setAttribute('aria-busy', 'true');
    /* Disable pagination buttons before replacing content so they are still in DOM */
    el.querySelectorAll('.pagination button').forEach(btn => {
      btn.setAttribute('disabled', 'true');
    });
    cardText.innerHTML = renderLoadingHTML();
    // Clear the old suggestions with the section: hidden cards would still count for the j/k card shortcuts
    const emptySuggestions = el.querySelector<HTMLElement>('#browse-empty-suggestions')!;
    emptySuggestions.hidden = true;
    emptySuggestions.querySelector('[data-empty-suggestions-list]')!.replaceChildren();

    try {
      const offset = (page - 1) * LAWS_PER_PAGE;
      const data = await fetchLaws({
        limit: LAWS_PER_PAGE,
        offset,
        sort: requestSort,
        order: requestOrder,
        ...requestFilters
      });
      if (generation !== loadGeneration) return;

      laws = data && Array.isArray(data.data) ? data.data : [];
      totalLaws = data && Number.isFinite(data.total) ? data.total : laws.length;
      if (laws.length === 0 && hasActiveFilters(requestFilters)) {
        trackProductEvent('archive.no_results', { surface: 'browse' });
      }
      // Pagination and sort reloads leave this unset, so only new searches are reported
      if (requestSearchSurface) {
        trackSearchPerformed(requestSearchSurface, requestFilters, requestSort, requestOrder, totalLaws);
        pendingSearchSurface = null;
      }
      await updateDisplay();
      showEmptySuggestions(generation);
      // A search from the header, home or Law Not Found box lands on its matches (or the empty state), not on the page intro
      if (revealAfterLoad) revealResults(generation);

      // Register export content
      if (laws.length > 0) {
        setExportContent({
          type: ContentType.LAWS,
          title: hasActiveFilters(currentFilters) ? 'Search Results' : 'All Laws',
          data: laws,
          metadata: { total: totalLaws, filters: currentFilters, page: currentPage }
        });
      } else {
        clearExportContent();
      }

      if (laws.length > 0) triggerAdSense(cardText as HTMLElement);

      const search = buildBrowseSearch(currentFilters, currentSort, currentOrder, currentPage);
      history.replaceState(history.state ?? {}, '', `${location.pathname}${search}`);
    } catch {
      if (generation !== loadGeneration) return;
      /* v8 ignore else -- @preserve; only a newer load mutates pendingSearchSurface, and it returns above */
      if (pendingSearchSurface === requestSearchSurface) {
        pendingSearchSurface = null;
        retrySearchSurface = requestSearchSurface;
      }
      cardText.setAttribute('aria-busy', 'false');
      cardText.innerHTML = `
        <div class="empty-state">
          <span class="icon empty-state-icon" data-icon="error" aria-hidden="true"></span>
          <p class="empty-state-title">Of course something went wrong</p>
          <p class="empty-state-text">Ironically, Murphy's Laws couldn't be loaded right now. Please try again.</p>
          <button type="button" class="btn" data-action="retry">
            <span class="icon" data-icon="refresh" aria-hidden="true"></span>
            <span class="btn-text">Try Again</span>
          </button>
        </div>
      `;
      try {
        hydrateIcons(cardText);
      } catch (iconErr) {
        console.error('Failed to hydrate error state icons:', iconErr);
      }
      // The visitor searched from the header, home or Law Not Found box: show them the failure and its Try Again button
      if (revealAfterLoad) revealResults(generation);
    }
  }

  // Event delegation for navigation, copy actions, pagination, and law card clicks
  // Note: Voting is handled by addVotingListeners() utility
  el.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;

    if (t.closest('[data-action="retry"]')) {
      loadPage(currentPage, true);
      return;
    }

    // The empty state's Clear filters button reuses the search panel's Clear action
    if (t.closest('[data-action="clear-filters"]')) {
      el.querySelector<HTMLButtonElement>('#clear-btn')!.click();
      // The button is about to be replaced by the redrawn list, so keep keyboard focus on a stable control (WCAG 2.4.3)
      el.querySelector<HTMLInputElement>('#search-keyword')!.focus();
      return;
    }

    // Handle copy text/link actions (shared utility) - sync guard, async clipboard
    if (t.closest('[data-action="copy-text"]') || t.closest('[data-action="copy-link"]')) {
      void handleCopyAction(e, t);
      return;
    }

    // Handle navigation buttons and links (shared utility); a result's title link opens the law here
    const openedLink = t.closest('[data-nav="law"]');
    const titleLinkCard = openedLink?.closest<HTMLElement>('.law-card-mini');
    // The "Read the full law" cue is reported apart from the title link, so its effect can be judged on its own
    if (titleLinkCard) trackResultOpened(titleLinkCard, openedLink!.classList.contains('law-card-more-link') ? 'law_page_cue' : 'title_link');
    // Submitting from an empty search carries the search words to the form; navigate() keeps this URL
    if (t.closest('.empty-state [data-nav="submit"]') && currentFilters.q) {
      history.pushState({ name: 'submit' }, '', submitPrefillUrl(currentFilters.q));
    }
    if (handleNavClick(t, onNavigate)) {
      e.preventDefault();
      return;
    }

    // Handle page navigation (use closest so clicks on button inner span/icon still work)
    const pageBtn = t.closest('button[data-page]');
    if (pageBtn && !pageBtn.hasAttribute('disabled')) {
      const pageAttr = pageBtn.getAttribute('data-page');
      if (pageAttr) {
        const page = parseInt(pageAttr, 10);
        if (!isNaN(page) && page > 0) {
          trackProductEvent('archive.pagination', { surface: 'browse', action: page > currentPage ? 'next' : 'previous' });
          loadPage(page);
        }
      }
      return;
    }

    // Handle law card clicks
    const lawCard = t.closest('.law-card-mini') as HTMLElement | null;
    if (lawCard && lawCard.dataset.lawId) {
      // Don't navigate if clicking on interactive elements (buttons for voting, favorites, share)
      if (t.closest('button, a')) return;
      trackProductEvent('archive.result_open', { surface: 'browse' });
      trackResultOpened(lawCard, 'card_click');
      onNavigate('law', lawCard.dataset.lawId);
      return;
    }
  });

  // Keyboard navigation for law cards (WCAG 2.1.1) - shared utility
  addNavigationListener(el, onNavigate, (lawCard) => trackResultOpened(lawCard, 'keyboard'));

  // Initial render and load (catch so rejections don't trigger global error banner)
  void render().catch((err) => {
    console.error('Browse initial render failed:', err);
  });

  // Add voting listeners using shared utility (replaces 35 lines of duplicate code)
  addVotingListeners(el);

  // Function to update widgets visibility based on search state
  function updateWidgetsVisibility() {
    const widgetsContainer = el.querySelector<HTMLElement>('[data-widgets]')!;
    if (hasActiveFilters(currentFilters)) {
      widgetsContainer.setAttribute('hidden', '');
    } else {
      widgetsContainer.removeAttribute('hidden');
    }
  }

  const searchComponent = AdvancedSearch({
    initialFilters: currentFilters,
    onSearch: (filters) => {
      currentFilters = filters;
      currentSort = filters.q ? 'relevance' : 'score';
      currentOrder = 'desc';
      // Clearing the form also calls onSearch({}), which isn't a search, so it is neither tracked nor reported
      if (hasActiveFilters(filters)) {
        trackProductEvent('archive.search', { surface: 'browse', result: 'submitted' });
        pendingSearchSurface = 'browse_advanced';
      } else {
        pendingSearchSurface = null;
      }
      updateWidgetsVisibility();
      currentPage = 1;
      loadPage(1);
    }
  });
  el.querySelector('#advanced-search-container')!.appendChild(searchComponent);

  const widgetsContainer = el.querySelector<HTMLElement>('[data-widgets]')!;
  const seenWidgetLawIds = new Set<number>();
  // Each discovery card names its section, so a law opened from it is reported with the card it came from
  const discoveryCards = [
    [TopVoted({ seenIds: seenWidgetLawIds }), 'top_voted'],
    [Trending({ seenIds: seenWidgetLawIds }), 'trending'],
    [RecentlyAdded({ seenIds: seenWidgetLawIds }), 'recently_added'],
  ] as const;
  discoveryCards.forEach(([card, section]) => {
    card.dataset.browseSection = section;
    widgetsContainer.appendChild(card);
  });

  updateWidgetsVisibility();

  const sortSelect = el.querySelector<HTMLSelectElement>('#sort-select')!;
  const sortValue = `${currentSort}-${currentOrder}`;
  sortSelect.value = sortValue;
  sortSelect.addEventListener('change', (e) => {
    const value = (e.target as HTMLSelectElement).value;
    const [sort, order] = value.split('-') as [string, string];
    currentSort = sort;
    currentOrder = order;
    pendingSearchSurface = null;
    currentPage = 1;
    loadPage(1);
  });

  void loadPage(currentPage);

  // Cleanup function to clear export content on unmount
  (el as CleanableElement).cleanup = () => {
    clearExportContent();
  };

  return el;
}
