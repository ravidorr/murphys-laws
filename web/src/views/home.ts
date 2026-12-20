// Home view: fetch laws from API and render sections (no local mock data)

import { LawOfTheDay } from '@components/law-of-day.ts';
import { SodCalculatorSimple } from '@components/sod-calculator-simple.ts';
import { Trending } from '@components/trending.ts';
import { DailyEmailSignup } from '@components/daily-email-signup.ts';
import { ARCHIVE_SEARCH_HTML } from './home-archive-search.ts';
import {
  consumeEarlyLawOfTheDay,
  fetchLawOfTheDay,
  peekEarlyLawOfTheDay,
  reportLawOfTheDayFailure,
  reportLawOfTheDayRenderFailure
} from '../utils/api.ts';
import { triggerAdSense } from '../utils/ads.ts';
import { setExportContent, clearExportContent, ContentType } from '../utils/export-context.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import { trackPendoEvent } from '@utils/pendo.ts';
import type { CleanableElement, OnNavigate, SearchFilters, SearchSurface, Law } from '../types/app.d.ts';

type OnSearch = (filters: SearchFilters, surface?: SearchSurface) => void;
type DailyLawState = 'loading' | 'ready' | 'empty' | 'error';

interface RenderHomeOptions {
  dailyLawState?: DailyLawState;
}

const CATEGORY_DISCOVERY_HTML = `
  <section class="section card card--section section-card mb-12" data-home-zone="category-discovery" aria-labelledby="category-discovery-heading">
    <div class="section-header">
      <h2 id="category-discovery-heading" class="section-title"><span class="accent-text">Browse</span> by Theme</h2>
    </div>
    <div class="section-subheader">
      <p class="section-subtitle">Jump into grouped categories for technology, work, travel, relationships, and everyday trouble.</p>
    </div>
    <div class="section-body">
      <div class="not-found-actions">
        <a href="/categories" class="btn" data-nav="categories">Explore Categories</a>
        <a href="/category/murphys-technology-laws" class="btn outline" data-nav="category:murphys-technology-laws">Technology Laws</a>
        <a href="/category/murphys-office-laws" class="btn outline" data-nav="category:murphys-office-laws">Work Laws</a>
        <a href="/examples" class="btn outline" data-nav="examples">Real-life Murphy's Law examples</a>
      </div>
    </div>
  </section>
`;

const SUBMIT_CTA_HTML = `
  <section class="section card card--section section-card mb-12" aria-labelledby="submit-cta-heading">
    <div class="section-header">
      <h2 id="submit-cta-heading" class="section-title"><span class="accent-text">Submit</span> Your Own</h2>
    </div>
    <div class="section-subheader">
      <p class="section-subtitle">Contributions are human-reviewed before publication. Send the sharp version, include attribution if you know it, and check for duplicates first.</p>
    </div>
    <div class="section-body">
      <a href="/submit" class="btn" data-nav="submit">Submit a Law</a>
    </div>
  </section>
`;

function renderDailyLawZone(
  zone: HTMLElement,
  law: Law | null,
  onNavigate: OnNavigate,
  requestedState: DailyLawState
): void {
  const state = requestedState === 'ready' && !law ? 'empty' : requestedState;
  zone.replaceChildren();
  zone.dataset.dailyLawState = state;
  zone.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');

  if (state === 'loading' || (state === 'ready' && law)) {
    zone.appendChild(LawOfTheDay({ law, onNavigate }));
    return;
  }

  const fallback = document.createElement('section');
  fallback.className = 'section card card--section section-card mb-12';
  const message = state === 'error'
    ? 'The daily law could not be loaded. The rest of the archive is still available.'
    : 'There is no daily law available right now. Explore the complete archive instead.';
  const action = state === 'error'
    ? '<button type="button" class="btn outline" data-action="retry">Try Again</button>'
    : '<a href="/browse" class="btn outline" data-nav="browse">Browse All Laws</a>';

  fallback.innerHTML = `
    <div class="section-header">
      <h2 class="section-title"><span class="accent-text">Murphy's</span> Law of the Day</h2>
    </div>
    <div class="section-body">
      <p>${message}</p>
      ${action}
    </div>
  `;
  zone.appendChild(fallback);
}

// Exported for testing
// Note: _categories parameter kept for backward compatibility with tests
export function renderHome(
  el: HTMLElement,
  lawOfTheDay: Law | null,
  _categories: unknown,
  onNavigate: OnNavigate,
  onSearch?: OnSearch,
  options: RenderHomeOptions = {}
): void {
  el.innerHTML = '';

  // Primary discovery zone
  const browseWrap = document.createElement('div');
  browseWrap.innerHTML = ARCHIVE_SEARCH_HTML;
  const browseCta = browseWrap.firstElementChild!;
  hydrateIcons(browseCta as HTMLElement);
  el.appendChild(browseCta);
  const searchForm = browseCta.querySelector<HTMLFormElement>('form[role="search"]')!;
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = searchForm.querySelector<HTMLInputElement>('input[type="search"]')!;
    const query = input.value.trim();
    // A blank search opens the full archive instead of re-rendering the home page; 'blank' keeps it apart from
    // the Browse All Laws link, which reports result 'browse'
    if (!query) {
      trackProductEvent('archive.search', { surface: 'home', result: 'blank' });
      onNavigate('browse');
      return;
    }
    trackProductEvent('archive.search', { surface: 'home', result: 'submitted' });
    if (onSearch) onSearch({ q: query }, 'home');
    else onNavigate('browse');
  });

  const lawZone = document.createElement('div');
  lawZone.className = 'min-h-400';
  lawZone.setAttribute('data-home-zone', 'law-of-day');
  renderDailyLawZone(
    lawZone,
    lawOfTheDay,
    onNavigate,
    options.dailyLawState ?? (lawOfTheDay ? 'ready' : 'empty')
  );
  el.appendChild(lawZone);

  // Trending Now follows the Law of the Day for every visitor, so more laws to open come before the signup form
  const trendingZone = document.createElement('section');
  trendingZone.setAttribute('data-home-zone', 'trending');
  trendingZone.className = 'section mb-12';
  trendingZone.appendChild(Trending());
  el.appendChild(trendingZone);

  // The daily email offer stays near the law it delivers, not after the tools and submissions
  el.appendChild(DailyEmailSignup());

  const categoryWrap = document.createElement('div');
  categoryWrap.innerHTML = CATEGORY_DISCOVERY_HTML;
  const categorySection = categoryWrap.firstElementChild!;
  hydrateIcons(categorySection as HTMLElement);
  el.appendChild(categorySection);

  const toolsZone = document.createElement('section');
  toolsZone.setAttribute('data-home-zone', 'tools-submit');

  const calcWidget = SodCalculatorSimple({ onNavigate });
  toolsZone.appendChild(calcWidget);
  (toolsZone as CleanableElement).cleanup = () => {
    (calcWidget as CleanableElement).cleanup?.();
  };

  const submitWrap = document.createElement('div');
  submitWrap.innerHTML = SUBMIT_CTA_HTML;
  const submitCta = submitWrap.firstElementChild!;
  toolsZone.appendChild(submitCta);
  hydrateIcons(toolsZone);
  el.appendChild(toolsZone);

}

export function Home({ onNavigate, onSearch }: { onNavigate: OnNavigate; onSearch?: OnSearch }): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'container page pt-0 min-h-400';
  el.setAttribute('aria-live', 'polite');

  // The inline script in index.html starts the daily-law request before this bundle loads. If its answer is
  // already here, render the law in the first pass: no spinner, no second request, nothing repainted.
  const earlyLaw = peekEarlyLawOfTheDay();
  renderHome(el, earlyLaw, [], onNavigate, onSearch, { dailyLawState: earlyLaw ? 'ready' : 'loading' });

  function onDailyLawShown(lawOfTheDay: Law | null) {
    // Signal that meaningful content is ready for ads - pass element for validation
    triggerAdSense(el);

    // Register export content for home page (law of the day if available)
    if (lawOfTheDay) {
      setExportContent({
        type: ContentType.SINGLE_LAW,
        title: 'Law of the Day',
        data: lawOfTheDay
      });
    } else {
      clearExportContent();
    }
  }

  // The error state with its retry button; the page around it keeps working
  function showDailyLawError() {
    const currentLawZone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]');
    if (currentLawZone) {
      renderDailyLawZone(currentLawZone, null, onNavigate, 'error');
    }
    try {
      // No law: clears the export content and still signals the ad listener, like a law would
      onDailyLawShown(null);
    } catch (error) {
      reportLawOfTheDayRenderFailure(error);
    }
  }

  function fetchAndRender() {
    const lawZone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]')!;
    renderDailyLawZone(lawZone, null, onNavigate, 'loading');

    // Two separate steps, so that each failure gets its own handling: a request that failed, or that answered with
    // something that is not a law, is reported with its reason, and an exception thrown while showing the law is a bug
    // of the page. fetchLawOfTheDay only resolves with a law: the app's own request is checked in requestLawOfTheDay and an
    // adopted early request by the inline script in index.html.
    fetchLawOfTheDay().then(
      (lawJson): void => {
        const lawOfTheDay = lawJson.data[0]!;
        try {
          const currentLawZone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]');
          if (currentLawZone) {
            renderDailyLawZone(currentLawZone, lawOfTheDay, onNavigate, 'ready');
          }
          onDailyLawShown(lawOfTheDay);
        } catch (error) {
          reportLawOfTheDayRenderFailure(error);
          showDailyLawError();
        }
      },
      (error: unknown): void => {
        reportLawOfTheDayFailure(error);
        showDailyLawError();
      }
    );
  }

  // The complete page structure is already rendered; only the reserved daily-law slot changes.
  if (earlyLaw) {
    consumeEarlyLawOfTheDay();
    // Deferred to a microtask: the page is not mounted yet, and main.ts registers the ad listener right after
    // the first render, so a synchronous content-ready event would be missed and no ads would load.
    void Promise.resolve().then(() => onDailyLawShown(earlyLaw));
  } else {
    fetchAndRender();
  }

  // Tags a law opened from home with the section it came from (law-of-day or trending)
  function reportLawOpen(source: Element): void {
    const lawId = source.closest('[data-law-id]')?.getAttribute('data-law-id');
    const section = source.closest('[data-home-zone]')?.getAttribute('data-home-zone');
    if (lawId && section) trackPendoEvent('home_law_opened', { section, law_id: lawId });
  }

  // The Law of the Day link navigates in its own handler, which runs before this view's bubble-phase one:
  // reporting in the capture phase keeps the event on the home page, as for the other sections
  el.addEventListener('click', (e) => {
    const link = e.target instanceof Element ? e.target.closest('a[data-law-id]') : null;
    if (link) reportLawOpen(link);
  }, true);

  el.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    if (t.closest('[data-action="retry"]')) {
      fetchAndRender();
      return;
    }

    // A law card's link (Trending Now) opens that law in the app unless the visitor asked for a new tab
    const lawLink = t.closest('a[data-nav="law"]');
    if (lawLink) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const lawParam = lawLink.getAttribute('data-param') || lawLink.closest<HTMLElement>('[data-law-id]')?.dataset.lawId;
      // Without a law to open, the link's own page load takes over
      if (!lawParam) return;
      e.preventDefault();
      reportLawOpen(lawLink);
      onNavigate('law', lawParam);
      return;
    }

    const navBtn = t.closest('[data-nav]');
    if (navBtn) {
      const navTarget = navBtn.getAttribute('data-nav');
      if (navTarget) {
        if (navTarget.startsWith('category:')) {
          const catId = navTarget.split(':')[1];
          trackProductEvent('category.click', { surface: 'home', category: catId });
          onNavigate('category', catId);
        } else {
          if (navTarget === 'browse') trackProductEvent('archive.search', { surface: 'home', result: 'browse' });
          if (navTarget === 'submit') trackProductEvent('submit.start', { surface: 'home' });
          if (navTarget === 'law') reportLawOpen(navBtn);
          onNavigate(navTarget);
        }
        return;
      }
    }

    const lawHost = t.closest('[data-law-id]');
    if (lawHost) {
      // Don't navigate if clicking on interactive elements (buttons for voting, favorites, share)
      if (t.closest('button, a')) return;
      const id = lawHost.getAttribute('data-law-id');
      if (id) {
        reportLawOpen(lawHost);
        onNavigate('law', id);
      }
    }
  });

  // Keyboard navigation for law cards and category cards (WCAG 2.1.1)
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;

    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    // Handle law card keyboard activation
    const lawHost = t.closest('[data-law-id]');
    if (lawHost) {
      const id = lawHost.getAttribute('data-law-id');
      if (id) {
        e.preventDefault();
        reportLawOpen(lawHost);
        onNavigate('law', id);
      }
      return;
    }

    // Handle category card keyboard activation
    const navBtn = t.closest('[data-nav]');
    if (navBtn) {
      const navTarget = navBtn.getAttribute('data-nav');
      if (navTarget) {
        e.preventDefault();
        if (navTarget.startsWith('category:')) {
          const catId = navTarget.split(':')[1];
          onNavigate('category', catId);
        } else {
          onNavigate(navTarget);
        }
      }
    }
  });

  // Cleanup function to clear export content on unmount
  (el as CleanableElement).cleanup =() => {
    (el.querySelector('[data-home-zone="tools-submit"]') as CleanableElement | null)?.cleanup?.();
    clearExportContent();
  };

  return el;
}
