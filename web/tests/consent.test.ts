import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONSENT_MAX_AGE_MS,
  CONSENT_STORAGE_KEY,
  CONSENT_VERSION,
  clearTrackingData,
  getConsent,
  hasConsent,
  markLoaded,
  onConsentChange,
  pageActions,
  wouldReload,
  resetConsentForTesting,
  setConsent,
  wasLoaded,
} from '../src/utils/consent.ts';

const store = (value: unknown) => window.localStorage.setItem(CONSENT_STORAGE_KEY, typeof value === 'string' ? value : JSON.stringify(value));

function clearCookies(): void {
  for (const entry of document.cookie.split(';')) {
    const name = entry.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
}

describe('consent', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    clearCookies();
    resetConsentForTesting();
  });
  afterEach(() => vi.restoreAllMocks());

  describe('reading a choice', () => {
    it('is null, and allows nothing, before the visitor chooses', () => {
      expect(getConsent()).toBeNull();
      expect(hasConsent('analytics')).toBe(false);
      expect(hasConsent('advertising')).toBe(false);
    });

    it('reads a stored choice', () => {
      store({ v: CONSENT_VERSION, analytics: true, advertising: false, ts: Date.now() });
      expect(getConsent()).toEqual({ analytics: true, advertising: false });
      expect(hasConsent('analytics')).toBe(true);
      expect(hasConsent('advertising')).toBe(false);
    });

    it.each([
      ['not JSON', 'not json'],
      ['not an object', 'null'],
      ['an array of the wrong shape', '[]'],
      ['an older version', JSON.stringify({ v: 0, analytics: true, advertising: true, ts: Date.now() })],
      ['a non-boolean category', JSON.stringify({ v: 1, analytics: 'yes', advertising: true, ts: Date.now() })],
      ['a missing time', JSON.stringify({ v: 1, analytics: true, advertising: true })],
      ['a time in the future', JSON.stringify({ v: 1, analytics: true, advertising: true, ts: Date.now() + 10 * 60_000 })],
    ])('treats %s as no choice', (_name, raw) => {
      store(raw);
      expect(getConsent()).toBeNull();
      expect(hasConsent('analytics')).toBe(false);
    });

    it('asks again after a year', () => {
      const now = Date.now();
      store({ v: CONSENT_VERSION, analytics: true, advertising: true, ts: now - CONSENT_MAX_AGE_MS - 1 });
      expect(getConsent(now)).toBeNull();
      store({ v: CONSENT_VERSION, analytics: true, advertising: true, ts: now - CONSENT_MAX_AGE_MS + 1000 });
      expect(getConsent(now)).toEqual({ analytics: true, advertising: true });
    });

    it('treats unreadable storage as no choice', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      expect(getConsent()).toBeNull();
    });
  });

  describe('recording a choice', () => {
    it('stores the choice in local storage, not a cookie, and notifies listeners', () => {
      const listener = vi.fn();
      onConsentChange(listener);

      const result = setConsent({ analytics: true, advertising: false }, 1_000_000);

      expect(result.reloadNeeded).toBe(false);
      expect(JSON.parse(window.localStorage.getItem(CONSENT_STORAGE_KEY) ?? '')).toEqual({
        v: CONSENT_VERSION,
        analytics: true,
        advertising: false,
        ts: 1_000_000,
      });
      expect(document.cookie).toBe('');
      expect(listener).toHaveBeenCalledWith({ analytics: true, advertising: false }, null);
    });

    it('stops notifying a listener that unsubscribed', () => {
      const listener = vi.fn();
      const stop = onConsentChange(listener);
      stop();
      setConsent({ analytics: true, advertising: true });
      expect(listener).not.toHaveBeenCalled();
    });

    it('keeps the choice for this page when storage cannot be written', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      setConsent({ analytics: true, advertising: true });
      expect(hasConsent('analytics')).toBe(true);
      expect(hasConsent('advertising')).toBe(true);
    });

    it('passes the previous choice to listeners', () => {
      setConsent({ analytics: true, advertising: false });
      const listener = vi.fn();
      onConsentChange(listener);
      setConsent({ analytics: false, advertising: false });
      expect(listener).toHaveBeenCalledWith({ analytics: false, advertising: false }, { analytics: true, advertising: false });
    });
  });

  describe('withdrawing', () => {
    it('removes the cookies and storage of a withdrawn category and asks for a reload when it was loaded', () => {
      document.cookie = '_ga=GA1.1.1; path=/';
      document.cookie = '_ga_XG7G6KRP0E=GS1; path=/';
      document.cookie = '__gads=ad; path=/';
      document.cookie = 'theme=dark; path=/';
      window.localStorage.setItem('murphys_visitor_id', 'murphy-x');
      window.localStorage.setItem('_pendo_visitorId.abc', '1');
      window.localStorage.setItem('murphys_theme', 'dark');
      window.sessionStorage.setItem('_pendo_session', '1');
      setConsent({ analytics: true, advertising: true });
      markLoaded('analytics');

      const result = setConsent({ analytics: false, advertising: true });

      expect(result.reloadNeeded).toBe(true);
      expect(document.cookie).not.toMatch(/(^|; )_ga(_\w+)?=/);
      expect(document.cookie).toContain('__gads');
      expect(document.cookie).toContain('theme=dark');
      expect(window.localStorage.getItem('murphys_visitor_id')).toBeNull();
      expect(window.localStorage.getItem('_pendo_visitorId.abc')).toBeNull();
      expect(window.sessionStorage.getItem('_pendo_session')).toBeNull();
      expect(window.localStorage.getItem('murphys_theme')).toBe('dark');
    });

    it('removes advertising cookies on withdrawal', () => {
      document.cookie = '__gads=ad; path=/';
      document.cookie = '__gpi=ad; path=/';
      document.cookie = 'FCCDCF=x; path=/';
      setConsent({ analytics: false, advertising: true });
      markLoaded('advertising');

      expect(setConsent({ analytics: false, advertising: false }).reloadNeeded).toBe(true);

      expect(document.cookie).toBe('');
    });

    it('needs no reload when the withdrawn category never loaded on this page', () => {
      setConsent({ analytics: true, advertising: true });
      expect(setConsent({ analytics: false, advertising: false }).reloadNeeded).toBe(false);
    });

    it('needs no reload for a first choice of reject', () => {
      expect(setConsent({ analytics: false, advertising: false }).reloadNeeded).toBe(false);
    });

    it('tracks what loaded', () => {
      expect(wasLoaded('analytics')).toBe(false);
      markLoaded('analytics');
      expect(wasLoaded('analytics')).toBe(true);
      expect(wasLoaded('advertising')).toBe(false);
    });

    it('survives unavailable cookies and storage', () => {
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
        throw new Error('blocked');
      });
      window.localStorage.setItem('_pendo_x', '1');
      expect(() => clearTrackingData('analytics')).not.toThrow();
    });

    it('survives a cookie jar that cannot be read', () => {
      vi.spyOn(document, 'cookie', 'get').mockImplementation(() => {
        throw new Error('blocked');
      });
      expect(() => clearTrackingData('advertising')).not.toThrow();
    });

    it('ignores nameless cookie entries and keys that do not match', () => {
      vi.spyOn(document, 'cookie', 'get').mockReturnValue('; =x; keep=1');
      expect(() => clearTrackingData('analytics')).not.toThrow();
    });
  });

  describe('failures that must not undo a withdrawal', () => {
    it('keeps the new choice when the stored one cannot be replaced', () => {
      store({ v: CONSENT_VERSION, analytics: true, advertising: true, ts: Date.now() });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });
      setConsent({ analytics: false, advertising: false });
      expect(hasConsent('analytics')).toBe(false);
      expect(hasConsent('advertising')).toBe(false);
    });

    it('still withdraws, and returns the reload decision, when a listener throws', () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      onConsentChange(() => {
        throw new Error('listener failed');
      });
      const later = vi.fn();
      onConsentChange(later);
      setConsent({ analytics: true, advertising: false });
      markLoaded('analytics');

      const result = setConsent({ analytics: false, advertising: false });

      expect(result.reloadNeeded).toBe(true);
      expect(later).toHaveBeenCalledTimes(2);
      expect(error).toHaveBeenCalled();
    });

    it('removes the stale stored choice when the new one cannot be written, so a reload does not read it back', () => {
      store({ v: CONSENT_VERSION, analytics: true, advertising: true, ts: Date.now() });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });
      setConsent({ analytics: false, advertising: false });
      expect(window.localStorage.getItem(CONSENT_STORAGE_KEY)).toBeNull();
    });

    it('survives storage that can neither be written nor cleared', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('blocked');
      });
      expect(() => setConsent({ analytics: false, advertising: false })).not.toThrow();
    });

    it('removes cookies of a refused group even when no earlier choice is stored', () => {
      document.cookie = '_ga=GA1.1.1; path=/';
      document.cookie = '__gads=ad; path=/';
      setConsent({ analytics: false, advertising: false });
      expect(document.cookie).toBe('');
    });
  });

  describe('another tab', () => {
    const fromOtherTab = (value: string | null) => {
      if (value === null) window.localStorage.removeItem(CONSENT_STORAGE_KEY);
      else store(value);
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_STORAGE_KEY, newValue: value }));
    };

    it('stops what this page loaded when the other tab withdraws, by reloading', () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
      setConsent({ analytics: true, advertising: true });
      markLoaded('advertising');
      fromOtherTab(JSON.stringify({ v: CONSENT_VERSION, analytics: true, advertising: false, ts: Date.now() }));
      expect(reload).toHaveBeenCalledOnce();
      expect(hasConsent('advertising')).toBe(false);
      expect(hasConsent('analytics')).toBe(true);
    });

    it('does not reload when nothing that loaded was withdrawn', () => {
      const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
      setConsent({ analytics: true, advertising: true });
      fromOtherTab(JSON.stringify({ v: CONSENT_VERSION, analytics: true, advertising: false, ts: Date.now() }));
      expect(reload).not.toHaveBeenCalled();
    });

    it('treats a cleared choice as no consent', () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
      setConsent({ analytics: true, advertising: true });
      markLoaded('analytics');
      fromOtherTab(null);
      expect(reload).toHaveBeenCalledOnce();
      expect(getConsent()).toBeNull();
    });

    it('starts what the other tab allowed, passing the previous choice', () => {
      const listener = vi.fn();
      onConsentChange(listener);
      fromOtherTab(JSON.stringify({ v: CONSENT_VERSION, analytics: true, advertising: false, ts: Date.now() }));
      expect(listener).toHaveBeenCalledWith({ analytics: true, advertising: false }, null);
    });

    it('waits until this tab is in the background before reloading for a withdrawal', () => {
      const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
      let hidden = false;
      vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
      setConsent({ analytics: true, advertising: true });
      markLoaded('analytics');
      fromOtherTab(JSON.stringify({ v: CONSENT_VERSION, analytics: false, advertising: true, ts: Date.now() }));
      expect(reload).not.toHaveBeenCalled();

      document.dispatchEvent(new Event('visibilitychange'));
      expect(reload).not.toHaveBeenCalled();
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
      expect(reload).toHaveBeenCalledOnce();
    });

    it('says whether saving a choice would reload the page', () => {
      expect(wouldReload({ analytics: false, advertising: false })).toBe(false);
      markLoaded('analytics');
      expect(wouldReload({ analytics: false, advertising: true })).toBe(true);
      expect(wouldReload({ analytics: true, advertising: false })).toBe(false);
    });

    it('ignores storage changes to other keys', () => {
      const reload = vi.spyOn(pageActions, 'reload').mockImplementation(() => undefined);
      setConsent({ analytics: true, advertising: true });
      markLoaded('analytics');
      window.dispatchEvent(new StorageEvent('storage', { key: 'murphys_theme', newValue: 'dark' }));
      expect(reload).not.toHaveBeenCalled();
      expect(hasConsent('analytics')).toBe(true);
    });
  });
});
