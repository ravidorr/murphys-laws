import { pagePath } from '../../../shared/i18n/alternates.ts';
import { splitLocalePath, type Locale } from '../../../shared/i18n/locales.ts';
import { t } from '../utils/i18n.ts';

/** The id of the JSON script the build puts in every page: which live locales have a translation of which page. */
export const LOCALE_PAGES_SCRIPT_ID = 'locale-pages';
/** localStorage key of the language the visitor chose in the switcher. */
export const LOCALE_CHOICE_KEY = 'murphys-law-locale';

export interface SwitcherLocale {
  code: string;
  nativeName: string;
  htmlLang: string;
  hreflang: string;
}

export interface LocalePagesManifest {
  /** Live locales, in the order the switcher lists them. */
  locales: SwitcherLocale[];
  /** English slug ("examples", "" for the home page and the language hubs) -> codes of the locales that have it. */
  pages: Record<string, string[]>;
}

export interface SwitcherLink {
  code: string;
  label: string;
  lang: string;
  hreflang: string;
  href: string;
  current: boolean;
}

function isManifest(value: unknown): value is LocalePagesManifest {
  if (typeof value !== 'object' || value === null) return false;
  const { locales, pages } = value as Partial<LocalePagesManifest>;
  return Array.isArray(locales) && typeof pages === 'object' && pages !== null
    && locales.every((locale) => typeof locale?.code === 'string' && typeof locale.nativeName === 'string' && typeof locale.htmlLang === 'string' && typeof locale.hreflang === 'string');
}

/** The manifest the build inlined into this page; null when there is none (the dev server) or it is damaged. */
export function readLocaleManifest(doc: Document = document): LocalePagesManifest | null {
  const text = doc.getElementById(LOCALE_PAGES_SCRIPT_ID)?.textContent;
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return isManifest(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const asLocale = (locale: SwitcherLocale): Locale => ({ ...locale, ogLocale: '', status: 'live' });

/**
 * The links of the switcher for a path: the English page and every live locale that has this page, each at its real
 * URL. Empty when the page has no translation, so the switcher is not shown for it.
 */
export function switcherLinks(manifest: LocalePagesManifest, pathname: string): SwitcherLink[] {
  const locales = manifest.locales.map(asLocale);
  const here = splitLocalePath(pathname, locales);
  const slug = here ? here.slug : pathname.replace(/^\/+|\/+$/g, '');
  const available = manifest.pages[slug] ?? [];
  const translated = locales.filter((locale) => available.includes(locale.code));
  if (translated.length === 0) return [];
  const currentCode = here?.locale.code ?? 'en';
  return [
    { code: 'en', label: 'English', lang: 'en', hreflang: 'en', href: pagePath(slug), current: currentCode === 'en' },
    ...translated.map((locale): SwitcherLink => ({
      code: locale.code,
      label: locale.nativeName,
      lang: locale.htmlLang,
      hreflang: locale.hreflang,
      href: pagePath(slug, locale),
      current: currentCode === locale.code
    }))
  ];
}

/** Remembers an explicit choice, only as a convenience: nothing reads it to redirect. */
export function rememberLocaleChoice(code: string): void {
  try {
    localStorage.setItem(LOCALE_CHOICE_KEY, code);
  } catch {
    // Storage is unavailable (private mode, blocked site data): the choice is simply not remembered
  }
}

export function getRememberedLocale(): string | null {
  try {
    return localStorage.getItem(LOCALE_CHOICE_KEY);
  } catch {
    return null;
  }
}

/**
 * A labelled list of links, one per language, each to the real URL of this page in that language (an ordinary
 * navigation, never a redirect). The current language is marked with aria-current, and every name carries its own
 * lang. Null when there is nothing to switch to.
 */
export function LanguageSwitcher({ pathname = location.pathname, doc = document }: { pathname?: string; doc?: Document } = {}): HTMLElement | null {
  const manifest = readLocaleManifest(doc);
  const links = manifest ? switcherLinks(manifest, pathname) : [];
  if (links.length === 0) return null;

  const nav = doc.createElement('nav');
  nav.className = 'language-switcher';
  nav.setAttribute('aria-label', t('language.label'));
  const list = doc.createElement('ul');
  list.className = 'language-switcher-list';
  for (const link of links) {
    const item = doc.createElement('li');
    const anchor = doc.createElement('a');
    anchor.href = link.href;
    anchor.lang = link.lang;
    anchor.hreflang = link.hreflang;
    anchor.dataset['locale'] = link.code;
    anchor.textContent = link.label;
    if (link.current) {
      anchor.setAttribute('aria-current', 'page');
      anchor.classList.add('is-current');
    }
    item.appendChild(anchor);
    list.appendChild(item);
  }
  nav.appendChild(list);
  nav.addEventListener('click', (event) => {
    const code = (event.target as Element).closest<HTMLElement>('a[data-locale]')?.dataset['locale'];
    if (code) rememberLocaleChoice(code);
  });
  return nav;
}
