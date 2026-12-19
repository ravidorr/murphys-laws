import { vi, beforeEach, afterEach, it, expect, describe } from 'vitest';

/** HTMLElement with optional cleanup used by the router */
interface ElementWithCleanup extends HTMLElement {
  cleanup?: (() => void) | unknown;
}

// Mock Sentry
vi.mock('@sentry/browser', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  addBreadcrumb: vi.fn()
}));

import * as Sentry from '@sentry/browser';
import { resetErrorBannerForTesting } from '../src/utils/error-banner.ts';
import { defineRoute, definePreload, pageLoader, navigate, currentRoute, routes, startRouter, forceRender, __injectCleanupForTesting } from '../src/router.ts';

describe('Router', () => {
  beforeEach(() => {
    // Clear routes and reset path
    Object.keys(routes).forEach(key => delete routes[key]);
    history.replaceState(null, '', '/');
    // Mock window.scrollTo for jsdom
    window.scrollTo = () => {};
  });

  it('defines and stores routes', () => {
    const mockRender = () => document.createElement('div');
    defineRoute('test', mockRender);
    expect(routes['test']).toBe(mockRender);
  });

  it('navigates to a category route', () => {
    navigate('category', 'computers');
    expect(location.pathname).toBe('/category/computers');
  });

  it('navigates to a generic route', () => {
    navigate('about');
    expect(location.pathname).toBe('/about');
  });

  it('navigates to a generic route with param', () => {
    navigate('search', 'query');
    expect(location.pathname).toBe('/search/query');
  });

  it('does not push state when navigating to current path', () => {
    navigate('browse');
    const spy = vi.spyOn(history, 'pushState');
    navigate('browse');
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('parses a locale-prefixed path as a localized route, whatever the page', () => {
    history.replaceState(null, '', '/es/examples/tech');
    expect(currentRoute()).toEqual({ name: 'localized', param: 'es/examples/tech' });
    history.replaceState(null, '', '/zh/about');
    expect(currentRoute().name).toBe('localized');
  });

  it('treats a bare locale path as localized, which the server answers with a 404 page', () => {
    history.replaceState(null, '', '/es');
    expect(currentRoute()).toEqual({ name: 'localized', param: 'es' });
  });

  it('does not treat a look-alike prefix or an English page as localized', () => {
    history.replaceState(null, '', '/esx/about');
    expect(currentRoute()).toEqual({ name: 'esx', param: null });
    history.replaceState(null, '', '/examples');
    expect(currentRoute().name).toBe('examples');
  });

  it('hands the prerendered main to a localized route on the first render', () => {
    history.replaceState(null, '', '/de/about');
    const root = document.createElement('div');
    root.innerHTML = '<main><div id="static">Hallo</div></main>';
    defineRoute('localized', ({ prerendered }) => {
      const wrap = document.createElement('div');
      wrap.appendChild(prerendered!.firstElementChild as HTMLElement);
      return wrap;
    });
    startRouter(root);
    expect(root.querySelector('#static')?.textContent).toBe('Hallo');
  });

  it('parses category route', () => {
    history.replaceState(null, '', '/category/computers');
    const route = currentRoute();
    expect(route.name).toBe('category');
    expect(route.param).toBe('computers');
  });

  it('parses calculator route with sods-law param', () => {
    history.replaceState(null, '', '/calculator/sods-law');
    const route = currentRoute();
    expect(route.name).toBe('calculator');
    expect(route.param).toBe('sods-law');
  });

  it('parses calculator route with buttered-toast param', () => {
    history.replaceState(null, '', '/calculator/buttered-toast');
    const route = currentRoute();
    expect(route.name).toBe('calculator');
    expect(route.param).toBe('buttered-toast');
  });

  it('parses examples subroutes', () => {
    history.replaceState(null, '', '/examples/work');
    const route = currentRoute();
    expect(route.name).toBe('examples');
    expect(route.param).toBe('work');
  });

  it('parses generic route', () => {
    history.replaceState(null, '', '/about');
    const route = currentRoute();
    expect(route.name).toBe('about');
    expect(route.param).toBeNull();
  });

  it('parses categories route', () => {
    history.replaceState(null, '', '/categories');
    const route = currentRoute();
    expect(route.name).toBe('categories');
    expect(route.param).toBeNull();
  });

  it('parses index.html as home', () => {
    history.replaceState(null, '', '/index.html');
    const route = currentRoute();
    expect(route.name).toBe('home');
    expect(route.param).toBeNull();
  });

  it('returns home when pathname does not match any route pattern', () => {
    const savedLocation = window.location;
    try {
      (window as unknown as { location: { pathname: string } }).location = { pathname: '' };
      const route = currentRoute();
      expect(route).toEqual({ name: 'home', param: null });
    } finally {
      (window as unknown as { location: Location }).location = savedLocation;
    }
  });

  it('navigates to home route by clearing path', () => {
    history.replaceState(null, '', '/browse');
    navigate('home');
    expect(location.pathname).toBe('/');
  });

  it('navigates to a route with parameter', () => {
    navigate('law', '123');
    expect(location.pathname).toBe('/law/123');
  });

  it('parses current route from path', () => {
    history.replaceState(null, '', '/browse');
    const route = currentRoute();
    expect(route.name).toBe('browse');
    expect(route.param).toBeNull();
  });

  it('parses route with parameter', () => {
    history.replaceState(null, '', '/law/123');
    const route = currentRoute();
    expect(route.name).toBe('law');
    expect(route.param).toBe('123');
  });

  it('defaults to home route when path is root', () => {
    history.replaceState(null, '', '/');
    const route = currentRoute();
    expect(route.name).toBe('home');
    expect(route.param).toBeNull();
  });

  it('parses hyphenated route names correctly', () => {
    history.replaceState(null, '', '/origin-story');
    const route = currentRoute();
    expect(route.name).toBe('origin-story');
    expect(route.param).toBeNull();
  });

  it('navigates to hyphenated routes', () => {
    navigate('origin-story');
    expect(location.pathname).toBe('/origin-story');
  });

  it('parses multi-hyphen article routes', () => {
    history.replaceState(null, '', '/why-murphys-law-feels-true');
    const r1 = currentRoute();
    expect(r1.name).toBe('why-murphys-law-feels-true');
    expect(r1.param).toBeNull();

    history.replaceState(null, '', '/murphys-law-project-management');
    const r2 = currentRoute();
    expect(r2.name).toBe('murphys-law-project-management');
    expect(r2.param).toBeNull();
  });

  it('starts router and renders initial route', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    let renderCount = 0;
    defineRoute('home', () => {
      renderCount++;
      const el = document.createElement('div');
      el.textContent = 'Home';
      return el;
    });

    startRouter(rootEl);

    expect(renderCount).toBe(1);
    expect(rootEl.textContent).toBe('Home');

    document.body.removeChild(rootEl);
  });

  it('resets the robots meta on client navigation but keeps the prerendered value on first load', () => {
    document.head.innerHTML = '<meta name="robots" content="noindex, follow">';
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    defineRoute('home', () => document.createElement('div'));

    startRouter(rootEl);
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, follow');

    forceRender();
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('index, follow');

    document.body.removeChild(rootEl);
    document.head.innerHTML = '';
  });

  it('hands the prerendered main content to the first render only', () => {
    const rootEl = document.createElement('div');
    rootEl.innerHTML = '<div><main id="main-content"><p>Prerendered law</p></main></div>';
    document.body.appendChild(rootEl);
    const received: (HTMLElement | null | undefined)[] = [];
    defineRoute('home', ({ prerendered }) => {
      received.push(prerendered);
      return document.createElement('div');
    });

    startRouter(rootEl);
    forceRender();

    expect(received[0]?.textContent).toBe('Prerendered law');
    expect(received[1]).toBeNull();
    document.body.removeChild(rootEl);
  });

  it('hands over a prerendered main shaped like a static law page, with its repeated heading id', () => {
    const rootEl = document.createElement('div');
    rootEl.innerHTML = `<div><main id="main-content"><div class="container page law-detail pt-0">
      <article class="card card--section law-detail-card"><h1 class="card-title">Static Law</h1></article>
      <section aria-labelledby="law-context-heading"><h2 id="law-context-heading">In context</h2></section>
    </div></main></div>`;
    document.body.appendChild(rootEl);
    const received: (HTMLElement | null | undefined)[] = [];
    defineRoute('home', ({ prerendered }) => {
      received.push(prerendered);
      return document.createElement('div');
    });

    startRouter(rootEl);

    expect(received[0]?.id).toBe('main-content');
    expect(received[0]?.querySelector('.law-detail-card h1')?.textContent).toBe('Static Law');
    expect(received[0]?.querySelectorAll('#law-context-heading')).toHaveLength(1);
    document.body.removeChild(rootEl);
  });

  it('hands null to the first render when the page has no main element', () => {
    const rootEl = document.createElement('div');
    rootEl.innerHTML = '<div><p>Loading shell</p></div>';
    document.body.appendChild(rootEl);
    const received: (HTMLElement | null | undefined)[] = [];
    defineRoute('home', ({ prerendered }) => {
      received.push(prerendered);
      return document.createElement('div');
    });

    startRouter(rootEl);

    expect(received).toEqual([null]);
    document.body.removeChild(rootEl);
  });

  it('hands the prerendered main to the not-found renderer when the first route is unknown', () => {
    const rootEl = document.createElement('div');
    rootEl.innerHTML = '<div><main id="main-content"><p>Prerendered page</p></main></div>';
    document.body.appendChild(rootEl);
    defineRoute('home', () => document.createElement('div'));
    const received: (HTMLElement | null | undefined)[] = [];
    const notFound = ({ prerendered }: { param?: string | null; prerendered?: HTMLElement | null }) => {
      received.push(prerendered);
      const el = document.createElement('div');
      el.textContent = '404';
      return el;
    };

    history.replaceState(null, '', '/undefined-route');
    startRouter(rootEl, notFound);

    expect(received[0]?.textContent).toBe('Prerendered page');
    expect(rootEl.textContent).toBe('404');
    document.body.removeChild(rootEl);
  });

  it('calls cleanup functions when navigating away', async () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    let cleanupCalled = false;
    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home';
      (el as ElementWithCleanup).cleanup = () => { cleanupCalled = true; };
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      el.textContent = 'Browse';
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    // Simulate navigation
    navigate('browse');

    expect(cleanupCalled).toBe(true);
    expect(rootEl.textContent).toBe('Browse');
    document.body.removeChild(rootEl);
  });

  it('normalizes trailing slash on path (L87)', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    defineRoute('home', () => document.createElement('div'));

    history.replaceState(null, '', '/browse/');
    const replaceSpy = vi.spyOn(history, 'replaceState');
    startRouter(rootEl);

    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/browse');
    replaceSpy.mockRestore();
    document.body.removeChild(rootEl);
  });

  it('forceRender re-renders current route', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    let renderCount = 0;
    defineRoute('home', () => {
      renderCount++;
      const el = document.createElement('div');
      el.textContent = `Home ${renderCount}`;
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    expect(renderCount).toBe(1);

    forceRender();

    expect(renderCount).toBe(2);
    expect(rootEl.textContent).toBe('Home 2');

    document.body.removeChild(rootEl);
  });

  it('scrolls to top when navigating', async () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home';
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      el.textContent = 'Browse';
      return el;
    });

    // Set scroll position
    window.scrollTo(0, 100);

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    navigate('browse');

    expect(window.scrollY).toBe(0);
    document.body.removeChild(rootEl);
  });

  describe('a URL with a fragment', () => {
    function startAt(url: string, body: (root: HTMLElement) => void): { root: HTMLElement; scrollTo: ReturnType<typeof vi.fn>; scrollIntoView: ReturnType<typeof vi.fn> } {
      const root = document.createElement('div');
      document.body.appendChild(root);
      defineRoute('posters', () => {
        const el = document.createElement('div');
        body(el);
        return el;
      });
      const scrollTo = vi.fn();
      const scrollIntoView = vi.fn();
      window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
      Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView;
      history.replaceState(null, '', url);
      startRouter(root);
      return { root, scrollTo, scrollIntoView };
    }

    it('scrolls to the element it names instead of the top', () => {
      const { root, scrollTo, scrollIntoView } = startAt('/posters#poster-laws-print', (el) => {
        el.innerHTML = '<ul><li id="poster-laws-print">Poster</li></ul>';
      });
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.instances[0]).toBe(root.querySelector('#poster-laws-print'));
      expect(scrollTo).not.toHaveBeenCalled();
      document.body.removeChild(root);
    });

    it.each([
      ['names no element', '/posters#nothing-here'],
      ['is not a valid escape', '/posters#%E0%A4%A'],
      ['is empty', '/posters#'],
    ])('scrolls to the top when the fragment %s', (_name, url) => {
      const { root, scrollTo, scrollIntoView } = startAt(url, (el) => {
        el.innerHTML = '<p id="x">Page</p>';
      });
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      document.body.removeChild(root);
    });
  });

  it('sets focus on main content after navigation (WCAG 2.4.3)', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      const main = document.createElement('main');
      main.textContent = 'Home content';
      el.appendChild(main);
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      const main = document.createElement('main');
      main.textContent = 'Browse content';
      el.appendChild(main);
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    // Navigate to browse
    navigate('browse');

    // Main element should have tabindex for programmatic focus
    const main = rootEl.querySelector('main');
    expect(main).toBeTruthy();
    expect(main!.getAttribute('tabindex')).toBe('-1');

    document.body.removeChild(rootEl);
  });

  it('sets focus on element with role="main" if main tag not found', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      const mainDiv = document.createElement('div');
      mainDiv.setAttribute('role', 'main');
      mainDiv.textContent = 'Home content';
      el.appendChild(mainDiv);
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    const mainDiv = rootEl.querySelector('[role="main"]');
    expect(mainDiv).toBeTruthy();
    expect(mainDiv!.getAttribute('tabindex')).toBe('-1');

    document.body.removeChild(rootEl);
  });

  it('handles cleanup function errors gracefully', async () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home';
      (el as ElementWithCleanup).cleanup = () => { throw new Error('Cleanup failed'); };
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      el.textContent = 'Browse';
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    navigate('browse');

    // Should still navigate despite cleanup error
    expect(rootEl.textContent).toBe('Browse');

    document.body.removeChild(rootEl);
  });

  it('catch block runs when child cleanup throws (L81 B1)', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    const el = document.createElement('div');
    el.textContent = 'Home';
    const child = document.createElement('span');
    child.textContent = 'x';
    (child as ElementWithCleanup).cleanup = () => { throw new Error('Child cleanup'); };
    el.appendChild(child);

    defineRoute('home', () => el);
    defineRoute('browse', () => {
      const div = document.createElement('div');
      div.textContent = 'Browse';
      return div;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);
    navigate('browse');

    expect(rootEl.textContent).toBe('Browse');
    document.body.removeChild(rootEl);
  });

  it('catches cleanup errors and continues (covers router L81 catch B1)', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    let safeCleanupCalled = false;

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home';
      const child = document.createElement('span');
      (child as ElementWithCleanup).cleanup = () => { throw new Error('Fail'); };
      const ok = document.createElement('span');
      (ok as ElementWithCleanup).cleanup = () => { safeCleanupCalled = true; };
      el.appendChild(child);
      el.appendChild(ok);
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      el.textContent = 'Browse';
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);
    navigate('browse');

    expect(rootEl.textContent).toBe('Browse');
    expect(safeCleanupCalled).toBe(true);
    document.body.removeChild(rootEl);
  });

  it('calls cleanup on child elements with cleanup functions', async () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    let childCleanupCalled = false;

    defineRoute('home', () => {
      const el = document.createElement('div');
      const child = document.createElement('span');
      child.textContent = 'Child';
      (child as ElementWithCleanup).cleanup = () => { childCleanupCalled = true; };
      el.appendChild(child);
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      el.textContent = 'Browse';
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    navigate('browse');

    expect(childCleanupCalled).toBe(true);
    document.body.removeChild(rootEl);
  });

  it('handles non-function cleanup values gracefully', async () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home';
      (el as ElementWithCleanup).cleanup = 'not a function'; // Invalid cleanup value
      return el;
    });

    defineRoute('browse', () => {
      const el = document.createElement('div');
      el.textContent = 'Browse';
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    navigate('browse');

    // Should still navigate successfully
    expect(rootEl.textContent).toBe('Browse');
    document.body.removeChild(rootEl);
  });

  it('skips non-function entries in cleanup array (L81 T16 B1)', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home';
      return el;
    });

    history.replaceState(null, '', '/');
    startRouter(rootEl);

    __injectCleanupForTesting('not a function');
    forceRender();

    expect(rootEl.textContent).toBe('Home');
    document.body.removeChild(rootEl);
  });

  it('renders notFound when route is not defined', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home Page';
      return el;
    });

    const notFound = () => {
      const el = document.createElement('div');
      el.textContent = '404';
      return el;
    };

    // Navigate to a valid route name that doesn't exist in routes
    // But we are using Paths now. So /undefined-route
    history.replaceState(null, '', '/undefined-route');
    startRouter(rootEl, notFound);

    // Should render notFound route
    expect(rootEl.textContent).toBe('404');
    document.body.removeChild(rootEl);
  });

  it('falls back to home route when no notFoundRender provided and route not defined', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);

    defineRoute('home', () => {
      const el = document.createElement('div');
      el.textContent = 'Home Fallback';
      return el;
    });

    // Navigate to an undefined route without notFoundRender
    history.replaceState(null, '', '/nonexistent-page');
    startRouter(rootEl); // No notFoundRender provided

    // Should fall back to home route
    expect(rootEl.textContent).toBe('Home Fallback');
    document.body.removeChild(rootEl);
  });

  it('restores the static page when the initial render throws', () => {
    const root = document.createElement('div');
    root.innerHTML = '<main id="static">Prerendered</main>';
    const error = new Error('replaceChildren is not a function');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    defineRoute('home', () => { throw error; });

    startRouter(root);

    expect(root.innerHTML).toBe('<main id="static">Prerendered</main>');
    expect(Sentry.captureException).toHaveBeenCalledWith(error);
    errorSpy.mockRestore();
  });

  it('rethrows an initial render error when there is no prerendered page to restore', () => {
    const root = document.createElement('div');
    defineRoute('home', () => { throw new Error('first render failure'); });

    expect(() => startRouter(root)).toThrow('first render failure');
  });

  it('rethrows render errors after the initial render', () => {
    const root = document.createElement('div');
    let shouldThrow = false;
    defineRoute('home', () => {
      if (shouldThrow) throw new Error('later failure');
      return document.createElement('div');
    });
    startRouter(root);

    shouldThrow = true;
    expect(() => forceRender()).toThrow('later failure');
  });

  it('handles missing render function when route and home are undefined', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // Do not define 'home'; only define an unrelated route
    defineRoute('other', () => {
      const el = document.createElement('div');
      el.textContent = 'Other';
      return el;
    });

    history.replaceState(null, '', '/missing-route');
    startRouter(rootEl, null);

    expect(consoleSpy).toHaveBeenCalledWith('No render function for route:', 'missing-route');
    consoleSpy.mockRestore();
    document.body.removeChild(rootEl);
  });

  it('warns when navigate is called before startRouter', async () => {
    // Reset the module to ensure renderFn is null
    vi.resetModules();
    
    // Re-mock Sentry after module reset
    vi.doMock('@sentry/browser', () => ({
      captureException: vi.fn(),
      captureMessage: vi.fn()
    }));
    
    // Re-import after module reset
    const { navigate: freshNavigate } = await import('../src/router.ts');
    const SentryMock = await import('@sentry/browser');
    
    // Call navigate without calling startRouter first
    // This should report to Sentry because renderFn is null
    freshNavigate('browse');
    
    expect(SentryMock.captureMessage).toHaveBeenCalledWith(
      'navigate() called before startRouter() was initialized. Navigation will not render.',
      'warning'
    );
  });

  it('remembers the path of the page shown before the current one', async () => {
    vi.resetModules();
    vi.doMock('@sentry/browser', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
    const freshRouter = await import('../src/router.ts');
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    freshRouter.defineRoute('home', () => document.createElement('div'));
    freshRouter.defineRoute('browse', () => document.createElement('div'));
    freshRouter.defineRoute('law', () => document.createElement('div'));

    freshRouter.startRouter(rootEl);
    expect(freshRouter.getPreviousPagePath()).toBeNull();

    history.pushState({ name: 'browse' }, '', '/browse?q=toast');
    freshRouter.forceRender();
    expect(freshRouter.getPreviousPagePath()).toBe('/');

    freshRouter.navigate('law', '7');
    expect(freshRouter.getPreviousPagePath()).toBe('/browse');

    // A re-render of the same page keeps the page that linked to it
    freshRouter.forceRender();
    expect(freshRouter.getPreviousPagePath()).toBe('/browse');

    // Back or Forward does not say which page held the link, so nothing is reported
    history.pushState({ name: 'home' }, '', '/');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(freshRouter.getPreviousPagePath()).toBeNull();
    document.body.removeChild(rootEl);
  });

  it('forceRender does nothing when startRouter was never called', async () => {
    vi.resetModules();
    vi.doMock('@sentry/browser', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
    const { forceRender: freshForceRender } = await import('../src/router.ts');
    expect(() => freshForceRender()).not.toThrow();
  });

  it('migrates legacy calculator hash routes', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    defineRoute('calculator', () => document.createElement('div'));
    history.replaceState({ source: 'legacy' }, '', '/?from=bookmark#/calculators/sods-law');

    startRouter(rootEl);

    expect(location.pathname).toBe('/calculator/sods-law');
    expect(location.search).toBe('?from=bookmark');
    expect(history.state).toEqual({ source: 'legacy' });
    document.body.removeChild(rootEl);
  });

  it('migrates the legacy real-life examples hash route with empty history state', () => {
    const rootEl = document.createElement('div');
    document.body.appendChild(rootEl);
    defineRoute('examples', () => document.createElement('div'));
    history.replaceState(null, '', '/#/real-life-examples');

    startRouter(rootEl);

    expect(location.pathname).toBe('/examples');
    expect(history.state).toEqual({});
    document.body.removeChild(rootEl);
  });
  describe('route preloads', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
      resetErrorBannerForTesting();
      document.querySelector('.error-boundary-banner')?.remove();
      vi.mocked(Sentry.captureException).mockClear();
    });

    function setup(path: string) {
      const rootEl = document.createElement('div');
      rootEl.innerHTML = '<main>prerendered</main>';
      document.body.appendChild(rootEl);
      history.replaceState(null, '', path);
      return rootEl;
    }

    it('keeps the page on screen and skips its cleanup until the chunk has loaded, then renders the route', async () => {
      let finish!: () => void;
      const loader = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
      const render = vi.fn(() => {
        const el = document.createElement('div');
        el.id = 'chunked';
        return el;
      });
      defineRoute('chunked', render);
      definePreload('chunked', loader);
      const rootEl = setup('/chunked');

      startRouter(rootEl);
      expect(rootEl.innerHTML).toBe('<main>prerendered</main>');
      expect(render).not.toHaveBeenCalled();

      finish();
      await settle();
      expect(rootEl.querySelector('#chunked')).not.toBeNull();
      expect(render).toHaveBeenCalledTimes(1);
      rootEl.remove();
    });

    it('renders in the same tick once the loader has finished, also for another route sharing it', async () => {
      const loader = vi.fn(() => Promise.resolve());
      defineRoute('shared-a', () => document.createElement('div'));
      defineRoute('shared-b', () => { const el = document.createElement('div'); el.id = 'b'; return el; });
      definePreload('shared-a', loader);
      definePreload('shared-b', loader);
      const rootEl = setup('/shared-a');
      startRouter(rootEl);
      await settle();

      navigate('shared-b');
      expect(rootEl.querySelector('#b')).not.toBeNull();
      expect(loader).toHaveBeenCalledTimes(1);
      rootEl.remove();
    });

    it('drops a chunk that arrives after the visitor moved to another page', async () => {
      let finish!: () => void;
      const slowRender = vi.fn(() => document.createElement('div'));
      defineRoute('slow-page', slowRender);
      defineRoute('fast-page', () => { const el = document.createElement('div'); el.id = 'fast'; return el; });
      definePreload('slow-page', () => new Promise<void>((resolve) => { finish = resolve; }));
      const rootEl = setup('/slow-page');
      startRouter(rootEl);

      navigate('fast-page');
      expect(rootEl.querySelector('#fast')).not.toBeNull();
      finish();
      await settle();
      expect(slowRender).not.toHaveBeenCalled();
      expect(rootEl.querySelector('#fast')).not.toBeNull();
      rootEl.remove();
    });

    it('shows the error banner and keeps the page when the chunk fails to load', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const render = vi.fn(() => document.createElement('div'));
      defineRoute('broken-chunk', render);
      definePreload('broken-chunk', () => Promise.reject(new Error('Failed to fetch dynamically imported module')));
      const rootEl = setup('/broken-chunk');

      startRouter(rootEl);
      await settle();

      expect(render).not.toHaveBeenCalled();
      expect(rootEl.innerHTML).toBe('<main>prerendered</main>');
      expect(document.querySelector('.error-boundary-banner')).not.toBeNull();
      expect(consoleError).toHaveBeenCalledWith('Failed to load the page code:', expect.any(Error));
      expect(Sentry.captureException).toHaveBeenCalledWith(expect.any(Error), {
        tags: { stage: 'route-chunk-load' },
        extra: { route: 'broken-chunk' },
      });
      consoleError.mockRestore();
      document.querySelector('.error-boundary-banner')?.remove();
      rootEl.remove();
    });


    it('retries a loader that failed the next time its route renders', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const loader = vi.fn()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValueOnce(undefined);
      defineRoute('retry-page', () => { const el = document.createElement('div'); el.id = 'retried'; return el; });
      definePreload('retry-page', loader);
      const rootEl = setup('/retry-page');

      startRouter(rootEl);
      await settle();
      expect(rootEl.querySelector('#retried')).toBeNull();

      forceRender();
      await settle();
      expect(loader).toHaveBeenCalledTimes(2);
      expect(rootEl.querySelector('#retried')).not.toBeNull();
      consoleError.mockRestore();
      rootEl.remove();
    });

    it('renders a loaded route in the same tick on Back, and drops a pending one when the visitor goes back', async () => {
      let finish!: () => void;
      const loader = vi.fn(() => Promise.resolve());
      defineRoute('loaded-page', () => { const el = document.createElement('div'); el.id = 'loaded'; return el; });
      defineRoute('plain-page', () => { const el = document.createElement('div'); el.id = 'plain'; return el; });
      const slowRender = vi.fn(() => document.createElement('div'));
      defineRoute('pending-page', slowRender);
      definePreload('loaded-page', loader);
      definePreload('pending-page', () => new Promise<void>((resolve) => { finish = resolve; }));
      const rootEl = setup('/loaded-page');
      startRouter(rootEl);
      await settle();

      history.pushState({}, '', '/plain-page');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(rootEl.querySelector('#plain')).not.toBeNull();

      history.pushState({}, '', '/pending-page');
      window.dispatchEvent(new PopStateEvent('popstate'));
      history.pushState({}, '', '/loaded-page');
      window.dispatchEvent(new PopStateEvent('popstate'));
      expect(rootEl.querySelector('#loaded')).not.toBeNull();
      expect(loader).toHaveBeenCalledTimes(1);

      finish();
      await settle();
      expect(slowRender).not.toHaveBeenCalled();
      expect(rootEl.querySelector('#loaded')).not.toBeNull();
      rootEl.remove();
    });

    it('renders once when a forced render arrives while the chunk is still loading', async () => {
      let finish!: () => void;
      const render = vi.fn(() => document.createElement('div'));
      defineRoute('forced-page', render);
      definePreload('forced-page', () => new Promise<void>((resolve) => { finish = resolve; }));
      const rootEl = setup('/forced-page');
      startRouter(rootEl);

      forceRender();
      finish();
      await settle();
      expect(render).toHaveBeenCalledTimes(1);
      rootEl.remove();
    });

    it('puts the prerendered markup back when the route throws on the first render after its chunk loaded', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      defineRoute('throwing-page', () => { throw new Error('boom'); });
      definePreload('throwing-page', () => Promise.resolve());
      const rootEl = setup('/throwing-page');

      startRouter(rootEl);
      await settle();
      expect(rootEl.innerHTML).toBe('<main>prerendered</main>');
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      consoleError.mockRestore();
      rootEl.remove();
    });

    it('loads the page from the server when a chunk fails during in-app navigation', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const load = vi.spyOn(pageLoader, 'load').mockImplementation(() => {});
      defineRoute('start-page', () => document.createElement('div'));
      defineRoute('next-page', () => document.createElement('div'));
      definePreload('next-page', () => Promise.reject(new Error('stale chunk')));
      const rootEl = setup('/start-page');
      startRouter(rootEl);

      navigate('next-page');
      await settle();
      expect(load).toHaveBeenCalledWith(location.href);
      expect(location.pathname).toBe('/next-page');
      expect(document.querySelector('.error-boundary-banner')).toBeNull();
      load.mockRestore();
      consoleError.mockRestore();
      rootEl.remove();
    });

    it('pageLoader asks the browser to load the address', () => {
      // jsdom does not navigate; it reports the attempt as a "not implemented" error
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      expect(() => pageLoader.load('/somewhere-else')).not.toThrow();
      consoleError.mockRestore();
    });

    it('shows a loading bar once a chunk takes longer than the delay, and removes it when the chunk arrives', async () => {
      vi.useFakeTimers();
      let finish!: () => void;
      defineRoute('bar-page', () => document.createElement('div'));
      definePreload('bar-page', () => new Promise<void>((resolve) => { finish = resolve; }));
      const rootEl = setup('/bar-page');
      startRouter(rootEl);

      vi.advanceTimersByTime(299);
      expect(document.documentElement.classList.contains('route-loading')).toBe(false);
      vi.advanceTimersByTime(1);
      expect(document.documentElement.classList.contains('route-loading')).toBe(true);

      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(document.documentElement.classList.contains('route-loading')).toBe(false);
      vi.useRealTimers();
      rootEl.remove();
    });

    it('shows no loading bar when the chunk is quick', async () => {
      vi.useFakeTimers();
      defineRoute('quick-page', () => document.createElement('div'));
      definePreload('quick-page', () => Promise.resolve());
      const rootEl = setup('/quick-page');
      startRouter(rootEl);
      await vi.advanceTimersByTimeAsync(1000);
      expect(document.documentElement.classList.contains('route-loading')).toBe(false);
      vi.useRealTimers();
      rootEl.remove();
    });

    it('does not show the banner for a failed chunk of a page the visitor already left', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      let fail!: (error: Error) => void;
      defineRoute('late-fail', () => document.createElement('div'));
      defineRoute('landing', () => document.createElement('div'));
      definePreload('late-fail', () => new Promise<void>((_resolve, reject) => { fail = reject; }));
      const rootEl = setup('/late-fail');
      startRouter(rootEl);
      navigate('landing');

      fail(new Error('offline'));
      await settle();
      expect(document.querySelector('.error-boundary-banner')).toBeNull();
      // The failure is still reported, only the banner is skipped
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      consoleError.mockRestore();
      rootEl.remove();
    });
  });

  describe('placeholder category slug', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    function renderAt(path: string) {
      history.replaceState(null, '', path);
      defineRoute('category', () => document.createElement('div'));
      startRouter(document.createElement('div'));
    }

    it.each(['null', 'undefined'])('records a breadcrumb and a message for /category/%s and still renders', slug => {
      vi.mocked(Sentry.addBreadcrumb).mockClear();
      vi.mocked(Sentry.captureMessage).mockClear();
      const render = vi.fn(() => document.createElement('div'));
      history.replaceState(null, '', `/category/${slug}`);
      defineRoute('category', render);
      startRouter(document.createElement('div'));
      expect(render).toHaveBeenCalledWith(expect.objectContaining({ param: slug }));
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ category: 'router', level: 'warning', data: expect.objectContaining({ param: slug }) }));
      expect(Sentry.captureMessage).toHaveBeenCalledWith('Category route opened with a placeholder slug', expect.objectContaining({ level: 'info' }));
    });

    it('keeps only the path of a same-origin referrer', () => {
      vi.mocked(Sentry.addBreadcrumb).mockClear();
      vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${location.origin}/category/nurses?q=secret#x`);
      renderAt('/category/null');
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ referrerPath: '/category/nurses' }) }));
      vi.restoreAllMocks();
    });

    it('drops a cross-site or missing referrer', () => {
      vi.mocked(Sentry.addBreadcrumb).mockClear();
      const spy = vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://other.example/page');
      renderAt('/category/null');
      spy.mockReturnValue('');
      renderAt('/category/null');
      const calls = vi.mocked(Sentry.addBreadcrumb).mock.calls;
      expect(calls).toHaveLength(2);
      expect(calls.every(c => (c[0].data as { referrerPath: unknown }).referrerPath === null)).toBe(true);
      vi.restoreAllMocks();
    });

    it('drops a referrer that is not a valid address', () => {
      vi.mocked(Sentry.addBreadcrumb).mockClear();
      vi.spyOn(document, 'referrer', 'get').mockReturnValue('not a url');
      renderAt('/category/null');
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ referrerPath: null }) }));
    });

    it('stays quiet for a real category slug', () => {
      vi.mocked(Sentry.addBreadcrumb).mockClear();
      vi.mocked(Sentry.captureMessage).mockClear();
      renderAt('/category/nurses');
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
      expect(Sentry.captureMessage).not.toHaveBeenCalled();
    });

    it('still renders the page when Sentry throws', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.mocked(Sentry.captureMessage).mockImplementationOnce(() => {
        throw new Error('sentry down');
      });
      const render = vi.fn(() => document.createElement('div'));
      history.replaceState(null, '', '/category/null');
      defineRoute('category', render);
      startRouter(document.createElement('div'));
      expect(render).toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith('Could not report the placeholder category slug:', expect.any(Error));
    });
  });
});
