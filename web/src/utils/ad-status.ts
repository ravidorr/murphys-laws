/**
 * What became of the footer ad, reported at most once per page load: 'filled' or 'unfilled' as AdSense marks the ad
 * element, or 'blocked' when its script could not be loaded. It only observes: the ad behaves the same, and there is
 * no event for a click. It reaches Google Analytics only for visitors who allowed analytics, and a blocker that stops
 * both services stops this too, so the blocked figure is a lower bound. 'blocked' is counted on any page load where
 * the script fails, even if the footer never came into view, so it is not a share of the same total as the other two.
 */
import { getEntryProperties } from './entry-context.ts';
import { sendAnalyticsEvent } from './third-party.ts';

const STATUS_ATTRIBUTE = 'data-ad-status';

let reported = false;

export function reportAdStatus(status: string): void {
  if (reported) return;
  reported = true;
  sendAnalyticsEvent('ad_slot_status', { ad_status: status, ...getEntryProperties() });
}

/** Reports the status AdSense writes on this ad element. */
export function watchAdStatus(ad: HTMLElement): void {
  if (reported || typeof window.MutationObserver !== 'function') return;
  const observer = new window.MutationObserver(() => {
    const status = ad.getAttribute(STATUS_ATTRIBUTE);
    if (!status) return;
    observer.disconnect();
    reportAdStatus(status);
  });
  observer.observe(ad, { attributes: true, attributeFilter: [STATUS_ATTRIBUTE] });
}

/** For tests: allow another report. */
export function resetAdStatusForTesting(): void {
  reported = false;
}
