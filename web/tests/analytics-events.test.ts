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
    vi.doUnmock('../src/utils/third-party.ts');
    delete win().gtag;
    history.replaceState(null, '', '/');
    document.body.innerHTML = '';
  });

  it('counts in-app page changes, not the page load or a re-render', async () => {
    vi.resetModules();
    const sendPageView = vi.fn();
    vi.doMock('../src/utils/third-party.ts', async (original) => ({ ...(await original<object>()), sendPageView }));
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

    expect(sendPageView).toHaveBeenCalledExactlyOnceWith({
      page_location: `${location.origin}/about`,
      page_referrer: `${location.origin}/`,
    });
  });

  it('watches the footer ad for its status', async () => {
    vi.resetModules();
    const { grantConsent, forgetConsent } = await import('./helpers/consent.ts');
    grantConsent();
    win().gtag = gtag;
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
