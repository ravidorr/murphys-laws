import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ENTRY_STORAGE_KEY,
  captureEntryContext,
  classifyReferrer,
  getEntryProperties,
  resetEntryContextForTesting,
} from '../src/utils/entry-context.ts';
import { resetConsentForTesting, setConsent } from '../src/utils/consent.ts';

const allow = () => setConsent({ analytics: true, advertising: false });
const refuse = () => setConsent({ analytics: false, advertising: false });

describe('entry context', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetConsentForTesting();
    resetEntryContextForTesting();
    history.replaceState({}, '', '/law/a-law?q=secret');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    history.replaceState({}, '', '/');
  });

  it.each([
    ['', 'direct'],
    ['not a url', 'other_site'],
    ['https://www.murphys-laws.com/browse', 'this_site'],
    ['https://gemini.google.com/app', 'ai_assistant'],
    ['https://chatgpt.com/', 'ai_assistant'],
    ['https://www.google.co.il/', 'search'],
    ['https://duckduckgo.com/', 'search'],
    ['https://t.co/abc', 'social'],
    ['https://mail.google.com/', 'other_site'],
  ])('classifies %s as %s', (referrer, source) => {
    expect(classifyReferrer(referrer)).toBe(source);
  });

  it('gives nothing before capture', () => {
    allow();
    expect(getEntryProperties()).toEqual({});
  });

  it('keeps the context in memory only until analytics is allowed, then stores it', () => {
    vi.spyOn(document, 'referrer', 'get').mockReturnValue('https://www.bing.com/');
    captureEntryContext();
    expect(getEntryProperties()).toEqual({});
    expect(window.sessionStorage.getItem(ENTRY_STORAGE_KEY)).toBeNull();

    allow();

    const expected = { entry_source: 'search', landing_path: '/law/a-law' };
    expect(getEntryProperties()).toEqual(expected);
    expect(JSON.parse(window.sessionStorage.getItem(ENTRY_STORAGE_KEY)!)).toEqual(expected);
  });

  it('keeps the first context of the session over a later page load', () => {
    allow();
    window.sessionStorage.setItem(ENTRY_STORAGE_KEY, JSON.stringify({ entry_source: 'social', landing_path: '/' }));
    captureEntryContext();
    expect(getEntryProperties()).toEqual({ entry_source: 'social', landing_path: '/' });
  });

  it.each(['{', 'null', '"text"', '{"entry_source":"nowhere","landing_path":"/"}', '{"entry_source":"search"}'])(
    'replaces an unusable stored value %s',
    (stored) => {
      allow();
      window.sessionStorage.setItem(ENTRY_STORAGE_KEY, stored);
      captureEntryContext();
      expect(getEntryProperties()).toEqual({ entry_source: 'direct', landing_path: '/law/a-law' });
    },
  );

  it('removes the stored context and stops giving it when analytics is withdrawn', () => {
    allow();
    captureEntryContext();
    refuse();
    expect(window.sessionStorage.getItem(ENTRY_STORAGE_KEY)).toBeNull();
    expect(getEntryProperties()).toEqual({});
  });

  it('keeps working in memory when session storage cannot be written', () => {
    allow();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    captureEntryContext();
    expect(getEntryProperties()).toEqual({ entry_source: 'direct', landing_path: '/law/a-law' });
  });
});
