import { describe, expect, it } from 'vitest';
import { vi, beforeEach } from 'vitest';
import { prerenderedContent, reloadForPrerender, resetLocaleHead } from '../src/utils/localized-page.ts';

describe('prerenderedContent', () => {
  it('returns the first element of the prerendered main', () => {
    const main = document.createElement('main');
    main.innerHTML = '<div id="page">Hola</div><p>x</p>';
    expect(prerenderedContent(main)?.id).toBe('page');
  });

  it('returns null without a prerendered main, or with an empty one', () => {
    expect(prerenderedContent(null)).toBeNull();
    expect(prerenderedContent(undefined)).toBeNull();
    expect(prerenderedContent(document.createElement('main'))).toBeNull();
  });

  it('returns null when the first element is not an HTML element', () => {
    const main = document.createElement('main');
    main.innerHTML = '<svg></svg>';
    expect(prerenderedContent(main)).toBeNull();
  });
});

describe('reloadForPrerender', () => {
  beforeEach(() => sessionStorage.clear());

  it('reloads once per address, then reports that it did not', () => {
    const reload = vi.fn();
    expect(reloadForPrerender('/es/about', reload)).toBe(true);
    expect(reloadForPrerender('/es/about', reload)).toBe(false);
    expect(reloadForPrerender('/es/privacy', reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('does not reload when storage is unavailable, so it cannot loop', () => {
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    const reload = vi.fn();
    expect(reloadForPrerender('/es/about', reload)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('reloads the page through location by default', () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } });
    expect(reloadForPrerender('/es/default')).toBe(true);
    Object.defineProperty(window, 'location', { configurable: true, value: original });
    expect(reload).toHaveBeenCalledOnce();
  });
});

describe('resetLocaleHead', () => {
  it('sets the document language back to English and drops og:locale', () => {
    document.documentElement.lang = 'es';
    document.head.innerHTML = '<meta property="og:locale" content="es_ES">';
    resetLocaleHead();
    expect(document.documentElement.lang).toBe('en');
    expect(document.querySelector('meta[property="og:locale"]')).toBeNull();
    resetLocaleHead();
  });
});
