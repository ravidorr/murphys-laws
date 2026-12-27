/**
 * Dynamically loads the Google AdSense script.
 * This is used to defer loading until after the main content has rendered,
 * preventing "Google-served ads on screens without publisher-content" violations.
 */

import { canLoad, shouldLoadThirdParty } from './third-party.ts';
import { markLoaded, onConsentChange } from './consent.ts';
import { reportAdStatus } from './ad-status.ts';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

/** Set on the root element once the ad script fails to load, so styles can give up the room kept for the ad. */
const SCRIPT_FAILED_ATTRIBUTE = 'data-ad-script-failed';

let isAdSenseInitialized: boolean = false;
let contentReadyListener: (() => void) | null = null;

function isAdSenseScriptLoaded(): boolean {
  return (window.adsbygoogle as { loaded?: boolean } | undefined)?.loaded === true;
}

function initAdSense(shouldLoad: () => boolean): void {
  if (!shouldLoad()) return;
  // Prevent double loading. `window.adsbygoogle` alone does not mean the script is here: the footer creates
  // that queue array before the script arrives (the script sets `loaded` on it once it runs).
  if (isAdSenseInitialized || isAdSenseScriptLoaded() || document.querySelector('script[src*="adsbygoogle"]')) {
    return;
  }

  isAdSenseInitialized = true;
  markLoaded('advertising');

  const script = document.createElement('script');
  script.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3615614508734124';
  script.async = true;
  script.crossOrigin = 'anonymous';

  // Note: We intentionally don't report AdSense load failures to Sentry.
  // Ad blockers commonly block this script, which is expected user behavior
  // and not an application error. It is counted in analytics, to know how often ads are blocked.
  script.addEventListener('error', () => {
    document.documentElement.setAttribute(SCRIPT_FAILED_ATTRIBUTE, '');
    reportAdStatus('blocked');
  }, { once: true });

  document.head.appendChild(script);
}

/**
 * Sets up the listeners that load AdSense. It loads when a view reports its content ready, or when the
 * visitor allows advertising after that event has already fired (a late consent would otherwise wait for the next
 * content-ready event, which may be pages away). Nothing loads without advertising consent:
 * `shouldLoad` is checked at the moment of loading, `hostAllowed` decides whether to listen at all.
 */
export function setupAdSense(
  shouldLoad: () => boolean = () => canLoad('advertising'),
  hostAllowed: () => boolean = shouldLoadThirdParty,
): void {
  if (!hostAllowed()) return;
  const loadWhenIdle = () => {
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => initAdSense(shouldLoad));
    } else {
      setTimeout(() => initAdSense(shouldLoad), 500);
    }
  };
  // Not a one-shot listener: a thin page (404) can report content-ready before the visitor has allowed
  // advertising, and a later page with real content must still be able to load the script.
  // One listener at a time: a second setup replaces the first instead of adding to it.
  if (contentReadyListener) document.removeEventListener('murphys-laws-content-ready', contentReadyListener);
  contentReadyListener = loadWhenIdle;
  document.addEventListener('murphys-laws-content-ready', loadWhenIdle);
  // A late allowance loads the script only on a page that has enough content, the check a view makes before
  // it reports content-ready (that event may already have fired, before this listener existed). On a thin
  // page (404, empty state) no ad script may load.
  onConsentChange((choice) => {
    if (choice.advertising && hasMinimumContent(document.querySelector<HTMLElement>('main'))) loadWhenIdle();
  });
}

/**
 * Checks if the element has sufficient text content for AdSense compliance.
 * Google requires substantial content on pages showing ads.
 * @param {HTMLElement} element - The element to check for content
 * @param {number} minChars - Minimum character count (default: 500)
 * @returns {boolean} True if content meets minimum requirements
 */
export function hasMinimumContent(element: HTMLElement | null | undefined, minChars: number = 500): boolean {
  if (element == null) return false;
  const textContent = element.textContent || '';
  // Remove excessive whitespace and count meaningful characters
  const contentLength = textContent.replace(/\s+/g, ' ').trim().length;
  return contentLength >= minChars;
}

/**
 * Triggers the ad loading process.
 * Should be called by views when they have rendered meaningful content.
 * @param {HTMLElement} [contentElement] - Optional element to validate for minimum content
 */
export function triggerAdSense(contentElement?: HTMLElement): void {
  // If a content element is provided, validate it has sufficient content
  if (contentElement && !hasMinimumContent(contentElement)) {
    return; // Don't trigger ads if content is insufficient
  }
  document.dispatchEvent(new CustomEvent('murphys-laws-content-ready'));
}

/**
 * Resets the AdSense initialization state.
 * ONLY FOR TESTING PURPOSES.
 */
export function resetAdSenseForTesting(): void {
  isAdSenseInitialized = false;
  document.documentElement.removeAttribute(SCRIPT_FAILED_ATTRIBUTE);
  if (contentReadyListener) document.removeEventListener('murphys-laws-content-ready', contentReadyListener);
  contentReadyListener = null;
}
