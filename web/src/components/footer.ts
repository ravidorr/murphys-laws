import templateHtml from '@components/templates/footer.html?raw';
import { APP_VERSION } from '@utils/app-version.ts';
import { ensureAdsense, scheduleWhenIdle, canLoad } from '@utils/third-party.ts';
import { onConsentChange } from '@utils/consent.ts';
import { hasMinimumContent } from '@utils/ads.ts';
import { watchAdStatus } from '@utils/ad-status.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { localizeTree, t } from '@utils/i18n.ts';
import { LanguageSwitcher } from './language-switcher.ts';
import { isKindleBrowser } from '@utils/legacy-display.ts';
import type { OnNavigate } from '../types/app.d.ts';

/** Fired by a view once the content around its in-content ad position (`[data-ad-anchor]`) is on screen. */
export const AD_ANCHOR_SHOWN_EVENT = 'adslot:anchor-shown';

// Only the footer on the page can show an ad, so one pending arm function is enough: each new footer replaces
// the previous one, and one consent listener serves them all.
let armWhenAdvertisingAllowed: (() => void) | null = null;
let listeningForAdvertisingConsent = false;

function listenForAdvertisingConsent(): void {
  if (listeningForAdvertisingConsent) return;
  listeningForAdvertisingConsent = true;
  onConsentChange((choice) => {
    // Only an allowance uses up the waiting footer: a change that leaves advertising off keeps it waiting.
    if (!choice.advertising) return;
    const arm = armWhenAdvertisingAllowed;
    armWhenAdvertisingAllowed = null;
    arm?.();
  });
}

/**
 * Among the content, the label and the slot's padding wait until AdSense says the ad is filled, so a blocked or slow
 * script leaves no labelled empty box. A slot it could not fill is hidden.
 */
function followFill(ad: HTMLElement, slot: HTMLElement): void {
  if (typeof window.MutationObserver !== 'function') return;
  new window.MutationObserver(() => {
    const status = ad.getAttribute('data-ad-status');
    slot.toggleAttribute('data-filled', status === 'filled');
    slot.classList.toggle('hidden', status === 'unfilled');
  }).observe(ad, { attributes: true, attributeFilter: ['data-ad-status'] });
}

export function Footer({ onNavigate, hideAds = false }: { onNavigate: OnNavigate; hideAds?: boolean }) {
  const footer = document.createElement('footer');
  footer.className = 'footer';

  footer.innerHTML = templateHtml;
  localizeTree(footer);

  const versionElement = footer.querySelector<HTMLElement>('[data-app-version]')!;
  versionElement.textContent = t('footer.version', { version: APP_VERSION });

  // Only a page with a translation offers it: the language names link to the real URLs of the page
  const switcher = LanguageSwitcher();
  if (switcher) footer.querySelector('nav[aria-label]')!.after(switcher);

  // Hydrate icons (for RSS icon)
  hydrateIcons(footer);

  const adHost = footer.querySelector('[data-ad-slot]') as HTMLElement | null;
  const adsDisabled = hideAds || isKindleBrowser();

  if (adHost && adsDisabled) {
    adHost.classList.add('hidden');
  }

  // Don't load ads if explicitly disabled (e.g., 404 pages)
  if (adHost && !adsDisabled) {
    let observer: IntersectionObserver | undefined;
    // A view can give the one ad a place inside its content; otherwise it stays at the top of the footer
    let anchor: HTMLElement | null = null;

    const showShellAndLoadAd = () => {
      if (!canLoad('advertising')) {
        return;
      }
      adHost.classList.remove('hidden');
      loadAd();
    };

    const loadAd = () => {
      // No advertising without the visitor's consent: no ad script, no ad request, no ad cookies.
      if (adHost.dataset.loaded === 'true' || !canLoad('advertising')) {
        return;
      }

      adHost.dataset.loaded = 'true';

      if (observer) {
        observer.disconnect();
        observer = undefined;
      }

      ensureAdsense().catch(() => {
        // Ignore ads script load failures, but give up the room the content kept for the ad
        if (anchor) adHost.classList.add('hidden');
      });

      const ad = document.createElement('ins');
      ad.className = 'adsbygoogle footer-ad';
      ad.setAttribute('data-ad-client', 'ca-pub-3615614508734124');
      ad.setAttribute('data-ad-slot', '4091490183');
      ad.setAttribute('data-ad-format', 'auto');
      ad.setAttribute('data-full-width-responsive', 'true');

      // Among the content the ad needs its "Advertisement" label to stay, so it is not read as part of the page
      const label = anchor ? adHost.querySelector('.footer-ad-label') : null;
      adHost.innerHTML = '';
      if (label) adHost.appendChild(label);
      adHost.appendChild(ad);
      watchAdStatus(ad);
      if (anchor) followFill(ad, adHost);

      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // Silently ignore AdSense errors
      }
    };

    const scheduleAd = () => {
      // Hide the "Advertisement" placeholder until we are about to load; show only when triggering.
      // Among the content it stays, blank, so that filling it does not push the page down.
      if (!anchor) adHost.classList.add('hidden');

      if (typeof window.IntersectionObserver === 'function') {
        // Observe the footer so we trigger when it nears view (shell is hidden so has no box).
        observer = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              showShellAndLoadAd();
              break;
            }
          }
        }, { rootMargin: '0px 0px 200px 0px' });

        observer.observe(anchor ?? footer);
      }
    };

    /** Moves the slot into the content as soon as that is on screen, which also reserves the ad's room there. */
    const placeInContent = () => {
      const inContent = document.querySelector<HTMLElement>('main [data-ad-anchor]');
      // A footer that navigation replaced must not put a second ad on the page that replaced it
      if (!inContent || inContent.closest('[hidden]') || !footer.isConnected) return;
      if (!hasMinimumContent(inContent.closest<HTMLElement>('main')!)) return;
      anchor = inContent;
      anchor.appendChild(adHost);
      adHost.classList.remove('hidden');
    };

    const primeAd = () => {
      if (adHost.dataset.loaded === 'true') {
        return;
      }

      const inContent = document.querySelector<HTMLElement>('main [data-ad-anchor]');
      if (inContent) {
        if (!footer.isConnected) return;
        // A slot inside hidden content has no width, so wait until the view says it is on screen
        if (inContent.closest('[hidden]')) {
          document.addEventListener(AD_ANCHOR_SHOWN_EVENT, () => {
            if (footer.isConnected) primeAd();
          }, { once: true });
          return;
        }
        placeInContent();
      }

      // Check if page has sufficient content before loading ads
      // This prevents ads on empty states, 404 pages, etc.
      const mainContent = document.querySelector<HTMLElement>('main');
      if (!mainContent || !hasMinimumContent(mainContent)) {
        adHost.classList.add('hidden');
        return; // Don't load ads if content is insufficient
      }

      scheduleAd();

      // The ad no longer waits for a click or keystroke: it loads on its own once the page has loaded and
      // the browser is idle. This moves the start off the first interaction; it does not guarantee the work
      // never overlaps input (an idle callback with a timeout can fire on a busy thread, and the ad
      // iframe renders when the ad response arrives).
      scheduleWhenIdle(() => {
        // Skip if the ad already loaded (footer scrolled near view) or this footer was replaced by navigation
        if (adHost.dataset.loaded === 'true' || !footer.isConnected) {
          return;
        }
        // Re-check content at trigger time in case page changed
        const mainEl = document.querySelector<HTMLElement>('main');
        if (!mainEl || !hasMinimumContent(mainEl)) {
          adHost.classList.add('hidden');
          return;
        }
        showShellAndLoadAd();
      });
    };

    footer.addEventListener('adslot:init', () => {
      showShellAndLoadAd();
    }, { once: true });

    const armAd = () => {
      if (document.readyState === 'complete') {
        primeAd();
      } else {
        // The content can be shown before the page has loaded: reserve the room then, not when the ad starts
        document.addEventListener(AD_ANCHOR_SHOWN_EVENT, placeInContent, { once: true });
        window.addEventListener('load', primeAd, { once: true });
      }
    };

    if (canLoad('advertising')) {
      armAd();
    } else {
      // The visitor has not allowed advertising (yet): the ad slot stays empty and hidden. If they allow it
      // while this footer is on the page, the ad is armed the same way a page that loaded with consent arms it.
      adHost.classList.add('hidden');
      armWhenAdvertisingAllowed = () => {
        if (footer.isConnected) {
          armAd();
        }
      };
      listenForAdvertisingConsent();
    }
  }

  footer.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    const navBtn = t.closest('[data-nav]');
    if (navBtn) {
      e.preventDefault();
      const navTarget = navBtn.getAttribute('data-nav');
      if (navTarget) {
        onNavigate(navTarget);
      }
    }
  });

  return footer;
}
