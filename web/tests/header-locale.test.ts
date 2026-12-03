import { afterEach, describe, expect, it, vi } from 'vitest';
import { Header } from '../src/components/header.ts';
import { setExportContent, resetExportContext } from '../src/utils/export-context.ts';
import { announcePopupOpen } from '../src/utils/header-popups.ts';
import type { CleanableElement } from '../src/types/app.d.ts';

vi.mock('../src/utils/theme.ts', () => ({
  getTheme: vi.fn(() => 'auto'),
  cycleTheme: vi.fn(() => 'light'),
  getEffectiveTheme: vi.fn(() => 'light'),
  getThemeIcon: vi.fn(() => 'sunMoon'),
  getThemeLabel: vi.fn(() => 'Theme: Auto. Click for light mode'),
  getThemeTooltip: vi.fn(() => 'Auto mode'),
  initTheme: vi.fn()
}));

function putManifest(json: unknown | null): void {
  document.getElementById('locale-pages')?.remove();
  if (json === null) return;
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = 'locale-pages';
  script.textContent = JSON.stringify(json);
  document.head.appendChild(script);
}

const manifest = {
  locales: [{ code: 'de', nativeName: 'Deutsch', htmlLang: 'de', hreflang: 'de' }],
  pages: { '': ['de'] }
};

function mountHeader(): HTMLElement {
  const header = Header({ onSearch: () => {}, onNavigate: () => {} });
  document.body.appendChild(header);
  return header;
}

afterEach(() => {
  putManifest(null);
  resetExportContext();
  document.body.innerHTML = '';
});

describe('the language menu in the header', () => {
  it('is not there when there is nothing to switch to', () => {
    const header = mountHeader();
    expect(header.querySelector('.locale-menu-container')).toBeNull();
    // The rest of the header is unchanged
    expect(header.querySelector('#theme-toggle')).not.toBeNull();
  });

  it('sits between the download button and the theme toggle', () => {
    putManifest(manifest);
    const header = mountHeader();
    const actions = Array.from(header.querySelector('.header-utility-actions')!.children);
    const order = actions.map((element) => (element.classList.contains('export-menu-container') ? 'export' : element.classList.contains('locale-menu-container') ? 'locale' : element.id));
    expect(order.filter((name) => ['export', 'locale', 'theme-toggle'].includes(name))).toEqual(['export', 'locale', 'theme-toggle']);
  });

  it('is the only popup open: opening the main menu or the download menu closes it, and the other way round', () => {
    putManifest(manifest);
    setExportContent({ type: 'content' as never, title: 'Page', data: { text: 'x' } as never });
    const header = mountHeader();
    const localeToggle = header.querySelector<HTMLButtonElement>('#locale-toggle')!;
    const localePanel = header.querySelector<HTMLElement>('#locale-panel')!;
    const navToggle = header.querySelector<HTMLButtonElement>('#nav-menu-toggle')!;
    const navDropdown = header.querySelector<HTMLElement>('#nav-dropdown')!;
    const exportToggle = header.querySelector<HTMLButtonElement>('#export-toggle')!;
    const exportDropdown = header.querySelector<HTMLElement>('#export-dropdown')!;

    localeToggle.click();
    expect(localePanel.hidden).toBe(false);
    navToggle.click();
    expect(navDropdown.classList.contains('open')).toBe(true);
    expect(localePanel.hidden).toBe(true);

    localeToggle.click();
    expect(navDropdown.classList.contains('open')).toBe(false);
    expect(navToggle.getAttribute('aria-expanded')).toBe('false');

    expect(localePanel.hidden).toBe(false);
    exportToggle.click();
    expect(exportDropdown.hidden).toBe(false);
    expect(localePanel.hidden).toBe(true);

    navToggle.click();
    expect(exportDropdown.hidden).toBe(true);
    exportToggle.click();
    expect(navDropdown.classList.contains('open')).toBe(false);

    localeToggle.click();
    expect(exportDropdown.hidden).toBe(true);
    expect(localePanel.hidden).toBe(false);
  });

  it('is cleaned up with the header', () => {
    putManifest(manifest);
    const header = mountHeader();
    const localePanel = header.querySelector<HTMLElement>('#locale-panel')!;
    header.querySelector<HTMLButtonElement>('#locale-toggle')!.click();
    (header as CleanableElement).cleanup!();
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    announcePopupOpen('nav');
    expect(localePanel.hidden).toBe(false);
  });
});
