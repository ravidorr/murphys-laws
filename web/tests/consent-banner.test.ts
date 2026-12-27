import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  initConsentBanner,
  openConsentDialog,
  pageActions,
  resetConsentBannerForTesting,
} from '../src/components/consent-banner.ts';
import { QUIET_GAP_MS, noticeIsQuiet, requestNotice, releaseNotice } from '../src/utils/notices.ts';
import { showUpdateNotification } from '../src/components/update-notification.ts';
import { getConsent, markLoaded, resetConsentForTesting } from '../src/utils/consent.ts';
import { getPageContent } from '../src/utils/markdown-content.ts';
import { forgetConsent, grantConsent } from './helpers/consent.ts';
import { resetNotices } from '../src/utils/notices.ts';

const bar = () => document.getElementById('consent-bar');
const dialog = () => document.getElementById('consent-dialog') as HTMLDialogElement | null;
const buttonNamed = (root: ParentNode, name: string) =>
  [...root.querySelectorAll('button')].find((node) => node.textContent === name) as HTMLButtonElement;

describe('consent banner', () => {
  beforeEach(() => {
    forgetConsent();
    resetConsentForTesting();
    resetConsentBannerForTesting();
    document.body.innerHTML = '<a class="skip-link" href="#main-content">Skip</a><main id="main-content"></main>';
    // jsdom does not implement the modal dialog methods.
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close() {
      this.removeAttribute('open');
    };
    vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(null, { status: 200 }))));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetConsentBannerForTesting();
    forgetConsent();
  });

  describe('the bar', () => {
    it('is shown when the visitor has not chosen, right after the skip link', () => {
      initConsentBanner();
      expect(bar()).not.toBeNull();
      expect(bar()?.previousElementSibling?.className).toBe('skip-link');
      expect(bar()?.getAttribute('aria-label')).toBe('Privacy choices');
    });

    it('goes first in the body when there is no skip link', () => {
      document.body.innerHTML = '<main></main>';
      initConsentBanner();
      expect(document.body.firstElementChild?.id).toBe('consent-bar');
    });

    it('reserves room for itself at the bottom of the page and gives it back when it goes', () => {
      initConsentBanner();
      expect(document.body.classList.contains('consent-bar-open')).toBe(true);
      buttonNamed(bar()!, 'Reject all').click();
      expect(document.body.classList.contains('consent-bar-open')).toBe(false);
    });

    it('is not shown twice', () => {
      initConsentBanner();
      initConsentBanner();
      expect(document.querySelectorAll('#consent-bar')).toHaveLength(1);
    });

    it('is not shown once the visitor has chosen', () => {
      grantConsent({ analytics: false, advertising: false });
      initConsentBanner();
      expect(bar()).toBeNull();
    });

    it('gives Accept all, Analytics only and Reject all the same style, so none stands out', () => {
      initConsentBanner();
      const accept = buttonNamed(bar()!, 'Accept all');
      const analyticsOnly = buttonNamed(bar()!, 'Analytics only');
      const reject = buttonNamed(bar()!, 'Reject all');
      expect(accept.className).toBe(reject.className);
      expect(analyticsOnly.className).toBe(reject.className);
      expect(accept.type).toBe('button');
      expect(analyticsOnly.type).toBe('button');
      expect(buttonNamed(bar()!, 'Manage choices')).toBeTruthy();
    });

    it('links the privacy policy', () => {
      initConsentBanner();
      expect(bar()?.querySelector('a')?.getAttribute('href')).toBe('/privacy');
    });

    it('Accept all allows both groups and removes the bar', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Accept all').click();
      expect(getConsent()).toEqual({ analytics: true, advertising: true });
      expect(bar()).toBeNull();
      expect(pageActions.reload).not.toHaveBeenCalled();
    });

    it('Analytics only allows analytics, leaves advertising off and removes the bar', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Analytics only').click();
      expect(getConsent()).toEqual({ analytics: true, advertising: false });
      expect(bar()).toBeNull();
      expect(pageActions.reload).not.toHaveBeenCalled();
    });

    it('Reject all refuses both groups and removes the bar', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Reject all').click();
      expect(getConsent()).toEqual({ analytics: false, advertising: false });
      expect(bar()).toBeNull();
    });

    it('Manage choices opens the dialog with both switches off', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Manage choices').click();
      expect(dialog()?.hasAttribute('open')).toBe(true);
      expect(dialog()?.querySelector<HTMLInputElement>('#consent-analytics')?.checked).toBe(false);
      expect(dialog()?.querySelector<HTMLInputElement>('#consent-advertising')?.checked).toBe(false);
      expect(getConsent()).toBeNull();
    });

    it('is not shown where tracking services never load', () => {
      vi.stubEnv('MODE', 'development');
      vi.stubEnv('PROD', false);
      initConsentBanner();
      expect(bar()).toBeNull();
      vi.unstubAllEnvs();
    });
  });

  describe('one notice at a time', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('takes the screen from the update toast, which comes back after the bar is answered and the quiet gap', () => {
      showUpdateNotification();
      initConsentBanner();
      expect(document.querySelector('.pwa-notification')).toBeNull();
      expect(bar()).not.toBeNull();

      buttonNamed(bar()!, 'Reject all').click();
      vi.advanceTimersByTime(QUIET_GAP_MS - 1);
      expect(document.querySelector('.pwa-notification')).toBeNull();
      vi.advanceTimersByTime(1);
      expect(document.querySelector('.pwa-notification')).not.toBeNull();
    });

    it('leaves an update toast that arrives later waiting until the bar is answered', () => {
      initConsentBanner();
      expect(showUpdateNotification()).toBeNull();
      buttonNamed(bar()!, 'Accept all').click();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(document.querySelector('.pwa-notification')).not.toBeNull();
    });

    it('is not shown a second time while it is already up', () => {
      initConsentBanner();
      initConsentBanner();
      expect(document.querySelectorAll('#consent-bar')).toHaveLength(1);
    });

    it('lets the privacy choices dialog take the screen from the update toast and hold it back until it closes', () => {
      showUpdateNotification();
      openConsentDialog();
      expect(document.querySelector('.pwa-notification')).toBeNull();
      expect(noticeIsQuiet()).toBe(false);

      buttonNamed(dialog()!, 'Reject all').click();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(document.querySelector('.pwa-notification')).not.toBeNull();
    });

    it('shows the dialog in place when the browser refuses to open it as a modal', () => {
      HTMLDialogElement.prototype.showModal = function showModal() {
        throw new DOMException('already open', 'InvalidStateError');
      };
      openConsentDialog();
      expect(dialog()!.hasAttribute('open')).toBe(true);
      expect(document.activeElement).toBe(dialog()!.querySelector('#consent-analytics'));
      buttonNamed(dialog()!, 'Reject all').click();
      expect(noticeIsQuiet()).toBe(false);
    });

    it('frees the screen when the dialog is closed with Escape, and copes with a dialog already out of the page', () => {
      requestNotice('update', { grant: () => {} });
      openConsentDialog();
      dialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(dialog()).toBeNull();

      openConsentDialog();
      const gone = dialog()!;
      gone.remove();
      gone.dispatchEvent(new Event('cancel', { cancelable: true }));
      releaseNotice('update');
      expect(dialog()).toBeNull();
    });
  });

  describe('the dialog', () => {
    it('saves exactly the switches that are on', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Manage choices').click();
      dialog()!.querySelector<HTMLInputElement>('#consent-advertising')!.checked = true;
      buttonNamed(dialog()!, 'Save choices').click();
      expect(getConsent()).toEqual({ analytics: false, advertising: true });
      expect(dialog()).toBeNull();
      expect(bar()).toBeNull();
    });

    it('labels each switch and moves focus to the first one', () => {
      openConsentDialog();
      const first = dialog()!.querySelector<HTMLInputElement>('#consent-analytics')!;
      expect(document.activeElement).toBe(first);
      expect(dialog()!.querySelector('label[for="consent-analytics"]')?.textContent).toContain('Analytics and diagnostics');
      expect(dialog()!.querySelector('label[for="consent-advertising"]')?.textContent).toContain('Advertising');
      expect(dialog()?.getAttribute('aria-labelledby')).toBe('consent-dialog-title');
    });

    it('offers Accept all and Reject all next to Save choices with the same style', () => {
      openConsentDialog();
      const classes = ['Save choices', 'Accept all', 'Reject all'].map((name) => buttonNamed(dialog()!, name).className);
      expect(new Set(classes).size).toBe(1);
    });

    it('shows the current choice', () => {
      grantConsent({ analytics: true, advertising: false });
      openConsentDialog();
      expect(dialog()!.querySelector<HTMLInputElement>('#consent-analytics')?.checked).toBe(true);
      expect(dialog()!.querySelector<HTMLInputElement>('#consent-advertising')?.checked).toBe(false);
    });

    it('Accept all in the dialog allows both groups', () => {
      openConsentDialog();
      buttonNamed(dialog()!, 'Accept all').click();
      expect(getConsent()).toEqual({ analytics: true, advertising: true });
    });

    it('still opens, and closes, in a browser without the dialog methods', () => {
      const proto = HTMLDialogElement.prototype as unknown as Record<string, unknown>;
      const showModal = proto.showModal;
      const close = proto.close;
      delete proto.showModal;
      delete proto.close;
      try {
        openConsentDialog();
        expect(dialog()?.hasAttribute('open')).toBe(true);
        buttonNamed(dialog()!, 'Reject all').click();
        expect(dialog()).toBeNull();
        expect(getConsent()).toEqual({ analytics: false, advertising: false });
      } finally {
        proto.showModal = showModal;
        proto.close = close;
      }
    });

    it('opens only one dialog at a time', () => {
      openConsentDialog();
      openConsentDialog();
      expect(document.querySelectorAll('#consent-dialog')).toHaveLength(1);
    });

    it('closes on Escape without changing the choice and returns focus to the opener', () => {
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      openConsentDialog(opener);
      const cancel = new Event('cancel', { cancelable: true });
      dialog()!.dispatchEvent(cancel);
      expect(cancel.defaultPrevented).toBe(true);
      expect(dialog()).toBeNull();
      expect(getConsent()).toBeNull();
      expect(document.activeElement).toBe(opener);
    });

    it('closes on Escape without moving focus when the opener is no longer on the page', () => {
      const opener = document.createElement('button');
      openConsentDialog(opener);
      dialog()!.dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(dialog()).toBeNull();
      expect(document.activeElement).not.toBe(opener);
    });

    it('closes when the backdrop is clicked, but not when the content is', () => {
      openConsentDialog();
      dialog()!.querySelector('form')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(dialog()).not.toBeNull();
      dialog()!.dispatchEvent(new MouseEvent('click'));
      expect(dialog()).toBeNull();
      expect(getConsent()).toBeNull();
    });

    it('returns focus to the opener after saving', () => {
      const opener = document.createElement('button');
      document.body.appendChild(opener);
      openConsentDialog(opener);
      buttonNamed(dialog()!, 'Reject all').click();
      expect(document.activeElement).toBe(opener);
    });

    it('does not move focus to an opener that is no longer on the page', () => {
      const opener = document.createElement('button');
      openConsentDialog(opener);
      buttonNamed(dialog()!, 'Reject all').click();
      expect(document.activeElement).not.toBe(opener);
    });
  });

  describe('changing or withdrawing later', () => {
    it('opens the dialog from a Privacy choices link instead of leaving the page', () => {
      grantConsent();
      document.body.insertAdjacentHTML('beforeend', '<a href="/privacy" data-privacy-choices><span id="inner">Privacy choices</span></a>');
      initConsentBanner();
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      document.getElementById('inner')!.dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(dialog()).not.toBeNull();
    });

    it('ignores clicks elsewhere and on non-elements', () => {
      initConsentBanner();
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      document.dispatchEvent(new MouseEvent('click'));
      expect(dialog()).toBeNull();
    });

    it('reloads the page when a service that already loaded is withdrawn', () => {
      grantConsent();
      markLoaded('analytics');
      openConsentDialog();
      dialog()!.querySelector<HTMLInputElement>('#consent-analytics')!.checked = false;
      dialog()!.querySelector<HTMLInputElement>('#consent-advertising')!.checked = true;
      buttonNamed(dialog()!, 'Save choices').click();
      // The first click only warns: the reload would lose anything typed and not sent.
      expect(pageActions.reload).not.toHaveBeenCalled();
      expect(getConsent()).toEqual({ analytics: true, advertising: true });
      expect(dialog()!.querySelector('[role="alert"]')?.textContent).toContain('reloads the page');
      buttonNamed(dialog()!, 'Save choices').click();
      expect(getConsent()).toEqual({ analytics: false, advertising: true });
      expect(pageActions.reload).toHaveBeenCalledOnce();
    });

    it('does not reload when nothing that loaded was withdrawn', () => {
      grantConsent();
      openConsentDialog();
      buttonNamed(dialog()!, 'Reject all').click();
      expect(pageActions.reload).not.toHaveBeenCalled();
    });

    it('really reloads the page by default', () => {
      vi.restoreAllMocks();
      const reload = vi.fn();
      const original = window.location;
      Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
      pageActions.reload();
      expect(reload).toHaveBeenCalledOnce();
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    });
  });

  describe('counting choices', () => {
    const fetchMock = () => fetch as unknown as ReturnType<typeof vi.fn>;
    const calls = () => fetchMock().mock.calls as [string, RequestInit][];
    const sentBody = (call = 0) => JSON.parse(calls()[call]![1].body as string) as Record<string, unknown>;

    it('sends an anonymous accepted count when analytics is allowed from the bar', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Accept all').click();
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      expect(sentBody(0)).toEqual({ choice: 'shown' });
      const [url, init] = calls()[1]!;
      expect(url).toBe('/api/v1/consent-choices');
      expect(init).toMatchObject({ method: 'POST', credentials: 'omit', keepalive: true });
      // Only the answer is sent: no visitor ID or anything else that could identify the visitor.
      expect(sentBody(1)).toEqual({ choice: 'both' });
    });

    it.each([
      ['Analytics only', 'analytics'],
      ['Reject all', 'none'],
    ])('names the groups a first answer allowed: %s', (label, choice) => {
      initConsentBanner();
      buttonNamed(bar()!, label).click();
      expect(sentBody(1)).toEqual({ choice });
    });

    it('names advertising alone, and does not count a later change', () => {
      openConsentDialog();
      dialog()!.querySelector<HTMLInputElement>('#consent-advertising')!.checked = true;
      buttonNamed(dialog()!, 'Save choices').click();
      openConsentDialog();
      buttonNamed(dialog()!, 'Accept all').click();
      expect(fetchMock()).toHaveBeenCalledOnce();
      expect(sentBody(0)).toEqual({ choice: 'advertising' });
    });

    it('counts the bar once per page load, and no answer until a choice is saved', () => {
      initConsentBanner();
      buttonNamed(bar()!, 'Manage choices').click();
      dialog()!.dispatchEvent(new Event('cancel'));
      // The bar put up a second time on the same page is not a second showing
      bar()!.remove();
      resetNotices();
      initConsentBanner();
      expect(bar()).not.toBeNull();
      expect(fetchMock()).toHaveBeenCalledOnce();
      expect(sentBody(0)).toEqual({ choice: 'shown' });
    });

    it('sends nothing where tracking services never load', () => {
      vi.stubEnv('MODE', 'development');
      vi.stubEnv('PROD', false);
      openConsentDialog();
      buttonNamed(dialog()!, 'Accept all').click();
      expect(getConsent()).toEqual({ analytics: true, advertising: true });
      expect(fetchMock()).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
    });

    it('still shows the bar and saves the choice when fetch throws', () => {
      fetchMock().mockImplementation(() => {
        throw new TypeError('fetch is not available');
      });
      initConsentBanner();
      expect(bar()).not.toBeNull();
      buttonNamed(bar()!, 'Accept all').click();
      expect(getConsent()).toEqual({ analytics: true, advertising: true });
      expect(bar()).toBeNull();
      expect(fetchMock()).toHaveBeenCalledTimes(2);
    });

    it('handles the rejection of every count that fails', () => {
      const handled = vi.fn();
      fetchMock().mockImplementation(() => ({ catch: handled }) as unknown as Promise<Response>);
      initConsentBanner();
      buttonNamed(bar()!, 'Accept all').click();
      expect(fetchMock()).toHaveBeenCalledTimes(2);
      expect(handled).toHaveBeenCalledTimes(2);
      // Each handler takes the failure and passes nothing on
      handled.mock.calls.forEach(([onRejected]) => expect(onRejected(new TypeError('Failed to fetch'))).toBeUndefined());
    });
  });

  describe('the privacy page', () => {
    it('carries a working Privacy choices link and describes the choice', () => {
      const html = getPageContent('privacy');
      expect(html).toContain('data-privacy-choices');
      expect(html).toContain('murphys_consent');
      expect(html).toContain('Reject all');
    });
  });
});
