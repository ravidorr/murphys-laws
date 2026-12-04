import { afterEach, describe, it, expect, vi, type Mock } from 'vitest';
import type { OnNavigate } from '../src/types/app.d.ts';
import type { CleanableElement } from '../src/types/app.js';
import { Home, renderHome } from '../src/views/home.ts';
import * as exportContext from '../src/utils/export-context.js';
import * as metrics from '../src/utils/metrics.js';
import * as ads from '../src/utils/ads.ts';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

describe('Home view', () => {
  it('renders homepage zones around the discovery and contribution loops', () => {
    const el = document.createElement('div');

    renderHome(el, { id: 1, text: 'Test law', upvotes: 0, downvotes: 0 }, [], () => {});

    expect(el.querySelector('[data-home-zone="archive-search"]')).toBeTruthy();
    expect(el.querySelector('[data-home-zone="law-of-day"]')).toBeTruthy();
    expect(el.querySelector('[data-home-zone="category-discovery"]')).toBeTruthy();
    const examplesLink = el.querySelector<HTMLAnchorElement>('[data-home-zone="category-discovery"] a[href="/examples"]');
    expect(examplesLink?.textContent).toBe("Real-life Murphy's Law examples");
    expect(examplesLink?.getAttribute('data-nav')).toBe('examples');
    expect(el.querySelector('[data-home-zone="tools-submit"]')).toBeTruthy();
    expect(el.querySelector('[data-home-zone="trending"]')).toBeTruthy();
    expect(el.textContent).toMatch(/human-reviewed/i);
  });

  it('renders the daily email signup right after the Law of the Day', () => {
    const el = document.createElement('div');

    renderHome(el, { id: 1, text: 'Test law', upvotes: 0, downvotes: 0 }, [], () => {});

    const zones = [...el.children].map(node => node.getAttribute('data-home-zone'));
    expect(zones.indexOf('daily-email')).toBe(zones.indexOf('law-of-day') + 1);
    expect(el.querySelector('[data-home-zone="tools-submit"] [data-home-zone="daily-email"]')).toBeNull();
  });

  it('renders the complete homepage structure while the daily law is pending', () => {
    const dailyLaw = createDeferred<unknown>();
    globalThis.fetch = vi.fn().mockImplementation((input: string | URL | Request) => {
      const payload = String(input).includes('/law-of-day')
        ? dailyLaw.promise
        : Promise.resolve({ data: [] });
      return payload.then(data => ({ ok: true, json: async () => data }));
    });

    const el = Home({ onNavigate: vi.fn() });
    const zones = [...el.querySelectorAll('[data-home-zone]')]
      .map(node => node.getAttribute('data-home-zone'));
    const dailyLawZone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]')!;

    expect(zones).toEqual(expect.arrayContaining([
      'archive-search',
      'law-of-day',
      'category-discovery',
      'trending',
      'tools-submit'
    ]));
    expect(dailyLawZone.dataset.dailyLawState).toBe('loading');
    expect(dailyLawZone.getAttribute('aria-busy')).toBe('true');
    expect(dailyLawZone.classList.contains('min-h-400')).toBe(true);
    expect(dailyLawZone.querySelector('[role="status"]')).toBeTruthy();
  });

  it('updates only the reserved daily-law slot and preserves homepage interactions', async () => {
    const dailyLaw = createDeferred<unknown>();
    globalThis.fetch = vi.fn().mockImplementation((input: string | URL | Request) => {
      const payload = String(input).includes('/law-of-day')
        ? dailyLaw.promise
        : Promise.resolve({ data: [] });
      return payload.then(data => ({ ok: true, json: async () => data }));
    });

    const el = Home({ onNavigate: vi.fn() });
    const archiveZone = el.querySelector('[data-home-zone="archive-search"]')!;
    const trendingZone = el.querySelector('[data-home-zone="trending"]')!;
    const searchInput = archiveZone.querySelector('input[type="search"]') as HTMLInputElement;
    searchInput.value = 'retained query';

    dailyLaw.resolve({
      law: { id: 42, text: 'The daily failure arrives on schedule.', upvotes: 3, downvotes: 0 }
    });

    await vi.waitFor(() => {
      expect(el.querySelector('[data-law-id="42"]')).toBeTruthy();
    });

    expect(el.querySelector('[data-home-zone="archive-search"]')).toBe(archiveZone);
    expect(el.querySelector('[data-home-zone="trending"]')).toBe(trendingZone);
    expect(searchInput.value).toBe('retained query');
    expect(el.querySelector('[data-home-zone="law-of-day"]')?.getAttribute('data-daily-law-state')).toBe('ready');
  });

  describe('early daily law from index.html', () => {
    const earlyLaw = { id: 77, text: 'The early law is ready before the bundle.', upvotes: 4, downvotes: 1 };
    const dailyLawRequests = (fetchMock: Mock) => fetchMock.mock.calls.filter(([url]) => String(url).includes('/law-of-day'));

    afterEach(() => {
      delete window.__earlyLawOfDay;
      vi.restoreAllMocks();
    });

    it('renders an already fetched law in the first pass, without a spinner or a second request', async () => {
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
      globalThis.fetch = fetchMock;
      const triggerAdSense = vi.spyOn(ads, 'triggerAdSense');
      const setExportContent = vi.spyOn(exportContext, 'setExportContent');
      window.__earlyLawOfDay = { law: earlyLaw, url: '/api/v1/law-of-day', startedAt: Date.now(), error: null, promise: Promise.resolve(earlyLaw) };

      const el = Home({ onNavigate: vi.fn() });
      const zone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]')!;

      expect(zone.dataset.dailyLawState).toBe('ready');
      expect(zone.getAttribute('aria-busy')).toBe('false');
      expect(zone.querySelector('[role="status"]')).toBeNull();
      expect(zone.querySelector('.lod-link')?.getAttribute('data-law-id')).toBe('77');
      expect(window.__earlyLawOfDay).toBeUndefined();

      // Ads and export content follow once the page is mounted, not during the first render
      expect(triggerAdSense).not.toHaveBeenCalled();
      await vi.waitFor(() => {
        expect(triggerAdSense).toHaveBeenCalledWith(el);
      });
      expect(setExportContent).toHaveBeenCalledWith(expect.objectContaining({ data: earlyLaw }));
      expect(dailyLawRequests(fetchMock)).toHaveLength(0);
    });

    it('reports the law to an ad listener that main.ts registers after the first render', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
      window.__earlyLawOfDay = { law: earlyLaw, url: '/api/v1/law-of-day', startedAt: Date.now(), error: null, promise: Promise.resolve(earlyLaw) };
      const listener = vi.fn();

      const el = Home({ onNavigate: vi.fn() });
      // main.ts calls setupAdSense() after startRouter(), that is after Home() returned
      document.addEventListener('murphys-laws-content-ready', listener, { once: true });
      document.body.appendChild(el);

      try {
        await vi.waitFor(() => {
          expect(listener).toHaveBeenCalledTimes(1);
        });
      } finally {
        el.remove();
        document.removeEventListener('murphys-laws-content-ready', listener);
      }
    });

    it('shows the loading state, then the early law, when the early request is still pending', async () => {
      const early = createDeferred<typeof earlyLaw | null>();
      const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: [] }) });
      globalThis.fetch = fetchMock;
      window.__earlyLawOfDay = { law: null, url: '/api/v1/law-of-day', startedAt: Date.now(), error: null, promise: early.promise };

      const el = Home({ onNavigate: vi.fn() });
      const zone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]')!;
      expect(zone.dataset.dailyLawState).toBe('loading');

      early.resolve(earlyLaw);

      await vi.waitFor(() => {
        expect(zone.dataset.dailyLawState).toBe('ready');
      });
      expect(zone.querySelector('.lod-link')?.getAttribute('data-law-id')).toBe('77');
      expect(dailyLawRequests(fetchMock)).toHaveLength(0);
    });

    it('requests the daily law itself when the early request failed', async () => {
      globalThis.fetch = vi.fn().mockImplementation((input: string | URL | Request) =>
        Promise.resolve({
          ok: true,
          json: async () => (String(input).includes('/law-of-day') ? { law: { id: 78, text: 'Fetched by the app.', upvotes: 0, downvotes: 0 } } : { data: [] })
        })
      );
      window.__earlyLawOfDay = { law: null, url: '/api/v1/law-of-day', startedAt: Date.now(), error: null, promise: Promise.resolve(null) };

      const el = Home({ onNavigate: vi.fn() });

      await vi.waitFor(() => {
        expect(el.querySelector('.lod-link')?.getAttribute('data-law-id')).toBe('78');
      });
    });

    it('fetches again on retry because the early request is single use', async () => {
      const fetchMock = vi.fn().mockImplementation((input: string | URL | Request) =>
        String(input).includes('/law-of-day')
          ? Promise.reject(new Error('Daily law unavailable'))
          : Promise.resolve({ ok: true, json: async () => ({ data: [] }) })
      );
      globalThis.fetch = fetchMock;
      window.__earlyLawOfDay = { law: null, url: '/api/v1/law-of-day', startedAt: Date.now(), error: null, promise: Promise.resolve(null) };

      const el = Home({ onNavigate: vi.fn() });
      // The app took the early request over as soon as it started: nothing is left for a retry to reuse
      expect(window.__earlyLawOfDay).toBeUndefined();
      await vi.waitFor(() => {
        expect(el.querySelector('[data-home-zone="law-of-day"] [data-action="retry"]')).toBeTruthy();
      });
      const requestsBeforeRetry = dailyLawRequests(fetchMock).length;

      el.querySelector<HTMLElement>('[data-action="retry"]')!.click();

      await vi.waitFor(() => {
        expect(dailyLawRequests(fetchMock).length).toBe(requestsBeforeRetry + 1);
      });
    });
  });

  it('keeps a stable error state with a retry when the response holds no law', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: null })
    });

    const el = Home({ onNavigate: vi.fn() });

    await vi.waitFor(() => {
      expect(el.querySelector('[data-home-zone="law-of-day"]')?.getAttribute('data-daily-law-state')).toBe('error');
    });

    const dailyLawZone = el.querySelector<HTMLElement>('[data-home-zone="law-of-day"]')!;
    expect(dailyLawZone.classList.contains('min-h-400')).toBe(true);
    expect(dailyLawZone.getAttribute('aria-busy')).toBe('false');
    expect(dailyLawZone.textContent).toMatch(/daily law could not be loaded/i);
    expect(dailyLawZone.querySelector('[data-action="retry"]')).toBeTruthy();
    expect(dailyLawZone.querySelector('[role="status"]')).toBeNull();
  });

  it('normalizes a ready daily-law state without a law to the empty fallback', () => {
    const el = document.createElement('div');

    renderHome(el, null, [], vi.fn(), undefined, { dailyLawState: 'ready' });

    expect(el.querySelector('[data-home-zone="law-of-day"]')?.getAttribute('data-daily-law-state')).toBe('empty');
  });

  it('keeps the homepage intact and exposes a daily-law retry after failure', async () => {
    globalThis.fetch = vi.fn().mockImplementation((input: string | URL | Request) => {
      if (String(input).includes('/law-of-day')) {
        return Promise.reject(new Error('Daily law unavailable'));
      }
      return Promise.resolve({ ok: true, json: async () => ({ data: [] }) });
    });

    const el = Home({ onNavigate: vi.fn() });
    const archiveZone = el.querySelector('[data-home-zone="archive-search"]');

    await vi.waitFor(() => {
      expect(el.querySelector('[data-home-zone="law-of-day"]')?.getAttribute('data-daily-law-state')).toBe('error');
    });

    expect(el.querySelector('[data-home-zone="archive-search"]')).toBe(archiveZone);
    expect(el.querySelector('[data-home-zone="trending"]')).toBeTruthy();
    expect(el.querySelector('[data-home-zone="tools-submit"]')).toBeTruthy();
    expect(el.querySelector('[data-home-zone="law-of-day"] [data-action="retry"]')).toBeTruthy();
  });

  it('continues loading when the daily-law slot is removed before a response arrives', async () => {
    const dailyLaw = createDeferred<{ law: { id: number; text: string; upvotes: number; downvotes: number } }>();
    const setExportContent = vi.spyOn(exportContext, 'setExportContent');
    globalThis.fetch = vi.fn().mockImplementation(() =>
      dailyLaw.promise.then(data => ({ ok: true, json: async () => data }))
    );

    const el = Home({ onNavigate: vi.fn() });
    el.querySelector('[data-home-zone="law-of-day"]')?.remove();
    const law = { id: 99, text: 'A delayed law.', upvotes: 0, downvotes: 0 };
    dailyLaw.resolve({ law });

    try {
      await vi.waitFor(() => {
        expect(setExportContent).toHaveBeenCalledWith(expect.objectContaining({ data: law }));
      });
    } finally {
      setExportContent.mockRestore();
    }
  });

  it('clears export content when a removed daily-law slot fails to load', async () => {
    const dailyLaw = createDeferred<Response>();
    const clearExportContent = vi.spyOn(exportContext, 'clearExportContent');
    globalThis.fetch = vi.fn().mockReturnValue(dailyLaw.promise);

    const el = Home({ onNavigate: vi.fn() });
    el.querySelector('[data-home-zone="law-of-day"]')?.remove();
    dailyLaw.reject(new Error('Daily law unavailable'));

    try {
      await vi.waitFor(() => {
        expect(clearExportContent).toHaveBeenCalled();
      });
    } finally {
      clearExportContent.mockRestore();
    }
  });

  it('renders proof points as spaced token-friendly badges', () => {
    const el = document.createElement('div');

    renderHome(el, { id: 1, text: 'Test law', upvotes: 0, downvotes: 0 }, [], () => {});

    const proofPoints = el.querySelectorAll('.home-proof-point');
    expect(proofPoints).toHaveLength(4);
    expect(proofPoints[0]?.querySelector('strong')?.textContent).toBe('Complete');
    expect(proofPoints[0]?.querySelector('span')?.textContent).toBe('archive');
    expect(proofPoints[3]?.textContent).toContain('since 1998');
  });

  it('routes homepage search submissions to browse', () => {
    const el = document.createElement('div');
    const onNavigate = vi.fn<OnNavigate>() as Mock<OnNavigate>;

    renderHome(el, { id: 1, text: 'Test law', upvotes: 0, downvotes: 0 }, [], onNavigate);
    const form = el.querySelector('form[role="search"]');
    expect(form).toBeTruthy();

    form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(onNavigate).toHaveBeenCalledWith('browse');
  });

  it('preserves the homepage query through the shared search flow', () => {
    const el = document.createElement('div');
    const onSearch = vi.fn();
    renderHome(el, null, [], vi.fn(), onSearch);
    const form = el.querySelector('form[role="search"]') as HTMLFormElement;
    const input = form.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'technology failure';

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(onSearch).toHaveBeenCalledWith({ q: 'technology failure' }, 'home');
  });

  it('opens browse for a homepage query when no shared search flow is provided', () => {
    const el = document.createElement('div');
    const onNavigate = vi.fn<OnNavigate>() as Mock<OnNavigate>;
    renderHome(el, null, [], onNavigate);
    const form = el.querySelector('form[role="search"]') as HTMLFormElement;
    const input = form.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'technology failure';

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(onNavigate).toHaveBeenCalledWith('browse');
  });

  it('opens browse when the homepage search is submitted blank', () => {
    const trackSpy = vi.spyOn(metrics, 'trackProductEvent');
    const el = document.createElement('div');
    const onNavigate = vi.fn<OnNavigate>() as Mock<OnNavigate>;
    const onSearch = vi.fn();
    renderHome(el, null, [], onNavigate, onSearch);
    const form = el.querySelector('form[role="search"]') as HTMLFormElement;
    const input = form.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = '   ';

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(onSearch).not.toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledWith('browse');
    // Reported as 'blank', not 'browse': the Browse All Laws link already reports 'browse'
    expect(trackSpy).toHaveBeenCalledWith('archive.search', { surface: 'home', result: 'blank' });
    expect(trackSpy).not.toHaveBeenCalledWith('archive.search', { surface: 'home', result: 'browse' });
    expect(trackSpy).not.toHaveBeenCalledWith('archive.search', { surface: 'home', result: 'submitted' });
    trackSpy.mockRestore();
  });

  it('navigates to the category index from the homepage CTA', () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: null })
    });
    const onNavigate = vi.fn();
    const el = Home({ onNavigate });
    const categoriesCta = el.querySelector('[data-nav="categories"]') as HTMLElement;

    categoriesCta.addEventListener('click', (event) => event.preventDefault());
    categoriesCta.click();

    expect(onNavigate).toHaveBeenCalledWith('categories');
  });

  it('navigates to submission from the homepage CTA', () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: null })
    });
    const onNavigate = vi.fn();
    const el = Home({ onNavigate });
    const submitCta = el.querySelector('[data-nav="submit"]') as HTMLElement;

    submitCta.addEventListener('click', (event) => event.preventDefault());
    submitCta.click();

    expect(onNavigate).toHaveBeenCalledWith('submit');
  });

  it('ignores keyboard activation for law and navigation elements without targets', () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: null })
    });
    const onNavigate = vi.fn();
    const el = Home({ onNavigate });
    const lawCard = document.createElement('div');
    lawCard.setAttribute('data-law-id', '');
    const navButton = document.createElement('button');
    navButton.setAttribute('data-nav', '');
    el.append(lawCard, navButton);

    lawCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    navButton.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('applies the persisted homepage module-order variant', () => {
    localStorage.setItem('murphys-experiment:homepage-module-order-v1', 'trending-first');
    const el = document.createElement('div');
    renderHome(el, null, [], vi.fn());
    const modules = [...el.querySelectorAll('[data-home-zone]')].map((node) => node.getAttribute('data-home-zone'));
    expect(modules.indexOf('trending')).toBeLessThan(modules.indexOf('category-discovery'));
    localStorage.removeItem('murphys-experiment:homepage-module-order-v1');
  });

  it('applies the persisted themes-first homepage module-order variant', () => {
    localStorage.setItem('murphys-experiment:homepage-module-order-v1', 'themes-first');
    const el = document.createElement('div');
    renderHome(el, null, [], vi.fn());
    const modules = [...el.querySelectorAll('[data-home-zone]')].map((node) => node.getAttribute('data-home-zone'));
    expect(modules.indexOf('category-discovery')).toBeLessThan(modules.indexOf('trending'));
    localStorage.removeItem('murphys-experiment:homepage-module-order-v1');
  });

  it('renders Law of the Day after fetching data', async () => {
    const lawOfTheDay = {
      id: '1',
      text: 'Anything that can go wrong will go wrong.',
      author: 'Edward Murphy',
      upvotes: 10,
      downvotes: 0
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });

    await new Promise(r => setTimeout(r, 0));

    expect(el.textContent).toMatch(/Law of the Day/);
  });

  it('Law of the Day is clickable and navigable', async () => {
    const lawOfTheDay = {
      id: 42,
      text: 'Test law',
      author: 'Test',
      upvotes: 1,
      downvotes: 0
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let _nav = '';
    const el = Home({ onNavigate: (name, id) => { _nav = `${name}:${id}`; } });

    await new Promise(r => setTimeout(r, 0));

    // Law of the Day should have data-law-id attribute and be clickable
    const block = el.querySelector(`[data-law-id="42"]`);
    expect(block).toBeTruthy();
    expect(block!.classList.contains('lod-link')).toBe(true);
  });

  it('shows no Law of the Day widget when response has no law', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [], total: 0, limit: 1, offset: 0 })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should still render calculators and submit section, just no Law of the Day widget
    // Check for widget element (has #lod-date) rather than text since hero content mentions "Law of the Day"
    expect(el.querySelector('#lod-date')).toBeNull();
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('shows graceful degradation on fetch failure', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 50));

    // When fetch fails, it falls back to null and still renders calculators
    // The error path is only reached if renderHome itself throws
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('L169 B1: click on retry button triggers fetchAndRender', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValue({ ok: true, json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' }) });
    globalThis.fetch = fetchMock;
    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 50));
    const retryBtn = el.querySelector('[data-action="retry"]') as HTMLElement | null;
    if (retryBtn) {
      retryBtn.click();
      await new Promise(r => setTimeout(r, 20));
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });

  it('L164 B0: click not on retry does not trigger fetchAndRender', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });
    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));
    const other = document.createElement('span');
    el.appendChild(other);
    other.click();
    // The daily email form also fetches its one-time token when the page renders; that is not a data fetch
    const dataFetches = vi.mocked(globalThis.fetch).mock.calls.filter(([url]) => !String(url).includes('/subscriptions/token'));
    expect(dataFetches).toHaveLength(2);
  });

  it('L172 B1: nav button with data-nav triggers onNavigate', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ law: { id: 1, text: 'T' }, featured_date: '2025-10-29' }) });
    let navTarget = '';
    const el = Home({ onNavigate: (t) => { navTarget = t; } });
    await new Promise(r => setTimeout(r, 0));
    const btn = document.createElement('button');
    btn.setAttribute('data-nav', 'browse');
    el.appendChild(btn);
    btn.click();
    expect(navTarget).toBe('browse');
  });

  it('opens the Sod\'s Law explainer from the definition link in the archive card', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ law: { id: 1, text: 'T' }, featured_date: '2025-10-29' }) });
    let navTarget = '';
    const el = Home({ onNavigate: (t) => { navTarget = t; } });
    await new Promise(r => setTimeout(r, 0));
    const card = el.querySelector('[data-home-zone="archive-search"]')!;

    expect(card.querySelector('.section-subtitle')!.textContent).toContain("Murphy's Law is the saying that anything that can go wrong will go wrong.");
    // The router's document-level handler cancels the browser's own navigation; here only the view's handler runs
    card.addEventListener('click', (e) => e.preventDefault());
    card.querySelector<HTMLAnchorElement>('a[href="/murphys-law-vs-sods-law"]')!.click();
    expect(navTarget).toBe('murphys-law-vs-sods-law');
  });

  it('L184 B1: click on law host not button with id navigates', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: { id: 99, text: 'T', upvotes: 0, downvotes: 0 }, featured_date: '2025-10-29' })
    });
    let navLawId = '';
    const el = Home({ onNavigate: (_t, id) => { navLawId = id ?? ''; } });
    await new Promise(r => setTimeout(r, 0));
    const lawBlock = el.querySelector('[data-law-id="99"]');
    expect(lawBlock).toBeTruthy();
    (lawBlock as HTMLElement).click();
    expect(navLawId).toBe('99');
  });

  it('L204 B1: keydown on law host with id navigates', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: { id: 88, text: 'T', upvotes: 0, downvotes: 0 }, featured_date: '2025-10-29' })
    });
    let navLawId = '';
    const el = Home({ onNavigate: (_t, id) => { navLawId = id ?? ''; } });
    await new Promise(r => setTimeout(r, 0));
    const lawBlock = el.querySelector('[data-law-id="88"]');
    lawBlock!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(navLawId).toBe('88');
  });

  it('L215 B1: keydown on nav button with navTarget calls onNavigate', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ law: { id: 1, text: 'T' }, featured_date: '2025-10-29' }) });
    let navTarget = '';
    const el = Home({ onNavigate: (t) => { navTarget = t; } });
    await new Promise(r => setTimeout(r, 0));
    const btn = document.createElement('button');
    btn.setAttribute('data-nav', 'submit');
    el.appendChild(btn);
    btn.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(navTarget).toBe('submit');
  });

  it('L169 B0: does not call onNavigate when data-nav is empty', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ law: { id: 1, text: 'T' }, featured_date: '2025-10-29' }) });
    const onNavigate = vi.fn();
    const el = Home({ onNavigate });
    await new Promise(r => setTimeout(r, 0));
    const btn = document.createElement('button');
    btn.setAttribute('data-nav', '');
    el.appendChild(btn);
    btn.click();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('navigates to category when clicking category:id nav button', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    let navParam: string | undefined = '';
    const el = Home({ onNavigate: (target, param) => { navTarget = target; navParam = param; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a button with category:id format and click it
    const catBtn = document.createElement('button');
    catBtn.setAttribute('data-nav', 'category:technology');
    el.appendChild(catBtn);

    catBtn.click();

    expect(navTarget).toBe('category');
    expect(navParam!).toBe('technology');
  });

  it('navigates using data-nav attribute', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    const el = Home({ onNavigate: (target) => { navTarget = target; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a button with data-nav and add it to the element
    const navBtn = document.createElement('button');
    navBtn.setAttribute('data-nav', 'browse');
    el.appendChild(navBtn);

    navBtn.click();
    expect(navTarget).toBe('browse');
  });

  it('handles keyboard navigation with Enter key (WCAG 2.1.1)', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    const el = Home({ onNavigate: (target) => { navTarget = target; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a button with data-nav and add it to the element
    const navBtn = document.createElement('button');
    navBtn.setAttribute('data-nav', 'browse');
    el.appendChild(navBtn);

    // Simulate Enter key press
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    navBtn.dispatchEvent(enterEvent);

    expect(navTarget).toBe('browse');
  });

  it('handles keyboard navigation with Space key (WCAG 2.1.1)', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    const el = Home({ onNavigate: (target) => { navTarget = target; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a button with data-nav and add it to the element
    const navBtn = document.createElement('button');
    navBtn.setAttribute('data-nav', 'browse');
    el.appendChild(navBtn);

    // Simulate Space key press
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
    navBtn.dispatchEvent(spaceEvent);

    expect(navTarget).toBe('browse');
  });

  it('handles category keyboard navigation', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    let navParam: string | undefined = '';
    const el = Home({ onNavigate: (target, param) => { navTarget = target; navParam = param; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a button with category navigation
    const catBtn = document.createElement('button');
    catBtn.setAttribute('data-nav', 'category:computers');
    el.appendChild(catBtn);

    // Simulate Enter key press
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    catBtn.dispatchEvent(enterEvent);

    expect(navTarget).toBe('category');
    expect(navParam!).toBe('computers');
  });

  it('handles law card without id gracefully', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navCalled = false;
    const el = Home({ onNavigate: () => { navCalled = true; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a law card without data-law-id attribute
    const card = document.createElement('div');
    card.setAttribute('data-law-id', '');
    el.appendChild(card);

    card.click();
    expect(navCalled).toBe(false);
  });

  it('keydown Enter on law card calls onNavigate with law id (L168)', async () => {
    const lawOfTheDay = { id: 99, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    let navParam: string | undefined = '';
    const el = Home({ onNavigate: (target, param) => { navTarget = target; navParam = param; } });

    await new Promise(r => setTimeout(r, 0));

    const lawBlock = el.querySelector('[data-law-id="99"]');
    expect(lawBlock).toBeTruthy();
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    lawBlock!.dispatchEvent(enterEvent);

    expect(navTarget).toBe('law');
    expect(navParam).toBe('99');
  });

  it('click on law card (not button) calls onNavigate (L148)', async () => {
    const lawOfTheDay = { id: 7, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    let navParam: string | undefined = '';
    const el = Home({ onNavigate: (target, param) => { navTarget = target; navParam = param; } });

    await new Promise(r => setTimeout(r, 0));

    const lawBlock = el.querySelector('[data-law-id="7"]');
    expect(lawBlock).toBeTruthy();
    (lawBlock as HTMLElement).click();

    expect(navTarget).toBe('law');
    expect(navParam).toBe('7');
  });

  it('renders with no law of the day widget when data array is empty', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [], total: 0, limit: 1, offset: 0 })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render calculator and submit sections but no law of the day widget
    // Check for widget element rather than text since hero content mentions "Law of the Day"
    expect(el.querySelector('#lod-date')).toBeNull();
  });

  it('handles non-HTMLElement click targets', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Simulate click with non-HTMLElement target
    const event = new Event('click', { bubbles: true });
    Object.defineProperty(event, 'target', { value: null, writable: false });
    el.dispatchEvent(event);

    // Should not throw error
    expect(true).toBe(true);
  });

  it('shows Law of the Day when law exists', async () => {
    const lawOfTheDay = {
      id: 1,
      text: 'Law of the Day text',
      author: 'Murphy',
      upvotes: 100,
      downvotes: 0
    };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    expect(el.textContent).toMatch(/Law of the Day/);
    expect(el.textContent).toMatch(/Law of the Day text/);
  });

  it('handles fetch that returns non-ok status', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 50));

    // Graceful degradation
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('renders with calculator section', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    expect(el.textContent).toMatch(/Sod's Law Calculator|Calculator/i);
  });

  it('renders with submit section', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    expect(el.textContent).toMatch(/Submit/i);
  });

  it('handles response with no data array', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [], total: 0, limit: 1, offset: 0 })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render calculator and submit sections even with no law
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('handles response with missing data field', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ total: 0, limit: 1, offset: 0 })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render calculator and submit sections
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('handles response with null json', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ law: null, featured_date: null })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render calculator and submit sections even with null law
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('handles response where data is not an array', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: 'not an array', total: 5, limit: 1, offset: 0 })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render the widgets (calculator, submit) even with invalid data
    // It should NOT render error message now
    expect(el.textContent).toMatch(/Calculator|Submit/i);
    expect(el.textContent).not.toMatch(/Connection Error/i);
  });

  it('handles response where data is missing', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ total: 5, limit: 1, offset: 0 })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render the widgets (calculator, submit) even with missing data
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('handles law without upvotes field', async () => {
    const lawOfTheDay = { id: 1, text: 'Law without upvotes' };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render without errors
    expect(el.textContent).toMatch(/Law of the Day/);
  });

  it('handles law with upvotes as 0', async () => {
    const lawOfTheDay = { id: 1, text: 'First law', upvotes: 0, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render without errors
    expect(el.textContent).toMatch(/Law of the Day/);
  });

  it('handles law with null upvotes', async () => {
    const lawOfTheDay = { id: 1, text: 'Law with null upvotes', upvotes: null, downvotes: null };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Should render without errors
    expect(el.textContent).toMatch(/Law of the Day/);
  });
});

describe('renderHome function', () => {
  it('handles null lawOfTheDay parameter', () => {
    const el = document.createElement('div');
    const onNavigate = vi.fn();

    renderHome(el, null, [], onNavigate);

    // Should render calculator and submit sections without Law of the Day widget
    expect(el.textContent).toMatch(/Calculator|Submit/i);
    // Check for widget element rather than text since hero content mentions "Law of the Day"
    expect(el.querySelector('#lod-date')).toBeNull();
  });

  it('handles valid lawOfTheDay object', () => {
    const el = document.createElement('div');
    const onNavigate = vi.fn();
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 5, downvotes: 1 };

    renderHome(el, lawOfTheDay, [], onNavigate);

    // Should render Law of the Day plus calculator and submit sections
    expect(el.textContent).toMatch(/Law of the Day/);
    expect(el.textContent).toMatch(/Test law/);
    expect(el.textContent).toMatch(/Calculator|Submit/i);
  });

  it('keeps long educational copy off the discovery-first homepage', () => {
    const el = document.createElement('div');
    renderHome(el, null, [], vi.fn());

    expect(el.textContent).not.toMatch(/Anything that can go wrong, will go wrong/);
    expect(el.textContent).not.toMatch(/Why Murphy's Law Still Matters/);
  });

  it('keeps the Buttered Toast calculator off the featured homepage tools', () => {
    const el = document.createElement('div');
    renderHome(el, null, [], vi.fn());

    expect(el.textContent).toMatch(/Sod's Law Calculator/);
    expect(el.textContent).not.toMatch(/Buttered Toast Landing Calculator/);
  });

  it('keeps article links reachable outside the homepage', () => {
    const el = document.createElement('div');
    renderHome(el, null, [], vi.fn());

    expect(el.querySelector('[data-nav="origin-story"]')).toBeNull();
    expect(el.querySelector('[data-nav="why-murphys-law-feels-true"]')).toBeNull();
    expect(el.querySelector('[data-nav="murphys-law-project-management"]')).toBeNull();
  });
});

describe('Home view keyboard navigation for law cards', () => {
  it('navigates to law when pressing Enter on law card with data-law-id', async () => {
    const lawOfTheDay = { id: 42, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    let navParam: string | undefined = '';
    const el = Home({ onNavigate: (target, param) => { navTarget = target; navParam = param; } });

    await new Promise(r => setTimeout(r, 0));

    // Find the law card element with data-law-id
    const lawCard = el.querySelector('[data-law-id="42"]');
    expect(lawCard).toBeTruthy();

    // Simulate Enter key press on the law card
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    lawCard!.dispatchEvent(enterEvent);

    expect(navTarget).toBe('law');
    expect(navParam!).toBe('42');
  });

  it('navigates to law when pressing Space on law card with data-law-id', async () => {
    const lawOfTheDay = { id: 42, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navTarget = '';
    let navParam: string | undefined = '';
    const el = Home({ onNavigate: (target, param) => { navTarget = target; navParam = param; } });

    await new Promise(r => setTimeout(r, 0));

    // Find the law card element with data-law-id
    const lawCard = el.querySelector('[data-law-id="42"]');
    expect(lawCard).toBeTruthy();

    // Simulate Space key press on the law card
    const spaceEvent = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
    lawCard!.dispatchEvent(spaceEvent);

    expect(navTarget).toBe('law');
    expect(navParam!).toBe('42');
  });

  it('does not navigate when keydown on element without data-law-id or data-nav', async () => {
    const lawOfTheDay = { id: 42, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navCalled = false;
    const el = Home({ onNavigate: () => { navCalled = true; } });

    await new Promise(r => setTimeout(r, 0));

    // Add an element without data-law-id or data-nav
    const plainElement = document.createElement('div');
    plainElement.className = 'some-element';
    el.appendChild(plainElement);

    // Simulate Enter key press on the plain element
    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    plainElement.dispatchEvent(enterEvent);

    expect(navCalled).toBe(false);
  });

  it('handles non-Element keydown target gracefully', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));

    // Simulate keydown with non-Element target
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    Object.defineProperty(event, 'target', { value: null, writable: false });
    el.dispatchEvent(event);

    // Should not throw error
    expect(true).toBe(true);
  });

  it('ignores keydown events that are not Enter or Space', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navCalled = false;
    const el = Home({ onNavigate: () => { navCalled = true; } });

    await new Promise(r => setTimeout(r, 0));

    // Find a law card
    const lawCard = el.querySelector('[data-law-id]');
    if (lawCard) {
      // Simulate Tab key press (should be ignored)
      const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true });
      lawCard.dispatchEvent(tabEvent);
    }

    // Navigation should not be triggered for Tab key
    expect(navCalled).toBe(false);
  });

  it('does not navigate when clicking law card with empty data-law-id', async () => {
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    let navCalled = false;
    const el = Home({ onNavigate: () => { navCalled = true; } });

    await new Promise(r => setTimeout(r, 0));

    // Create a law card with empty id
    const card = document.createElement('div');
    card.setAttribute('data-law-id', '');
    el.appendChild(card);

    card.click();

    // Navigation should not be triggered for empty id
    expect(navCalled).toBe(false);
  });

  it('does not navigate when clicking buttons inside law card', async () => {
    const localThis: { onNavigate: Mock<OnNavigate>; el: HTMLElement } = {
      onNavigate: vi.fn<OnNavigate>() as Mock<OnNavigate>,
      el: document.createElement('div')
    };
    const lawOfTheDay = { id: 1, text: 'Test law', upvotes: 10, downvotes: 0 };
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: lawOfTheDay, featured_date: '2025-10-29' })
    });

    localThis.el = Home({ onNavigate: localThis.onNavigate });

    await new Promise(r => setTimeout(r, 0));

    // Create a law card with a button inside
    const card = document.createElement('div');
    card.setAttribute('data-law-id', '123');
    const button = document.createElement('button');
    button.setAttribute('data-action', 'favorite');
    card.appendChild(button);
    localThis.el.appendChild(card);

    // Click the button inside the card
    button.click();

    // Navigation should NOT be triggered when clicking buttons
    expect(localThis.onNavigate).not.toHaveBeenCalled();
  });

  it('cleanup calls clearExportContent', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ law: null, featured_date: '2025-01-01' })
    });
    const clearSpy = vi.spyOn(exportContext, 'clearExportContent');
    const el = Home({ onNavigate: () => {} });
    await new Promise(r => setTimeout(r, 0));
    (el as CleanableElement).cleanup!();
    expect(clearSpy).toHaveBeenCalled();
    clearSpy.mockRestore();
  });

  it('cleanup flushes the home calculator widget', () => {
    const el = Home({ onNavigate: () => {} });
    const toolsZone = el.querySelector('[data-home-zone="tools-submit"]')!;
    const calculator = toolsZone.firstElementChild as CleanableElement;
    const calculatorCleanup = vi.fn();
    calculator.cleanup = calculatorCleanup;

    (el as CleanableElement).cleanup!();

    expect(calculatorCleanup).toHaveBeenCalledOnce();
  });
});
