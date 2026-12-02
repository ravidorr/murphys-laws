import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetConsent, grantConsent } from './helpers/consent.ts';

const root = path.resolve(__dirname, '..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

let idleQueue: Array<() => void> = [];
const flushIdle = () => {
  const queued = idleQueue;
  idleQueue = [];
  queued.forEach((callback) => callback());
};

beforeEach(() => {
  // Fake timers replace requestIdleCallback too, so they go first and the queue mock after.
  vi.useFakeTimers();
  forgetConsent();
  window.localStorage.clear();
  idleQueue = [];
  (window as unknown as { requestIdleCallback: unknown }).requestIdleCallback = (callback: IdleRequestCallback) => {
    idleQueue.push(() => callback({ didTimeout: false, timeRemaining: () => 50 }));
    return idleQueue.length;
  };
  delete (window as { gtag?: unknown }).gtag;
  delete (window as { dataLayer?: unknown }).dataLayer;
  delete (window as { adsbygoogle?: unknown }).adsbygoogle;
  document.head.querySelectorAll('script').forEach((script) => script.remove());
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  window.localStorage.clear();
});

describe('Google Analytics waits for consent', () => {
  it('loads nothing and creates no dataLayer or gtag while the visitor has not chosen', async () => {
    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    initAnalyticsBootstrap();
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);
    flushIdle();

    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
    expect(window.dataLayer).toBeUndefined();
    expect(window.gtag).toBeUndefined();
  });

  it('loads nothing when the visitor rejected analytics', async () => {
    grantConsent({ analytics: false, advertising: true });
    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    initAnalyticsBootstrap();
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);
    flushIdle();

    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
  });

  it('loads after the visitor allows analytics', async () => {
    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    const consent = await import('../src/utils/consent.ts');
    consent.setConsent({ analytics: true, advertising: false });
    initAnalyticsBootstrap();
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);
    flushIdle();

    expect(document.querySelector('script[src*="googletagmanager"]')).not.toBeNull();
    expect(consent.wasLoaded('analytics')).toBe(true);
  });

  it('queues gtag commands as Arguments objects, the form Google processes', async () => {
    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    const consent = await import('../src/utils/consent.ts');
    consent.setConsent({ analytics: true, advertising: false });
    initAnalyticsBootstrap();
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);
    window.gtag!('event', 'search', { q: 1 });

    const last = window.dataLayer![window.dataLayer!.length - 1];
    expect(Object.prototype.toString.call(last)).toBe('[object Arguments]');
    expect(Array.from(last as ArrayLike<unknown>)).toEqual(['event', 'search', { q: 1 }]);
  });

  it('does not send an event raised before consent once the visitor accepts', async () => {
    const { count } = await import('../src/utils/metrics.ts');
    count('search.submitted', 1);
    expect(window.dataLayer).toBeUndefined();

    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    const consent = await import('../src/utils/consent.ts');
    consent.setConsent({ analytics: true, advertising: false });
    initAnalyticsBootstrap();
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);

    const calls = (window.dataLayer ?? []).map((entry) => Array.from(entry as ArrayLike<unknown>)[0]);
    expect(calls).not.toContain('event');
  });

  it('loads after a later allowance when an earlier schedule was declined because the visitor had withdrawn', async () => {
    grantConsent();
    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    const consent = await import('../src/utils/consent.ts');
    initAnalyticsBootstrap();
    window.localStorage.setItem('murphys_consent', JSON.stringify({ v: 1, analytics: false, advertising: false, ts: Date.now() }));
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);
    flushIdle();
    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();

    consent.setConsent({ analytics: true, advertising: false });
    initAnalyticsBootstrap();
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);
    flushIdle();
    expect(document.querySelector('script[src*="googletagmanager"]')).not.toBeNull();
  });

  it('does not load if the visitor withdraws between the schedule and the load', async () => {
    grantConsent();
    const { initAnalyticsBootstrap, ANALYTICS_CEILING_MS } = await import('../src/utils/third-party.ts');
    initAnalyticsBootstrap();
    window.localStorage.setItem('murphys_consent', JSON.stringify({ v: 1, analytics: false, advertising: false, ts: Date.now() }));
    vi.advanceTimersByTime(ANALYTICS_CEILING_MS + 1000);

    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
  });
});

describe('the footer ad waits for consent', () => {
  let setConsent: typeof import('../src/utils/consent.ts').setConsent;
  let Footer: typeof import('../src/components/footer.ts').Footer;

  const mountFooter = () => {
    const main = document.createElement('main');
    main.textContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(10);
    document.body.appendChild(main);
    const footer = Footer({ onNavigate: () => undefined });
    document.body.appendChild(footer);
    return footer;
  };

  beforeEach(async () => {
    vi.resetModules();
    ({ setConsent } = await import('../src/utils/consent.ts'));
    ({ Footer } = await import('../src/components/footer.ts'));
    Object.defineProperty(document, 'readyState', { value: 'complete', configurable: true });
  });

  it('creates no ad and pushes nothing without advertising consent', () => {
    const footer = mountFooter();
    flushIdle();
    footer.dispatchEvent(new Event('adslot:init'));

    expect(footer.querySelector('ins.adsbygoogle')).toBeNull();
    expect(window.adsbygoogle).toBeUndefined();
    expect(footer.querySelector('[data-ad-slot]')?.classList.contains('hidden')).toBe(true);
  });

  it('creates no ad when only analytics is allowed', () => {
    grantConsent({ analytics: true, advertising: false });
    const footer = mountFooter();
    flushIdle();
    expect(footer.querySelector('ins.adsbygoogle')).toBeNull();
  });

  it('shows one ad when advertising is allowed while the footer is on the page', () => {
    const footer = mountFooter();
    flushIdle();
    expect(footer.querySelector('ins.adsbygoogle')).toBeNull();

    setConsent({ analytics: false, advertising: true });
    flushIdle();

    expect(footer.querySelectorAll('ins.adsbygoogle')).toHaveLength(1);
    expect(window.adsbygoogle).toHaveLength(1);
  });

  it('arms only the footer that is still on the page', () => {
    const old = mountFooter();
    old.remove();
    const current = mountFooter();

    setConsent({ analytics: false, advertising: true });
    flushIdle();

    expect(old.querySelector('ins.adsbygoogle')).toBeNull();
    expect(current.querySelectorAll('ins.adsbygoogle')).toHaveLength(1);
  });

  it('does not arm a footer that left the page before the visitor allowed advertising', () => {
    const footer = mountFooter();
    footer.remove();

    setConsent({ analytics: false, advertising: true });
    flushIdle();

    expect(footer.querySelector('ins.adsbygoogle')).toBeNull();
    expect(window.adsbygoogle).toBeUndefined();
  });

  it('keeps waiting through a change that leaves advertising off, then arms when it is allowed', () => {
    const footer = mountFooter();
    setConsent({ analytics: true, advertising: false });
    flushIdle();
    expect(footer.querySelector('ins.adsbygoogle')).toBeNull();

    setConsent({ analytics: true, advertising: true });
    flushIdle();
    expect(footer.querySelectorAll('ins.adsbygoogle')).toHaveLength(1);
  });

  it('does not arm anything when advertising is refused', () => {
    const footer = mountFooter();
    setConsent({ analytics: true, advertising: false });
    flushIdle();
    expect(footer.querySelector('ins.adsbygoogle')).toBeNull();
  });

  it('does nothing on a consent change when no footer is waiting', () => {
    mountFooter();
    setConsent({ analytics: false, advertising: true });
    flushIdle();
    expect(() => setConsent({ analytics: false, advertising: true })).not.toThrow();
    expect(window.adsbygoogle).toHaveLength(1);
  });
});

describe('the shipped page holds nothing back from consent', () => {
  it('has no tracking script, preload or DNS hint in the page template', () => {
    const html = read('index.html');
    for (const host of ['googletagmanager', 'google-analytics', 'googlesyndication', 'pendo.io', 'sentry.io', 'gtag(', 'dataLayer']) {
      expect(html).not.toContain(host);
    }
  });

  it('puts the Privacy choices link in the footer', () => {
    expect(read('src/components/templates/footer.html')).toContain('data-privacy-choices');
  });
});
