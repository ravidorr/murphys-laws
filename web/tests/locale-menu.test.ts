import { afterEach, describe, expect, it, vi } from 'vitest';
import { LocaleMenu } from '../src/components/locale-menu.ts';
import { languageAnchor, LOCALE_CHOICE_KEY, switcherLinks, type LocalePagesManifest } from '../src/components/language-switcher.ts';
import { announcePopupOpen, closeOnOtherPopup } from '../src/utils/header-popups.ts';
import { setChromeStrings } from '../src/utils/i18n.ts';
import { LOCALES } from '../../shared/i18n/locales.ts';
import type { CleanableElement } from '../src/types/app.d.ts';

// Every real locale, forced live here only: the status flags in locales.ts are not touched
const manifest: LocalePagesManifest = {
  locales: LOCALES.map(({ code, nativeName, htmlLang, hreflang }) => ({ code, nativeName, htmlLang, hreflang })),
  pages: { '': LOCALES.map((locale) => locale.code), examples: ['de', 'ja'] }
};

function putManifest(json: unknown | null): void {
  document.getElementById('locale-pages')?.remove();
  if (json === null) return;
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = 'locale-pages';
  script.textContent = JSON.stringify(json);
  document.head.appendChild(script);
}

function mount(pathname: string): { menu: HTMLDivElement; toggle: HTMLButtonElement; panel: HTMLElement; options: HTMLAnchorElement[] } {
  putManifest(manifest);
  const menu = LocaleMenu({ pathname })!;
  document.body.appendChild(menu);
  const toggle = menu.querySelector<HTMLButtonElement>('#locale-toggle')!;
  const panel = menu.querySelector<HTMLElement>('#locale-panel')!;
  return { menu, toggle, panel, options: Array.from(menu.querySelectorAll<HTMLAnchorElement>('a.locale-option')) };
}

afterEach(() => {
  putManifest(null);
  setChromeStrings(null);
  localStorage.clear();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('switcherLinks with hubFallback', () => {
  it('links the same page in a language that has it, and the hub of one that does not', () => {
    const links = switcherLinks(manifest, '/examples', { hubFallback: true });
    expect(links).toHaveLength(9);
    expect(links.find((link) => link.code === 'de')!.href).toBe('/de/examples');
    expect(links.find((link) => link.code === 'ja')!.href).toBe('/ja/examples');
    expect(links.find((link) => link.code === 'es')!.href).toBe('/es');
    expect(links.find((link) => link.code === 'en')).toMatchObject({ href: '/examples', current: true });
  });

  it('lists every live language on a page that has no translation at all, each at its hub', () => {
    const hrefs = switcherLinks(manifest, '/law/437', { hubFallback: true }).map((link) => link.href);
    expect(hrefs).toEqual(['/law/437', '/zh', '/es', '/id', '/pt', '/fr', '/ja', '/ru', '/de']);
  });

  it('keeps the current page when changing between two languages, and goes back to the English page', () => {
    const links = switcherLinks(manifest, '/de/examples', { hubFallback: true });
    expect(links.find((link) => link.code === 'en')!.href).toBe('/examples');
    expect(links.find((link) => link.code === 'de')).toMatchObject({ href: '/de/examples', current: true });
    expect(links.find((link) => link.code === 'ja')!.href).toBe('/ja/examples');
    expect(links.find((link) => link.code === 'fr')!.href).toBe('/fr');
  });

  it('keeps the current language on a page that has no translation, and sends the others to their hub', () => {
    const links = switcherLinks(manifest, '/de/law/437', { hubFallback: true });
    expect(links.find((link) => link.code === 'de')).toMatchObject({ href: '/de/law/437', current: true });
    expect(links.find((link) => link.code === 'en')!.href).toBe('/law/437');
    expect(links.find((link) => link.code === 'fr')!.href).toBe('/fr');
    expect(switcherLinks(manifest, '/de', { hubFallback: true }).find((link) => link.code === 'de')).toMatchObject({ href: '/de', current: true });
  });

  it('lists a language without the page only when it has a hub', () => {
    const partial: LocalePagesManifest = { locales: manifest.locales, pages: { '': ['de'], examples: ['ja'] } };
    expect(switcherLinks(partial, '/law/437', { hubFallback: true }).map((link) => link.href)).toEqual(['/law/437', '/de']);
    expect(switcherLinks(partial, '/examples', { hubFallback: true }).map((link) => link.href)).toEqual(['/examples', '/ja/examples', '/de']);
    const noHubs: LocalePagesManifest = { locales: manifest.locales, pages: {} };
    expect(switcherLinks(noHubs, '/law/437', { hubFallback: true })).toEqual([]);
  });

  it('does not change the footer rule: without the option a page without a translation offers nothing', () => {
    expect(switcherLinks(manifest, '/law/437')).toEqual([]);
  });
});

describe('LocaleMenu', () => {
  it('is null without a manifest, and with no live language', () => {
    expect(LocaleMenu({ pathname: '/' })).toBeNull();
    putManifest({ locales: [], pages: {} });
    expect(LocaleMenu({ pathname: '/' })).toBeNull();
  });

  it('is a closed icon button named with the current language, and a list of nine real links', () => {
    const { toggle, panel, options } = mount('/de/examples');
    expect(toggle.getAttribute('aria-label')).toBe('Language: Deutsch');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBe('locale-panel');
    // A disclosure of links, not a menu: aria-haspopup would promise menu keys the panel does not have
    expect(toggle.hasAttribute('aria-haspopup')).toBe(false);
    expect(toggle.querySelector('svg[data-icon-name="globe"]')).not.toBeNull();
    expect(toggle.textContent).toBe('');
    expect(panel.hidden).toBe(true);
    expect(options.map((option) => option.textContent)).toEqual(['English', '简体中文', 'Español', 'Bahasa Indonesia', 'Português', 'Français', '日本語', 'Русский', 'Deutsch']);
    expect(options.map((option) => option.getAttribute('href'))).toEqual(['/examples', '/zh', '/es', '/id', '/pt', '/fr', '/ja/examples', '/ru', '/de/examples']);
    // Each name carries its own language, as the locale list spells it (zh-Hans, not zh)
    expect(options.map((option) => `${option.lang}:${option.hreflang}`)).toEqual(['en:en', 'zh-Hans:zh-Hans', 'es:es', 'id:id', 'pt:pt', 'fr:fr', 'ja:ja', 'ru:ru', 'de:de']);
  });

  it('marks only the current language, with aria-current and a check mark', () => {
    const { options } = mount('/ja');
    const current = options.filter((option) => option.getAttribute('aria-current') === 'page');
    expect(current.map((option) => option.dataset['locale'])).toEqual(['ja']);
    expect(current[0]!.classList.contains('is-current')).toBe(true);
    expect(options.filter((option) => option.querySelector('.locale-check')).map((option) => option.dataset['locale'])).toEqual(['ja']);
    expect(current[0]!.querySelector('.locale-check')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('names the button in the translated interface language when the page has strings', () => {
    setChromeStrings({ 'language.menu_button': 'Sprache: {language}' });
    expect(mount('/de').toggle.getAttribute('aria-label')).toBe('Sprache: Deutsch');
  });

  it('opens and closes on click, keeping focus on the button', () => {
    const { toggle, panel } = mount('/');
    toggle.focus();
    toggle.click();
    expect(panel.hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(toggle);
    toggle.click();
    expect(panel.hidden).toBe(true);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on Escape and returns focus to the button, and ignores Escape when closed', () => {
    const { toggle, panel, options } = mount('/');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(panel.hidden).toBe(true);
    toggle.click();
    options[2]!.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(panel.hidden).toBe(true);
  });

  it('closes on a click outside and stays open on a click inside', () => {
    const { toggle, panel, menu } = mount('/');
    toggle.click();
    menu.querySelector('.locale-panel-list')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(panel.hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(panel.hidden).toBe(true);
  });

  it('closes when focus leaves the menu, not while it moves inside it', () => {
    const { toggle, panel, options } = mount('/');
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    toggle.click();
    options[0]!.focus();
    options[0]!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: options[1]! }));
    expect(panel.hidden).toBe(false);
    options[0]!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(panel.hidden).toBe(false);
    options[0]!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    expect(panel.hidden).toBe(true);
  });

  it('walks the links with the arrow keys, Home and End, wrapping, and enters the list with ArrowDown', () => {
    const { toggle, panel, options } = mount('/');
    toggle.focus();
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(options[0]);
    const press = (key: string) => options.find((option) => option === document.activeElement)!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    press('ArrowDown');
    expect(document.activeElement).toBe(options[1]);
    press('ArrowUp');
    press('ArrowUp');
    expect(document.activeElement).toBe(options[8]);
    press('ArrowDown');
    expect(document.activeElement).toBe(options[0]);
    press('End');
    expect(document.activeElement).toBe(options[8]);
    press('Home');
    expect(document.activeElement).toBe(options[0]);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    options[0]!.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    // ArrowDown on an open menu does not reopen it, and other keys on the button do nothing
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(panel.hidden).toBe(false);
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    expect(panel.hidden).toBe(false);
  });

  it('remembers a click on a language, only as a convenience, and does not stop the navigation', () => {
    const { options } = mount('/');
    const link = options.find((option) => option.dataset['locale'] === 'fr')!;
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(localStorage.getItem(LOCALE_CHOICE_KEY)).toBe('fr');
    expect(click.defaultPrevented).toBe(false);
    localStorage.clear();
    // A click on the panel that is not on a link remembers nothing
    document.querySelector('.locale-panel')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(localStorage.getItem(LOCALE_CHOICE_KEY)).toBeNull();
  });

  it('closes when another header popup opens, and stops listening after cleanup', () => {
    const { menu, toggle, panel } = mount('/');
    toggle.click();
    announcePopupOpen('nav');
    expect(panel.hidden).toBe(true);
    toggle.click();
    announcePopupOpen('locale');
    expect(panel.hidden).toBe(false);
    (menu as CleanableElement).cleanup!();
    announcePopupOpen('export');
    expect(panel.hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(panel.hidden).toBe(false);
  });

  it('announces its opening to the other popups', () => {
    const { toggle } = mount('/');
    const closeOther = vi.fn();
    const stop = closeOnOtherPopup('nav', closeOther);
    toggle.click();
    expect(closeOther).toHaveBeenCalledTimes(1);
    // Closing announces nothing
    toggle.click();
    expect(closeOther).toHaveBeenCalledTimes(1);
    toggle.click();
    expect(closeOther).toHaveBeenCalledTimes(2);
    stop();
    toggle.click();
    toggle.click();
    expect(closeOther).toHaveBeenCalledTimes(2);
  });

  it('closes on Escape while focus is on the button, and ArrowDown on an open menu focuses the first link', () => {
    const { toggle, panel, options } = mount('/');
    toggle.click();
    toggle.focus();
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(options[0]);
    toggle.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });

  it('never throws on a damaged manifest and is simply not there', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    document.getElementById('locale-pages')?.remove();
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'locale-pages';
    script.textContent = '{';
    document.head.appendChild(script);
    expect(LocaleMenu({ pathname: '/' })).toBeNull();
  });

  it('writes a link only for a safe same-site path', () => {
    const link = { code: 'xx', label: 'Xxish', lang: 'xx', hreflang: 'xx', href: '/xx', current: false };
    expect(languageAnchor(link)!.getAttribute('href')).toBe('/xx');
    expect(languageAnchor({ ...link, href: '//evil.example' })).toBeNull();
    expect(languageAnchor({ ...link, href: 'https://evil.example' })).toBeNull();
  });
});
