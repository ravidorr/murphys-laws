import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import type { OnNavigate } from '../src/types/app.d.ts';
import type { CleanableElement } from '../src/types/app.js';
import { Categories } from '../src/views/categories.js';
import * as api from '../src/utils/api.js';
import * as exportContext from '../src/utils/export-context.js';

// Mock Sentry
vi.mock('@sentry/browser', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn()
}));

import * as Sentry from '@sentry/browser';

// Mock dependencies
vi.mock('../src/utils/api.js', () => ({
  fetchCategories: vi.fn()
}));
vi.mock('../src/utils/icons.js', () => ({
  hydrateIcons: vi.fn(),
  createIcon: vi.fn(() => document.createElement('span'))
}));
vi.mock('../src/utils/constants.js', () => ({
  SITE_DEFAULT_SOCIAL_IMAGE: 'https://murphys-laws.com/social/home.png',
  SITE_URL: 'https://murphys-laws.com',
  getRandomLoadingMessage: () => 'Loading...',
  getCategoryDisplayName: (_slug: string, apiTitle: string) => apiTitle
}));
vi.mock('../src/utils/sanitize.js', () => ({
  stripMarkdownFootnotes: vi.fn((text) => text),
  escapeHtml: vi.fn((text) => text)
}));

// Every view starts a debounced filter report when a filter is typed. Flush them after each test, so a report that is
// still waiting (800 ms of real time) cannot fire in a later test, where it would be counted by that test's pendo mock.
const debouncedTasks = vi.hoisted(() => [] as { flush: () => void }[]);
vi.mock('../src/utils/debounce.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/utils/debounce.js')>();
  return {
    ...actual,
    createDebouncedTask: (task: () => void, wait: number) => {
      const debounced = actual.createDebouncedTask(task, wait);
      debouncedTasks.push(debounced);
      return debounced;
    }
  };
});

interface CategoriesTestContext {
  onNavigate: Mock<OnNavigate>;
}

describe('Categories view', () => {
  const localThis = {} as CategoriesTestContext;

  afterEach(() => {
    while (debouncedTasks.length) debouncedTasks.pop()!.flush();
  });

  beforeEach(() => {
    localThis.onNavigate = vi.fn<OnNavigate>() as Mock<OnNavigate>;
    vi.clearAllMocks();

    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { 
          id: 1, 
          slug: 'murphys-computer-laws',
          title: "Murphy's Computer Laws", 
          description: 'Digital doom: programs are obsolete when running.',
          law_count: 163
        },
        { 
          id: 2, 
          slug: 'murphys-love-laws', 
          title: "Murphy's Love Laws", 
          description: 'Romance rules: the heart wants what it cannot have.',
          law_count: 210
        },
        { 
          id: 3, 
          slug: 'murphys-alarm-clock-laws', 
          title: "Murphy's Alarm Clock Laws", 
          description: undefined,
          law_count: 5
        }
      ]
    });
  });

  it('renders initial structure with loading state', () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    expect(el.querySelector('#categories-grid')).toBeTruthy();
    expect(el.innerHTML).toContain('Loading...');
    expect(el.className).toBe('container page');
  });

  it('fetches and displays categories', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(api.fetchCategories).toHaveBeenCalled();
    expect(el.textContent).toContain("Murphy's Alarm Clock Laws");
    expect(el.textContent).toContain("Murphy's Computer Laws");
    expect(el.textContent).toContain("Murphy's Love Laws");
  });

  it('displays category descriptions', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('Digital doom: programs are obsolete when running.');
    expect(el.textContent).toContain('Romance rules: the heart wants what it cannot have.');
  });

  it('groups categories into editorial superclusters', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.querySelector('[data-category-cluster="Technology"]')).toBeTruthy();
    expect(el.querySelector('[data-category-cluster="Everyday Life"]')).toBeTruthy();
    expect(el.querySelector('[data-category-cluster="Relationships"]')).toBeTruthy();
  });

  it('displays fallback description when none provided', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // The Alarm Clock Laws card should have the fallback description
    expect(el.textContent).toContain('Explore laws in this category.');
  });

  it('keeps the whole description in the card and leaves the clamping to CSS', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [{
        id: 1,
        slug: 'long-description',
        title: 'Long Description',
        description: 'A'.repeat(180),
        law_count: 2
      }]
    });

    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-card-description')).toBeTruthy());

    expect(el.querySelector('.category-card-description')?.textContent).toHaveLength(180);
  });

  it('stacks the clusters in one column and gives each cluster its own grid of cards', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-cluster')).toBeTruthy());

    const container = el.querySelector('#categories-grid')!;
    expect(container.classList.contains('category-clusters')).toBe(true);
    expect(container.classList.contains('categories-grid')).toBe(false);
    container.querySelectorAll('.category-cluster').forEach((cluster) => {
      expect(cluster.querySelector(':scope > .categories-grid .category-card')).toBeTruthy();
      expect(cluster.getAttribute('aria-labelledby')).toBe(cluster.querySelector('h2')!.id);
    });
  });

  it('renders the card with the count and an arrow that needs no icon hydration', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-cluster .category-card')).toBeTruthy());

    const card = el.querySelector('.category-cluster .category-card')!;
    expect(card.querySelector('.category-card-count')?.textContent?.trim()).toMatch(/^\d+ laws?$/);
    expect(card.querySelector('.category-card-arrow')?.getAttribute('aria-hidden')).toBe('true');
    expect(card.querySelector('[data-icon]')).toBeNull();
  });

  it('says nothing matches, rather than that categories are loading, when a search finds none', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-card')).toBeTruthy());

    const filter = el.querySelector('#category-filter') as HTMLInputElement;
    filter.value = 'zzzz no such category';
    filter.dispatchEvent(new Event('input', { bubbles: true }));

    expect(el.textContent).toContain('No categories match');
    expect(el.textContent).not.toContain('Categories are being loaded');
    expect(el.querySelector('#category-filter-status')?.textContent).toBe('0 categories found');
  });

  it('filters categories and hides featured cards while searching', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-card')).toBeTruthy());
    const filter = el.querySelector('#category-filter') as HTMLInputElement;

    filter.value = 'digital doom';
    filter.dispatchEvent(new Event('input', { bubbles: true }));

    expect(el.querySelectorAll('#categories-grid .category-card')).toHaveLength(1);
    expect(el.querySelector('#category-filter-status')?.textContent).toBe('1 categories found');
    expect(el.querySelector('#featured-categories')?.hasAttribute('hidden')).toBe(true);

    filter.value = '';
    filter.dispatchEvent(new Event('input', { bubbles: true }));
    expect(el.querySelector('#category-filter-status')?.textContent).toBe('3 categories');
    expect(el.querySelector('#featured-categories')?.hasAttribute('hidden')).toBe(false);
  });

  it('ignores unrelated input, key, and click events', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-card')).toBeTruthy());
    const unrelatedInput = document.createElement('input');
    unrelatedInput.id = 'unrelated';
    el.appendChild(unrelatedInput);

    unrelatedInput.dispatchEvent(new Event('input', { bubbles: true }));
    unrelatedInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    unrelatedInput.click();

    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('handles filtering when the optional status element is absent', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-card')).toBeTruthy());
    el.querySelector('#category-filter-status')?.remove();
    const filter = el.querySelector('#category-filter') as HTMLInputElement;

    filter.value = 'computer';
    filter.dispatchEvent(new Event('input', { bubbles: true }));

    expect(el.querySelectorAll('#categories-grid .category-card')).toHaveLength(1);
  });

  it('ignores Enter on an element outside a category card', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-card')).toBeTruthy());
    const button = document.createElement('button');
    el.appendChild(button);

    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('displays law counts', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('163 laws');
    expect(el.textContent).toContain('210 laws');
    expect(el.textContent).toContain('5 laws');
  });

  it('displays singular "law" for count of 1', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'single', title: 'Single Law Category', description: 'One law only.', law_count: 1 }
      ]
    });

    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('1 law');
    expect(el.textContent).not.toContain('1 laws');
  });

  it('sorts categories alphabetically within editorial groups', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const cards = el.querySelectorAll('#categories-grid .category-card');
    expect(cards.length).toBe(3);
    expect(el.querySelector('[data-category-cluster="Technology"]')?.textContent).toContain("Murphy's Computer Laws");
    expect(el.querySelector('[data-category-cluster="Everyday Life"]')?.textContent).toContain("Murphy's Alarm Clock Laws");
    expect(el.querySelector('[data-category-cluster="Relationships"]')?.textContent).toContain("Murphy's Love Laws");
  });

  it('L139 B1: click on category card triggers onNavigate with slug', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const card = el.querySelector('.category-card[data-category-slug="murphys-computer-laws"]');
    expect(card).toBeTruthy();
    (card as HTMLElement)!.click();
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-computer-laws');
  });

  it('navigates once, without following the href, when the title or arrow inside a card is clicked', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('.category-cluster .category-card')).toBeTruthy());

    for (const selector of ['.category-card-title', '.category-card-arrow']) {
      localThis.onNavigate.mockClear();
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      el.querySelector(`.category-cluster .category-card[data-category-slug="murphys-computer-laws"] ${selector}`)!.dispatchEvent(click);

      expect(click.defaultPrevented).toBe(true);
      expect(localThis.onNavigate).toHaveBeenCalledTimes(1);
      expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-computer-laws');
    }
  });

  it('navigates from a featured card too', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [{ id: 1, slug: 'murphys-love-laws', title: "Murphy's Love Laws", description: 'Romance.', law_count: 2 }]
    });
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => expect(el.querySelector('#featured-categories .category-card')).toBeTruthy());

    (el.querySelector('#featured-categories .category-card') as HTMLElement).click();
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-love-laws');
  });

  it('navigates to category on card click', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const card = el.querySelector('.category-card[data-category-slug="murphys-computer-laws"]');
    expect(card).toBeTruthy();
    
    (card as HTMLElement)!.click();
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-computer-laws');
  });

  it('L149 B1: keydown on category card enters card branch', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const card = el.querySelector('.category-card[data-category-slug="murphys-love-laws"]');
    expect(card).toBeTruthy();
    card!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-love-laws');
  });

  it('L154 B1: keydown on card with slug calls onNavigate', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));
    const card = el.querySelector('.category-card[data-category-slug="murphys-alarm-clock-laws"]');
    expect(card).toBeTruthy();
    card!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-alarm-clock-laws');
  });

  it('navigates to category on Enter key press', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const card = el.querySelector('.category-card[data-category-slug="murphys-love-laws"]');
    expect(card).toBeTruthy();
    
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    card!.dispatchEvent(enterEvent);
    
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-love-laws');
  });

  it('navigates to category on Space key press', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const card = el.querySelector('.category-card[data-category-slug="murphys-alarm-clock-laws"]');
    expect(card).toBeTruthy();
    
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
    card!.dispatchEvent(spaceEvent);
    
    expect(localThis.onNavigate).toHaveBeenCalledWith('category', 'murphys-alarm-clock-laws');
  });

  it('has accessible attributes on cards', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const card = el.querySelector('.category-card');
    expect(card).toBeTruthy();
    expect(card!.tagName).toBe('A');
    expect(card!.getAttribute('href')).toMatch(/^\/category\//);
    expect(card!.classList.contains('card')).toBe(true);
    expect(card!.classList.contains('card--category')).toBe(true);
    expect(card!.classList.contains('category-card--rich')).toBe(true);
    // The link's name is its own text (title, description and count), not an aria-label that leaves text out
    expect(card!.hasAttribute('aria-label')).toBe(false);
    expect(card!.textContent).toContain('laws');
  });

  it('displays empty state when no categories', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({ data: [] });

    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('No categories found');
  });

  it('displays error state on API failure', async () => {
    vi.mocked(api.fetchCategories).mockRejectedValue(new Error('Network error'));

    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('Failed to load categories');
    expect(el.querySelector('#retry-categories')).toBeTruthy();
    expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error));
  });

  it('retries loading on retry button click', async () => {
    vi.mocked(api.fetchCategories).mockRejectedValueOnce(new Error('Network error'));
    
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('Failed to load categories');
    expect(api.fetchCategories).toHaveBeenCalledTimes(1);

    // Reset mock to succeed on retry
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [{ id: 1, slug: 'test', title: 'Test Category', description: 'Test', law_count: 10 }]
    });

    const retryBtn = el.querySelector('#retry-categories');
    (retryBtn as HTMLElement).click();
    
    await new Promise(resolve => setTimeout(resolve, 10));
    
    expect(api.fetchCategories).toHaveBeenCalledTimes(2);
    expect(el.textContent).toContain('Test Category');
  });

  it('sets page title', async () => {
    Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(document.title).toContain("Browse Murphy's Laws by Category");
  });

  it('renders page header', () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    
    expect(el.textContent).toContain("Browse Murphy's Laws by Category");
  });

  it('removes loading state after categories load', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    
    // Initially has loading class
    const grid = el.querySelector('#categories-grid');
    expect(grid).toBeTruthy();
    expect(grid!.classList.contains('loading-placeholder')).toBe(true);
    
    await new Promise(resolve => setTimeout(resolve, 10));
    
    // After load, should not have loading class
    expect(grid!.classList.contains('loading-placeholder')).toBe(false);
  });

  it('handles category with law_count of 0', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'empty-category', title: 'Empty Category', description: 'No laws here.', law_count: 0 }
      ]
    });

    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    expect(el.textContent).toContain('0 laws');
  });

  it('handles category with undefined law_count', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({
      data: [
        { id: 1, slug: 'no-count', title: 'No Count Category', description: 'Missing count.' }
      ]
    });

    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Should default to 0
    expect(el.textContent).toContain('0 laws');
  });

  it('handles response with undefined data', async () => {
    vi.mocked(api.fetchCategories).mockResolvedValue({} as Awaited<ReturnType<typeof api.fetchCategories>>);

    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Should show empty state
    expect(el.textContent).toContain('No categories found');
  });

  it('ignores click events from non-HTMLElement targets', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Create a click event with a non-HTMLElement target (e.g., text node)
    const textNode = document.createTextNode('text');
    el.appendChild(textNode);
    
    const clickEvent = new MouseEvent('click', { bubbles: true });
    Object.defineProperty(clickEvent, 'target', { value: textNode });
    
    el.dispatchEvent(clickEvent);
    
    // onNavigate should not be called
    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('ignores keydown events from non-HTMLElement targets', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    const textNode = document.createTextNode('text');
    el.appendChild(textNode);
    
    const keyEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    Object.defineProperty(keyEvent, 'target', { value: textNode });
    
    el.dispatchEvent(keyEvent);
    
    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('does not navigate when clicking card without slug attribute', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Reset the mock to clear any calls from initial render
    vi.mocked(localThis.onNavigate).mockClear();

    // Create a card manually without the data-category-slug attribute
    const manualCard = document.createElement('div');
    manualCard.className = 'category-card';
    // No data-category-slug attribute set at all
    el.appendChild(manualCard);

    manualCard.click();
    
    // onNavigate should not have been called since card has no slug
    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('does not navigate on keydown when card has no slug attribute', async () => {
    const el = Categories({ onNavigate: localThis.onNavigate });
    await new Promise(resolve => setTimeout(resolve, 10));

    // Reset the mock to clear any calls from initial render
    vi.mocked(localThis.onNavigate).mockClear();

    // Create a card manually without the data-category-slug attribute
    const manualCard = document.createElement('div');
    manualCard.className = 'category-card';
    // No data-category-slug attribute set at all
    el.appendChild(manualCard);

    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    manualCard.dispatchEvent(enterEvent);
    
    // onNavigate should not have been called since card has no slug
    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('cleanup calls clearExportContent', async () => {
    const clearSpy = vi.spyOn(exportContext, 'clearExportContent');
    const el = Categories({ onNavigate: localThis.onNavigate });
    await vi.waitFor(() => {
      expect(el.querySelector('.category-card')).toBeTruthy();
    });
    (el as CleanableElement).cleanup!();
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  describe('Pendo tracking', () => {
    type PendoTrack = (eventName: string, properties?: Record<string, unknown>) => void;
    let track: ReturnType<typeof vi.fn<PendoTrack>>;

    async function renderLoadedCategories() {
      const el = Categories({ onNavigate: localThis.onNavigate });
      await vi.waitFor(() => expect(el.querySelector('.category-card')).toBeTruthy());
      vi.useFakeTimers();
      const filter = el.querySelector('#category-filter') as HTMLInputElement;
      const typeFilter = (value: string) => {
        filter.value = value;
        filter.dispatchEvent(new Event('input', { bubbles: true }));
      };
      return { el, typeFilter };
    }

    beforeEach(() => {
      track = vi.fn<PendoTrack>();
      window.pendo = { track };
    });

    afterEach(() => {
      vi.useRealTimers();
      delete window.pendo;
    });

    it('reports a filter once typing settles, once per distinct query', async () => {
      const { typeFilter } = await renderLoadedCategories();

      typeFilter('comp');
      vi.advanceTimersByTime(799);
      typeFilter('Computer');
      vi.advanceTimersByTime(799);
      expect(track).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(track).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith('categories_filtered', {
        query_length: 8,
        query_token_count: 1,
        results_count: 1,
        total_categories: 3,
      });

      typeFilter('computer ');
      vi.advanceTimersByTime(800);
      typeFilter('');
      vi.advanceTimersByTime(800);
      expect(track).toHaveBeenCalledTimes(1);

      typeFilter('computer');
      vi.advanceTimersByTime(800);
      expect(track).toHaveBeenCalledTimes(2);
    });

    it('reports filters that match nothing', async () => {
      const { typeFilter } = await renderLoadedCategories();

      typeFilter('zebra');
      vi.advanceTimersByTime(800);

      expect(track).toHaveBeenCalledWith('categories_filtered', expect.objectContaining({
        query_length: 5, query_token_count: 1, results_count: 0
      }));
    });

    it('reports a filter that is still settling when the view unmounts', async () => {
      const { el, typeFilter } = await renderLoadedCategories();

      typeFilter('love');
      (el as CleanableElement).cleanup!();

      expect(track).toHaveBeenCalledWith('categories_filtered', expect.objectContaining({
        query_length: 4, query_token_count: 1, results_count: 1
      }));
      vi.advanceTimersByTime(800);
      expect(track).toHaveBeenCalledTimes(1);
    });
  });
});
