import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LanguageSwitcher, LOCALE_CHOICE_KEY, readLocaleManifest, SAFE_PATH, sameSitePath, rememberLocaleChoice, switcherLinks, type LocalePagesManifest
} from '../src/components/language-switcher.ts';
import { Footer } from '../src/components/footer.ts';
import { setChromeStrings, syncChromeStrings } from '../src/utils/i18n.ts';
import { buildLocaleManifest, injectJsonScript } from '../scripts/locale-pages.ts';
import { resolveTranslations, type EnglishPage } from '../../shared/i18n/translations.ts';
import { serializeFrontMatter } from '../../shared/i18n/front-matter.ts';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import type { Locale } from '../../shared/i18n/locales.ts';

// A locale that is not in the real list: the switcher reads the manifest, so it needs no change for a new language.
const xx: Locale = { code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', ogLocale: 'xx_XX', hreflang: 'xx-Latn', status: 'live' };
const english: EnglishPage[] = [{ slug: 'examples/tech', file: 'examples-tech.md', raw: '# T\n\nText.\n' }, { slug: 'about', file: 'about.md', raw: '# A\n\nText.\n' }];
const manifest: LocalePagesManifest = {
  locales: [{ code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', hreflang: 'xx-Latn' }, { code: 'zz', nativeName: 'Zzish', htmlLang: 'zz', hreflang: 'zz' }],
  pages: { '': ['xx'], 'examples/tech': ['xx', 'zz'] }
};

function putScript(id: string, json: unknown | null): void {
  document.getElementById(id)?.remove();
  if (json === null) return;
  const script = document.createElement('script');
  script.type = 'application/json';
  script.id = id;
  script.textContent = typeof json === 'string' ? json : JSON.stringify(json);
  document.head.appendChild(script);
}

afterEach(() => {
  putScript('locale-pages', null);
  putScript('chrome-strings', null);
  setChromeStrings(null);
  localStorage.clear();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('readLocaleManifest', () => {
  it('reads the manifest of the page', () => {
    putScript('locale-pages', manifest);
    expect(readLocaleManifest()).toEqual(manifest);
  });

  it('is null without a manifest, with broken text or with the wrong shape', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(readLocaleManifest()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    putScript('locale-pages', '{');
    expect(readLocaleManifest()).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    for (const bad of ['null', '[]', '{"locales":1,"pages":{}}', '{"locales":[],"pages":null}', '{"locales":[{"code":"x"}],"pages":{}}', '{"locales":[null],"pages":{}}', '{"locales":[],"pages":{"a":"xx"}}', '{"locales":[],"pages":{"a":[1]}}', '{"locales":[],"pages":[]}']) {
      putScript('locale-pages', bad);
      expect(readLocaleManifest()).toBeNull();
    }
  });
});

describe('switcherLinks', () => {
  it('links an English page to its translations at their real URLs, marking English as current', () => {
    expect(switcherLinks(manifest, '/examples/tech')).toEqual([
      { code: 'en', label: 'English', lang: 'en', hreflang: 'en', href: '/examples/tech', current: true },
      { code: 'xx', label: 'Xxish', lang: 'xx-Latn', hreflang: 'xx-Latn', href: '/xx/examples/tech', current: false },
      { code: 'zz', label: 'Zzish', lang: 'zz', hreflang: 'zz', href: '/zz/examples/tech', current: false }
    ]);
  });

  it('marks the language of a translated page and links back to the English page', () => {
    const links = switcherLinks(manifest, '/xx/examples/tech/');
    expect(links.map((link) => `${link.code}:${link.href}:${link.current}`)).toEqual(['en:/examples/tech:false', 'xx:/xx/examples/tech:true', 'zz:/zz/examples/tech:false']);
  });

  it('treats the home page and a language hub as one page', () => {
    expect(switcherLinks(manifest, '/').map((link) => link.href)).toEqual(['/', '/xx']);
    expect(switcherLinks(manifest, '/xx').map((link) => `${link.href}:${link.current}`)).toEqual(['/:false', '/xx:true']);
  });

  it('never links outside the site, whatever the manifest or the address holds', () => {
    const hostile = { locales: [{ code: '/evil.example', nativeName: 'X', htmlLang: 'x', hreflang: 'x' }, ...manifest.locales], pages: { '': ['/evil.example', 'xx'], 'a b': ['xx'] } };
    expect(switcherLinks(hostile, '/').map((link) => link.href)).toEqual(['/', '/xx']);
    expect(switcherLinks(hostile, '/a b')).toEqual([]);
    // A protocol-relative address: the locale code "/evil" makes the href "//evil", which must be dropped, leaving English alone, so no switcher
    const protocolRelative = { locales: [{ code: '/evil', nativeName: 'X', htmlLang: 'x', hreflang: 'x' }], pages: { '': ['/evil'] } };
    expect(switcherLinks(protocolRelative, '/')).toEqual([]);
  });

  it('offers nothing for a page without a translation, or in a locale that has none of it', () => {
    expect(switcherLinks(manifest, '/browse')).toEqual([]);
    expect(switcherLinks(manifest, '/zz/about')).toEqual([]);
    expect(switcherLinks(manifest, '/xx/browse')).toEqual([]);
  });
});

describe('LanguageSwitcher', () => {
  it('is null without a manifest and on a page that has no translation', () => {
    expect(LanguageSwitcher({ pathname: '/examples/tech' })).toBeNull();
    putScript('locale-pages', manifest);
    expect(LanguageSwitcher({ pathname: '/browse' })).toBeNull();
  });

  it('renders a labelled list of links with lang and hreflang, and aria-current on the current one', () => {
    putScript('locale-pages', manifest);
    const nav = LanguageSwitcher({ pathname: '/xx/examples/tech' })!;
    expect(nav.tagName).toBe('NAV');
    expect(nav.getAttribute('aria-label')).toBe('Language');
    const links = [...nav.querySelectorAll('a')];
    expect(links.map((a) => `${a.textContent}|${a.getAttribute('href')}|${a.lang}|${a.hreflang}`)).toEqual([
      'English|/examples/tech|en|en', 'Xxish|/xx/examples/tech|xx-Latn|xx-Latn', 'Zzish|/zz/examples/tech|zz|zz'
    ]);
    expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, 'page', null]);
    expect(links[1]!.classList.contains('is-current')).toBe(true);
  });

  it('remembers a click on a language as a convenience, and does not stop the navigation', () => {
    putScript('locale-pages', manifest);
    const nav = LanguageSwitcher({ pathname: '/examples/tech' })!;
    document.body.appendChild(nav);
    localStorage.setItem(LOCALE_CHOICE_KEY, 'zz');
    // A click that is not on a language link changes nothing
    nav.querySelector('ul')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(localStorage.getItem(LOCALE_CHOICE_KEY)).toBe('zz');
    const toXx = new MouseEvent('click', { bubbles: true, cancelable: true });
    nav.querySelector('a[data-locale="xx"]')!.dispatchEvent(toXx);
    expect(toXx.defaultPrevented).toBe(false);
    expect(localStorage.getItem(LOCALE_CHOICE_KEY)).toBe('xx');
    const toEnglish = new MouseEvent('click', { bubbles: true, cancelable: true });
    nav.querySelector('a[data-locale="en"]')!.dispatchEvent(toEnglish);
    expect(toEnglish.defaultPrevented).toBe(false);
    expect(localStorage.getItem(LOCALE_CHOICE_KEY)).toBe('en');
  });
});

describe('links that are not safe', () => {
  const unsafe = (code: string): LocalePagesManifest => ({ locales: [{ code, nativeName: 'N', htmlLang: 'x', hreflang: 'x' }], pages: { examples: [code] } });

  it.each(['..', '.', '?', '#', '\\', '%2f', ':', 'a:b', '\u0000', '', 'a b', '/', 'x/..', 'javascript:alert(1)'])('drops the link of the locale code %j, and with it the switcher', (code) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(switcherLinks(unsafe(code), '/examples')).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('dropped 1 link'));
  });

  it.each(['/examples', '/xx/a.b', '/a/b-c_d~e', '/'])('keeps %s', (href) => {
    expect(SAFE_PATH.test(href)).toBe(true);
  });

  it.each(['//evil.test', '/a/../b', '/./a', '/a/..', '/a?b', 'https://x.test/', '/a#b', '/a b', ''])('rejects %j', (href) => {
    expect(SAFE_PATH.test(href)).toBe(false);
  });

  it('writes a safe path as it is and the home page for anything else', () => {
    expect(sameSitePath('/xx/examples')).toBe('/xx/examples');
    expect(sameSitePath('//evil.test')).toBe('/');
    expect(sameSitePath('javascript:alert(1)')).toBe('/');
  });

  it('keeps the safe links when only one is dropped, and shows nothing when only English would be left', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mixed: LocalePagesManifest = {
      locales: [{ code: 'xx', nativeName: 'X', htmlLang: 'x', hreflang: 'x' }, { code: '..', nativeName: 'D', htmlLang: 'd', hreflang: 'd' }],
      pages: { examples: ['xx', '..'] }
    };
    expect(switcherLinks(mixed, '/examples').map((link) => link.code)).toEqual(['en', 'xx']);
    // The English link itself is unsafe (a slug with a space): the one safe translation is not enough to switch between
    expect(switcherLinks({ locales: manifest.locales, pages: { 'a b': ['xx'] } }, '/a b')).toEqual([]);
  });

  it('does not list a locale that calls itself "en" next to the English link', () => {
    expect(switcherLinks(unsafe('en'), '/examples')).toEqual([]);
  });

  it('renders a native name as text, never as markup', () => {
    putScript('locale-pages', { ...manifest, locales: [{ ...manifest.locales[0]!, nativeName: '<img src=x onerror=alert(1)>' }, manifest.locales[1]!] });
    const nav = LanguageSwitcher({ pathname: '/examples/tech' })!;
    expect(nav.querySelector('img')).toBeNull();
    expect(nav.querySelector('a[data-locale="xx"]')!.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('slugs that are names on Object.prototype', () => {
  it('have no translation and do not crash the switcher', () => {
    for (const slug of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
      expect(switcherLinks(manifest, `/${slug}`)).toEqual([]);
      expect(switcherLinks(manifest, `/xx/${slug}`)).toEqual([]);
    }
    putScript('locale-pages', manifest);
    expect(LanguageSwitcher({ pathname: '/constructor' })).toBeNull();
  });

  it('reads a manifest whose JSON has a __proto__ page without polluting anything', () => {
    putScript('locale-pages', '{"locales":[],"pages":{"__proto__":["xx"]}}');
    expect(readLocaleManifest()).not.toBeNull();
    expect(({} as Record<string, unknown>)['xx']).toBeUndefined();
  });
});

describe('remembering the choice', () => {
  it('survives storage that throws', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(() => rememberLocaleChoice('xx')).not.toThrow();
  });
});

// The fixture locale through the build's own manifest, the footer and the fallback, with no part naming "xx".
describe('a fixture locale in the footer', () => {
  const files = english.map((page) => ({
    dir: 'xx', fileName: page.file,
    raw: `${serializeFrontMatter({ locale: 'xx', slug: page.slug, source_file: page.file, source_hash: hashSourceText(page.raw), source_version: '1', translated_by: 'A', reviewed_by: 'R', reviewed_on: '2026-12-01', title: 'T', description: 'D' })}# Hola\n`
  }));
  const built = buildLocaleManifest(resolveTranslations(files, { locales: [xx], english }))!;

  function mountFooter(pathname: string): HTMLElement {
    const doc = new DOMParser().parseFromString(injectJsonScript('<html><head></head><body></body></html>', 'locale-pages', built), 'text/html');
    putScript('locale-pages', doc.getElementById('locale-pages')!.textContent);
    Object.defineProperty(window, 'location', { value: { ...window.location, pathname }, configurable: true, writable: true });
    return Footer({ onNavigate: () => {}, hideAds: true });
  }

  afterEach(() => {
    Object.defineProperty(window, 'location', { value: new URL('http://localhost/'), configurable: true, writable: true });
  });

  it('shows the switcher on a translated page and translates what the locale has, in English for the rest', () => {
    putScript('chrome-strings', { 'footer.about': 'Acerca de', 'footer.version': 'Versión: {version}' });
    syncChromeStrings(true);
    const footer = mountFooter('/xx/about');
    expect(footer.querySelector('[data-nav="about"]')!.textContent).toBe('Acerca de');
    expect(footer.querySelector('[data-nav="terms"]')!.textContent).toBe('Terms of Service');
    expect(footer.querySelector('[data-app-version]')!.textContent).toMatch(/^Versión: /);
    const switcher = footer.querySelector('nav.language-switcher')!;
    expect([...switcher.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/about', '/xx/about']);
    expect(switcher.querySelector('[aria-current="page"]')!.textContent).toBe('Xxish');
  });

  it('shows English chrome, and the way to the translation, on the English page', () => {
    const footer = mountFooter('/about');
    expect(footer.querySelector('[data-nav="about"]')!.textContent).toBe('About');
    expect(footer.querySelector('nav.language-switcher a[href="/xx/about"]')).not.toBeNull();
    expect(footer.querySelector('nav.language-switcher [aria-current="page"]')!.textContent).toBe('English');
  });

  it('shows no switcher on a page that has no translation', () => {
    expect(mountFooter('/browse').querySelector('.language-switcher')).toBeNull();
  });
});
