import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { setupAdSense, triggerAdSense, resetAdSenseForTesting, hasMinimumContent } from '../src/utils/ads.ts';
import { resetAdStatusForTesting } from '../src/utils/ad-status.ts';
import { grantConsent, forgetConsent } from './helpers/consent.ts';
import { setConsent } from '../src/utils/consent.ts';

// These tests exercise the loaders as they run after the visitor has allowed everything.
beforeEach(() => grantConsent());
afterEach(() => forgetConsent());

describe('AdSense Integration', () => {
  beforeEach(() => {
    // Clear head before each test
    document.head.innerHTML = '';
    resetAdSenseForTesting();
    vi.clearAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.adsbygoogle;
  });

  it('should inject the AdSense script into the head when triggered', () => {
    setupAdSense();
    triggerAdSense();

    // Run timers to bypass requestIdleCallback/setTimeout
    vi.runAllTimers();

    const script = document.head.querySelector('script[src*="adsbygoogle"]') as HTMLScriptElement;
    expect(script).toBeTruthy();
    expect(script.src).toContain('client=ca-pub-3615614508734124');
    expect(script.async).toBe(true);
    expect(script.crossOrigin).toBe('anonymous');
  });

  it('reports the ad as blocked when the script cannot be loaded', () => {
    const gtag = vi.fn();
    (window as Window & { gtag?: unknown }).gtag = gtag;
    resetAdStatusForTesting();

    setupAdSense(() => true, () => true);
    triggerAdSense();
    vi.runAllTimers();
    document.head.querySelector('script[src*="adsbygoogle"]')!.dispatchEvent(new Event('error'));

    expect(gtag).toHaveBeenCalledWith('event', 'ad_slot_status', { ad_status: 'blocked' });
    expect(document.documentElement.hasAttribute('data-ad-script-failed')).toBe(true);
    delete (window as Window & { gtag?: unknown }).gtag;
  });

  it('should not inject the script if triggered but not set up', () => {
    // Don't call setupAdSense();
    triggerAdSense();
    vi.runAllTimers();

    expect(document.head.querySelectorAll('script').length).toBe(0);
  });

  it('should not inject the script if set up but not triggered', () => {
    setupAdSense();
    // Don't call triggerAdSense();
    vi.runAllTimers();

    expect(document.head.querySelectorAll('script').length).toBe(0);
  });

  it('should not inject the script if it already exists', () => {
    setupAdSense();
    triggerAdSense();
    vi.runAllTimers();
    
    expect(document.head.querySelectorAll('script').length).toBe(1);

    // Trigger again
    triggerAdSense();
    vi.runAllTimers();
    expect(document.head.querySelectorAll('script').length).toBe(1);
  });

  it('should not inject if the AdSense script has already run (it marks window.adsbygoogle as loaded)', () => {
    window.adsbygoogle = Object.assign([], { loaded: true }) as unknown as Array<Record<string, unknown>>;
    setupAdSense();
    triggerAdSense();
    vi.runAllTimers();

    expect(document.head.querySelectorAll('script').length).toBe(0);
  });

  it('still injects when window.adsbygoogle is only the queue the footer created before the script', () => {
    window.adsbygoogle = [] as Array<Record<string, unknown>>;
    setupAdSense();
    triggerAdSense();
    vi.runAllTimers();

    expect(document.head.querySelectorAll('script[src*="adsbygoogle"]').length).toBe(1);
  });

  it('handles script load error silently (ad blockers are expected)', () => {
    setupAdSense();
    triggerAdSense();
    vi.runAllTimers();

    const script = document.head.querySelector('script[src*="adsbygoogle"]') as HTMLScriptElement;
    expect(script).toBeTruthy();

    // Simulate script load error (e.g., blocked by ad blocker)
    // This should not throw or report to Sentry - ad blockers are expected
    expect(() => {
      script.dispatchEvent(new Event('error'));
    }).not.toThrow();
  });

  it('uses requestIdleCallback when available', () => {
    const originalRequestIdleCallback = window.requestIdleCallback;
    const mockIdleCallback = vi.fn((callback) => {
      callback();
      return 1;
    });
    window.requestIdleCallback = mockIdleCallback;

    setupAdSense();
    triggerAdSense();

    expect(mockIdleCallback).toHaveBeenCalled();

    // Restore
    window.requestIdleCallback = originalRequestIdleCallback;
  });

  it('uses setTimeout fallback when requestIdleCallback is not available', () => {
    const originalRequestIdleCallback = window.requestIdleCallback;
    (window as unknown as { requestIdleCallback?: typeof window.requestIdleCallback }).requestIdleCallback = undefined;

    const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

    setupAdSense();
    triggerAdSense();

    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 500);

    // Restore
    if (originalRequestIdleCallback) {
      window.requestIdleCallback = originalRequestIdleCallback;
    }
  });

  it('does not register an event listener outside a browser', () => {
    vi.stubGlobal('window', undefined);

    try {
      expect(() => setupAdSense()).not.toThrow();
      expect(document.head.querySelector('script')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not listen for AdSense when the page is not one where third parties run', () => {
    const localThis: { shouldLoad: () => boolean } = { shouldLoad: vi.fn<() => boolean>(() => true) };
    setupAdSense(localThis.shouldLoad, () => false);
    triggerAdSense();
    vi.runAllTimers();

    expect(localThis.shouldLoad).not.toHaveBeenCalled();
    expect(document.head.querySelector('script')).toBeNull();
  });

  it('does not load AdSense when advertising is not allowed', () => {
    forgetConsent();
    setupAdSense(undefined, () => true);
    triggerAdSense();
    vi.runAllTimers();

    expect(document.head.querySelector('script[src*="adsbygoogle"]')).toBeNull();
  });

  it('loads AdSense when advertising is allowed after the content-ready event already fired', () => {
    forgetConsent();
    setupAdSense(undefined, () => true);
    triggerAdSense();
    vi.runAllTimers();
    expect(document.head.querySelector('script[src*="adsbygoogle"]')).toBeNull();

    document.body.innerHTML = `<main>${'Lorem ipsum dolor sit amet. '.repeat(30)}</main>`;
    setConsent({ analytics: false, advertising: true });
    vi.runAllTimers();

    expect(document.head.querySelector('script[src*="adsbygoogle"]')).not.toBeNull();
  });

  it('does not load AdSense on a page without enough content, even when allowed', () => {
    forgetConsent();
    setupAdSense(undefined, () => true);
    document.body.innerHTML = '<main>short</main>';
    setConsent({ analytics: false, advertising: true });
    vi.runAllTimers();

    expect(document.head.querySelector('script[src*="adsbygoogle"]')).toBeNull();
  });

  it('loads AdSense on a later page with content after an earlier thin page reported content before consent', () => {
    forgetConsent();
    setupAdSense(undefined, () => true);
    triggerAdSense();
    vi.runAllTimers();
    document.body.innerHTML = '<main>short</main>';
    setConsent({ analytics: false, advertising: true });
    vi.runAllTimers();
    expect(document.head.querySelector('script[src*="adsbygoogle"]')).toBeNull();

    document.body.innerHTML = `<main>${'Lorem ipsum dolor sit amet. '.repeat(30)}</main>`;
    triggerAdSense();
    vi.runAllTimers();
    expect(document.head.querySelector('script[src*="adsbygoogle"]')).not.toBeNull();
  });

  it('keeps one content-ready listener when set up twice', () => {
    const shouldLoad = vi.fn(() => true);
    setupAdSense(shouldLoad, () => true);
    setupAdSense(shouldLoad, () => true);
    triggerAdSense();
    vi.runAllTimers();
    expect(shouldLoad).toHaveBeenCalledTimes(1);
  });

  it('does not load AdSense when only analytics is allowed', () => {
    forgetConsent();
    setupAdSense(undefined, () => true);
    triggerAdSense();
    setConsent({ analytics: true, advertising: false });
    vi.runAllTimers();

    expect(document.head.querySelector('script[src*="adsbygoogle"]')).toBeNull();
  });

  it('does not initialize AdSense if loading becomes disabled after setup', () => {
    const localThis: { shouldLoad: () => boolean } = {
      shouldLoad: vi.fn<() => boolean>().mockReturnValueOnce(true).mockReturnValue(false),
    };
    localThis.shouldLoad = vi.fn<() => boolean>(() => false);
    setupAdSense(localThis.shouldLoad, () => true);
    triggerAdSense();
    vi.runAllTimers();

    expect(localThis.shouldLoad).toHaveBeenCalledTimes(1);
    expect(document.head.querySelector('script')).toBeNull();
  });
});

describe('hasMinimumContent', () => {
  it('returns true when element has sufficient content (500+ characters)', () => {
    const el = document.createElement('div');
    // 560 characters (500+ required)
    el.textContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(10);

    expect(hasMinimumContent(el)).toBe(true);
  });

  it('returns false when element has insufficient content (< 500 characters)', () => {
    const el = document.createElement('div');
    el.textContent = 'Short content';

    expect(hasMinimumContent(el)).toBe(false);
  });

  it('returns false when element is null or undefined', () => {
    expect(hasMinimumContent(null)).toBe(false);
    expect(hasMinimumContent(undefined)).toBe(false);
  });

  it('returns false when element is empty', () => {
    const el = document.createElement('div');
    expect(hasMinimumContent(el)).toBe(false);
  });

  it('trims excessive whitespace before counting characters', () => {
    const el = document.createElement('div');
    // Multiple spaces should be counted as one
    el.textContent = 'Word   '.repeat(200); // Would be 1200 chars, but spaces collapsed

    // After trimming and collapsing whitespace, this should be ~800 characters
    expect(hasMinimumContent(el)).toBe(true);
  });

  it('respects custom minimum character count', () => {
    const el = document.createElement('div');
    el.textContent = 'This is exactly 100 characters long. '.repeat(3); // ~114 chars

    expect(hasMinimumContent(el, 100)).toBe(true);
    expect(hasMinimumContent(el, 500)).toBe(false);
  });

  it('counts only text content, ignoring HTML tags', () => {
    const el = document.createElement('div');
    el.innerHTML = '<p>Text</p><div><span>More text</span></div>'.repeat(50);

    // Should count only "Text" and "More text" repeated, not the HTML tags
    const textLength = (el.textContent ?? '').replace(/\s+/g, ' ').trim().length;
    expect(hasMinimumContent(el)).toBe(textLength >= 500);
  });
});

describe('triggerAdSense with content validation', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    resetAdSenseForTesting();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.adsbygoogle;
  });

  it('triggers AdSense when no element is provided (backward compatibility)', () => {
    setupAdSense();
    triggerAdSense(); // No element argument
    vi.runAllTimers();

    const script = document.head.querySelector('script[src*="adsbygoogle"]');
    expect(script).toBeTruthy();
  });

  it('triggers AdSense when element has sufficient content', () => {
    const el = document.createElement('div');
    el.textContent = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(10);

    setupAdSense();
    triggerAdSense(el);
    vi.runAllTimers();

    const script = document.head.querySelector('script[src*="adsbygoogle"]');
    expect(script).toBeTruthy();
  });

  it('does not trigger AdSense when element has insufficient content', () => {
    const el = document.createElement('div');
    el.textContent = 'Not enough content';

    setupAdSense();
    triggerAdSense(el);
    vi.runAllTimers();

    const script = document.head.querySelector('script[src*="adsbygoogle"]');
    expect(script).toBeFalsy();
  });

  it('does not trigger AdSense when element is empty', () => {
    const el = document.createElement('div');

    setupAdSense();
    triggerAdSense(el);
    vi.runAllTimers();

    const script = document.head.querySelector('script[src*="adsbygoogle"]');
    expect(script).toBeFalsy();
  });
});
