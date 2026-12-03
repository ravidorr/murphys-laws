import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Header } from '../src/components/header.ts';
import { Footer } from '../src/components/footer.ts';
import { SearchAutocomplete } from '../src/components/search-autocomplete.ts';
import { setChromeStrings, syncChromeStrings } from '../src/utils/i18n.ts';
import catalog from '../../shared/content-i18n/chrome.en.json';

vi.mock('../src/utils/feature-flags.ts', () => ({ isFavoritesEnabled: vi.fn(() => true) }));
vi.mock('../src/components/search-autocomplete.ts', () => ({ SearchAutocomplete: vi.fn(() => ({ cleanup: vi.fn() })) }));

function putScript(id: string, json: unknown): void {
  document.getElementById(id)?.remove();
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = id;
  script.textContent = JSON.stringify(json);
  document.head.appendChild(script);
}

const header = (): HTMLElement => Header({ onSearch: vi.fn(), onNavigate: vi.fn(), currentPage: 'home' });

beforeEach(() => { vi.mocked(SearchAutocomplete).mockClear(); });
afterEach(() => {
  setChromeStrings(null);
  document.getElementById('chrome-strings')?.remove();
  document.body.innerHTML = '';
});

describe('the header with translated interface strings', () => {
  it('still attaches search autocomplete when the search label is translated', () => {
    setChromeStrings({ 'search.label': 'Buscar leyes', 'search.placeholder': 'Buscar...' });
    const element = header();
    expect(element.querySelector('input[name="search"]')).not.toBeNull();
    expect(element.querySelector('input[name="search"]')!.getAttribute('aria-label')).not.toBe('Search');
    expect(SearchAutocomplete).toHaveBeenCalledTimes(1);
  });

  it('builds the favorites link with text, so a string with markup is never parsed as HTML', () => {
    setChromeStrings({ 'nav.favorites': '<img src=x onerror=alert(1)>' });
    const element = header();
    const link = element.querySelector<HTMLElement>('[data-nav="favorites"]')!;
    expect(link.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(element.querySelector('img')).toBeNull();
  });
});

describe('moving between a translated route and an English route', () => {
  const translatedPage = (): void => putScript('chrome-strings', { 'nav.favorites': 'Favoritos', 'footer.version': 'Versión {version}' });
  const favorites = (): string => header().querySelector('[data-nav="favorites"]')!.textContent!;

  it('does not leak the strings of a prerendered translated page into an English route, and returns on going back', () => {
    translatedPage();
    syncChromeStrings(true);
    expect(favorites()).toBe('Favoritos');
    expect(Footer({ onNavigate: vi.fn() }).textContent).toContain('Versión');

    // The stale script is still in the document, as it is after a client-side navigation
    syncChromeStrings(false);
    expect(document.getElementById('chrome-strings')).not.toBeNull();
    expect(favorites()).toBe(catalog['nav.favorites']);
    expect(Footer({ onNavigate: vi.fn() }).textContent).not.toContain('Versión');

    syncChromeStrings(true);
    expect(favorites()).toBe('Favoritos');
  });
});
