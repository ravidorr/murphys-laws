import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { grantConsent, forgetConsent } from './helpers/consent.ts';

// These tests exercise the loaders as they run after the visitor has allowed everything.
beforeEach(() => grantConsent());
afterEach(() => forgetConsent());

type IdleWindow = { requestIdleCallback?: typeof window.requestIdleCallback };

let idleQueue: Array<() => void> = [];

/** Runs everything queued with requestIdleCallback, as the browser would once idle. */
function flushIdle(): void {
  const queued = idleQueue;
  idleQueue = [];
  queued.forEach((callback) => callback());
}

describe('third-party utils coverage', () => {
  let originalDocument;
  let originalWindow;

  beforeEach(() => {
    idleQueue = [];
    (window as unknown as IdleWindow).requestIdleCallback = ((callback: IdleRequestCallback) => {
      idleQueue.push(() => callback({ didTimeout: false, timeRemaining: () => 50 }));
      return idleQueue.length;
    }) as typeof window.requestIdleCallback;
    // JSDOM persistence workaround
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    
    vi.resetModules();
  });

  afterEach(() => {
    (window as unknown as IdleWindow).requestIdleCallback = undefined;
    document.head.innerHTML = '';
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('handles loadScript when document is undefined (SSR)', async () => {
    const g = globalThis as unknown as { document?: Document; window?: Window };
    const originalDoc = g.document;
    const originalWin = g.window;
    g.document = undefined;
    g.window = undefined;

    try {
      const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
      expect(() => initAnalyticsBootstrap()).not.toThrow();
    } finally {
      g.document = originalDoc;
      g.window = originalWin;
    }
  });

  it('handles loadScript when script already exists in DOM but not loaded', async () => {
    // Setup DOM with existing script
    const script = document.createElement('script');
    script.src = 'https://www.googletagmanager.com/gtag/js?id=G-XG7G6KRP0E';
    document.head.appendChild(script);

    const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
    
    // Trigger load
    initAnalyticsBootstrap();
    flushIdle();
    
    // Verify script didn't duplicate
    const scripts = document.querySelectorAll('script[src*="googletagmanager"]');
    expect(scripts.length).toBe(1);
  });

  it('toAbsoluteUrl returns src if URL construction fails', async () => {
    const { initAnalyticsBootstrap, toAbsoluteUrl } = await import('../src/utils/third-party.ts');
    const originalURL = globalThis.URL;
    globalThis.URL = (function (this: unknown) {
      throw new Error('URL constructor failed');
    }) as unknown as typeof URL;

    try {
      expect(toAbsoluteUrl('https://example.com/script.js')).toBe('https://example.com/script.js');
    } finally {
      globalThis.URL = originalURL;
    }
  });

  it('loadScript accepts props and sets attributes', async () => {
    const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
    initAnalyticsBootstrap();
    flushIdle();
    
    const script = document.querySelector('script[src*="googletagmanager"]') as HTMLScriptElement | null;
    expect(script).not.toBeNull();
    expect(script!.async).toBe(true);
  });

  it('initAnalyticsBootstrap returns early if already started', async () => {
    const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
    
    const spy = vi.spyOn(window, 'addEventListener');
    
    // First call
    initAnalyticsBootstrap();
    const count = spy.mock.calls.length;
    
    // Second call
    initAnalyticsBootstrap();
    
    // Should not have added more listeners
    expect(spy.mock.calls.length).toBe(count);
  });

  it('starting analytics twice schedules a single script load', async () => {
    const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');

    initAnalyticsBootstrap();
    initAnalyticsBootstrap();
    expect(idleQueue).toHaveLength(1);
    flushIdle();

    expect(document.querySelectorAll('script[src*="googletagmanager"]')).toHaveLength(1);
  });

  it('uses requestIdleCallback when available', async () => {
    // Mock requestIdleCallback
    const idleMock = vi.fn((cb) => cb());
    globalThis.window.requestIdleCallback = idleMock;

    try {
      // Re-import to bind to new global
      vi.resetModules();
      const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
      
      initAnalyticsBootstrap();
      
      expect(idleMock).toHaveBeenCalled();
      const script = document.querySelector('script[src*="googletagmanager"]');
      expect(script).toBeTruthy();
    } finally {
      (globalThis.window as unknown as { requestIdleCallback?: typeof window.requestIdleCallback }).requestIdleCallback = undefined;
    }
  });

  it('ensureAdsense handles existing adsbygoogle', async () => {
    globalThis.window.adsbygoogle = [];
    const { ensureAdsense } = await import('../src/utils/third-party.ts');
    
    const promise = ensureAdsense();
    await expect(promise).resolves.toBeUndefined();

    (globalThis.window as unknown as { adsbygoogle?: unknown }).adsbygoogle = undefined;
  });

  it('ensureAdsense resolves after timeout if script does not load', async () => {
    vi.useFakeTimers();
    const { ensureAdsense } = await import('../src/utils/third-party.ts');
    
    const promise = ensureAdsense();
    
    // Fast forward past timeout
    vi.advanceTimersByTime(5100);
    
    await expect(promise).resolves.toBeUndefined();
    vi.useRealTimers();
  });

  it('ensureAdsense resolves when adsbygoogle becomes available', async () => {
    vi.useFakeTimers();
    const { ensureAdsense } = await import('../src/utils/third-party.ts');
    
    const promise = ensureAdsense();
    
    // Simulate script load
    globalThis.window.adsbygoogle = [];
    
    // Advance timer slightly to trigger interval
    vi.advanceTimersByTime(100);
    
    await expect(promise).resolves.toBeUndefined();
    vi.useRealTimers();
    (globalThis.window as unknown as { adsbygoogle?: unknown }).adsbygoogle = undefined;
  });

  // Direct tests for exported utilities
  it('toAbsoluteUrl handles invalid URLs gracefully', async () => {
    const { toAbsoluteUrl } = await import('../src/utils/third-party.ts');
    
    const originalURL = globalThis.URL;
    globalThis.URL = (function() {
      throw new Error('Invalid URL');
    }) as unknown as typeof URL;
    
    try {
      expect(toAbsoluteUrl('invalid')).toBe('invalid');
    } finally {
      globalThis.URL = originalURL;
    }
  });

  it('toAbsoluteUrl returns src when document is undefined', async () => {
    const g = globalThis as unknown as { document?: Document };
    const originalDoc = g.document;
    g.document = undefined;

    try {
      const { toAbsoluteUrl } = await import('../src/utils/third-party.ts');
      expect(toAbsoluteUrl('/script.js')).toBe('/script.js');
    } finally {
      g.document = originalDoc;
    }
  });

  it('loadScript returns resolved promise when document is undefined', async () => {
    const g = globalThis as unknown as { document?: Document };
    const originalDoc = g.document;
    g.document = undefined;

    try {
      const { loadScript } = await import('../src/utils/third-party.ts');
      await expect(loadScript('src')).resolves.toBeUndefined();
    } finally {
      g.document = originalDoc;
    }
  });

  it('loadScript handles null/undefined props', async () => {
    const { loadScript } = await import('../src/utils/third-party.ts');
    
    // Should skip null/undefined props
    const promise = loadScript('https://example.com/script.js', {
      'data-test': 'value',
      'data-null': undefined,
      'data-undefined': undefined
    });

    // Simulate load
    const script = document.head.querySelector('script[src="https://example.com/script.js"]');
    expect(script).toBeTruthy();
    expect(script!.getAttribute('data-test')).toBe('value');
    expect(script!.hasAttribute('data-null')).toBe(false);
    expect(script!.hasAttribute('data-undefined')).toBe(false);

    script!.dispatchEvent(new Event('load'));
    await expect(promise).resolves.toBeUndefined();
  });

  it('loadScript returns early if script is already loaded', async () => {
    const { loadScript } = await import('../src/utils/third-party.ts');
    const src = 'https://example.com/cached.js';
    
    // First load
    const p1 = loadScript(src);
    document.head.querySelector(`script[src="${src}"]`)!.dispatchEvent(new Event('load'));
    await p1;
    
    // Second load - should be immediate
    const p2 = loadScript(src);
    await expect(p2).resolves.toBeUndefined();
    
    // Should have only one script tag
    expect(document.head.querySelectorAll(`script[src="${src}"]`).length).toBe(1);
  });

  it('loadScript handles existing DOM script not yet loaded', async () => {
    const { loadScript } = await import('../src/utils/third-party.ts');
    const src = 'https://example.com/existing.js';
    
    // Manually add script to DOM
    const script = document.createElement('script');
    script.src = src;
    document.head.appendChild(script);
    
    // Call loadScript
    const promise = loadScript(src);
    
    // Should attach listener to EXISTING script, not create new one
    expect(document.head.querySelectorAll(`script[src="${src}"]`).length).toBe(1);
    
    // Simulate load on existing script
    script.dispatchEvent(new Event('load'));
    await expect(promise).resolves.toBeUndefined();
  });

  it('loadScript handles error event', async () => {
    const { loadScript } = await import('../src/utils/third-party.ts');
    const src = 'https://example.com/error.js';
    
    const promise = loadScript(src);
    const script = document.head.querySelector(`script[src="${src}"]`);
    expect(script).toBeTruthy();
    script!.dispatchEvent(new Event('error'));
    
    await expect(promise).rejects.toThrow('Failed to load script');
  });
  
  it('loadScript handles error on existing DOM script', async () => {
    const { loadScript } = await import('../src/utils/third-party.ts');
    const src = 'https://example.com/existing-error.js';
    
    const script = document.createElement('script');
    script.src = src;
    document.head.appendChild(script);
    
    const promise = loadScript(src);
    script.dispatchEvent(new Event('error'));
    
    await expect(promise).rejects.toThrow('Failed to load script');
  });

  it('triggerThirdPartyLoads silently catches gtag script load errors', async () => {
    vi.resetModules();
    const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
    
    initAnalyticsBootstrap();
    
    // Trigger third-party loads
    flushIdle();
    
    // Find the gtag script and simulate error (ad blocker scenario)
    const script = document.querySelector('script[src*="googletagmanager"]');
    expect(script).toBeTruthy();
    
    // Simulate script error - should not throw unhandled rejection
    script!.dispatchEvent(new Event('error'));
    
    // Give promise time to settle
    await new Promise(r => setTimeout(r, 10));
    
    // Test passes if no unhandled rejection occurred
    expect(true).toBe(true);
  });

  it('calls window.gtag when script loads successfully (L106 L109)', async () => {
    vi.resetModules();
    document.head.innerHTML = '';
    const win = window as unknown as { gtag?: (...args: unknown[]) => void };
    win.gtag = undefined;

    const { initAnalyticsBootstrap } = await import('../src/utils/third-party.ts');
    initAnalyticsBootstrap();
    flushIdle();

    const script = document.querySelector('script[src*="googletagmanager"]') as HTMLScriptElement | null;
    expect(script).toBeTruthy();
    win.gtag = vi.fn();
    script!.dispatchEvent(new Event('load'));

    await new Promise(r => setTimeout(r, 20));
    expect(win.gtag).toHaveBeenCalledWith('js', expect.any(Date));
    expect(win.gtag).toHaveBeenCalledWith('config', 'G-XG7G6KRP0E', { transport_type: 'beacon' });
  });
});
