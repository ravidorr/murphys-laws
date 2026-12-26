// Initialize Sentry first to capture all errors on the production origin only.
import * as Sentry from '@sentry/browser';
import { isOpaqueScriptError, isServiceWorkerTransientError } from './utils/error-handler.ts';
import { isCanonicalRuntime } from './utils/novus-agent.ts';
import { initTelemetry } from './utils/telemetry.ts';
import { installLegacyPolyfills } from './utils/legacy-polyfills.ts';
import { showErrorBanner } from './utils/error-banner.ts';
import { applyLegacyDisplayClass } from './utils/legacy-display.ts';

// Older browsers (Kindle) lack some DOM methods the views use; install them before anything renders.
installLegacyPolyfills();
applyLegacyDisplayClass();

// Sentry, Novus by Pendo and Google Analytics start here, and only after the visitor has allowed analytics
// (see utils/telemetry.ts and utils/consent.ts).
const isCanonicalTelemetryRuntime = isCanonicalRuntime();
initTelemetry();

// Register PWA service worker for offline support
import { registerServiceWorker } from './utils/service-worker-registration.ts';
import { showUpdateAvailable } from './components/update-notification.ts';
import { handleNeedRefresh, handleRegistered } from './utils/update-policy.ts';
import { scheduleServiceWorkerUpdateCheck } from './utils/service-worker-update.ts';

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const updateSW = registerServiceWorker({
  onNeedRefresh() {
    // New content is available: the toast shows only for a tab open, or a version waiting, for a week
    handleNeedRefresh(
      {
        storage: safeStorage(),
        version: import.meta.env.VITE_APP_VERSION,
        now: () => Date.now(),
        pageAgeMs: () => performance.now(),
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
      },
      showUpdateAvailable,
      (reload) => updateSW(reload),
    );
  },
  onRegisteredSW(swUrl, registration) {
    if (registration) {
      handleRegistered(registration, safeStorage());
      scheduleServiceWorkerUpdateCheck(registration);
    }
  },
  onRegisterError(error) {
    // Service worker registration errors are typically caused by:
    // - Module import failures (stale cache, network issues)
    // - Browser restrictions (private mode, extensions blocking)
    // These are transient issues outside our control, so we just log to console.
    console.error('Service worker registration failed:', error);
  }
});

import { defineRoute, definePreload, navigate, startRouter, forceRender, currentRoute, RELOADING_ATTRIBUTE } from './router.ts';
import { Header } from './components/header.ts';
import { Footer } from './components/footer.ts';
import { initBackToTop } from './components/back-to-top.ts';
import { startLanguageSuggest } from './components/language-suggest.ts';
import { initConsentBanner } from './components/consent-banner.ts';
import { captureEntryContext } from './utils/entry-context.ts';
import { CRANES_LAW_PAGE, HOME_PAGE_SNIPPET, SODS_LAW_VS_MURPHYS_SNIPPET, SITE_DEFAULT_SOCIAL_IMAGE, SOCIAL_IMAGE_SOD, SOCIAL_IMAGE_TOAST } from './utils/constants.ts';
import { updatePageMetadata } from './utils/dom.ts';
import { clearReloadMarker, prerenderedContent, reloadForPrerender, resetLocaleHead } from './utils/localized-page.ts';
import { syncChromeStrings } from './utils/i18n.ts';
import { Home } from './views/home.ts';
import { Browse } from './views/browse.ts';
import { LawDetail } from './views/law-detail.ts';
import { CategoryDetail } from './views/category-detail.ts';
import { Categories } from './views/categories.ts';
import { Favorites } from './views/favorites.ts';
import { SubmitLawSection } from './components/submit-law.ts';
import { renderBooksPage, hideMissingCovers, BOOKS_PAGE_TITLE, BOOKS_PAGE_DESCRIPTION } from './utils/books.ts';
import { renderPostersPage, POSTERS_PAGE_TITLE, POSTERS_PAGE_DESCRIPTION } from './utils/posters.ts';
import { Calculator } from './views/sods-calculator.ts';
import { ButteredToastCalculator } from './views/buttered-toast-calculator.ts';
import { NotFound } from './views/not-found.ts';
import { isFavoritesEnabled } from './utils/feature-flags.ts';
import { toggleFavorite } from './utils/favorites.ts';
import { initShareActions } from './utils/share-actions.ts';
import {
  setSiteStructuredData,
  setHomeStructuredData,
  setBrowseStructuredData,
  setLawStructuredData,
  setSodCalculatorStructuredData,
  setToastCalculatorStructuredData,
  setContentBreadcrumbStructuredData,
  clearPageStructuredData
} from '@modules/structured-data.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { initKeyboardShortcuts } from './utils/keyboard-shortcuts.ts';
import { count as metricsCount, distribution as metricsDistribution } from './utils/metrics.ts';
import {
  initInstallPrompt,
  trackPageView,
  trackLawView,
  trackCalculatorUse
} from './components/install-prompt.ts';
import type { SearchFilters, SearchSurface } from './types/app.d.ts';

// Actions
function onNavigate(page: string, param?: string): void {
  // Handle compound routes like "calculator/sods-law"
  if (page && page.includes('/') && !param) {
    const parts = page.split('/');
    navigate(parts[0] ?? '', parts[1] ?? '');
  } else {
    navigate(page, param);
  }
}

/**
 * Handle navigation to a specific category page
 * @param {string|number} categoryId - The category ID or slug to navigate to
 */
function handleCategoryNavigation(categoryId: string | number): void {
  onNavigate('category', String(categoryId));
}

/**
 * Handle search query navigation - navigates to or refreshes the browse page
 */
function handleSearchNavigation(filters: SearchFilters, surface?: SearchSurface) {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.attribution) params.set('attribution', filters.attribution);
  const search = params.toString();
  const target = `/browse${search ? `?${search}` : ''}`;

  // Browse reads searchSurface from history.state to attribute the search to its entry point
  const state = { name: 'browse', searchSurface: surface };
  if (`${location.pathname}${location.search}` !== target) {
    history.pushState(state, '', target);
  } else {
    history.replaceState(state, '', target);
  }
  forceRender();
}

/**
 * Handle clearing filters - returns to home or refreshes browse if already there
 */
function handleClearFilters() {
  const { name } = currentRoute();
  if (name === 'browse') {
    forceRender();
  } else {
    navigate('home');
  }
}

/**
 * Main search handler - dispatches to appropriate navigation handler based on filters
 * @param {Object} filters - Search filters object
 * @param {string} [filters.q] - Search query text
 * @param {string|number} [filters.category_id] - Category ID for category navigation
 * @param {string} [filters.attribution] - Attribution filter
 * @param {SearchSurface} [surface] - Search box the visitor used (for analytics)
 */
function onSearch(filters: SearchFilters, surface?: SearchSurface): void {
  if (filters.category_id) {
    handleCategoryNavigation(filters.category_id);
  } else if (filters.q || filters.attribution) {
    handleSearchNavigation(filters, surface);
  } else {
    handleClearFilters();
  }
}

// Mount
const app = document.getElementById('app');
if (!app) throw new Error('App container #app not found');

// Set evergreen structured data once
setSiteStructuredData();

// Layout wrapper: header + page + footer
function layout(node: HTMLElement, { hideAds = false, socialImage = SITE_DEFAULT_SOCIAL_IMAGE } = {}): HTMLElement {
  const onTranslatedPage = currentRoute().name === 'localized';
  if (!onTranslatedPage) resetLocaleHead();
  syncChromeStrings(onTranslatedPage);
  const description = document.querySelector('meta[name="description"]')?.getAttribute('content') || '';
  updatePageMetadata({
    title: document.title,
    description,
    path: location.pathname,
    image: socialImage
  });
  const wrap = document.createElement('div');
  wrap.className = 'min-h-screen flex flex-col';

  const header = Header({
    onSearch,
    onNavigate,
    currentPage: currentRoute().name || 'home',
  });

  const main = document.createElement('main');
  main.className = 'flex-1';
  main.id = 'main-content';
  main.appendChild(node);

  const footer = Footer({ onNavigate, hideAds });

  wrap.appendChild(header);
  wrap.appendChild(main);
  wrap.appendChild(footer);

  hydrateIcons(wrap);
  
  return wrap;
}

// The Markdown pages (with `marked` and their text) are one chunk, loaded before the first of those routes renders
type ContentViews = typeof import('./views/content-pages.ts');
let contentViews: ContentViews;
const loadContentViews = () => import('./views/content-pages.ts').then((module) => { contentViews = module; });

// Define routes
const routesMap = {
  home: () => {
    trackPageView();
    setHomeStructuredData();
    updatePageMetadata({
      title: HOME_PAGE_SNIPPET.title,
      description: HOME_PAGE_SNIPPET.description,
      path: '/'
    });
    return layout(Home({ onNavigate, onSearch }));
  },
  category: ({ param }: { param?: string | null }) => {
    trackPageView();
    clearPageStructuredData();
    return layout(CategoryDetail({ categoryId: param ?? '', onNavigate }));
  },
  browse: () => {
    trackPageView();
    setBrowseStructuredData();
    return layout(Browse({ onNavigate }));
  },
  categories: () => {
    trackPageView();
    clearPageStructuredData();
    return layout(Categories({ onNavigate }));
  },
  favorites: () => {
    trackPageView();
    clearPageStructuredData();
    // If feature disabled, redirect to home
    if (!isFavoritesEnabled()) {
      return layout(Home({ onNavigate, onSearch }));
    }
    return layout(Favorites({ onNavigate }));
  },
  law: ({ param, prerendered }: { param?: string | null; prerendered?: HTMLElement | null }) => {
    trackPageView();
    trackLawView();
    return layout(LawDetail({ lawId: param ?? '', onNavigate, onSearch, onStructuredData: setLawStructuredData, prerendered }));
  },
  // A translated page: the server prerendered it (head, canonical, hreflang and body), so keep that markup. Without
  // it (a client-side visit, or the dev server) the page is not known here, and it is a 404 rather than the English app.
  localized: ({ prerendered }: { param?: string | null; prerendered?: HTMLElement | null }) => {
    const content = prerenderedContent(prerendered);
    if (content) {
      trackPageView();
      clearReloadMarker(location.pathname);
      return layout(content);
    }
    // Without the server's markup, load the page from the server once (before any page view is counted); if that
    // does not help, it is a 404
    if (reloadForPrerender(location.pathname)) {
      const placeholder = document.createElement('div');
      placeholder.setAttribute(RELOADING_ATTRIBUTE, '');
      return placeholder;
    }
    trackPageView();
    return notFoundRoute();
  },
  submit: () => {
    trackPageView();
    updatePageMetadata({
      title: "Submit a Murphy's Law | Murphy's Law Archive",
      description: "Submit a Murphy's Law for human review, with attribution guidance and duplicate checking.",
      path: '/submit'
    });
    const container = document.createElement('div');
    container.className = 'container page pt-0';

    // Add page title h1
    const h1 = document.createElement('h1');
    h1.className = 'page-title mb-4';
    h1.innerHTML = '<span class="accent-text">Submit</span> a Law';
    container.appendChild(h1);

    // A search that found nothing on Browse carries its words here, so the visitor doesn't retype them
    const submitSection = SubmitLawSection({ initialText: consumeSubmitPrefillText() });
    container.appendChild(submitSection);
    clearPageStructuredData();
    return layout(container);
  },
  books: () => {
    trackPageView();
    updatePageMetadata({
      title: `${BOOKS_PAGE_TITLE} | Murphy's Law Archive`,
      description: BOOKS_PAGE_DESCRIPTION,
      path: '/books'
    });
    const container = document.createElement('div');
    container.innerHTML = renderBooksPage();
    hideMissingCovers(container);
    setContentBreadcrumbStructuredData([{ name: BOOKS_PAGE_TITLE, path: '/books' }]);
    return layout(container);
  },
  posters: () => {
    trackPageView();
    updatePageMetadata({
      title: `${POSTERS_PAGE_TITLE} | Murphy's Law Archive`,
      description: POSTERS_PAGE_DESCRIPTION,
      path: '/posters'
    });
    const container = document.createElement('div');
    container.innerHTML = renderPostersPage();
    setContentBreadcrumbStructuredData([{ name: POSTERS_PAGE_TITLE, path: '/posters' }]);
    return layout(container);
  },
  calculator: ({ param }: { param?: string | null }) => {
    trackPageView();
    trackCalculatorUse();
    // Handle /calculator/sods-law and /calculator/buttered-toast
    if (param === 'buttered-toast') {
      setToastCalculatorStructuredData();
      return layout(ButteredToastCalculator(), { socialImage: SOCIAL_IMAGE_TOAST });
    }
    // Default to Sod's Law Calculator (handles /calculator/sods-law and legacy /calculator)
    setSodCalculatorStructuredData();
    return layout(Calculator(), { socialImage: SOCIAL_IMAGE_SOD });
  },
  // Keep legacy routes for backward compatibility
  toastcalculator: () => {
    trackPageView();
    trackCalculatorUse();
    setToastCalculatorStructuredData();
    return layout(ButteredToastCalculator(), { socialImage: SOCIAL_IMAGE_TOAST });
  },
  'origin-story': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "The Origin of Murphy's Law", path: '/origin-story' }]);
    return layout(contentViews.OriginStory({ onNavigate }));
  },
  about: () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "About Murphy's Law Archive", path: '/about' }]);
    return layout(contentViews.About({ onNavigate }));
  },
  privacy: () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: 'Privacy Policy', path: '/privacy' }]);
    return layout(contentViews.Privacy({ onNavigate }));
  },
  terms: () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: 'Terms of Service', path: '/terms' }]);
    return layout(contentViews.Terms({ onNavigate }));
  },
  contact: () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "Contact Murphy's Law Archive", path: '/contact' }]);
    return layout(contentViews.Contact({ onNavigate }));
  },
  examples: ({ param }: { param?: string | null }) => {
    trackPageView();
    if (param === 'work' || param === 'travel' || param === 'tech' || param === 'everyday-life') {
      const titles: Record<string, string> = {
        work: "Murphy's Law Work Examples",
        travel: "Murphy's Law Travel Examples",
        tech: "Murphy's Law Technology Examples",
        'everyday-life': "Everyday Murphy's Law Examples"
      };
      const title = titles[param]!;
      setContentBreadcrumbStructuredData([
        { name: "Murphy's Law Examples", path: '/examples' },
        { name: title, path: `/examples/${param}` }
      ]);
      return layout(contentViews.ContentPageView({
        page: `examples/${param}` as const,
        title,
        description: `${title} with linked laws and practical risk-reduction notes.`,
        onNavigate
      }));
    }
    setContentBreadcrumbStructuredData([{ name: "Murphy's Law Examples", path: '/examples' }]);
    return layout(contentViews.Examples({ onNavigate }));
  },
  'why-murphys-law-feels-true': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: 'Why the Universe Hates Your Toast (And Other Lies We Tell Ourselves)', path: '/why-murphys-law-feels-true' }]);
    return layout(contentViews.WhyMurphysLawFeelsTrue({ onNavigate }));
  },
  'murphys-law-project-management': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: 'Project Management vs. The Universe: A Survival Guide', path: '/murphys-law-project-management' }]);
    return layout(contentViews.MurphysLawProjectManagement({ onNavigate }));
  },
  developers: () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: 'Developers', path: '/developers' }]);
    return layout(contentViews.Developers({ onNavigate }));
  },
  'best-murphys-laws': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "Best Murphy's Laws", path: '/best-murphys-laws' }]);
    return layout(contentViews.ContentPageView({ page: 'best-murphys-laws', title: "Best Murphy's Laws", description: "A curated starting point for the best Murphy's Laws.", onNavigate }));
  },
  'funniest-murphys-laws': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "Funniest Murphy's Laws", path: '/funniest-murphys-laws' }]);
    return layout(contentViews.ContentPageView({ page: 'funniest-murphys-laws', title: "Funniest Murphy's Laws", description: "Funny Murphy's Laws that capture familiar failures.", onNavigate }));
  },
  'murphys-laws-about-work': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "Murphy's Laws About Work", path: '/murphys-laws-about-work' }]);
    return layout(contentViews.ContentPageView({ page: 'murphys-laws-about-work', title: "Murphy's Laws About Work", description: "Murphy's Laws for work, offices, meetings, and projects.", onNavigate }));
  },
  'murphys-laws-about-technology': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "Murphy's Laws About Technology", path: '/murphys-laws-about-technology' }]);
    return layout(contentViews.ContentPageView({ page: 'murphys-laws-about-technology', title: "Murphy's Laws About Technology", description: "Murphy's Laws about technology, software, and systems.", onNavigate }));
  },
  'murphys-law-vs-sods-law': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: "Murphy's Law vs Sod's Law", path: '/murphys-law-vs-sods-law' }]);
    return layout(contentViews.ContentPageView({ page: 'murphys-law-vs-sods-law', title: SODS_LAW_VS_MURPHYS_SNIPPET.title, description: SODS_LAW_VS_MURPHYS_SNIPPET.description, fullTitle: true, onNavigate }));
  },
  'cranes-law': () => {
    trackPageView();
    setContentBreadcrumbStructuredData([{ name: CRANES_LAW_PAGE.title, path: '/cranes-law' }]);
    return layout(contentViews.ContentPageView({ page: 'cranes-law', title: CRANES_LAW_PAGE.title, description: CRANES_LAW_PAGE.description, onNavigate }));
  },
};

Object.entries(routesMap).forEach(([name, render]) => {
  defineRoute(name, render);
});
// Every route whose handler uses `contentViews` (tests/content-routes.test.ts keeps this list in step with routesMap)
const CONTENT_ROUTES = [
  'origin-story', 'about', 'privacy', 'terms', 'contact', 'examples', 'why-murphys-law-feels-true',
  'murphys-law-project-management', 'developers', 'best-murphys-laws', 'funniest-murphys-laws',
  'murphys-laws-about-work', 'murphys-laws-about-technology', 'murphys-law-vs-sods-law', 'cranes-law',
];
CONTENT_ROUTES.forEach((name) => definePreload(name, loadContentViews));
// The service worker precaches no legacy chunk, so a browser on the legacy build fetches this one when idle and the
// worker's runtime cache keeps it: those pages then open offline as they did when their code was in the entry. A
// failed fetch here is retried by the preload when a Markdown page is opened.
if (import.meta.env.LEGACY) {
  window.setTimeout(() => { loadContentViews().catch(() => {}); }, 3000);
}

const notFoundRoute = () => {
  clearPageStructuredData();
  return layout(NotFound(), { hideAds: true });
};

// Before the router, which can rewrite the address the visitor landed on
captureEntryContext();
startRouter(app, notFoundRoute);
// Send metrics for verification (visible in Sentry when DSN is set and PROD)
metricsCount('app_loaded', 1);
const loadTimeMs = typeof performance !== 'undefined' && performance.now ? performance.now() : 0;
if (loadTimeMs > 0) {
  metricsDistribution('page_load_time', loadTimeMs, { unit: 'millisecond' });
}
initKeyboardShortcuts();
initInstallPrompt();
initBackToTop();
initConsentBanner();
// A suggestion of the visitor's browser language, once per page view, never with another notice
startLanguageSuggest();

// Share menu actions (system share sheet, embed code) work on every law card
initShareActions();

// Global event delegation for favorite buttons
if (isFavoritesEnabled()) {
  document.addEventListener('click', (e) => {
    const target = e.target;
    // Use Element instead of HTMLElement to support SVG elements (heart icons)
    if (!(target instanceof Element)) return;

    // Handle favorite button clicks
    const favoriteBtn = target.closest('[data-action="favorite"]');
    if (favoriteBtn) {
      // Skip global handling on the favorites page - let the favorites view handle it
      // The favorites view needs to re-render to show empty state, which global handler doesn't do
      if (location.pathname === '/favorites') {
        return;
      }
      e.stopPropagation();
      const lawId = favoriteBtn.getAttribute('data-law-id');
      if (!lawId) return;

      // Get law content from the card (.law-card-text contains the link with "Title: text" or "text")
      const lawCard = favoriteBtn.closest('.law-card-mini');
      const link = lawCard?.querySelector('.law-card-text a');
      const fullContent = link?.textContent?.trim() || '';
      const colonIdx = fullContent.indexOf(': ');
      const lawTitle = colonIdx > 0 ? fullContent.slice(0, colonIdx).trim() : '';
      const lawText = colonIdx > 0 ? fullContent.slice(colonIdx + 2).trim() : fullContent;

      // Toggle favorite state
      const isNowFavorite = toggleFavorite({
        id: lawId,
        text: lawText,
        title: lawTitle,
      }, 'law_card');

      // Update button visual state
      const newTooltip = isNowFavorite ? 'Remove from favorites' : 'Add to favorites';
      favoriteBtn.classList.toggle('favorited', isNowFavorite);

      // Update icon
      const icon = favoriteBtn.querySelector('[data-icon-name]');
      if (icon) {
        const newIconName = 'bookmarkFilled';
        icon.setAttribute('data-icon-name', newIconName);
        // Re-render the icon by importing hydrateIcons dynamically
        import('./utils/icons.ts')
          .then(({ createIcon }) => {
            const newIcon = createIcon(newIconName);
            if (newIcon && icon.parentNode) {
              icon.parentNode.replaceChild(newIcon, icon);
            }
          })
          .catch((error) => {
            // Module import failures are typically caused by:
            // - Stale service worker cache (old HTML references new chunks)
            // - Network connectivity issues
            // - Mobile Safari ES module bugs
            // These are transient issues outside our control, so we don't report to Sentry.
            // Graceful degradation: icon won't update visually but functionality still works
            console.error('Failed to load icons module:', error);
          });
      }

      // Update aria-label and tooltip
      favoriteBtn.setAttribute('aria-label', newTooltip);
      favoriteBtn.setAttribute('data-tooltip', newTooltip);
    }
  });
}

// Defer AdSense loading to ensure content is present first
import { setupAdSense } from './utils/ads.ts';
import { consumeSubmitPrefillText } from './utils/submit-prefill.ts';

// Initialize the listener. Ads will only load when a view triggers 'murphys-laws-content-ready'
setupAdSense();

// User-visible error boundary for unhandled errors (hydration failures, etc.)
if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    if (isCanonicalTelemetryRuntime && typeof Sentry !== 'undefined') {
      Sentry.captureException(event.error || new Error(event.message), { extra: { filename: event.filename, lineno: event.lineno } });
    }
    // Opaque "Script error." events come from cross-origin scripts (ads, analytics) we do not own,
    // so they are reported above but never shown to the user.
    if (!isServiceWorkerTransientError(event.error || event.message) && !isOpaqueScriptError(event.message, event.filename)) {
      showErrorBanner();
    }
  });
  window.addEventListener('unhandledrejection', (event) => {
    // Sentry's SDK auto-captures unhandled rejections via its own instrumentation;
    // calling captureException here too would create a duplicate "handled: yes" event.
    // We only need to decide whether to show the user-facing error banner.
    if (event.reason != null && !isServiceWorkerTransientError(event.reason)) {
      showErrorBanner();
    }
  });
}
