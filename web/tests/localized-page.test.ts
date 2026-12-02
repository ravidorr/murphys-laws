import { describe, expect, it } from 'vitest';
import { vi, beforeEach } from 'vitest';
import { prerenderedContent, clearReloadMarker, reloadForPrerender, resetLocaleHead } from '../src/utils/localized-page.ts';

describe('prerenderedContent', () => {
  const mainWith = (html: string): HTMLElement => {
    const main = document.createElement('main');
    main.innerHTML = html;
    return main;
  };

  it('returns the build\'s wrapper when it is for the locale of the address', () => {
    const main = mainWith('<div id="page" data-locale-page="es">Hola</div><p>x</p>');
    expect(prerenderedContent(main, '/es/about')?.id).toBe('page');
  });

  it('returns null without a prerendered main, or with an empty one', () => {
    expect(prerenderedContent(null, '/es/about')).toBeNull();
    expect(prerenderedContent(undefined, '/es/about')).toBeNull();
    expect(prerenderedContent(document.createElement('main'), '/es/about')).toBeNull();
  });

  it('returns null for markup that is not a translated page: loading text, a wrong locale, a non-locale address, an SVG', () => {
    expect(prerenderedContent(mainWith('<p class="loading-message">Loading the archive…</p>'), '/es/about')).toBeNull();
    expect(prerenderedContent(mainWith('<div data-locale-page="de">x</div>'), '/es/about')).toBeNull();
    expect(prerenderedContent(mainWith('<div data-locale-page="es">x</div>'), '/about')).toBeNull();
    expect(prerenderedContent(mainWith('<svg></svg>'), '/es/about')).toBeNull();
  });

  it('reads the address from the location by default', () => {
    history.replaceState(null, '', '/es/about');
    expect(prerenderedContent(mainWith('<div data-locale-page="es">x</div>'))).not.toBeNull();
    history.replaceState(null, '', '/');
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

describe('clearReloadMarker', () => {
  beforeEach(() => sessionStorage.clear());

  it('lets a later visit to the same address reload again', () => {
    const reload = vi.fn();
    reloadForPrerender('/es/about', reload);
    clearReloadMarker('/es/about');
    expect(reloadForPrerender('/es/about', reload)).toBe(true);
  });

  it('ignores unavailable storage', () => {
    const spy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => clearReloadMarker('/es/about')).not.toThrow();
    spy.mockRestore();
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
