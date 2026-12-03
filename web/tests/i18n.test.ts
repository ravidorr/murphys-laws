import { afterEach, describe, expect, it, vi } from 'vitest';
import { localizeTree, readChromeStrings, setChromeStrings, syncChromeStrings, t } from '../src/utils/i18n.ts';

function withScript(id: string, text: string | null): void {
  document.getElementById(id)?.remove();
  if (text === null) return;
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = id;
  script.textContent = text;
  document.head.appendChild(script);
}

afterEach(() => {
  setChromeStrings(null);
  withScript('chrome-strings', null);
  document.body.innerHTML = '';
});

describe('t', () => {
  it('is English by default and fills placeholders', () => {
    expect(t('nav.home')).toBe('Home');
    expect(t('footer.version', { version: '9.9' })).toBe('Version: 9.9');
  });

  it('uses the active strings and falls back to English for a key they lack', () => {
    setChromeStrings({ 'nav.home': 'Inicio' });
    expect(t('nav.home')).toBe('Inicio');
    expect(t('nav.browse')).toBe('Browse All Laws');
    setChromeStrings(null);
    expect(t('nav.home')).toBe('Home');
  });
});

describe('readChromeStrings and syncChromeStrings', () => {
  it('reads the strings the build inlined, ignoring non-string values', () => {
    withScript('chrome-strings', JSON.stringify({ 'nav.home': 'Inicio', bad: 3 }));
    expect(readChromeStrings()).toEqual({ 'nav.home': 'Inicio' });
  });

  it('returns null when there is no script, and says so when it is there but empty, broken, or not an object', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readChromeStrings()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    withScript('chrome-strings', '');
    expect(readChromeStrings()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    withScript('chrome-strings', '{');
    expect(readChromeStrings()).toBeNull();
    withScript('chrome-strings', '[]');
    expect(readChromeStrings()).toBeNull();
    withScript('chrome-strings', 'null');
    expect(readChromeStrings()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it('uses the inlined strings on a translated page and English everywhere else', () => {
    withScript('chrome-strings', JSON.stringify({ 'nav.home': 'Inicio' }));
    syncChromeStrings(true);
    expect(t('nav.home')).toBe('Inicio');
    syncChromeStrings(false);
    expect(t('nav.home')).toBe('Home');
  });
});

describe('localizeTree', () => {
  const markup = (): HTMLElement => {
    const root = document.createElement('div');
    root.innerHTML = '<a data-i18n="nav.home">Home</a><a data-i18n="nav.browse">Browse All Laws</a>'
      + '<input data-i18n-attrs="aria-label:search.label;placeholder:search.placeholder" aria-label="Search" placeholder="Search laws...">';
    return root;
  };

  it('leaves the English markup alone when no language is active', () => {
    const root = markup();
    const before = root.innerHTML;
    localizeTree(root);
    expect(root.innerHTML).toBe(before);
  });

  it('sets the text and attributes of the keys the language has, and keeps the English of the others', () => {
    setChromeStrings({ 'nav.home': 'Inicio', 'search.placeholder': 'Buscar...' });
    const root = markup();
    localizeTree(root);
    const [home, browse] = root.querySelectorAll('a');
    expect(home!.textContent).toBe('Inicio');
    expect(browse!.textContent).toBe('Browse All Laws');
    const input = root.querySelector('input')!;
    expect(input.getAttribute('placeholder')).toBe('Buscar...');
    expect(input.getAttribute('aria-label')).toBe('Search');
  });

  it('skips a malformed data-i18n-attrs pair and a key that is a name on Object.prototype', () => {
    setChromeStrings({ 'nav.home': 'Inicio' });
    const root = document.createElement('div');
    root.innerHTML = '<input data-i18n-attrs="placeholder;:nav.home;title:constructor;aria-label:nav.home" placeholder="P">';
    expect(() => localizeTree(root)).not.toThrow();
    const input = root.querySelector('input')!;
    expect(input.getAttribute('placeholder')).toBe('P');
    expect(input.hasAttribute('title')).toBe(false);
    expect(input.getAttribute('aria-label')).toBe('Inicio');
  });
});
