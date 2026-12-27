import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void; dataLayer?: unknown[] };

const win = () => window as GtagWindow;

/** Fresh modules, so each test starts before the analytics script has been asked for. */
async function load() {
  vi.resetModules();
  const consent = await import('../src/utils/consent.ts');
  const thirdParty = await import('../src/utils/third-party.ts');
  const entry = await import('../src/utils/entry-context.ts');
  return { consent, thirdParty, entry };
}

const gtagScript = () => document.querySelector('script[src*="googletagmanager"]')!;
const commands = () => (win().gtag as ReturnType<typeof vi.fn>).mock.calls.map((call) => call.slice(0, 2));

describe('analytics events', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.querySelectorAll('script[src*="googletagmanager"]').forEach((script) => script.remove());
    win().gtag = vi.fn();
    delete win().dataLayer;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete win().gtag;
  });

  it('holds events raised while the script loads and sends them after config', async () => {
    const { consent, thirdParty } = await load();
    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.initAnalyticsBootstrap();

    thirdParty.sendAnalyticsEvent('early', { a: '1' });
    thirdParty.sendPageView({ page_location: 'https://murphys-laws.com/early' });
    expect(win().gtag).not.toHaveBeenCalled();

    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);
    gtagScript().dispatchEvent(new Event('load'));
    await vi.runAllTimersAsync();

    expect(commands()).toEqual([['js', expect.any(Date)], ['config', 'G-XG7G6KRP0E'], ['event', 'early']]);

    thirdParty.sendAnalyticsEvent('late', {});
    thirdParty.sendPageView({ page_location: 'https://murphys-laws.com/browse' });
    expect(win().gtag).toHaveBeenCalledWith('event', 'late', {});
    expect(win().gtag).toHaveBeenLastCalledWith('event', 'page_view', { page_location: 'https://murphys-laws.com/browse' });

    consent.setConsent({ analytics: false, advertising: false });
    thirdParty.sendPageView({ page_location: 'https://murphys-laws.com/about' });
    expect(win().gtag).not.toHaveBeenLastCalledWith('event', 'page_view', { page_location: 'https://murphys-laws.com/about' });
  });

  it('holds no more than fifty events', async () => {
    const { consent, thirdParty } = await load();
    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.initAnalyticsBootstrap();
    for (let i = 0; i < 60; i += 1) thirdParty.sendAnalyticsEvent('many', {});

    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);
    gtagScript().dispatchEvent(new Event('load'));
    await vi.runAllTimersAsync();

    expect(commands().filter(([, name]) => name === 'many')).toHaveLength(50);
  });

  it('drops held events when analytics is withdrawn before the script is asked for', async () => {
    const { consent, thirdParty } = await load();
    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.initAnalyticsBootstrap();
    thirdParty.sendAnalyticsEvent('early', {});
    consent.setConsent({ analytics: false, advertising: false });
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);

    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.initAnalyticsBootstrap();
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);
    gtagScript().dispatchEvent(new Event('load'));
    await vi.runAllTimersAsync();

    expect(commands().map(([command]) => command)).toEqual(['js', 'config']);
  });

  it.each([
    ['refused', (key: string) => window.localStorage.setItem(key, JSON.stringify({ v: 1, analytics: false, advertising: false, ts: Date.now() }))],
    ['cleared', (key: string) => window.localStorage.removeItem(key)],
  ])('neither sends nor holds events once another tab has %s the choice', async (_how, change) => {
    const { consent, thirdParty } = await load();
    // As stored by an earlier page, so the other tab's change is what this page reads
    window.localStorage.setItem(consent.CONSENT_STORAGE_KEY, JSON.stringify({ v: 1, analytics: true, advertising: false, ts: Date.now() }));
    thirdParty.initAnalyticsBootstrap();
    thirdParty.sendAnalyticsEvent('before', {});
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);

    change(consent.CONSENT_STORAGE_KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: consent.CONSENT_STORAGE_KEY }));
    thirdParty.sendAnalyticsEvent('after', {});
    gtagScript().dispatchEvent(new Event('load'));
    await vi.runAllTimersAsync();

    expect(commands()).toEqual([]);
  });

  it('does not configure analytics withdrawn while the script was downloading', async () => {
    const { consent, thirdParty } = await load();
    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.initAnalyticsBootstrap();
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);
    consent.setConsent({ analytics: false, advertising: false });
    gtagScript().dispatchEvent(new Event('load'));
    await vi.runAllTimersAsync();

    expect(win().gtag).not.toHaveBeenCalled();
  });

  async function download() {
    const loaded = await load();
    loaded.consent.setConsent({ analytics: true, advertising: false });
    loaded.thirdParty.initAnalyticsBootstrap();
    return loaded;
  }

  async function finishDownload() {
    gtagScript().dispatchEvent(new Event('load'));
    await vi.runAllTimersAsync();
  }

  it('holds events and drops page views while the script is still downloading', async () => {
    const { thirdParty } = await download();
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);

    thirdParty.sendAnalyticsEvent('mid', {});
    thirdParty.sendPageView({ page_location: 'https://murphys-laws.com/mid' });
    expect(win().gtag).not.toHaveBeenCalled();
    await finishDownload();

    expect(commands()).toEqual([['js', expect.any(Date)], ['config', 'G-XG7G6KRP0E'], ['event', 'mid']]);
  });

  it('does not send after re-allowing what was held before a withdrawal', async () => {
    const { consent, thirdParty } = await download();
    thirdParty.sendAnalyticsEvent('early', {});
    consent.setConsent({ analytics: false, advertising: false });
    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.sendAnalyticsEvent('later', {});
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);
    await finishDownload();

    expect(commands()).toEqual([['js', expect.any(Date)], ['config', 'G-XG7G6KRP0E'], ['event', 'later']]);
  });

  it('configures on a later allowance when analytics was withdrawn as the script arrived', async () => {
    const { consent, thirdParty } = await download();
    vi.advanceTimersByTime(thirdParty.ANALYTICS_CEILING_MS);
    consent.setConsent({ analytics: false, advertising: false });
    await finishDownload();
    expect(thirdParty.isAnalyticsConfigured()).toBe(false);

    consent.setConsent({ analytics: true, advertising: false });
    thirdParty.initAnalyticsBootstrap();
    await vi.advanceTimersByTimeAsync(thirdParty.ANALYTICS_CEILING_MS);
    await vi.runAllTimersAsync();

    expect(thirdParty.isAnalyticsConfigured()).toBe(true);
  });

  it('adds the entry context to the ad status event', async () => {
    const { consent, thirdParty, entry } = await load();
    consent.setConsent({ analytics: true, advertising: false });
    entry.captureEntryContext();
    const ad = await import('../src/utils/ad-status.ts');

    ad.reportAdStatus('filled');

    const context = { entry_source: 'direct', landing_path: window.location.pathname };
    expect(win().gtag).toHaveBeenCalledWith('event', 'ad_slot_status', expect.objectContaining(context));
    expect(thirdParty.isAnalyticsConfigured()).toBe(false);
  });

  it('keeps a long landing path short', async () => {
    const { consent, entry } = await load();
    consent.setConsent({ analytics: true, advertising: false });
    history.replaceState(null, '', `/${'a'.repeat(200)}`);
    entry.captureEntryContext();

    expect(entry.getEntryProperties().landing_path).toHaveLength(80);
    history.replaceState(null, '', '/');
  });

  it('adds the entry context to Pendo events', async () => {
    const { consent, entry } = await load();
    const { trackPendoEvent } = await import('../src/utils/pendo.ts');
    const track = vi.fn();
    vi.stubGlobal('pendo', { track });
    consent.setConsent({ analytics: true, advertising: false });
    entry.captureEntryContext();

    trackPendoEvent('law_voted', { law_id: '1' });

    expect(track).toHaveBeenCalledWith('law_voted', { entry_source: 'direct', landing_path: window.location.pathname, law_id: '1' });
    vi.unstubAllGlobals();
  });
});

describe('page views and the footer ad', () => {
  const gtag = vi.fn();

  beforeEach(() => {
    gtag.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('../src/utils/third-party.ts');
    delete win().gtag;
    history.replaceState(null, '', '/');
    document.body.innerHTML = '';
  });

  it('counts in-app page changes, not the page load or a re-render', async () => {
    vi.resetModules();
    const sendPageView = vi.fn();
    vi.doMock('../src/utils/third-party.ts', async (original) => ({ ...(await original<object>()), sendPageView, isAnalyticsConfigured: () => true }));
    const router = await import('../src/router.ts');
    window.scrollTo = () => {};
    history.replaceState(null, '', '/');
    router.defineRoute('home', () => document.createElement('div'));
    router.defineRoute('about', () => document.createElement('div'));

    router.startRouter(document.createElement('div'));
    router.forceRender();
    expect(sendPageView).not.toHaveBeenCalled();

    router.navigate('about');
    router.forceRender();

    // The title rewritten with the previous page's text does not name the new one
    const titleBefore = document.title;
    document.title = titleBefore;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sendPageView).not.toHaveBeenCalled();
    document.title = 'About';
    await vi.waitFor(() => expect(sendPageView).toHaveBeenCalledExactlyOnceWith({
      page_location: `${location.origin}/about`,
      page_referrer: `${location.origin}/`,
      page_title: 'About',
    }));
  });

  it('sends a view that never names itself after a wait, or when the visitor moves on, and skips a reload', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const sendPageView = vi.fn();
    vi.doMock('../src/utils/third-party.ts', async (original) => ({ ...(await original<object>()), sendPageView, isAnalyticsConfigured: () => true }));
    const router = await import('../src/router.ts');
    window.scrollTo = () => {};
    history.replaceState(null, '', '/');
    document.title = 'Home';
    for (const name of ['home', 'about', 'contact']) router.defineRoute(name, () => document.createElement('div'));
    router.defineRoute('browse', () => {
      document.title = 'Browse';
      return document.createElement('div');
    });
    router.defineRoute('reloading', () => {
      const placeholder = document.createElement('div');
      placeholder.setAttribute(router.RELOADING_ATTRIBUTE, '');
      return placeholder;
    });
    router.startRouter(document.createElement('div'));
    const sent = () => sendPageView.mock.calls.map(([params]) => [new URL(params.page_location).pathname, params.page_title]);

    router.navigate('about');
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);
    router.navigate('contact');
    router.navigate('browse');
    router.navigate('reloading');
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);

    expect(sent()).toEqual([['/about', '/about'], ['/contact', '/contact'], ['/browse', 'Browse']]);
  });

  it('sends a waiting view before the next page waits for its code', async () => {
    vi.useFakeTimers();
    vi.resetModules();
    const sendPageView = vi.fn();
    vi.doMock('../src/utils/third-party.ts', async (original) => ({ ...(await original<object>()), sendPageView, isAnalyticsConfigured: () => true }));
    const router = await import('../src/router.ts');
    window.scrollTo = () => {};
    history.replaceState(null, '', '/');
    document.title = 'Home';
    for (const name of ['home', 'about', 'contact']) router.defineRoute(name, () => document.createElement('div'));
    let arrive = () => {};
    router.definePreload('contact', () => new Promise<void>((resolve) => { arrive = resolve; }));
    router.startRouter(document.createElement('div'));
    const sent = () => sendPageView.mock.calls.map(([params]) => [new URL(params.page_location).pathname, params.page_title]);

    router.navigate('about');
    router.navigate('contact');
    expect(sent()).toEqual([['/about', '/about']]);

    // Longer than the title wait, so the left view is not sent a second time at the new address
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);
    arrive();
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);
    expect(sent()).toEqual([['/about', '/about'], ['/contact', '/contact']]);
  });

  async function startedRouter(configured = true) {
    vi.resetModules();
    const sendPageView = vi.fn();
    vi.doMock('../src/utils/third-party.ts', async (original) => ({ ...(await original<object>()), sendPageView, isAnalyticsConfigured: () => configured }));
    const router = await import('../src/router.ts');
    window.scrollTo = () => {};
    history.replaceState(null, '', '/');
    document.title = 'Home';
    for (const name of ['home', 'about', 'law', 'browse']) router.defineRoute(name, () => document.createElement('div'));
    const sent = () => sendPageView.mock.calls.map(([params]) => [new URL(params.page_location).pathname, new URL(params.page_referrer).pathname]);
    return { router, sendPageView, sent };
  }

  it('sends nothing for a view opened before analytics is configured', async () => {
    vi.useFakeTimers();
    const { router, sendPageView } = await startedRouter(false);
    router.startRouter(document.createElement('div'));

    router.navigate('about');
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);

    expect(sendPageView).not.toHaveBeenCalled();
  });

  it('reports the address a view settled on, and ignores a query change', async () => {
    vi.useFakeTimers();
    const { router, sent } = await startedRouter();
    router.startRouter(document.createElement('div'));

    router.navigate('law', '123');
    history.replaceState(null, '', '/law/a-slug');
    document.title = 'A law';
    await vi.advanceTimersByTimeAsync(0);
    router.forceRender();
    router.navigate('about');
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);
    history.pushState(null, '', '/about?q=x');
    router.forceRender();
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);

    expect(sent()).toEqual([['/law/a-slug', '/'], ['/about', '/law/a-slug']]);
  });

  it('sends a waiting view when the page is being left', async () => {
    vi.useFakeTimers();
    const { router, sent } = await startedRouter();
    router.startRouter(document.createElement('div'));

    router.navigate('about');
    window.dispatchEvent(new Event('pagehide'));

    expect(sent()).toEqual([['/about', '/']]);
  });

  it('counts the next page after a first render that fell back to the static page', async () => {
    vi.useFakeTimers();
    const { router, sent } = await startedRouter();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    router.defineRoute('home', () => { throw new Error('old browser'); });
    const root = document.createElement('div');
    root.innerHTML = '<main>static</main>';
    router.startRouter(root);

    router.navigate('about');
    await vi.advanceTimersByTimeAsync(router.PAGE_TITLE_WAIT_MS);

    expect(sent()).toEqual([['/about', '/']]);
    vi.restoreAllMocks();
  });

  it('captures the arrival before the router starts, and marks a reloading placeholder', async () => {
    // main.ts is left out of coverage, so its two analytics calls are pinned in its source
    const { readFileSync } = await import('node:fs');
    const main = readFileSync('src/main.ts', 'utf8');
    const capture = main.indexOf('captureEntryContext();');

    expect(capture).toBeGreaterThan(-1);
    expect(main.indexOf('startRouter(app')).toBeGreaterThan(capture);
    expect(main).toContain('setAttribute(RELOADING_ATTRIBUTE');
  });

  it('watches the footer ad for its status', async () => {
    vi.resetModules();
    const { grantConsent, forgetConsent } = await import('./helpers/consent.ts');
    grantConsent();
    win().gtag = gtag;
    // With the queue present the footer does not poll for the ad script, so no timer outlives this test
    window.adsbygoogle = [];
    const { Footer } = await import('../src/components/footer.ts');
    const footer = Footer({ onNavigate: () => {} });
    document.body.appendChild(footer);

    footer.dispatchEvent(new Event('adslot:init'));
    footer.querySelector('ins.footer-ad')!.setAttribute('data-ad-status', 'unfilled');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(gtag).toHaveBeenCalledWith('event', 'ad_slot_status', { ad_status: 'unfilled' });
    forgetConsent();
    delete window.adsbygoogle;
  });
});
