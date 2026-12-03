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
  return Array.isArray(locales) && typeof pages === 'object' && pages !== null && !Array.isArray(pages)
    && Object.values(pages).every((codes) => Array.isArray(codes) && codes.every((code) => typeof code === 'string'))
    && locales.every((locale) => typeof locale?.code === 'string' && typeof locale.nativeName === 'string' && typeof locale.htmlLang === 'string' && typeof locale.hreflang === 'string');
}

/**
 * The manifest the build inlined into this page. Null and silent only when there is none (the dev server); a manifest
 * that is there but damaged is also null, and says so in the console, so a broken build is not mistaken for "no translations".
 */
export function readLocaleManifest(doc: Document = document): LocalePagesManifest | null {
  const element = doc.getElementById(LOCALE_PAGES_SCRIPT_ID);
  if (!element) return null;
  try {
    const parsed: unknown = JSON.parse(element.textContent!);
    if (isManifest(parsed)) return parsed;
  } catch {
    // Reported below
  }
  console.warn(`The language switcher data (#${LOCALE_PAGES_SCRIPT_ID}) is damaged; the switcher is not shown.`);
  return null;
}

/** A link is only ever a same-site path of plain URL characters and no "." or ".." segment, whatever the manifest or the address holds. */
export const SAFE_PATH = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))\/(?!\/)[\w.~/-]*$/;

const asLocale = (locale: SwitcherLocale): Locale => ({ ...locale, ogLocale: '', status: 'live' });

/**
 * The links of the switcher for a path: the English page and every live locale that has this page, each at its real
 * URL. Empty when the page has no translation (or fewer than two safe links), so the switcher is not shown for it.
 * With `hubFallback`, every live locale is listed: one that has no translation of this page links to its language
 * hub instead (the header menu, so a visitor on any page can change language).
 */
export function switcherLinks(manifest: LocalePagesManifest, pathname: string, { hubFallback = false }: { hubFallback?: boolean } = {}): SwitcherLink[] {
  const locales = manifest.locales.map(asLocale);
  const here = splitLocalePath(pathname, locales);
  const slug = here ? here.slug : pathname.replace(/^\/+|\/+$/g, '');
  // Own properties only: a slug such as "constructor" or "__proto__" must not read from Object.prototype
  const available = Object.hasOwn(manifest.pages, slug) ? manifest.pages[slug]! : [];
  // English is always the first link, so a locale that calls itself "en" would only duplicate it
  // A language without this page is listed only when it has a hub, which the build makes for every language that has any page ("" is the home page and the hubs)
  const hubs = Object.hasOwn(manifest.pages, '') ? manifest.pages['']! : [];
  const translated = locales.filter((locale) => locale.code !== 'en' && (available.includes(locale.code) || (hubFallback && hubs.includes(locale.code))));
  const currentCode = here?.locale.code ?? 'en';
  const links: SwitcherLink[] = [
    { code: 'en', label: 'English', lang: 'en', hreflang: 'en', href: pagePath(slug), current: currentCode === 'en' },
    ...translated.map((locale): SwitcherLink => ({
      code: locale.code,
      label: locale.nativeName,
      lang: locale.htmlLang,
      hreflang: locale.hreflang,
      // The same page in that language; its hub only when that language has no translation of this page
      href: available.includes(locale.code) || locale.code === currentCode ? pagePath(slug, locale) : pagePath('', locale),
      current: currentCode === locale.code
    }))
  ];
  const safe = links.filter((link) => SAFE_PATH.test(link.href));
  if (safe.length !== links.length) console.warn(`The language switcher dropped ${links.length - safe.length} link(s) that are not same-site paths.`);
  // English alone is nothing to switch to
  return safe.length < 2 ? [] : safe;
}

/** Remembers an explicit choice, only as a convenience: nothing reads it to redirect. */
export function rememberLocaleChoice(code: string): void {
  try {
    localStorage.setItem(LOCALE_CHOICE_KEY, code);
  } catch {
    // Storage is unavailable (private mode, blocked site data): the choice is simply not remembered
  }
}


/**
 * The link of one language: its own `lang` and `hreflang`, the current one marked with aria-current. Null for a href that
 * is not a same-site path of plain URL characters (checked again where the link is written).
 */
export function languageAnchor(link: SwitcherLink, doc: Document = document): HTMLAnchorElement | null {
  if (!SAFE_PATH.test(link.href)) return null;
  const anchor = doc.createElement('a');
  // The path has no HTML meta-characters (SAFE_PATH); they are stripped anyway where it is written, so the value can never carry markup
  anchor.href = link.href.replace(/[&<>"'`]/g, '');
  anchor.lang = link.lang;
  anchor.hreflang = link.hreflang;
  anchor.dataset['locale'] = link.code;
  anchor.textContent = link.label;
  if (link.current) {
    anchor.setAttribute('aria-current', 'page');
    anchor.classList.add('is-current');
  }
  return anchor;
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
    for (const anchor of [languageAnchor(link, doc)].filter((candidate): candidate is HTMLAnchorElement => candidate !== null)) {
      const item = doc.createElement('li');
      item.appendChild(anchor);
      list.appendChild(item);
    }
  }
  nav.appendChild(list);
  nav.addEventListener('click', (event) => {
    const code = (event.target as Element).closest<HTMLElement>('a[data-locale]')?.dataset['locale'];
    if (code) rememberLocaleChoice(code);
  });
  return nav;
}
