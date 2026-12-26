import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { reportAdStatus, resetAdStatusForTesting, watchAdStatus } from '../src/utils/ad-status.ts';
import { forgetConsent, grantConsent } from './helpers/consent.ts';

type GtagWindow = Window & { gtag?: (...args: unknown[]) => void };

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('ad status', () => {
  const gtag = vi.fn();

  beforeEach(() => {
    grantConsent();
    gtag.mockClear();
    resetAdStatusForTesting();
    (window as GtagWindow).gtag = gtag;
  });

  afterEach(() => {
    forgetConsent();
    vi.unstubAllGlobals();
    delete (window as GtagWindow).gtag;
  });

  it.each(['filled', 'unfilled'])('reports %s once AdSense marks the ad', async (status) => {
    const ad = document.createElement('ins');
    watchAdStatus(ad);
    ad.setAttribute('data-ad-status', '');
    await settle();
    expect(gtag).not.toHaveBeenCalled();

    ad.setAttribute('data-ad-status', status);
    await settle();

    expect(gtag).toHaveBeenCalledExactlyOnceWith('event', 'ad_slot_status', { ad_status: status });
  });

  it('reports once per page load and stops watching afterwards', async () => {
    reportAdStatus('blocked');
    reportAdStatus('filled');
    const ad = document.createElement('ins');
    watchAdStatus(ad);
    ad.setAttribute('data-ad-status', 'filled');
    await settle();
    expect(gtag).toHaveBeenCalledExactlyOnceWith('event', 'ad_slot_status', { ad_status: 'blocked' });
  });

  it('does nothing in a browser without MutationObserver', () => {
    vi.stubGlobal('MutationObserver', undefined);
    expect(() => watchAdStatus(document.createElement('ins'))).not.toThrow();
    expect(gtag).not.toHaveBeenCalled();
  });
});
