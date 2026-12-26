// Category Detail view - displays laws for a specific category

import * as Sentry from '@sentry/browser';
import templateHtml from '@views/templates/category-detail.html?raw';
import { fetchLaws } from '../utils/api.ts';
import { renderLoadingHTML } from '../components/loading.ts';
import { getRandomLoadingMessage, LAWS_PER_PAGE } from '../utils/constants.ts';
import { addVotingListeners } from '../utils/voting.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { renderLawCards } from '../utils/law-card-renderer.ts';
import { initSharePopovers } from '../components/social-share.ts';
import { renderPagination } from '../utils/pagination.ts';
import { setJsonLd, setCategoryItemListSchema } from '@modules/structured-data.ts';
import { SITE_URL, SITE_NAME, getCategoryDisplayName } from '@utils/constants.ts';
import { fetchCategories } from '../utils/api.ts'; // To get category title for structured data
import { triggerAdSense } from '../utils/ads.ts';
import { stripMarkdownFootnotes } from '../utils/sanitize.ts';
import { handleCopyAction } from '../utils/copy-actions.ts';
import { handleNavClick, addNavigationListener } from '../utils/navigation.ts';
import { setExportContent, clearExportContent, ContentType } from '../utils/export-context.ts';
import { updatePageMetadata } from '@utils/dom.ts';
import { Breadcrumb } from '../components/breadcrumb.ts';
import { AdvancedSearch } from '../components/advanced-search.ts';
import { updateSearchInfo } from '../utils/search-info.ts';
import { getCategoryHubLinks, renderInternalLinkList } from '@utils/internal-links.ts';
import { trackPendoEvent, getSearchProperties } from '@utils/pendo.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import { forceRender } from '../router.ts';
import type { CleanableElement, OnNavigate, SearchFilters, Law } from '../types/app.ts';

function parseCategoryParams(search: string): { page: number; sort: string; order: string } {
  const params = new URLSearchParams(search);
  const page = Math.max(1, parseInt(params.get('page') ?? '1', 10) || 1);
  const sort = params.get('sort') ?? 'score';
  const order = params.get('order') ?? 'desc';
  return { page, sort, order };
}

function buildCategorySearch(page: number, sort: string, order: string): string {
  const params = new URLSearchParams();
  if (page > 1) params.set('page', String(page));
  if (sort && sort !== 'score') params.set('sort', sort);
  if (order && order !== 'desc') params.set('order', order);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function CategoryDetail({ categoryId, onNavigate }: { categoryId: string; onNavigate: OnNavigate }): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'container page';
  el.setAttribute('aria-live', 'polite');

  /* v8 ignore next -- SSR guard: location is always defined in browser/jsdom */
  const initialParams = typeof location !== 'undefined' ? parseCategoryParams(location.search) : { page: 1, sort: 'score', order: 'desc' };
  let currentPage = initialParams.page;
  let totalLaws = 0;
  let laws: Law[] = [];
  let categoryTitle = 'Category'; // Default title
  let categoryDescription = ''; // Category description
  let currentFilters: SearchFilters = { category_id: categoryId };
  let currentSort = initialParams.sort;
  let currentOrder = initialParams.order;
  let categoryNumericId: number | null = null; // Will be set after fetching category details
  // Set by the in-category search form; pagination and sort reloads leave it false
  let pendingSearch = false;
  let retryPendingSearch = false;
  let loadGeneration = 0;
  // The search component is created after an async request, so the router never sees its own cleanup: this view
  // removes the component's WebMCP tool itself, and builds no component once the visitor has left
  let removeSearchTool: () => void = () => {};
  let left = false;

  // Format the page title, avoiding double "Laws" (e.g., "Murphy's Laws's Laws")
  // Always wraps only the first word (typically "Murphy's") in accent color
  function formatPageTitle(title: string) {
    const endsWithLaws = title.endsWith('Laws') || title.endsWith('laws');
    const words = title.split(' ');
    
    // Wrap only the first word in accent (typically "Murphy's")
    const accentPart = `<span class="accent-text">${words[0]}</span>`;
    const restPart = words.slice(1).join(' ');
    
    if (words.length === 1) {
      // Single word title
      return endsWithLaws ? accentPart : `${accentPart}'s Laws`;
    }
    
    if (endsWithLaws) {
      // Title already ends with "Laws", use as-is
      return `${accentPart} ${restPart}`;
    }
    
    // Add "'s Laws" to the end
    return `${accentPart} ${restPart}'s Laws`;
  }

  // Render law cards
  function renderLaws(laws: Law[], query?: string) {
    if (!laws || laws.length === 0) {
      if (currentFilters.q || currentFilters.attribution) {
        return `
          <div class="empty-state">
            <span class="icon empty-state-icon" data-icon="searchOff" aria-hidden="true"></span>
            <p class="empty-state-title">No laws match your search</p>
            <p class="empty-state-text">Nothing in this category matches your search. Clear it to see every law in this category, or submit the law you were looking for.</p>
            <div class="not-found-actions">
              <button type="button" class="btn outline" data-action="clear-search">
                <span class="btn-text">Clear search</span>
              </button>
              <button class="btn" data-nav="submit">
                <span class="btn-text">Submit a Law</span>
                <span class="icon" data-icon="send" aria-hidden="true"></span>
              </button>
            </div>
          </div>
        `;
      }

      return `
        <div class="empty-state">
          <span class="icon empty-state-icon" data-icon="searchOff" aria-hidden="true"></span>
          <p class="empty-state-title">No laws found</p>
          <p class="empty-state-text">No laws have been submitted for this category yet. Try adjusting your search filters.</p>
          <button class="btn mt-4" data-nav="submit">
            <span class="btn-text">Submit a Law</span>
            <span class="icon" data-icon="send" aria-hidden="true"></span>
          </button>
        </div>
      `;
    }

    // Use shared law card renderer with search highlighting
    return renderLawCards(laws, { searchQuery: query, showLawPageCue: true });
  }

  // Render the page structure
  function render() {
    el.innerHTML = templateHtml;

    el.querySelector('#category-detail-title')!.innerHTML = formatPageTitle(categoryTitle);

    const loadingPlaceholder = el.querySelector('.loading-placeholder p');
    /* v8 ignore next -- loadingPlaceholder is always present in the template */
    if (loadingPlaceholder) loadingPlaceholder.textContent = getRandomLoadingMessage();
  }

  async function updateDisplay() {
    const cardText = el.querySelector('#category-laws-list')!;
    cardText.setAttribute('aria-busy', 'false');
    cardText.innerHTML = `
      ${renderLaws(laws, currentFilters.q)}
      ${renderPagination(currentPage, totalLaws, LAWS_PER_PAGE)}
    `;
    hydrateIcons(cardText);
    initSharePopovers(cardText as HTMLElement);

    if (laws.length > 0) triggerAdSense(el);

    const resultCountEl = el.querySelector('#category-result-count') as HTMLElement;
    if (totalLaws > 0) {
      const start = (currentPage - 1) * LAWS_PER_PAGE + 1;
      const end = Math.min(currentPage * LAWS_PER_PAGE, totalLaws);
      resultCountEl.textContent = `Showing ${start}-${end} of ${totalLaws} laws`;
      resultCountEl.hidden = false;
    } else {
      resultCountEl.textContent = '';
      resultCountEl.hidden = true;
    }

    await updateSearchInfo(el.querySelector('#category-search-info'), currentFilters);
    // Update breadcrumbs and structured data after category title is loaded
    updateStructuredData();
  }

  // Report a law opened from the category's law list with its 1-based rank across pages, the same way Browse does
  function trackLawOpened(lawCard: HTMLElement, openMethod: 'card_click' | 'title_link' | 'law_page_cue' | 'keyboard') {
    const lawsList = lawCard.closest('#category-laws-list');
    if (!lawsList) return;
    const pageIndex = Array.from(lawsList.querySelectorAll('.law-card-mini')).indexOf(lawCard);
    trackPendoEvent('search_result_opened', {
      ...getSearchProperties(currentFilters, currentSort),
      search_surface: 'category_detail',
      law_id: lawCard.dataset.lawId,
      result_position: (currentPage - 1) * LAWS_PER_PAGE + pageIndex + 1,
      page: currentPage,
      results_count: totalLaws,
      has_filters: Boolean(currentFilters.q || currentFilters.attribution),
      open_method: openMethod,
    });
  }

  function invalidatePendingLoad() {
    loadGeneration++;
    pendingSearch = false;
    retryPendingSearch = false;
  }

  // Load laws for current page
  async function loadPage(page: number, isRetry = false) {
    if (isRetry && retryPendingSearch) {
      pendingSearch = true;
    }
    retryPendingSearch = false;
    currentPage = page;
    const generation = ++loadGeneration;
    const requestFilters = { ...currentFilters };
    const requestSort = currentSort;
    const requestOrder = currentOrder;
    const shouldTrackSearch = pendingSearch;
    const requestCategoryNumericId = categoryNumericId;

    const cardText = el.querySelector('#category-laws-list')!;
    cardText.setAttribute('aria-busy', 'true');
    el.querySelectorAll('.pagination button').forEach(btn => {
      btn.setAttribute('disabled', 'true');
    });
    cardText.innerHTML = renderLoadingHTML();

    try {
      const offset = (page - 1) * LAWS_PER_PAGE;
      const params: Record<string, string | number> = {
        limit: LAWS_PER_PAGE,
        offset,
        sort: requestSort,
        order: requestOrder,
        ...requestFilters
      };

      // If we have the numeric ID, use it; otherwise use slug
      if (requestCategoryNumericId) {
        params.category_id = requestCategoryNumericId;
      } else {
        const numericId = parseInt(categoryId, 10);
        if (!isNaN(numericId) && numericId > 0) {
          params.category_id = numericId;
        } else {
          params.category_slug = categoryId;
        }
      }

      const data = await fetchLaws(params);
      if (generation !== loadGeneration) return;

      laws = data && Array.isArray(data.data) ? data.data : [];
      totalLaws = data && Number.isFinite(data.total) ? data.total : laws.length;
      if (shouldTrackSearch) {
        pendingSearch = false;
        const searchProperties = { ...getSearchProperties(requestFilters, requestSort), search_surface: 'category_detail' };
        trackPendoEvent('search_performed', { ...searchProperties, order: requestOrder, results_count: totalLaws });
        if (totalLaws === 0) {
          trackPendoEvent('search_no_results', searchProperties);
        }
      }
      await updateDisplay();

      // Register export content for this category
      if (laws.length > 0) {
        setExportContent({
          type: ContentType.LAWS,
          title: categoryTitle,
          data: laws,
          metadata: { total: totalLaws, categoryId, page: currentPage }
        });
      } else {
        clearExportContent();
      }

      /* v8 ignore next -- SSR guard: history is always defined in browser/jsdom */
      if (typeof history !== 'undefined' && history.replaceState) {
        const search = buildCategorySearch(currentPage, currentSort, currentOrder);
        history.replaceState(history.state ?? {}, '', `${location.pathname}${search}`);
      }
    } catch {
      if (generation !== loadGeneration) return;
      if (shouldTrackSearch) {
        pendingSearch = false;
        retryPendingSearch = true;
      }
      cardText.setAttribute('aria-busy', 'false');
      cardText.innerHTML = `
        <div class="empty-state">
          <span class="icon empty-state-icon" data-icon="error" aria-hidden="true"></span>
          <p class="empty-state-title">Of course something went wrong</p>
          <p class="empty-state-text">Ironically, Murphy's Laws for this category couldn't be loaded right now. Please try again.</p>
          <button type="button" class="btn" data-action="retry">
            <span class="icon" data-icon="refresh" aria-hidden="true"></span>
            <span class="btn-text">Try Again</span>
          </button>
        </div>
      `;
      hydrateIcons(cardText);
    }
  }

  // Fetch category details to get title for display and structured data
  async function fetchCategoryDetails() {
    try {
      const data = await fetchCategories();
      let category;
      const numericId = parseInt(categoryId, 10);
      
      if (!isNaN(numericId) && numericId > 0) {
        category = data.data.find(cat => String(cat.id) === String(categoryId));
      } else {
        category = data.data.find(cat => cat.slug === categoryId);
      }

      if (category) {
        categoryTitle = getCategoryDisplayName(category.slug, stripMarkdownFootnotes(category.title));
        categoryDescription = category.description || '';
        categoryNumericId = category.id;

        currentFilters.category_id = category.id;

        el.querySelector('#category-detail-title')!.innerHTML = formatPageTitle(categoryTitle);
        const descEl = el.querySelector('#category-description')!;
        descEl.textContent = categoryDescription || 'All laws within this category.';
        const hubLinksEl = el.querySelector('[data-category-hub-links]');
        if (hubLinksEl) {
          hubLinksEl.innerHTML = renderInternalLinkList(getCategoryHubLinks(category.slug));
        }

        // Not after the visitor has left: the title and canonical are the next page's by then
        if (!left) {
          updatePageMetadata({
            title: `${categoryTitle} | ${SITE_NAME}`,
            description: categoryDescription || `Browse all Murphy's Laws related to ${categoryTitle}. Discover witty observations and corollaries in this category.`,
            path: `/category/${category.slug}`
          });
        }

        const breadcrumbContainer = el.querySelector('#category-breadcrumb')!;
        const breadcrumb = Breadcrumb({
          items: [
            { label: 'Categories', nav: 'categories', href: '/categories' },
            { label: categoryTitle }
          ],
          onNavigate
        });
        if (breadcrumb) breadcrumbContainer.replaceChildren(breadcrumb);

        // Building the component registers its agent tool under a global name; after the visitor has moved on
        // that would replace the tool of the page they are on now
        if (left) return;

        const searchComponent = AdvancedSearch({
          initialFilters: { category_id: category.id },
          defaultCategoryId: category.id,
          onSearch: (filters) => {
            const isCurrentCategory = String(filters.category_id) === String(category.id);
            const hasTextFilter = Boolean(filters.q || filters.attribution);

            if (isCurrentCategory) {
              currentFilters = { ...filters, category_id: category.id };
              pendingSearch = hasTextFilter;
              loadPage(1);
              return;
            }

            if (filters.category_id && !hasTextFilter) {
              invalidatePendingLoad();
              const pickedCategory = data.data.find(candidate => String(candidate.id) === String(filters.category_id));
              const pickedCategoryId = pickedCategory?.id ?? filters.category_id;
              trackPendoEvent('search_performed', {
                ...getSearchProperties({ category_id: pickedCategoryId }, currentSort),
                search_surface: 'category_detail'
              });
              onNavigate('category', pickedCategory?.slug ?? String(filters.category_id));
              return;
            }

            const params = new URLSearchParams();
            if (filters.category_id) params.set('category_id', String(filters.category_id));
            if (filters.q) params.set('q', filters.q);
            if (filters.attribution) params.set('attribution', filters.attribution);
            invalidatePendingLoad();
            history.pushState(
              { name: 'browse', searchSurface: 'category_detail' },
              '',
              `/browse${params.size > 0 ? `?${params.toString()}` : ''}`
            );
            forceRender();
          }
        });
        el.querySelector('#advanced-search-container')!.appendChild(searchComponent);
        removeSearchTool = (searchComponent as CleanableElement).cleanup!;
      }
    } catch (error) {
      Sentry.captureException(error);
    }
  }

  function updateStructuredData() {
    // BreadcrumbList Schema for Category Detail page
    setJsonLd('category-detail-breadcrumbs', {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      'itemListElement': [
        {
          '@type': 'ListItem',
          'position': 1,
          'name': 'Home',
          'item': SITE_URL
        },
        {
          '@type': 'ListItem',
          'position': 2,
          'name': 'Categories',
          'item': `${SITE_URL}/categories`
        },
        {
          '@type': 'ListItem',
          'position': 3,
          'name': `${categoryTitle} Laws`,
          'item': `${SITE_URL}/category/${categoryId}`
        }
      ]
    });

    // CollectionPage Schema for Category Detail page
    setJsonLd('category-detail-page', {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      'name': `${categoryTitle} Laws - Murphy's Law Archive`,
      'url': `${SITE_URL}/category/${categoryId}`,
      'description': categoryDescription || `Browse all Murphy's Laws related to ${categoryTitle}.`,
      'image': `${SITE_URL}/social/home.png`, // Placeholder, could be category specific
    });
    
    // ItemList Schema for SEO - lists laws in this category
    if (laws && laws.length > 0) {
      setCategoryItemListSchema({
        categoryTitle,
        categorySlug: categoryId,
        laws
      });
    }
  }


  // Event delegation for navigation, copy actions, pagination, and law card clicks
  el.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.closest('[data-action="retry"]')) {
      loadPage(currentPage, true);
      return;
    }

    if (t.closest('[data-action="clear-search"]')) {
      const formClearBtn = el.querySelector<HTMLButtonElement>('#advanced-search-container #clear-btn');
      if (formClearBtn) {
        // The search form's Clear empties its fields and reloads this category without the search
        formClearBtn.click();
      } else {
        currentFilters = { category_id: currentFilters.category_id };
        pendingSearch = false;
        loadPage(1);
      }
      // The Clear search button is about to be replaced by the re-rendered list, so move focus to
      // the search form's keyword input instead of letting it fall back to the document body
      el.querySelector<HTMLInputElement>('#advanced-search-container #search-keyword')?.focus();
      return;
    }

    // Handle copy text/link actions (shared utility) - sync guard, async clipboard
    if (t.closest('[data-action="copy-text"]') || t.closest('[data-action="copy-link"]')) {
      void handleCopyAction(e, t);
      return;
    }

    // Handle navigation buttons and links (shared utility); a law card's text link opens the law here
    const openedLink = t.closest('[data-nav="law"]');
    const titleLinkCard = openedLink?.closest<HTMLElement>('.law-card-mini');
    // The law page cue is reported apart from the title link, so its effect can be judged on its own
    if (titleLinkCard) trackLawOpened(titleLinkCard, openedLink!.classList.contains('law-card-more-link') ? 'law_page_cue' : 'title_link');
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
      trackProductEvent('archive.result_open', { surface: 'category_detail' });
      trackLawOpened(lawCard, 'card_click');
      onNavigate('law', lawCard.dataset.lawId);
      return;
    }
  });

  // Keyboard navigation for law cards (WCAG 2.1.1) - shared utility
  addNavigationListener(el, onNavigate, (lawCard) => trackLawOpened(lawCard, 'keyboard'));

  // Initial render and load
  render();
  fetchCategoryDetails().then(() => {
    loadPage(currentPage); // Load laws after category details are fetched (page from URL)
  });

  // Add voting listeners using shared utility
  addVotingListeners(el);

  const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement;
  const sortValue = `${currentSort}-${currentOrder}`;
  if (sortSelect && sortValue) {
    const option = sortSelect.querySelector(`option[value="${sortValue}"]`);
    if (option) (option as HTMLOptionElement).selected = true;
  }
  sortSelect?.addEventListener('change', (e) => {
    const value = (e.target as HTMLSelectElement).value;
    const [sort, order] = value.split('-');
    currentSort = sort!;
    currentOrder = order ?? '';
    pendingSearch = false;
    currentPage = 1;
    loadPage(1);
  });

  // Cleanup function to clear export content on unmount
  (el as CleanableElement).cleanup = () => {
    left = true;
    removeSearchTool();
    invalidatePendingLoad();
    clearExportContent();
  };

  return el;
}
