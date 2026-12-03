/**
 * PWA Install Prompt Component
 *
 * Provides a custom installation prompt for the PWA with:
 * - Deferred prompt handling for supported browsers
 * - iOS/Safari fallback instructions
 * - Smart timing based on user engagement
 * - Analytics tracking for install outcomes
 */
import { releaseNotice, requestNotice, resetNotices } from '../utils/notices.ts';
import { hydrateIcons } from '../utils/icons.ts';
import { trackPendoEvent } from '../utils/pendo.ts';

/** The beforeinstallprompt event fired by the browser when a PWA can be installed */
interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

/** Navigator with iOS Safari standalone property */
interface NavigatorStandalone extends Navigator {
  standalone?: boolean;
}

/** Which install UI the visitor responded to */
type InstallPromptType = 'install_prompt' | 'ios_instructions';

// Store the deferred prompt event
let deferredPrompt: BeforeInstallPromptEvent | null = null;

// Whether the browser's install dialog was opened from our prompt this session (for install_source)
let installTriggeredFromPrompt = false;

// Track if user has dismissed the prompt (to avoid showing again this session)
let promptDismissedThisSession = false;

// Show at most once per session
let promptShownThisSession = false;

const PWA_NEVER_SHOW_KEY = 'pwa_install_never_show';

/** Safe localStorage get (SecurityError in Safari insecure contexts, private mode, etc.) */
function safeLocalStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Safe localStorage set (SecurityError in Safari insecure contexts, private mode, etc.) */
function safeLocalStorageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Unavailable or insecure context
  }
}

// Track if app is already installed
let isInstalled = false;

// Focus-trap state for the install-prompt dialog.
// Populated when the prompt opens, torn down when it closes so a second
// open doesn't leak a previous dialog's focus target or keydown listener.
let previouslyFocusedElement: HTMLElement | null = null;
let focusTrapKeydownHandler: ((e: KeyboardEvent) => void) | null = null;

const FOCUSABLE_SELECTORS =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Engagement metrics for smart prompting
const engagement = {
  pageViews: 0,
  lawsViewed: 0,
  calculatorUsed: false,
  timeOnSite: 0,
  startTime: Date.now()
};

/**
 * Reset module state (for testing purposes only)
 * @internal
 */
export function _resetForTesting() {
  resetNotices();
  deferredPrompt = null;
  installTriggeredFromPrompt = false;
  promptDismissedThisSession = false;
  promptShownThisSession = false;
  isInstalled = false;
  engagement.pageViews = 0;
  engagement.lawsViewed = 0;
  engagement.calculatorUsed = false;
  engagement.timeOnSite = 0;
  engagement.startTime = Date.now();
  deactivateFocusTrap();
}

/**
 * Activate an ARIA-modal focus trap on the install prompt.
 *
 * - Moves keyboard focus to the primary CTA on the next paint.
 * - Saves the previously-focused element so we can restore on close.
 * - Listens (document-wide) for Escape (dismiss) and Tab wrap.
 *
 * The trap is intentionally scoped to the document: if something
 * programmatically moves focus outside the prompt while it is open,
 * the next Tab press yanks focus back to the primary CTA.
 */
function activateFocusTrap(prompt: HTMLElement, primarySelector: string) {
  previouslyFocusedElement =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  requestAnimationFrame(() => {
    const primary = prompt.querySelector<HTMLElement>(primarySelector);
    if (primary) primary.focus();
  });

  focusTrapKeydownHandler = (e: KeyboardEvent) => {
    if (!document.body.contains(prompt)) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      const dismissBtn = prompt.querySelector<HTMLElement>('[data-action="dismiss"]');
      if (dismissBtn) dismissBtn.click();
      return;
    }

    if (e.key !== 'Tab') return;

    const focusable = Array.from(
      prompt.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS),
    );
    if (focusable.length === 0) return;

    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = document.activeElement;

    if (!prompt.contains(active)) {
      e.preventDefault();
      first.focus();
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  document.addEventListener('keydown', focusTrapKeydownHandler);
}

/**
 * Tear down the focus trap and return focus to the element that had it
 * before the prompt opened. Safe to call when the trap is inactive.
 */
function deactivateFocusTrap() {
  if (focusTrapKeydownHandler) {
    document.removeEventListener('keydown', focusTrapKeydownHandler);
    focusTrapKeydownHandler = null;
  }
  if (previouslyFocusedElement && document.contains(previouslyFocusedElement)) {
    previouslyFocusedElement.focus();
  }
  previouslyFocusedElement = null;
}

export function _setPromptShownThisSessionForTesting(value: boolean) {
  promptShownThisSession = value;
}

/**
 * Set the deferred prompt event (for testing purposes only)
 * @internal
 * @param {BeforeInstallPromptEvent|null} event
 */
export function _setDeferredPromptForTesting(event: BeforeInstallPromptEvent | null) {
  deferredPrompt = event;
}

/**
 * Get current engagement metrics (for testing purposes only)
 * @internal
 * @returns {Object}
 */
export function _getEngagementForTesting() {
  return { ...engagement };
}

/**
 * Update engagement metrics (for testing purposes only)
 * @internal
 * @param {Partial<typeof engagement>} updates
 */
export function _setEngagementForTesting(updates: Partial<typeof engagement>) {
  Object.assign(engagement, updates);
}

/**
 * Set installed state (for testing purposes only)
 * @internal
 * @param {boolean} value
 */
export function _setIsInstalledForTesting(value: boolean) {
  isInstalled = value;
}

// Minimum engagement thresholds before showing prompt
const ENGAGEMENT_THRESHOLDS = {
  minPageViews: 3,
  minLawsViewed: 2,
  minTimeOnSite: 30000, // 30 seconds
  calculatorBonus: true // Show immediately after calculator use
};

/**
 * Check if the app is running in standalone mode (already installed)
 * @returns {boolean}
 */
export function isRunningStandalone() {
  if (typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(display-mode: standalone)').matches ||
         window.matchMedia('(display-mode: fullscreen)').matches ||
         (window.navigator as NavigatorStandalone).standalone === true; // iOS Safari
}

/**
 * Check if the device is iOS
 * @returns {boolean}
 */
export function isIOS() {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
         (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

/**
 * Check if the browser is Safari
 * @returns {boolean}
 */
export function isSafari() {
  return /^((?!chrome|android).)*safari/i.test(navigator.userAgent);
}

/** Coarse device platform reported with install analytics */
function getDevicePlatform(): string {
  if (isIOS()) return 'ios';
  return /android/i.test(navigator.userAgent) ? 'android' : 'desktop';
}

/** Engagement that qualified the visitor for the prompt, reported with install analytics */
function getEngagementProperties() {
  return {
    page_views: engagement.pageViews,
    laws_viewed: engagement.lawsViewed,
    calculator_used: engagement.calculatorUsed,
    time_on_site_seconds: Math.round((Date.now() - engagement.startTime) / 1000),
  };
}

/**
 * Report the visitor's answer to our install prompt or to the browser's own install dialog,
 * which isn't a page click that Pendo could capture.
 */
function trackPromptResponse(response: string, promptType: InstallPromptType) {
  trackPendoEvent('pwa_install_prompt_responded', {
    response,
    prompt_type: promptType,
    platform: getDevicePlatform(),
    ...getEngagementProperties(),
  });
}

/**
 * Initialize the install prompt system
 * Sets up event listeners and tracking
 */
export function initInstallPrompt() {
  // Don't initialize if already installed
  if (isRunningStandalone()) {
    isInstalled = true;
    return;
  }

  // Listen for the beforeinstallprompt event
  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    // Do not auto-show here; wait for qualifying user action
  });

  // Listen for successful installation
  window.addEventListener('appinstalled', () => {
    isInstalled = true;
    deferredPrompt = null;
    hideInstallPrompt();
    console.log('PWA was installed');
    trackPendoEvent('pwa_installed', {
      install_source: installTriggeredFromPrompt ? 'custom_prompt' : 'browser_ui',
      ...getEngagementProperties(),
    });
  });

  // Track time on site only; do not trigger prompt from interval
  setInterval(() => {
    engagement.timeOnSite = Date.now() - engagement.startTime;
  }, 5000);
}

/**
 * Track a page view for engagement metrics (does not show prompt by itself)
 */
export function trackPageView() {
  engagement.pageViews++;
}

/**
 * Track a law view for engagement metrics (does not show prompt by itself)
 */
export function trackLawView() {
  engagement.lawsViewed++;
}

/**
 * Track calculator usage - qualifying user action; may show prompt once per session
 */
export function trackCalculatorUse() {
  engagement.calculatorUsed = true;
  recordQualifyingUserAction();
}

/**
 * Call when user takes a qualifying action (download, calculator, share/copy link).
 * Allows the install prompt to be shown at most once per session if thresholds are met.
 */
export function recordQualifyingUserAction() {
  checkAndShowPrompt();
}

/**
 * Check if engagement thresholds are met and show prompt if appropriate.
 * Only runs after a qualifying user action; shows at most once per session.
 */
function checkAndShowPrompt() {
  if (isInstalled || promptDismissedThisSession || promptShownThisSession || isRunningStandalone()) {
    return;
  }

  if (safeLocalStorageGet(PWA_NEVER_SHOW_KEY) === '1') {
    return;
  }
  const lastDismissed = safeLocalStorageGet('pwa_install_dismissed');
  if (lastDismissed) {
    const dismissedDate = new Date(lastDismissed);
    const daysSinceDismissed = (Date.now() - dismissedDate.getTime()) / (1000 * 60 * 60 * 24);
    if (daysSinceDismissed < 7) {
      return;
    }
  }

  engagement.timeOnSite = Date.now() - engagement.startTime;
  const meetsPageViews = engagement.pageViews >= ENGAGEMENT_THRESHOLDS.minPageViews;
  const meetsLawsViewed = engagement.lawsViewed >= ENGAGEMENT_THRESHOLDS.minLawsViewed;
  const meetsTimeOnSite = engagement.timeOnSite >= ENGAGEMENT_THRESHOLDS.minTimeOnSite;
  const calculatorBonus = engagement.calculatorUsed && ENGAGEMENT_THRESHOLDS.calculatorBonus;
  const shouldShow = calculatorBonus || (meetsPageViews && meetsLawsViewed && meetsTimeOnSite);

  if (shouldShow) {
    if (deferredPrompt) {
      showInstallPrompt();
    } else if (isIOS() && isSafari()) {
      showIOSInstallInstructions();
    }
  }
}

/**
 * Show the custom install prompt UI (at most once per session)
 */
export function showInstallPrompt() {
  if (!deferredPrompt || isInstalled || promptDismissedThisSession || promptShownThisSession) {
    return;
  }

  hideInstallPrompt();
  // Another notice on screen (the consent bar, say) means not now: the chance is kept for the next qualifying action
  if (requestNotice('install', { grant: () => {}, preempt: hideInstallPrompt }) === 'dropped') return;
  promptShownThisSession = true;

  const prompt = document.createElement('div');
  prompt.className = 'install-prompt';
  prompt.id = 'install-prompt';
  prompt.setAttribute('role', 'dialog');
  prompt.setAttribute('aria-modal', 'true');
  prompt.setAttribute('aria-labelledby', 'install-prompt-title');
  prompt.setAttribute('aria-describedby', 'install-prompt-desc');

  prompt.innerHTML = `
    <div class="install-prompt-content">
      <div class="install-prompt-icon">
        <img src="/android-chrome-192x192.png" alt="Murphy's Laws app icon" width="40" height="40">
      </div>
      <div class="install-prompt-text">
        <h3 id="install-prompt-title" class="install-prompt-title">Install Murphy's Laws</h3>
        <p id="install-prompt-desc" class="install-prompt-desc">
          Preserve the documentation of inevitable failure for offline consultation.
        </p>
      </div>
    </div>
    <div class="install-prompt-actions">
      <button class="install-prompt-btn install-prompt-btn-primary" data-action="install">
        Install
      </button>
      <div class="install-prompt-actions-row">
        <button class="install-prompt-btn install-prompt-btn-secondary" data-action="dismiss">
          Not now
        </button>
        <button class="install-prompt-btn install-prompt-btn-tertiary" data-action="never">
          Never show again
        </button>
      </div>
    </div>
  `;

  // Event handlers
  prompt.addEventListener('click', async (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    // Use closest() so clicks on wrapped labels (e.g. <font> added by page translation) still work
    const actionEl = target.closest<HTMLElement>('[data-action]');
    if (!actionEl || !prompt.contains(actionEl)) return;

    const action = actionEl.dataset.action;

    if (action === 'install') {
      await triggerInstall();
    } else if (action === 'dismiss') {
      dismissPrompt();
      trackPromptResponse('not_now', 'install_prompt');
    } else if (action === 'never') {
      dismissPromptNeverShowAgain();
      trackPromptResponse('never_show_again', 'install_prompt');
    }
  });

  document.body.appendChild(prompt);

  // Animate in
  requestAnimationFrame(() => {
    prompt.classList.add('install-prompt-visible');
  });

  activateFocusTrap(prompt, '[data-action="install"]');
}

/**
 * Show iOS-specific install instructions (at most once per session)
 */
export function showIOSInstallInstructions() {
  if (isInstalled || promptDismissedThisSession || promptShownThisSession || isRunningStandalone()) {
    return;
  }

  hideInstallPrompt();
  // Another notice on screen (the consent bar, say) means not now: the chance is kept for the next qualifying action
  if (requestNotice('install', { grant: () => {}, preempt: hideInstallPrompt }) === 'dropped') return;
  promptShownThisSession = true;

  const prompt = document.createElement('div');
  prompt.className = 'install-prompt install-prompt-ios';
  prompt.id = 'install-prompt';
  prompt.setAttribute('role', 'dialog');
  prompt.setAttribute('aria-modal', 'true');
  prompt.setAttribute('aria-labelledby', 'install-prompt-title');
  prompt.setAttribute('aria-describedby', 'install-prompt-desc');

  prompt.innerHTML = `
    <div class="install-prompt-content">
      <div class="install-prompt-icon">
        <img src="/apple-touch-icon.png" alt="Murphy's Laws app icon" width="40" height="40">
      </div>
      <div class="install-prompt-text">
        <h3 id="install-prompt-title" class="install-prompt-title">Install Murphy's Laws</h3>
        <p id="install-prompt-desc" class="install-prompt-desc">
          Add this archive to your home screen for immediate reference.
        </p>
      </div>
    </div>
    <div class="install-prompt-instructions">
      <div class="install-step">
        <span class="install-step-number">1</span>
        <span class="install-step-text">
          Tap the Share button
          <span class="install-step-icon" data-icon="share"></span>
        </span>
      </div>
      <div class="install-step">
        <span class="install-step-number">2</span>
        <span class="install-step-text">Scroll down and tap "Add to Home Screen"</span>
      </div>
      <div class="install-step">
        <span class="install-step-number">3</span>
        <span class="install-step-text">Tap "Add" to confirm</span>
      </div>
    </div>
    <div class="install-prompt-actions">
      <button class="install-prompt-btn install-prompt-btn-primary" data-action="dismiss">
        Got it
      </button>
      <button class="install-prompt-btn install-prompt-btn-tertiary" data-action="never">
        Never show again
      </button>
    </div>
  `;
  hydrateIcons(prompt);

  prompt.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    // Use closest() so clicks on wrapped labels (e.g. <font> added by page translation) still work
    const actionEl = target.closest<HTMLElement>('[data-action]');
    if (!actionEl || !prompt.contains(actionEl)) return;

    const action = actionEl.dataset.action;
    if (action === 'dismiss') {
      dismissPrompt();
      trackPromptResponse('got_it', 'ios_instructions');
    } else if (action === 'never') {
      dismissPromptNeverShowAgain();
      trackPromptResponse('never_show_again', 'ios_instructions');
    }
  });

  document.body.appendChild(prompt);

  // Animate in
  requestAnimationFrame(() => {
    prompt.classList.add('install-prompt-visible');
  });

  activateFocusTrap(prompt, '[data-action="dismiss"]');
}

/**
 * Trigger the native install prompt
 */
async function triggerInstall() {
  if (!deferredPrompt) return;

  // Show the browser's install prompt
  deferredPrompt.prompt();

  // Wait for the user's choice
  const { outcome } = await deferredPrompt.userChoice;

  // Log for analytics
  if (outcome === 'accepted') {
    installTriggeredFromPrompt = true;
    console.log('User accepted the install prompt');
  } else {
    installTriggeredFromPrompt = false;
    console.log('User dismissed the install prompt');
  }
  trackPromptResponse(outcome === 'accepted' ? 'accepted' : 'declined', 'install_prompt');

  // Clear the deferred prompt (can only be used once)
  deferredPrompt = null;

  // Hide our custom prompt
  hideInstallPrompt();
}

/**
 * Dismiss the prompt and remember for 7 days
 */
function dismissPrompt() {
  promptDismissedThisSession = true;
  safeLocalStorageSet('pwa_install_dismissed', new Date().toISOString());
  hideInstallPrompt();
}

/**
 * Dismiss and never show again (user choice)
 */
function dismissPromptNeverShowAgain() {
  promptDismissedThisSession = true;
  safeLocalStorageSet(PWA_NEVER_SHOW_KEY, '1');
  hideInstallPrompt();
}

/**
 * Hide the install prompt
 */
export function hideInstallPrompt() {
  const prompt = document.getElementById('install-prompt');
  if (prompt) {
    releaseNotice('install');
    deactivateFocusTrap();
    prompt.classList.remove('install-prompt-visible');
    prompt.addEventListener('transitionend', () => prompt.remove(), { once: true });
    // Fallback removal if transition doesn't fire
    setTimeout(() => {
      if (prompt.parentNode) prompt.remove();
    }, 300);
  }
}

/**
 * Manually trigger the install prompt (for use in UI buttons)
 * @returns {boolean} Whether the prompt was shown
 */
export function manuallyShowInstallPrompt() {
  if (isRunningStandalone()) {
    return false;
  }

  if (deferredPrompt) {
    showInstallPrompt();
    return true;
  }

  if (isIOS() && isSafari()) {
    showIOSInstallInstructions();
    return true;
  }

  return false;
}

/**
 * Check if install prompt can be shown
 * @returns {boolean}
 */
export function canShowInstallPrompt() {
  if (isRunningStandalone() || isInstalled) {
    return false;
  }
  return deferredPrompt !== null || (isIOS() && isSafari());
}
