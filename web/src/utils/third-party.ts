import { isKindleBrowser } from './legacy-display.ts';
import { hasConsent, markLoaded, onConsentChange, type ConsentCategory } from './consent.ts';

const GTAG_SRC = 'https://www.googletagmanager.com/gtag/js?id=G-XG7G6KRP0E';

let analyticsBootstrapStarted: boolean = false;
let thirdPartyTriggered: boolean = false;
let adsensePromise: Promise<void> | undefined;

// Google drops an event that reaches its queue ahead of the 'config' command, so events raised while the
// analytics script is still on its way are held here and sent after it.
let analyticsConfigured = false;
let pendingEvents: Array<[string, Record<string, string>]> = [];
const MAX_PENDING_EVENTS = 50;

/**
 * Sends a Google Analytics event, or drops it without analytics consent. Consent is checked on every call: a
 * withdrawal in another tab leaves this page, and its gtag, running until the tab is in the background.
 */
export function sendAnalyticsEvent(name: string, params: Record<string, string>): void {
  if (!canLoad('analytics')) return;
  if (analyticsBootstrapStarted && !analyticsConfigured) {
    if (pendingEvents.length < MAX_PENDING_EVENTS) pendingEvents.push([name, params]);
    return;
  }
  window.gtag?.('event', name, params);
}

/** Whether 'config' has run: from then on the property counts no page change that the app does not send. */
export function isAnalyticsConfigured(): boolean {
  return analyticsConfigured;
}

/**
 * Reports an in-app page change. Page views before 'config' are dropped, not queued: Google's own first page view
 * reports the address the visitor is on by then, and sending that one too would count it twice. Pages left before
 * 'config' are not counted.
 */
export function sendPageView(params: Record<string, string>): void {
  if (!analyticsConfigured || !canLoad('analytics')) return;
  window.gtag?.('event', 'page_view', params);
}

// Track loaded scripts without polluting DOM attributes
const loadedScripts = new Set<string>();

export function shouldLoadThirdParty(): boolean {
  if (typeof window === 'undefined') return false;
  // No ads or analytics on Kindle: ad overlays cover the e-ink screen and the scripts throw opaque errors.
  if (isKindleBrowser()) return false;
  if (import.meta.env.MODE === 'test') return true;
  return import.meta.env.PROD && window.location.hostname === 'murphys-laws.com';
}

/**
 * True when a service of this category may load: the page is one where third parties run at all and the
 * visitor has allowed the category. With no choice made, nothing loads.
 */
export function canLoad(category: ConsentCategory): boolean {
  return shouldLoadThirdParty() && hasConsent(category);
}

export function toAbsoluteUrl(src: string): string {
  if (typeof document === 'undefined') {
    return src;
  }
  try {
    return new URL(src, document.baseURI).href;
  } catch {
    return src;
  }
}

interface ScriptProps {
  async?: boolean;
  defer?: boolean;
  crossOrigin?: string;
  [key: string]: string | boolean | undefined;
}

export function loadScript(src: string, props: ScriptProps = {}): Promise<void> {
  if (typeof document === 'undefined') {
    return Promise.resolve();
  }

  const absoluteSrc = toAbsoluteUrl(src);

  // Check if script is already loaded
  if (loadedScripts.has(absoluteSrc)) {
    return Promise.resolve();
  }

  // Check for existing script in DOM by src attribute
  const existing = Array.from(document.scripts).find((node) => node.src === absoluteSrc);

  if (existing) {
    // Script exists, check if it's loaded
    // Note: loadedScripts check is already done above, but we kept this logic in case 
    // the set was cleared but DOM remains (unlikely). 
    // However, for coverage, this is unreachable.
    
    return new Promise((resolve, reject) => {
      existing.addEventListener('load', () => {
        loadedScripts.add(absoluteSrc);
        resolve();
      }, { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load script: ${src}`)), { once: true });
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;

    Object.entries(props).forEach(([key, value]) => {
      if (value === undefined || value === null) {
        return;
      }
      if (key in script) {
        (script as HTMLScriptElement & Record<string, unknown>)[key] = value;
      } else {
        script.setAttribute(key, String(value));
      }
    });

    script.addEventListener('load', () => {
      loadedScripts.add(absoluteSrc);
      resolve();
    }, { once: true });

    script.addEventListener('error', () => {
      reject(new Error(`Failed to load script: ${src}`));
    }, { once: true });

    document.head.appendChild(script);
  });
}

// Two schedules race to call this (idle after load, and the hard ceiling), so the first one wins.
function triggerThirdPartyLoads(): void {
  if (thirdPartyTriggered) {
    return;
  }

  // Re-checked here because a visitor can withdraw between the schedule and this call.
  if (!canLoad('analytics')) {
    // Let a later allowance on this page schedule the load again.
    analyticsBootstrapStarted = false;
    pendingEvents = [];
    return;
  }

  thirdPartyTriggered = true;
  markLoaded('analytics');

  // The dataLayer and gtag stub exist only from here on. sendAnalyticsEvent drops events raised without
  // consent, so those are never sent later.
  window.dataLayer = window.dataLayer || [];

  if (!window.gtag) {
    // Google's command processor reads gtag commands from `arguments` objects, not arrays: with a rest-parameter
    // array it would download and then ignore every command (see the installation snippet in Google's docs).
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer?.push(arguments);
    };
  }

  // Load Google Analytics script once the page has loaded and the browser is idle (or after the ceiling)
  // Catch errors silently - users with ad blockers will block this
  void loadScript(GTAG_SRC)
    .then(() => {
      // Withdrawn while the script was downloading: 'config' would send a page view and set cookies again.
      if (!canLoad('analytics')) {
        // Let a later allowance on this page start over, or 'config' would never run.
        analyticsBootstrapStarted = false;
        thirdPartyTriggered = false;
        pendingEvents = [];
        return;
      }
      if (window.gtag) {
        window.gtag('js', new Date());
        window.gtag('config', 'G-XG7G6KRP0E', { transport_type: 'beacon' });
        analyticsConfigured = true;
        // Through the same consent check: the choice can be gone without a change having been announced.
        for (const [name, params] of pendingEvents.splice(0)) sendAnalyticsEvent(name, params);
      }
    })
    .catch(() => {
      // Silently ignore - script blocked by ad blocker, privacy extension, or network issue
      // This is expected behavior and not an error in our application
    });
}

/**
 * Longest wait, after the window load event, before a third-party script is loaded. The browser
 * normally picks an earlier idle moment; this only bounds the wait on a continuously busy page.
 */
export const THIRD_PARTY_IDLE_TIMEOUT_MS = 3000;

/**
 * Runs `callback` once the main thread is idle, at the latest after `timeoutMs`. Browsers without
 * requestIdleCallback (Safari) get a plain timer of the same length. Both can still fire while the main
 * thread is busy: this defers the start, it does not guarantee the work never overlaps input.
 */
export function scheduleWhenIdle(callback: () => void, timeoutMs: number = THIRD_PARTY_IDLE_TIMEOUT_MS): void {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(callback, { timeout: timeoutMs });
  } else {
    window.setTimeout(callback, timeoutMs);
  }
}

/**
 * Longest wait, from the start of the page, before analytics loads even if the window load event is
 * late (slow mobile, async ad and Pendo scripts hold it up). Keeps a visitor who taps around and leaves
 * before load counted, as the old 5 s idle fallback did.
 */
export const ANALYTICS_CEILING_MS = 5000;

/**
 * Loads analytics on whichever comes first: the window load event followed by an idle moment, or the
 * ceiling timer. It is not tied to a user interaction, so the script no longer starts on a first
 * keystroke or tap. The loser of the race finds the guard set and does nothing.
 */
export function initAnalyticsBootstrap(): void {
  if (analyticsBootstrapStarted || !canLoad('analytics')) {
    return;
  }

  analyticsBootstrapStarted = true;
  // Held events must not outlive a withdrawal, or a later allowance would send what was raised before it.
  onConsentChange((choice) => {
    if (!choice.analytics) pendingEvents = [];
  });

  window.setTimeout(triggerThirdPartyLoads, ANALYTICS_CEILING_MS);
  const loadWhenIdle = () => scheduleWhenIdle(triggerThirdPartyLoads);

  if (document.readyState === 'complete') {
    loadWhenIdle();
  } else {
    window.addEventListener('load', loadWhenIdle, { once: true });
  }
}

export function ensureAdsense(): Promise<void> {
  if (!canLoad('advertising')) {
    return Promise.resolve();
  }

  // If AdSense is already loaded, return immediately
  if (window.adsbygoogle) {
    return Promise.resolve();
  }

  // The script is added by ads.ts once the visitor allows advertising, so wait for it to load
  // This provides a promise-based API for footer.js to know when it's safe to create ads
  if (!adsensePromise) {
    adsensePromise = new Promise((resolve) => {
      // Poll for adsbygoogle to appear (script loads asynchronously)
      const checkInterval = setInterval(() => {
        if (window.adsbygoogle) {
          clearInterval(checkInterval);
          resolve();
        }
      }, 50);

      // Timeout after 5 seconds - resolve anyway to not block ad creation
      // adsbygoogle.push() will handle the case if script isn't loaded yet
      setTimeout(() => {
        clearInterval(checkInterval);
        resolve();
      }, 5000);
    });
  }

  return adsensePromise;
}
