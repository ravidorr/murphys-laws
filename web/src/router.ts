// Simple History API router
// Routes map path -> render function
import * as Sentry from '@sentry/browser';
import { setRobotsMeta } from './utils/dom.ts';
import { showErrorBanner } from './utils/error-banner.ts';
import { isAnalyticsConfigured, sendPageView } from './utils/third-party.ts';
import { splitLocalePath } from '../../shared/i18n/locales.ts';
import type { CleanableElement, RouteInfo, RouteRenderFn } from './types/app.d.ts';

export const routes: Record<string, RouteRenderFn> = {};

export function defineRoute(name: string, renderFn: RouteRenderFn): void {
  routes[name] = renderFn;
}

// Routes whose code is a separate chunk: the chunk is requested before the route renders, and the page on
// screen (or the prerendered markup) stays until it arrives.
const routePreloads = new Map<string, () => Promise<unknown>>();
// Loaders that finished. Routes can share one, so the next of them renders in the same tick.
const finishedPreloads = new Set<() => Promise<unknown>>();
// A route's chunk that takes longer than this shows a loading bar, so a click does not look dead
const LOADING_CUE_DELAY_MS = 300;
let loadingCueTimer: ReturnType<typeof setTimeout> | undefined;

function setLoadingCue(on: boolean): void {
  clearTimeout(loadingCueTimer);
  document.documentElement.classList.remove('route-loading');
  if (on) {
    loadingCueTimer = setTimeout(() => document.documentElement.classList.add('route-loading'), LOADING_CUE_DELAY_MS);
  }
}

/** A view's element carries this when the page is being loaded again from the server. */
export const RELOADING_ATTRIBUTE = 'data-reloading';

/** A full page load, the way out when a route's chunk cannot be fetched. Replaced in tests. */
export const pageLoader = { load: (url: string): void => location.assign(url) };

// Counts render() calls, so a chunk that arrives after the visitor moved on does not render its stale route
let renderCount = 0;

/** Registers the loader of a route's chunk. Render functions for that route can rely on it having finished. */
export function definePreload(name: string, load: () => Promise<unknown>): void {
  routePreloads.set(name, load);
}

const BASE_PATH = ''; // Change this if deploying to a subdirectory

/** The element the URL's fragment names, if the page has one (a `#/` fragment is a legacy route, not an id). */
function elementNamedByHash(): HTMLElement | null {
  if (location.hash.length < 2) return null;
  try {
    return document.getElementById(decodeURIComponent(location.hash.slice(1)));
  } catch {
    return null;
  }
}

export function navigate(name: string, param?: string): void {
  const base = BASE_PATH || '';
  let path: string;

  if (name === 'home') {
    path = base + '/';
  } else if (name === 'law' && param) {
    path = `${base}/law/${param}`;
  } else if (name === 'category' && param) {
    path = `${base}/category/${param}`;
  } else {
    path = `${base}/${name}${param ? '/' + param : ''}`;
  }

  // Avoid pushing the same state twice
  if (location.pathname !== path) {
    history.pushState({ name, param }, '', path);
  }
  
  // Manually trigger render
  if (renderFn) {
    renderFn();
  } else {
    Sentry.captureMessage('navigate() called before startRouter() was initialized. Navigation will not render.', 'warning');
  }
}

// Exported for testing
export function currentRoute(): RouteInfo {
  const path = location.pathname;
  
  // Home
  if (path === '/' || path === '/index.html') {
    return { name: 'home', param: null };
  }

  // A translated page ("/es/examples", prefixes from shared/i18n/locales.ts). The server prerenders it, so the
  // route only keeps that markup; it is never an English route with a language prefix in front.
  if (splitLocalePath(path)) {
    return { name: 'localized', param: path.slice(1) };
  }

  // Specific routes. Capture group is always defined when regex matches ([^/]+).
  const lawMatch = path.match(/^\/law\/([^/]+)/);
  if (lawMatch) {
    return { name: 'law', param: lawMatch[1]! };
  }

  const catMatch = path.match(/^\/category\/([^/]+)/);
  if (catMatch) {
    return { name: 'category', param: catMatch[1]! };
  }

  const calcMatch = path.match(/^\/calculator\/([^/]+)/);
  if (calcMatch) {
    return { name: 'calculator', param: calcMatch[1]! };
  }

  const examplesMatch = path.match(/^\/examples\/([^/]+)/);
  if (examplesMatch) {
    return { name: 'examples', param: examplesMatch[1]! };
  }

  const genericMatch = path.match(/^\/([^/]+)/);
  if (genericMatch) {
    return { name: genericMatch[1]!, param: null };
  }

  return { name: 'home', param: null };
}

let renderFn: (() => void) | null = null;
let currentCleanup: (() => void)[] = [];

// Paths (no query string) of the page on screen and the one the app showed before it, so a view
// can say which in-app page sent the visitor there. A re-render of the same path keeps both.
let currentPagePath: string | null = null;
let previousPagePath: string | null = null;

function recordPagePath(path: string): void {
  if (path === currentPagePath) return;
  previousPagePath = currentPagePath;
  currentPagePath = path;
}

// The page analytics last counted. The first render is not sent: Google Analytics counts the page load itself.
let viewedPage: { path: string; url: string } | null = null;

// Longest wait for a view to name itself: a slow or failed request, or a view that sets no title of its own.
export const PAGE_TITLE_WAIT_MS = 3000;
// Sends the page view still waiting for its title, if there is one.
let flushPageView: (() => void) | null = null;

/**
 * Counts an in-app page change, since the property does not count history changes on its own. A view that loads its
 * data first names itself later, so the view is sent once the title differs from the previous page's, and the address
 * is read then too, after a law opened by id has put its slug in place. It is also sent after PAGE_TITLE_WAIT_MS, or
 * when the visitor moves on or leaves; a title still unchanged is the previous page's, so the path is sent instead.
 */
function reportPageView(isPageLoad: boolean, titleBefore: string): void {
  const previous = viewedPage;
  if (previous?.path === location.pathname) return;
  const view = { path: location.pathname, url: location.href };
  viewedPage = view;
  // Before 'config' Google's own page view counts this one, even if the view names itself after it
  if (isPageLoad || !previous || !isAnalyticsConfigured()) return;

  const send = () => {
    flushPageView = null;
    observer.disconnect();
    clearTimeout(timer);
    sendPageView({ page_location: view.url, page_referrer: previous.url, page_title: document.title === titleBefore ? view.path : document.title });
  };
  const sendNamed = () => {
    view.path = location.pathname;
    view.url = location.href;
    send();
  };
  const observer = new MutationObserver(() => {
    if (document.title !== titleBefore) sendNamed();
  });
  const timer = setTimeout(sendNamed, PAGE_TITLE_WAIT_MS);
  // The visitor moved on before the view named itself: it is still counted, at the address it had
  flushPageView = send;
  if (document.title !== titleBefore) sendNamed();
  else observer.observe(document.head, { subtree: true, childList: true, characterData: true });
}

/** Path (no query string) of the page the app showed before this one, or null on the first page of a visit. */
export function getPreviousPagePath(): string | null {
  return previousPagePath;
}

/** Same-origin referrer as a path without query or hash, or null when there is none or it is another site. */
function sameOriginReferrerPath(): string | null {
  if (!document.referrer) return null;
  try {
    const ref = new URL(document.referrer);
    return ref.origin === location.origin ? ref.pathname : null;
  } catch {
    return null;
  }
}

/**
 * A crawler has requested /category/null; nothing in our markup builds that link, so record where the
 * visit came from. The page still renders as before. Only paths are sent, never query strings.
 */
function reportPlaceholderCategory(param: string | null): void {
  // Only the exact lowercase strings seen in the crawler's requests; the raw path segment is compared
  if (param !== 'null' && param !== 'undefined') return;
  try {
    const data = { param, referrerPath: sameOriginReferrerPath(), previousPagePath };
    Sentry.addBreadcrumb({ category: 'router', message: 'Category route with a placeholder slug', level: 'warning', data });
    Sentry.captureMessage('Category route opened with a placeholder slug', { level: 'info', extra: data });
  } catch (error) {
    // Telemetry must never stop the page from rendering
    console.error('Could not report the placeholder category slug:', error);
  }
}

function migrateLegacyHashRoute(): void {
  if (!location.hash.startsWith('#/')) return;
  let legacyPath = location.hash.slice(1);
  legacyPath = legacyPath.replace(/^\/calculators\//, '/calculator/');
  if (legacyPath === '/real-life-examples') legacyPath = '/examples';
  history.replaceState(history.state ?? {}, '', `${legacyPath}${location.search}`);
}

/** Injects a value into currentCleanup for the next render. Used only in tests to cover the L81 non-function branch. */
export function __injectCleanupForTesting(value: unknown): void {
  currentCleanup.push(value as () => void);
}

/**
 * Normalize pathname: no trailing slash except for "/"
 */
function normalizeTrailingSlash(): void {
  const path = location.pathname;
  if (path.length > 1 && path.endsWith('/')) {
    const normalized = path.slice(0, -1) + location.search + location.hash;
    history.replaceState(history.state, '', normalized);
  }
}

export function startRouter(rootEl: HTMLElement, notFoundRender: RouteRenderFn | null = null): void {
  migrateLegacyHashRoute();
  normalizeTrailingSlash();

  // Static (prerendered) markup that is in the page before the app takes over. If the first render
  // throws, for example on an old browser missing an API, put it back so the page is not blank.
  // Without prerendered markup (dev server) there is nothing to restore, so the error propagates.
  const staticShellHtml = rootEl.innerHTML;
  let isInitialRender = true;

  function render() {
    const renderId = ++renderCount;
    setLoadingCue(false);
    // A re-render of the same page leaves its view waiting; another page sends it now, before any wait for its
    // chunk, during which the title could change and the view would be read at the new address
    if (viewedPage?.path !== location.pathname) flushPageView?.();
    const routeName = currentRoute().name;
    const registered = routePreloads.get(routeName);
    const preload = registered && !finishedPreloads.has(registered) ? registered : undefined;
    if (preload) {
      // Nothing of the current page is touched until the chunk is here
      setLoadingCue(true);
      preload().then(
        () => {
          finishedPreloads.add(preload);
          if (renderId === renderCount) render();
        },
        (error: unknown) => {
          console.error('Failed to load the page code:', error);
          // Handled here, so nothing else reports it; a stale chunk after a deploy would otherwise go unseen
          Sentry.captureException(error, { tags: { stage: 'route-chunk-load' }, extra: { route: routeName } });
          if (renderId !== renderCount) return;
          setLoadingCue(false);
          // In the app the address already names the new page, so load it from the server (the prerendered page, and
          // a current chunk after a deploy). On the first render that load is this one: keep the page and say so.
          if (isInitialRender) showErrorBanner();
          else pageLoader.load(location.href);
        },
      );
      return;
    }
    normalizeTrailingSlash();
    // Call cleanup functions from previous render
    currentCleanup.forEach(fn => {
      if (typeof fn === 'function') {
        try {
          fn();
        } catch {
          // Silently handle cleanup errors
        }
      }
    });
    currentCleanup = [];
    const titleBefore = document.title;
    recordPagePath(location.pathname);

    const { name, param } = currentRoute();
    if (name === 'category') reportPlaceholderCategory(param);
    const fn = routes[name] || notFoundRender || routes['home'];

    if (!fn) {
      console.error('No render function for route:', name);
      return;
    }

    const keepStaticShell = isInitialRender;
    isInitialRender = false;

    // The prerendered head is authoritative on first load; later routes start from the default
    if (!keepStaticShell) setRobotsMeta('index, follow');

    // Hand the prerendered main content to the first view, so a direct visit whose data request fails
    // can keep what the server already sent instead of replacing it with an error screen
    const prerendered = keepStaticShell ? rootEl.querySelector('main') : null;
    rootEl.innerHTML = '';
    let newContent: HTMLElement;
    try {
      newContent = fn({ param, prerendered });
    } catch (error) {
      if (!keepStaticShell || !staticShellHtml.trim()) throw error;
      rootEl.innerHTML = staticShellHtml;
      console.error('Initial render failed; keeping the static page', error);
      Sentry.captureException(error);
      // The page is on screen and counted by its load, so the next one is an in-app change
      reportPageView(true, '');
      return;
    }
    rootEl.appendChild(newContent);
    // A view that is loading itself again from the server is counted by that page load
    if (!newContent.hasAttribute(RELOADING_ATTRIBUTE)) reportPageView(keepStaticShell, titleBefore);

    // Collect cleanup functions from the new content
    const elementsWithCleanup = newContent.querySelectorAll('*');
    elementsWithCleanup.forEach(el => {
      const cleanable = el as CleanableElement;
      if (typeof cleanable.cleanup === 'function') {
        currentCleanup.push(cleanable.cleanup);
      }
    });

    // Check the root element itself
    const cleanableContent = newContent as CleanableElement;
    if (typeof cleanableContent.cleanup === 'function') {
      currentCleanup.push(cleanableContent.cleanup);
    }

    // A link with a fragment (/posters#poster-<slug>) lands on that element; the view replaced the page the browser was scrolling
    const fragmentTarget = elementNamedByHash();
    if (fragmentTarget) fragmentTarget.scrollIntoView();
    else window.scrollTo(0, 0);

    // Move focus to main content for screen readers (WCAG 2.4.3)
    const mainContent = newContent.querySelector('main') || newContent.querySelector('[role="main"]');
    if (mainContent) {
      mainContent.setAttribute('tabindex', '-1');
      mainContent.focus({ preventScroll: true });
    }
  }
  
  renderFn = render;
  
  // Handle browser back/forward buttons
  // Back and Forward say nothing about which page held the link, so the previous page is forgotten
  window.addEventListener('popstate', () => {
    previousPagePath = null;
    currentPagePath = location.pathname;
    render();
  });
  
  // A view still waiting for its title would be lost with the page
  window.addEventListener('pagehide', () => flushPageView?.());

  // Initial render
  render();
}

// Force a re-render of the current route
export function forceRender(): void {
  if (renderFn) {
    renderFn();
  }
}
