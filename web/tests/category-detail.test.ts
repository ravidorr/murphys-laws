import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import type { OnNavigate } from '../src/types/app.d.ts';
import { CategoryDetail } from '../src/views/category-detail.js';
import * as api from '../src/utils/api.js';
import * as structuredData from '../src/modules/structured-data.js';
import type { CleanableElement } from '../src/types/app.js';

const breadcrumbMockState = vi.hoisted(() => ({ returnNull: false }));
// Stands in for the cleanup the real AdvancedSearch uses to drop its WebMCP tool
const advancedSearchCleanup = vi.hoisted(() => vi.fn());

// Mock Sentry
vi.mock('@sentry/browser', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn()
}));

import * as Sentry from '@sentry/browser';
import { trackProductEvent } from '../src/utils/metrics.ts';

vi.mock('../src/utils/metrics.ts', () => ({ trackProductEvent: vi.fn() }));

// Mock dependencies
vi.mock('../src/utils/api.js', () => ({
  fetchLaws: vi.fn(),
  fetchCategories: vi.fn(),
  fetchAPI: vi.fn()
}));
vi.mock('../src/utils/law-card-renderer.js', () => ({
  renderLawCards: vi.fn((laws: { title?: string }[]) => laws.map((l: { title?: string }) => `<div>${l.title}</div>`).join(''))
}));
vi.mock('../src/modules/structured-data.js');
vi.mock('../src/utils/icons.js', () => ({
  hydrateIcons: vi.fn(),
  createIcon: vi.fn(() => document.createElement('span'))
}));
vi.mock('../src/components/notification.js', () => ({
  showSuccess: vi.fn(),
  showError: vi.fn()
}));
vi.mock('../src/utils/constants.js', () => ({
  SITE_URL: 'https://murphys-laws.com',
  SITE_DEFAULT_SOCIAL_IMAGE: 'https://murphys-laws.com/social/home.png',
  SITE_NAME: "Murphy's Law Archive",
  LAWS_PER_PAGE: 10,
  getRandomLoadingMessage: () => 'Loading...',
  getCategoryDisplayName: (_slug: string, apiTitle: string) => apiTitle
}));
vi.mock('../src/utils/voting.js', () => ({
  addVotingListeners: vi.fn()
}));
vi.mock('../src/utils/search-info.js', () => ({
  updateSearchInfo: vi.fn()
}));
vi.mock('../src/components/breadcrumb.js', () => {
  return {
    Breadcrumb: vi.fn(() => {
      if (breadcrumbMockState.returnNull) return null;
      return document.createElement('nav');
    }),
  };
});
interface AdvancedSearchMockState {
  onSearch?: (filters: Record<string, unknown>) => void;
  initialFilters?: Record<string, unknown>;
  defaultCategoryId?: string | number;
}
vi.mock('../src/components/advanced-search.js', () => {
  const localThis: AdvancedSearchMockState = {};
  return {
    AdvancedSearch: vi.fn(({
      initialFilters,
      defaultCategoryId,
      onSearch
    }: {
      initialFilters: Record<string, unknown>;
      defaultCategoryId?: string | number;
      onSearch: (filters: Record<string, unknown>) => void;
    }) => {
      localThis.onSearch = onSearch;
      localThis.initialFilters = initialFilters;
      localThis.defaultCategoryId = defaultCategoryId;
      const el = document.createElement('section');
      el.className = 'section section-card mb-12';
      el.innerHTML = '<div class="test-advanced-search">Advanced Search Mock</div>';
      (el as HTMLElement & { cleanup?: () => void }).cleanup = advancedSearchCleanup;
      return el;
    }),
    getLocalThis: (): AdvancedSearchMockState => localThis
  };
});
vi.mock('../src/utils/export-context.js', () => ({
  setExportContent: vi.fn(),
  clearExportContent: vi.fn(),
  ContentType: { LAWS: 'laws' }
}));

describe('CategoryDetail view', () => {
  let onNavigate: Mock<OnNavigate>;
  const categoryId = '1';

  beforeEach(() => {
    onNavigate = vi.fn<OnNavigate>() as Mock<OnNavigate>;
    vi.clearAllMocks();
    breadcrumbMockState.returnNull = false;
    
    vi.mocked(api.fetchLaws).mockResolvedValue({
      data: [
        { id: 101, title: 'Law 1', text: 'Text 1', score: 5 },
        { id: 102, title: 'Law 2', text: 'Text 2', score: 3 }
      ],
      total: 2,
      limit: 10,
      offset: 0
    });

    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'technology', title: 'Technology', description: 'Tech truths: to err is human, to really foul things up requires a computer.' },
        { id: 2, slug: 'work', title: 'Work', description: undefined }
      ]
    });
  });

  it('L29 B1: parseCategoryParams uses page from URL when present', async () => {
    const orig = window.location;
    Object.defineProperty(window, 'location', { value: { ...orig, search: '?page=2', pathname: '/category/1' }, writable: true });
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ offset: 10 }));
    Object.defineProperty(window, 'location', { value: orig, writable: true });
  });

  it('L39 B0: buildCategorySearch does not set page when page is 1', async () => {
    const origLocation = window.location;
    Object.defineProperty(window, 'location', { value: { ...origLocation, search: '', pathname: '/category/1' }, writable: true });
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ offset: 0 }));
    Object.defineProperty(window, 'location', { value: origLocation, writable: true });
  });

  it('L49 B1: initialParams from location when location is defined', () => {
    expect(typeof location !== 'undefined').toBe(true);
    const el = CategoryDetail({ categoryId, onNavigate });
    expect(el.querySelector('#category-laws-list')).toBeTruthy();
  });

  it('uses default query parameters when location is unavailable during construction', async () => {
    vi.stubGlobal('location', undefined);
    const el = CategoryDetail({ categoryId, onNavigate });
    vi.unstubAllGlobals();

    await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalled());
    expect(el.querySelector('#sort-select')).toBeTruthy();
  });

  it('uses the default page when the URL has no page parameter', async () => {
    vi.stubGlobal('location', { search: '?sort=score', pathname: '/category/1' });
    CategoryDetail({ categoryId, onNavigate });
    vi.unstubAllGlobals();

    await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ offset: 0 })));
  });

  it('falls back to the first page for an invalid URL page parameter', async () => {
    vi.stubGlobal('location', { search: '?page=invalid', pathname: '/category/1' });
    CategoryDetail({ categoryId, onNavigate });
    vi.unstubAllGlobals();

    await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ offset: 0 })));
  });

  it('L113 B1: loading placeholder text set when element exists', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    const loadingPlaceholder = el.querySelector('.loading-placeholder p');
    expect(loadingPlaceholder).toBeTruthy();
    expect(loadingPlaceholder!.textContent).toBe('Loading...');
  });

  it('continues when optional template elements are unavailable', async () => {
    const querySelector = Element.prototype.querySelector;
    const querySelectorMock = vi.spyOn(Element.prototype, 'querySelector').mockImplementation(function (this: Element, selector: string) {
      if (
        selector === '.loading-placeholder p'
        || selector === '[data-category-hub-links]'
        || selector === '#sort-select'
      ) {
        return null;
      }
      return querySelector.call(this, selector);
    });

    const el = CategoryDetail({ categoryId, onNavigate });
    await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalled());

    expect(el.querySelector('#category-detail-title')).toBeTruthy();
    querySelectorMock.mockRestore();
  });

  it('L171 B1: loadPage uses categoryNumericId when set from fetchCategoryDetails', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ category_id: 1 }));
  });

  it('L181 L182 B1: category found by slug when categoryId is non-numeric', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [{ id: 5, slug: 'tech', title: 'Tech', description: 'Desc' }]
    });
    const el = CategoryDetail({ categoryId: 'tech', onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(el.textContent).toContain('Tech');
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ category_id: 5 }));
  });

  it('L197 B1: setExportContent called when laws loaded', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const { setExportContent } = await import('../src/utils/export-context.js');
    expect(vi.mocked(setExportContent)).toHaveBeenCalled();
  });

  it('L253 B1: breadcrumb replaced when Breadcrumb returns element', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const breadcrumbContainer = el.querySelector('#category-breadcrumb');
    expect(breadcrumbContainer).toBeTruthy();
    expect(breadcrumbContainer!.children.length).toBeGreaterThan(0);
  });

  it('leaves the breadcrumb container unchanged when Breadcrumb returns nothing', async () => {
    breadcrumbMockState.returnNull = true;
    const el = CategoryDetail({ categoryId, onNavigate });

    await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalled());
    expect(el.querySelector('#category-breadcrumb')!.children).toHaveLength(0);
  });

  it('renders category hub links after category details load', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [{ id: 1, slug: 'murphys-travel-laws', title: "Murphy's Travel Laws", description: 'Travel trouble.' }]
    });
    const el = CategoryDetail({ categoryId: 'murphys-travel-laws', onNavigate });

    await vi.waitFor(() => expect(el.querySelector('[data-category-hub-links]')).toBeTruthy(), { timeout: 500 });
    expect(el.querySelector('[data-category-hub-links]')?.innerHTML).toContain('/examples/travel');
    expect(el.querySelector('[data-category-hub-links]')?.innerHTML).toContain('/category/murphys-bus-laws');
    expect(el.querySelector('[data-category-hub-links] a[href="/posters#poster-travel-laws-print"]')?.textContent).toBe('Free printable poster');
  });

  it('places the category hub links after the law list', () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    const lawsList = el.querySelector('#category-laws-list')!;
    const hubLinks = el.querySelector('.category-hub-links')!;

    expect(lawsList.compareDocumentPosition(hubLinks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('L347 B1: setCategoryItemListSchema called when laws exist', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(structuredData.setCategoryItemListSchema).toHaveBeenCalled();
  });

  it('L369 L371 B1: sort select option selected when sortValue matches', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement;
    expect(sortSelect).toBeTruthy();
    expect(sortSelect.value).toBe('score-desc');
  });

  it('L376 L377 B1: sort and order from change event update state', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement;
    sortSelect.value = 'created_at-asc';
    sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ sort: 'created_at', order: 'asc' }));
  });

  it('renders initial structure', () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    expect(el.querySelector('#category-laws-list')).toBeTruthy();
    expect(el.innerHTML).toContain('Loading...');
  });

  it('fetches category details and laws', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    // Wait for fetchCategoryDetails().then(() => loadPage(1))
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(api.fetchCategories).toHaveBeenCalled();
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
      category_id: 1,
      limit: 10
    }));

    expect(el.textContent).toContain("Technology's Laws");
    expect(el.textContent).toContain('Law 1');
    expect(el.textContent).toContain('Law 2');
  });

  it('sets structured data with breadcrumbs', async () => {
    CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(structuredData.setJsonLd).toHaveBeenCalledWith('category-detail-breadcrumbs', expect.objectContaining({
      '@type': 'BreadcrumbList'
    }));
    expect(structuredData.setJsonLd).toHaveBeenCalledWith('category-detail-page', expect.objectContaining({
      '@type': 'CollectionPage',
      'name': expect.stringContaining('Technology Laws'),
      'description': 'Tech truths: to err is human, to really foul things up requires a computer.'
    }));
  });

  it('displays category description when available', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const descEl = el.querySelector('#category-description');
    expect(descEl).toBeTruthy();
    expect(descEl!.textContent).toBe('Tech truths: to err is human, to really foul things up requires a computer.');
  });

  it('displays fallback description when description is null', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'technology', title: 'Technology', description: undefined },
        { id: 2, slug: 'work', title: 'Work', description: undefined }
      ]
    });

    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const descEl = el.querySelector('#category-description');
    expect(descEl).toBeTruthy();
    expect(descEl!.textContent).toBe('All laws within this category.');
  });

  it('renders category description inside category-laws-card before search info', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const lawsCard = el.querySelector('#category-laws-card');
    expect(lawsCard).toBeTruthy();
    const descEl = lawsCard!.querySelector('#category-description');
    const searchInfoEl = lawsCard!.querySelector('#category-search-info');
    expect(descEl).toBeTruthy();
    expect(searchInfoEl).toBeTruthy();
    const cardHeader = lawsCard!.querySelector('.card-header');
    expect(cardHeader).toBeTruthy();
    const nodes = Array.from(cardHeader!.childNodes).filter((n): n is Element => n.nodeType === Node.ELEMENT_NODE);
    const descIndex = nodes.indexOf(descEl as Element);
    const searchInfoIndex = nodes.indexOf(searchInfoEl as Element);
    expect(descIndex).toBeGreaterThanOrEqual(0);
    expect(searchInfoIndex).toBeGreaterThanOrEqual(0);
    expect(descIndex).toBeLessThan(searchInfoIndex);
  });

  it('renders empty state when no laws found', async () => {
    vi.mocked(api.fetchLaws).mockResolvedValue({ data: [], total: 0, limit: 10, offset: 0 });
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('No laws found');
  });

  it('labels the empty state submit button the same as Browse', async () => {
    vi.mocked(api.fetchLaws).mockResolvedValue({ data: [], total: 0, limit: 10, offset: 0 });
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.querySelector('[data-nav="submit"]')!.textContent).toContain('Submit a Law');
    expect(el.querySelector('[data-action="clear-search"]')).toBeNull();
  });

  describe('empty search results', () => {
    async function searchWithoutResults(filters: Record<string, unknown>) {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));
      vi.mocked(api.fetchLaws).mockResolvedValue({ data: [], total: 0, limit: 10, offset: 0 });
      mod.getLocalThis().onSearch!(filters);
      await vi.waitFor(() => expect(el.querySelector('[data-action="clear-search"]')).toBeTruthy());
      return { el, search: mod.getLocalThis() };
    }

    it('shows search-specific copy instead of saying the category has no laws', async () => {
      const { el } = await searchWithoutResults({ q: 'zzz', category_id: 1 });

      expect(el.textContent).toContain('No laws match your search');
      expect(el.textContent).not.toContain('No laws have been submitted for this category yet');
      expect(el.querySelector('[data-nav="submit"]')!.textContent).toContain('Submit a Law');
    });

    it('shows search-specific copy for a submitter-only search', async () => {
      const { el } = await searchWithoutResults({ attribution: 'Arthur Bloch', category_id: 1 });

      expect(el.textContent).toContain('No laws match your search');
    });

    it('clears the search through the search form when it is available', async () => {
      const { el, search } = await searchWithoutResults({ q: 'zzz', category_id: 1 });
      const formClearBtn = document.createElement('button');
      formClearBtn.id = 'clear-btn';
      formClearBtn.addEventListener('click', () => search.onSearch!({ category_id: 1 }));
      el.querySelector('#advanced-search-container')!.appendChild(formClearBtn);
      vi.mocked(api.fetchLaws).mockClear();

      (el.querySelector('[data-action="clear-search"]') as HTMLElement).click();

      expect(api.fetchLaws).toHaveBeenCalledTimes(1);
      expect(vi.mocked(api.fetchLaws).mock.calls[0]![0]).not.toHaveProperty('q');
      expect(vi.mocked(api.fetchLaws).mock.calls[0]![0]).toEqual(expect.objectContaining({ category_id: 1, offset: 0 }));
    });

    it('moves focus to the search keyword input after clearing the search', async () => {
      const { el } = await searchWithoutResults({ q: 'zzz', category_id: 1 });
      document.body.appendChild(el);
      try {
        const keywordInput = document.createElement('input');
        keywordInput.id = 'search-keyword';
        el.querySelector('#advanced-search-container')!.appendChild(keywordInput);
        const clearSearchBtn = el.querySelector('[data-action="clear-search"]') as HTMLElement;
        clearSearchBtn.focus();
        expect(document.activeElement).toBe(clearSearchBtn);

        clearSearchBtn.click();

        expect(document.activeElement).toBe(keywordInput);
      } finally {
        el.remove();
      }
    });

    it('clears the search directly when the search form has no Clear button', async () => {
      const { el } = await searchWithoutResults({ q: 'zzz', attribution: 'Arthur Bloch', category_id: 1 });
      vi.mocked(api.fetchLaws).mockClear();

      (el.querySelector('[data-action="clear-search"]') as HTMLElement).click();

      expect(api.fetchLaws).toHaveBeenCalledTimes(1);
      const params = vi.mocked(api.fetchLaws).mock.calls[0]![0];
      expect(params).not.toHaveProperty('q');
      expect(params).not.toHaveProperty('attribution');
      expect(params).toEqual(expect.objectContaining({ category_id: 1, offset: 0 }));
    });

    it('moves focus to the search keyword input when the fallback clears the search', async () => {
      const { el } = await searchWithoutResults({ q: 'zzz', category_id: 1 });
      document.body.appendChild(el);
      try {
        const keywordInput = document.createElement('input');
        keywordInput.id = 'search-keyword';
        el.querySelector('#advanced-search-container')!.appendChild(keywordInput);

        (el.querySelector('[data-action="clear-search"]') as HTMLElement).click();

        expect(document.activeElement).toBe(keywordInput);
      } finally {
        el.remove();
      }
    });
  });

  it('handles API error', async () => {
    vi.mocked(api.fetchLaws).mockRejectedValue(new Error('Network error'));
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('Of course something went wrong');
  });

  it('handles pagination', async () => {
    vi.mocked(api.fetchLaws).mockResolvedValue({
      data: [],
      total: 20, // Enough for 2 pages
      limit: 10,
      offset: 0
    });
    
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const nextBtn = document.createElement('button');
    nextBtn.dataset.page = '2';
    
    // We need to append the button to 'el' so 'closest' works
    el.appendChild(nextBtn);
    
    nextBtn.dispatchEvent(new Event('click', { bubbles: true }));
    
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
      offset: 10 // Page 2 offset
    }));
  });

  it('disables existing pagination controls while the next page is loading', async () => {
    const laws = Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      title: `Law ${index + 1}`,
      text: 'Text',
      score: 1
    }));
    vi.mocked(api.fetchLaws).mockResolvedValueOnce({ data: laws, total: 20, limit: 10, offset: 0 });

    const el = CategoryDetail({ categoryId, onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.pagination button[data-page="2"]')).toBeTruthy());

    let resolvePage!: (value: { data: typeof laws; total: number; limit: number; offset: number }) => void;
    vi.mocked(api.fetchLaws).mockImplementationOnce(() => new Promise(resolve => {
      resolvePage = resolve;
    }));

    const nextPageButton = el.querySelector('.pagination button[data-page="2"]') as HTMLButtonElement;
    nextPageButton.click();
    expect(nextPageButton.hasAttribute('disabled')).toBe(true);
    expect(Array.from(el.querySelectorAll('.pagination button')).every(button => button.hasAttribute('disabled'))).toBe(true);

    resolvePage({ data: laws, total: 20, limit: 10, offset: 10 });
  });

  it('pagination works when clicking button inner element (label or icon)', async () => {
    vi.mocked(api.fetchLaws).mockResolvedValue({
      data: [],
      total: 20,
      limit: 10,
      offset: 0
    });

    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    vi.mocked(api.fetchLaws).mockClear();

    const pageBtn = document.createElement('button');
    pageBtn.dataset.page = '2';
    const span = document.createElement('span');
    span.className = 'btn-text';
    span.textContent = '2';
    pageBtn.appendChild(span);
    el.appendChild(pageBtn);

    span.dispatchEvent(new Event('click', { bubbles: true }));

    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
      offset: 10
    }));
  });

  it('handles law card click navigation', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Create a law card element
    const lawCard = document.createElement('div');
    lawCard.className = 'law-card-mini';
    lawCard.dataset.lawId = '123';
    el.appendChild(lawCard);
    
    lawCard.click();

    expect(onNavigate).toHaveBeenCalledWith('law', '123');
  });

  it('does not navigate when clicking buttons inside law card', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Create a law card element with a button inside
    const lawCard = document.createElement('div');
    lawCard.className = 'law-card-mini';
    lawCard.dataset.lawId = '123';
    const button = document.createElement('button');
    button.setAttribute('data-action', 'favorite');
    lawCard.appendChild(button);
    el.appendChild(lawCard);
    
    // Reset the mock to clear any previous calls
    onNavigate.mockClear();

    // Click the button inside the card
    button.click();

    // Navigation should NOT be triggered when clicking buttons
    expect(onNavigate).not.toHaveBeenCalledWith('law', expect.anything());
  });

  it('does not navigate when a law card has no identifier', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const lawCard = document.createElement('div');
    lawCard.className = 'law-card-mini';
    el.appendChild(lawCard);

    lawCard.click();

    expect(onNavigate).not.toHaveBeenCalledWith('law', expect.anything());
  });

  it('handles law card keyboard navigation with Enter key (WCAG 2.1.1)', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Create a law card element
    const lawCard = document.createElement('div');
    lawCard.className = 'law-card-mini';
    lawCard.dataset.lawId = '123';
    el.appendChild(lawCard);
    
    // Simulate Enter key press
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    lawCard.dispatchEvent(enterEvent);

    expect(onNavigate).toHaveBeenCalledWith('law', '123');
  });

  it('handles law card keyboard navigation with Space key (WCAG 2.1.1)', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Create a law card element
    const lawCard = document.createElement('div');
    lawCard.className = 'law-card-mini';
    lawCard.dataset.lawId = '123';
    el.appendChild(lawCard);
    
    // Simulate Space key press
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
    lawCard.dispatchEvent(spaceEvent);

    expect(onNavigate).toHaveBeenCalledWith('law', '123');
  });

  it('handles navigation button click', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const navBtn = document.createElement('button');
    navBtn.setAttribute('data-nav', 'submit');
    el.appendChild(navBtn);
    
    navBtn.click();

    expect(onNavigate).toHaveBeenCalledWith('submit');
  });

  it('ignores disabled pagination button', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    
    vi.mocked(api.fetchLaws).mockClear();

    const disabledBtn = document.createElement('button');
    disabledBtn.dataset.page = '2';
    disabledBtn.setAttribute('disabled', 'true');
    el.appendChild(disabledBtn);
    
    disabledBtn.click();

    // Should not trigger a new fetch since button is disabled
    expect(api.fetchLaws).not.toHaveBeenCalled();
  });

  it('ignores invalid page number', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    
    vi.mocked(api.fetchLaws).mockClear();

    const invalidBtn = document.createElement('button');
    invalidBtn.dataset.page = '0'; // Invalid page
    el.appendChild(invalidBtn);
    
    invalidBtn.click();

    expect(api.fetchLaws).not.toHaveBeenCalled();
  });

  it('ignores pagination buttons without a page value', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    vi.mocked(api.fetchLaws).mockClear();

    const pageBtn = document.createElement('button');
    pageBtn.dataset.page = '';
    el.appendChild(pageBtn);
    pageBtn.click();

    expect(api.fetchLaws).not.toHaveBeenCalled();
  });

  it('handles non-Element click target', async () => {
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const event = new Event('click', { bubbles: true });
    Object.defineProperty(event, 'target', { value: null });
    el.dispatchEvent(event);

    // Should not throw and onNavigate not called
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('retry button calls loadPage when clicked (L322-324)', async () => {
    vi.mocked(api.fetchLaws).mockRejectedValueOnce(new Error('Network error'));
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 50));

    const retryBtn = el.querySelector('[data-action="retry"]') as HTMLElement | null;
    expect(retryBtn).toBeTruthy();

    vi.mocked(api.fetchLaws).mockResolvedValue({
      data: [{ id: 1, title: 'Law', text: 'Text', score: 1 }],
      total: 1,
      limit: 10,
      offset: 0
    });
    retryBtn!.click();
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(api.fetchLaws).toHaveBeenCalledTimes(2);
  });

  it('uses category_slug when categoryId is non-numeric and category not in list (L175)', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'other-cat', title: 'Other', description: 'Other' }
      ]
    });
    vi.mocked(api.fetchLaws).mockResolvedValue({
      data: [{ id: 1, title: 'Law', text: 'Text', score: 1 }],
      total: 1,
      limit: 10,
      offset: 0
    });
    CategoryDetail({ categoryId: 'rare-slug', onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
      category_slug: 'rare-slug'
    }));
  });

  it('handles category not found in categories list', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 999, slug: 'other', title: 'Other Category' }
      ]
    });
    const el = CategoryDetail({ categoryId: '1', onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Should still render with default "Category" title
    expect(el.querySelector('#category-detail-title')).toBeTruthy();
  });

  it('handles fetchCategories error', async () => {
    vi.mocked(api.fetchCategories).mockRejectedValue(new Error('Network error'));
    
    CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error));
  });

  it('loads laws when browser history is unavailable', async () => {
    vi.stubGlobal('history', undefined);
    const el = CategoryDetail({ categoryId, onNavigate });

    await vi.waitFor(() => expect(el.textContent).toContain('Law 1'));
    vi.unstubAllGlobals();
  });

  it('handles null data in fetchLaws response', async () => {
    vi.mocked(api.fetchLaws).mockResolvedValue({ data: [], total: 0, limit: 10, offset: 0 });
    const el = CategoryDetail({ categoryId, onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('No laws found');
  });

  it('handles an API response without a result body', async () => {
    vi.mocked(api.fetchLaws).mockResolvedValueOnce(null as never);
    const el = CategoryDetail({ categoryId, onNavigate });

    await vi.waitFor(() => expect(el.textContent).toContain('No laws found'));
    expect((el.querySelector('#category-result-count') as HTMLElement).hidden).toBe(true);
  });

  it('handles category slug instead of numeric id', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'technology', title: 'Technology Laws', description: 'Tech laws' },
        { id: 2, slug: 'work', title: 'Work Laws', description: 'Work laws' }
      ]
    });

    const el = CategoryDetail({ categoryId: 'technology', onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // After fetching category details, the numeric ID is used for API calls
    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
      category_id: 1
    }));

    // Should find category by slug and display its title
    expect(el.textContent).toContain('Technology Laws');
  });

  it('finds category by slug in fetchCategoryDetails', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'computers', title: "Murphy's Computers Laws", description: 'Computer laws description' },
        { id: 2, slug: 'work', title: 'Work Laws', description: 'Work laws' }
      ]
    });

    const el = CategoryDetail({ categoryId: 'computers', onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Should find the category by slug and use its title
    expect(el.textContent).toContain("Murphy's Computers Laws");
  });

  it('displays description when category found by slug', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'computers', title: "Murphy's Computers Laws", description: 'Digital doom: programs are obsolete when running.' },
        { id: 2, slug: 'work', title: 'Work Laws', description: 'Work laws' }
      ]
    });

    const el = CategoryDetail({ categoryId: 'computers', onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const descEl = el.querySelector('#category-description');
    expect(descEl).toBeTruthy();
    expect(descEl!.textContent).toBe('Digital doom: programs are obsolete when running.');
  });

  describe('sort controls', () => {
    it('renders sort select dropdown', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement | null;
      expect(sortSelect).toBeTruthy();
      expect(sortSelect!.options.length).toBeGreaterThan(0);
    });

    it('changes sort order when select changes', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));
      
      vi.mocked(api.fetchLaws).mockClear();

      const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement | null;
      sortSelect!.value = 'created_at-desc';
      sortSelect!.dispatchEvent(new Event('change', { bubbles: true }));

      expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
        sort: 'created_at',
        order: 'desc'
      }));
    });

    it('resets to page 1 when sort changes', async () => {
      vi.mocked(api.fetchLaws).mockResolvedValue({
        data: Array(10).fill({ id: 1, title: 'Law', text: 'Text' }),
        total: 25,
        limit: 10,
        offset: 0
      });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      // Navigate to page 2
      const pageBtn = document.createElement('button');
      pageBtn.dataset.page = '2';
      el.appendChild(pageBtn);
      pageBtn.click();
      await new Promise(resolve => setTimeout(resolve, 10));

      vi.mocked(api.fetchLaws).mockClear();

      // Change sort
      const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement | null;
      sortSelect!.value = 'upvotes-desc';
      sortSelect!.dispatchEvent(new Event('change', { bubbles: true }));

      expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
        offset: 0 // Page 1
      }));
    });

    it('accepts a malformed sort option without sending an undefined order', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalled());
      vi.mocked(api.fetchLaws).mockClear();

      const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement;
      sortSelect.add(new Option('Created', 'created_at'));
      sortSelect.value = 'created_at';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));

      expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
        sort: 'created_at',
        order: ''
      }));
    });

    it('leaves the sort selection unset for an unsupported URL sort', async () => {
      window.history.replaceState(null, '', '/category/1?sort=unsupported');
      const el = CategoryDetail({ categoryId, onNavigate });

      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalled());
      expect((el.querySelector('#sort-select') as HTMLSelectElement).value).toBe('score-desc');
      window.history.replaceState(null, '', '/category/1');
    });
  });

  describe('result count', () => {
    it('displays result count when laws are loaded', async () => {
      vi.mocked(api.fetchLaws).mockResolvedValue({
        data: [
          { id: 101, title: 'Law 1', text: 'Text 1' },
          { id: 102, title: 'Law 2', text: 'Text 2' }
        ],
        total: 2,
        limit: 10,
        offset: 0
      });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const resultCount = el.querySelector('#category-result-count') as HTMLElement | null;
      expect(resultCount).toBeTruthy();
      expect(resultCount!.textContent).toContain('1-2 of 2');
    });

    it('hides result count when no laws', async () => {
      vi.mocked(api.fetchLaws).mockResolvedValue({ data: [], total: 0, limit: 10, offset: 0 });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const resultCount = el.querySelector('#category-result-count') as HTMLElement | null;
      expect(resultCount!.hidden).toBe(true);
    });
  });

  describe('advanced search integration', () => {
    it('renders advanced search component', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const searchContainer = el.querySelector('#advanced-search-container');
      expect(searchContainer).toBeTruthy();
      expect(searchContainer!.querySelector('.test-advanced-search')).toBeTruthy();
    });

    it('initializes search with category pre-selected', async () => {
      const { AdvancedSearch } = await import('../src/components/advanced-search.ts');
      
      CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(AdvancedSearch).toHaveBeenCalledWith(expect.objectContaining({
        initialFilters: expect.objectContaining({
          category_id: 1
        }),
        defaultCategoryId: 1
      }));
    });

    it('reloads laws when search filters change', async () => {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const { getLocalThis } = mod;
      
      CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      vi.mocked(api.fetchLaws).mockClear();

      // Simulate search with keyword
      const localThis = getLocalThis();
      localThis.onSearch!({ q: 'test', category_id: 1 });

      expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
        q: 'test',
        category_id: 1
      }));
    });

    it('keeps category_id when Clear resets to the current category', async () => {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const { getLocalThis } = mod;
      
      CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      vi.mocked(api.fetchLaws).mockClear();

      // Simulate clearing search
      const localThis = getLocalThis();
      localThis.onSearch!({ category_id: 1 });

      // Should still include the category_id
      expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
        category_id: 1
      }));
    });
  });

  describe('cleanup', () => {
    it('clears export content on cleanup', async () => {
      const { clearExportContent } = await import('../src/utils/export-context.ts');
      
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      // Call cleanup
      (el as CleanableElement).cleanup!();

      expect(clearExportContent).toHaveBeenCalled();
    });

    it('removes the search component\'s agent tool, which the router never collects from async content', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(advancedSearchCleanup).not.toHaveBeenCalled();

      (el as CleanableElement).cleanup!();

      expect(advancedSearchCleanup).toHaveBeenCalledTimes(1);
    });

    it('builds no search component, so registers no agent tool, once the visitor has left', async () => {
      const { AdvancedSearch } = await import('../src/components/advanced-search.js');
      vi.mocked(AdvancedSearch).mockClear();

      const el = CategoryDetail({ categoryId, onNavigate });
      (el as CleanableElement).cleanup!();
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(AdvancedSearch).not.toHaveBeenCalled();
      expect(advancedSearchCleanup).not.toHaveBeenCalled();
    });
  });

  describe('search highlighting', () => {
    it('passes search query to law card renderer', async () => {
      const { renderLawCards } = await import('../src/utils/law-card-renderer.js');
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const { getLocalThis } = mod;
      
      CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      vi.mocked(renderLawCards).mockClear();

      // Simulate search with keyword
      const localThis = getLocalThis();
      localThis.onSearch!({ q: 'test keyword', category_id: 1 });
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(renderLawCards).toHaveBeenCalledWith(
        expect.any(Array),
        expect.objectContaining({ searchQuery: 'test keyword', showLawPageCue: true })
      );
    });
  });

  describe('keyboard navigation edge cases', () => {
    it('handles non-Element keydown target', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      onNavigate.mockClear();

      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
      Object.defineProperty(event, 'target', { value: null });
      el.dispatchEvent(event);

      // Should not throw and onNavigate not called
      expect(onNavigate).not.toHaveBeenCalled();
    });

    it('ignores non-activation keys', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const lawCard = document.createElement('div');
      lawCard.className = 'law-card-mini';
      lawCard.dataset.lawId = '123';
      el.appendChild(lawCard);

      onNavigate.mockClear();

      // Simulate Tab key press (should be ignored)
      const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true });
      lawCard.dispatchEvent(tabEvent);

      expect(onNavigate).not.toHaveBeenCalled();
    });
  });

  describe('formatPageTitle styling', () => {
    it('wraps only first word in accent for titles ending with Laws', async () => {
      vi.mocked(api.fetchCategories).mockResolvedValue({
        data: [
          { id: 1, slug: 'alarm-clock', title: "Murphy's Alarm Clock Laws", description: 'Alarm clock laws' }
        ]
      });

      const el = CategoryDetail({ categoryId: '1', onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const titleEl = el.querySelector('#category-detail-title');
      expect(titleEl).toBeTruthy();
      // Only "Murphy's" should be in the accent span
      expect(titleEl!.innerHTML).toContain('<span class="accent-text">Murphy\'s</span>');
      expect(titleEl!.innerHTML).toContain('Alarm Clock Laws');
      // Should NOT have the entire title wrapped
      expect(titleEl!.innerHTML).not.toContain('accent-text">Murphy\'s Alarm Clock');
    });

    it('wraps only first word in accent for titles NOT ending with Laws', async () => {
      vi.mocked(api.fetchCategories).mockResolvedValue({
        data: [
          { id: 1, slug: '4x4-car', title: "Murphy's 4X4 Car Laws Section", description: '4x4 laws' }
        ]
      });

      const el = CategoryDetail({ categoryId: '1', onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const titleEl = el.querySelector('#category-detail-title');
      expect(titleEl).toBeTruthy();
      // Only "Murphy's" should be in the accent span, and "'s Laws" should be appended
      expect(titleEl!.innerHTML).toContain('<span class="accent-text">Murphy\'s</span>');
      expect(titleEl!.innerHTML).toContain("4X4 Car Laws Section's Laws");
      // Should NOT have the entire original title wrapped in accent
      expect(titleEl!.innerHTML).not.toContain('accent-text">Murphy\'s 4X4 Car Laws Section\'s');
    });

    it('handles single word title ending with Laws', async () => {
      vi.mocked(api.fetchCategories).mockResolvedValue({
        data: [
          { id: 1, slug: 'laws', title: 'Laws', description: 'Just laws' }
        ]
      });

      const el = CategoryDetail({ categoryId: '1', onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const titleEl = el.querySelector('#category-detail-title');
      expect(titleEl).toBeTruthy();
      // Single word should be wrapped entirely
      expect(titleEl!.innerHTML).toContain('<span class="accent-text">Laws</span>');
    });

    it('handles single word title NOT ending with Laws', async () => {
      vi.mocked(api.fetchCategories).mockResolvedValue({
        data: [
          { id: 1, slug: 'technology', title: 'Technology', description: 'Tech stuff' }
        ]
      });

      const el = CategoryDetail({ categoryId: '1', onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const titleEl = el.querySelector('#category-detail-title');
      expect(titleEl).toBeTruthy();
      // Single word should be wrapped with "'s Laws" appended
      expect(titleEl!.innerHTML).toContain('<span class="accent-text">Technology</span>');
      expect(titleEl!.innerHTML).toContain("'s Laws");
    });
  });

  describe('copy actions', () => {
    it('does not copy when copy-text button has empty value', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      copyTextBtn.setAttribute('data-copy-value', '');
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).not.toHaveBeenCalled();
    });

    it('does not copy when copy-link button has empty value', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.setAttribute('data-action', 'copy-link');
      copyLinkBtn.setAttribute('data-copy-value', '');
      el.appendChild(copyLinkBtn);

      copyLinkBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).not.toHaveBeenCalled();
    });

    it('copies law text to clipboard when copy text button is clicked', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      copyTextBtn.setAttribute('data-copy-value', 'Test law text');
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).toHaveBeenCalledWith('Test law text');
    });

    it('copies law link to clipboard when copy link button is clicked', async () => {
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.setAttribute('data-action', 'copy-link');
      copyLinkBtn.setAttribute('data-copy-value', 'https://test.com/law/1');
      el.appendChild(copyLinkBtn);

      copyLinkBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).toHaveBeenCalledWith('https://test.com/law/1');
    });

    it('uses fallback when clipboard API fails on copy text', async () => {
      const writeTextMock = vi.fn().mockRejectedValue(new Error('Clipboard not available'));
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const execCommandMock = vi.fn().mockReturnValue(true);
      document.execCommand = execCommandMock;

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      copyTextBtn.setAttribute('data-copy-value', 'Test law text');
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 50));

      expect(writeTextMock).toHaveBeenCalled();
      expect(execCommandMock).toHaveBeenCalledWith('copy');
    });

    it('uses fallback when clipboard API fails on copy link', async () => {
      const writeTextMock = vi.fn().mockRejectedValue(new Error('Clipboard not available'));
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const execCommandMock = vi.fn().mockReturnValue(true);
      document.execCommand = execCommandMock;

      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.setAttribute('data-action', 'copy-link');
      copyLinkBtn.setAttribute('data-copy-value', 'https://test.com/law/1');
      el.appendChild(copyLinkBtn);

      copyLinkBtn.click();
      await new Promise(r => setTimeout(r, 50));

      expect(writeTextMock).toHaveBeenCalled();
      expect(execCommandMock).toHaveBeenCalledWith('copy');
    });
  });

  describe('Pendo tracking', () => {
    type PendoTrack = (eventName: string, properties?: Record<string, unknown>) => void;
    let track: ReturnType<typeof vi.fn<PendoTrack>>;

    beforeEach(() => {
      track = vi.fn<PendoTrack>();
      vi.mocked(trackProductEvent).mockClear();
      window.pendo = { track };
      // Earlier tests leave sort/page parameters in the URL
      window.history.replaceState(null, '', '/category/1');
    });

    afterEach(() => {
      delete window.pendo;
    });

    async function renderWithSearch() {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));
      return mod.getLocalThis();
    }

    it('routes a different category with a keyword to Browse instead of reloading the current category', async () => {
      const search = await renderWithSearch();
      expect(track).not.toHaveBeenCalled();
      vi.mocked(api.fetchLaws).mockClear();

      search.onSearch!({ q: 'Computer', category_id: 2 });

      expect(`${location.pathname}${location.search}`).toBe('/browse?category_id=2&q=Computer');
      expect(api.fetchLaws).not.toHaveBeenCalled();
      expect(track).not.toHaveBeenCalled();
    });

    it('opens and tracks a different category without a text filter', async () => {
      const search = await renderWithSearch();
      onNavigate.mockClear();

      search.onSearch!({ category_id: 2 });

      expect(onNavigate).toHaveBeenCalledWith('category', 'work');
      expect(track).toHaveBeenCalledWith('search_performed', {
        query_length: 0,
        query_token_count: 0,
        category_id: '2',
        sort: 'score',
        search_surface: 'category_detail',
      });
    });

    it('falls back to the selected numeric category ID when it is not in the category list', async () => {
      const search = await renderWithSearch();
      onNavigate.mockClear();

      search.onSearch!({ category_id: 99 });

      expect(onNavigate).toHaveBeenCalledWith('category', '99');
      expect(track).toHaveBeenCalledWith('search_performed', expect.objectContaining({
        category_id: '99',
        search_surface: 'category_detail',
      }));
    });

    it('routes All Categories to Browse', async () => {
      const search = await renderWithSearch();
      vi.mocked(api.fetchLaws).mockClear();

      search.onSearch!({});

      expect(`${location.pathname}${location.search}`).toBe('/browse');
      expect(api.fetchLaws).not.toHaveBeenCalled();
    });

    it('carries All Categories text filters to Browse', async () => {
      const search = await renderWithSearch();

      search.onSearch!({ q: 'Computer', attribution: 'Ada Lovelace' });

      expect(`${location.pathname}${location.search}`)
        .toBe('/browse?q=Computer&attribution=Ada+Lovelace');
    });

    it('keeps an explicit current category search in the current list', async () => {
      const search = await renderWithSearch();
      vi.mocked(api.fetchLaws).mockClear();

      search.onSearch!({ q: 'Computer', category_id: 1 });

      expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({
        q: 'Computer',
        category_id: 1
      }));
    });

    it('reports in-category searches without results', async () => {
      const search = await renderWithSearch();
      vi.mocked(api.fetchLaws).mockResolvedValue({ data: [], total: 0, limit: 10, offset: 0 });

      search.onSearch!({ attribution: 'Arthur Bloch', category_id: 1 });

      await vi.waitFor(() => {
        expect(track).toHaveBeenCalledWith('search_no_results', {
          query_length: 0,
          query_token_count: 0,
          category_id: '1',
          attribution: 'Arthur Bloch',
          sort: 'score',
          search_surface: 'category_detail',
        });
      });
    });

    it('does not report clearing the form, which only reloads the category', async () => {
      const search = await renderWithSearch();

      search.onSearch!({ category_id: 1 });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(2));
      await new Promise(resolve => setTimeout(resolve, 10));

      expect(track).not.toHaveBeenCalled();
    });

    it('does not report a failed search when the visitor later changes sorting', async () => {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(1));
      vi.mocked(api.fetchLaws).mockRejectedValueOnce(new Error('Network error'));

      mod.getLocalThis().onSearch!({ q: 'computer', category_id: 1 });
      await vi.waitFor(() => expect(el.querySelector('[data-action="retry"]')).toBeTruthy());

      const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement;
      sortSelect.value = 'created_at-asc';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(3));

      expect(track).not.toHaveBeenCalledWith('search_performed', expect.anything());
    });

    it('does not report sort results when sorting supersedes an in-flight search', async () => {
      const searchResponse = { data: [{ id: 103, title: 'Search Law', text: 'Search result' }], total: 1, limit: 10, offset: 0 };
      const sortResponse = { data: [{ id: 104, title: 'Sorted Law', text: 'Sort result' }], total: 1, limit: 10, offset: 0 };
      let resolveSearch!: (value: typeof searchResponse) => void;
      const searchLoad = new Promise<typeof searchResponse>((resolve) => { resolveSearch = resolve; });
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(1));
      vi.mocked(api.fetchLaws).mockImplementationOnce(() => searchLoad).mockResolvedValueOnce(sortResponse);

      mod.getLocalThis().onSearch!({ q: 'computer', category_id: 1 });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(2));

      const sortSelect = el.querySelector('#sort-select') as HTMLSelectElement;
      sortSelect.value = 'created_at-asc';
      sortSelect.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.waitFor(() => expect(el.textContent).toContain('Sorted Law'));

      expect(track).not.toHaveBeenCalledWith('search_performed', expect.anything());
      resolveSearch(searchResponse);
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(track).not.toHaveBeenCalledWith('search_performed', expect.anything());
    });

    it('reports an in-category search when the visitor retries its failed request', async () => {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(1));
      vi.mocked(api.fetchLaws).mockRejectedValueOnce(new Error('Network error'));

      mod.getLocalThis().onSearch!({ q: 'computer', category_id: 1 });
      await vi.waitFor(() => expect(el.querySelector('[data-action="retry"]')).toBeTruthy());

      (el.querySelector('[data-action="retry"]') as HTMLButtonElement).click();
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith('search_performed', expect.objectContaining({
        query_length: 8,
        query_token_count: 1,
        search_surface: 'category_detail',
      })));
    });

    it('ignores an earlier load that resolves after an in-category search', async () => {
      const initialResponse = { data: [{ id: 101, title: 'Old Law', text: 'Old result' }], total: 1, limit: 10, offset: 0 };
      const searchResponse = { data: [{ id: 102, title: 'New Law', text: 'New result' }], total: 1, limit: 10, offset: 0 };
      let resolveInitial!: (value: typeof initialResponse) => void;
      let resolveSearch!: (value: typeof searchResponse) => void;
      const initialLoad = new Promise<typeof initialResponse>((resolve) => { resolveInitial = resolve; });
      const searchLoad = new Promise<typeof searchResponse>((resolve) => { resolveSearch = resolve; });
      vi.mocked(api.fetchLaws).mockImplementationOnce(() => initialLoad).mockImplementationOnce(() => searchLoad);

      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(1));
      mod.getLocalThis().onSearch!({ q: 'latest', category_id: 1 });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(2));

      resolveSearch(searchResponse);
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith('search_performed', expect.objectContaining({
        query_length: 6,
        query_token_count: 1,
        results_count: 1,
      })));
      resolveInitial(initialResponse);
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(track.mock.calls.filter(([name]) => name === 'search_performed')).toHaveLength(1);
      expect(el.textContent).toContain('New Law');
      expect(el.textContent).not.toContain('Old Law');
    });

    it('ignores an earlier load that rejects after an in-category search', async () => {
      const searchResponse = { data: [{ id: 102, title: 'New Law', text: 'New result' }], total: 1, limit: 10, offset: 0 };
      let rejectInitial!: (reason?: unknown) => void;
      let resolveSearch!: (value: typeof searchResponse) => void;
      const initialLoad = new Promise<never>((_resolve, reject) => { rejectInitial = reject; });
      const searchLoad = new Promise<typeof searchResponse>((resolve) => { resolveSearch = resolve; });
      vi.mocked(api.fetchLaws).mockImplementationOnce(() => initialLoad).mockImplementationOnce(() => searchLoad);

      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(1));
      mod.getLocalThis().onSearch!({ q: 'latest', category_id: 1 });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(2));

      resolveSearch(searchResponse);
      await vi.waitFor(() => expect(track.mock.calls.filter(([name]) => name === 'search_performed')).toHaveLength(1));
      rejectInitial(new Error('Old request failed'));
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(el.textContent).toContain('New Law');
      expect(el.querySelector('.empty-state')).toBeNull();
      expect(track.mock.calls.filter(([name]) => name === 'search_performed')).toHaveLength(1);
    });

    function addListCard(el: HTMLElement, lawId: string): HTMLElement {
      const lawCard = document.createElement('div');
      lawCard.className = 'law-card-mini';
      lawCard.dataset.lawId = lawId;
      lawCard.innerHTML = `<a href="/law/${lawId}" data-nav="law" data-param="${lawId}">Law ${lawId}</a>`;
      el.querySelector('#category-laws-list')!.appendChild(lawCard);
      return lawCard;
    }

    it('reports laws opened from the list by card click, text link and keyboard with their rank', async () => {
      window.history.replaceState(null, '', '/category/1?page=2');
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(el.querySelector('#category-result-count')!.textContent).not.toBe(''));
      el.querySelector('#category-laws-list')!.innerHTML = '';
      const firstCard = addListCard(el, '101');
      const secondCard = addListCard(el, '102');

      secondCard.click();
      (firstCard.querySelector('a[data-nav="law"]') as HTMLElement).click();
      firstCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(track).toHaveBeenCalledWith('search_result_opened', {
        query_length: 0,
        query_token_count: 0,
        category_id: '1',
        sort: 'score',
        search_surface: 'category_detail',
        law_id: '102',
        result_position: 12,
        page: 2,
        results_count: 2,
        has_filters: false,
        open_method: 'card_click',
      });
      expect(track).toHaveBeenCalledWith('search_result_opened', expect.objectContaining({
        law_id: '101', result_position: 11, open_method: 'title_link'
      }));
      expect(track).toHaveBeenCalledWith('search_result_opened', expect.objectContaining({
        law_id: '101', result_position: 11, open_method: 'keyboard'
      }));
      expect(onNavigate).toHaveBeenCalledTimes(3);
      // Only the card click sends the product event, as in Browse
      expect(trackProductEvent).toHaveBeenCalledTimes(1);
      expect(trackProductEvent).toHaveBeenCalledWith('archive.result_open', { surface: 'category_detail' });
    });

    it('reports a click on the law page cue apart from the title link', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(el.querySelector('#category-result-count')!.textContent).not.toBe(''));
      el.querySelector('#category-laws-list')!.innerHTML = '';
      const card = addListCard(el, '101');
      card.insertAdjacentHTML('beforeend', '<p class="law-card-more"><a href="/law/101" class="law-card-more-link" data-nav="law" data-param="101">Read the full law</a></p>');

      (card.querySelector('.law-card-more-link') as HTMLElement).click();

      expect(track).toHaveBeenCalledWith('search_result_opened', expect.objectContaining({ law_id: '101', open_method: 'law_page_cue' }));
      expect(track).not.toHaveBeenCalledWith('search_result_opened', expect.objectContaining({ open_method: 'title_link' }));
      expect(onNavigate).toHaveBeenCalledTimes(1);
    });

    it('marks laws opened from in-category search results as filtered', async () => {
      const mod = await import('../src/components/advanced-search.js') as unknown as { getLocalThis: () => AdvancedSearchMockState };
      const el = CategoryDetail({ categoryId, onNavigate });
      await vi.waitFor(() => expect(api.fetchLaws).toHaveBeenCalledTimes(1));
      mod.getLocalThis().onSearch!({ attribution: 'Arthur Bloch', category_id: 1 });
      await vi.waitFor(() => expect(track).toHaveBeenCalledWith('search_performed', expect.anything()));

      addListCard(el, '101').click();

      expect(track).toHaveBeenCalledWith('search_result_opened', expect.objectContaining({
        attribution: 'Arthur Bloch',
        search_surface: 'category_detail',
        law_id: '101',
        result_position: 1,
        has_filters: true,
        open_method: 'card_click',
      }));
    });

    it('does not report law cards outside the category list', async () => {
      const el = CategoryDetail({ categoryId, onNavigate });
      await new Promise(resolve => setTimeout(resolve, 10));
      const lawCard = document.createElement('div');
      lawCard.className = 'law-card-mini';
      lawCard.dataset.lawId = '123';
      el.appendChild(lawCard);

      lawCard.click();

      expect(onNavigate).toHaveBeenCalledWith('law', '123');
      expect(track).not.toHaveBeenCalledWith('search_result_opened', expect.anything());
    });
  });
});
