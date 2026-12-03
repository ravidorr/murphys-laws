/**
 * Browser-language suggestion (issue #451, phase 3b): on an English page, a small dismissible card that offers the page
 * in the language the visitor's browser prefers, when that is one of the live locales. It only suggests: nothing
 * redirects, and the card is added by script after load, so the static HTML (and what a crawler reads) is unchanged.
 *
 * It never shows with, or right after, another notice (the cookie bar, the install prompt, the "Update Available" toast):
 * one notice at a time, and a visitor who has already been interrupted once in this page view is not interrupted again.
 */
import { APP_VERSION } from '../utils/app-version.ts';
import { createIcon } from '../utils/icons.ts';
import { closeOnOtherPopup } from '../utils/header-popups.ts';
import { noticeIsQuiet, releaseNotice, requestNotice } from '../utils/notices.ts';
import { LOCALE_CHOICE_KEY, SAFE_PATH, languageAnchor, readLocaleManifest, switcherLinks, type LocalePagesManifest } from './language-switcher.ts';

/** Where the build writes the banner strings of every live locale (kept out of the pages' HTML). */
export const SUGGEST_STRINGS_URL = '/locale-suggest.json';
/** localStorage key of the language whose suggestion the visitor closed. */
export const SUGGEST_DISMISSED_KEY = 'murphys-law-locale-suggest-dismissed';
/** The interface strings of the card, in the offered language. All must be present, or nothing is suggested for that language. */
export const SUGGEST_KEYS = ['suggest.message_page', 'suggest.message_hub', 'suggest.action', 'suggest.dismiss', 'suggest.region_label'] as const;

export type SuggestStrings = Record<(typeof SUGGEST_KEYS)[number], string>;
export type SuggestCatalog = Record<string, Partial<Record<string, string>>>;

/** User agents of crawlers and headless browsers. */
const BOT_AGENT = /bot|crawl|spider|slurp|lighthouse|prerender|headless|pagespeed/i;
/** Wait after load, so the card never competes with the first paint, and does not appear during the first interaction. */
const SHOW_DELAY_MS = 1500;

const SIMPLIFIED_CHINESE_REGION = /^zh-(cn|sg)(-|$)/;

/**
 * The live locale one browser language tag asks for, or null. Chinese is only offered to Simplified readers: the
 * translation is Simplified (zh-Hans), so bare "zh" and Traditional (zh-Hant, zh-TW, zh-HK, zh-MO) map to nothing.
 * Any other tag gives its primary subtag, and the caller keeps only live locales (English is not one).
 */
export function localeForLanguageTag(tag: string): string | null {
  const lower = tag.trim().toLowerCase().replace(/_/g, '-');
  if (lower === 'zh-hans' || lower.startsWith('zh-hans-') || SIMPLIFIED_CHINESE_REGION.test(lower)) return 'zh';
  // "zh-Hant-CN" and the like are Traditional whatever the region
  const primary = lower.split('-')[0]!;
  return primary === 'zh' ? null : primary;
}

/** The first language of the visitor's list, in their order, that maps to a live locale; the rest of the list is not consulted. */
export function suggestedLocale(languages: readonly string[], liveCodes: readonly string[]): string | null {
  for (const tag of languages) {
    const code = localeForLanguageTag(tag);
    if (code !== null && liveCodes.includes(code)) return code;
  }
  return null;
}

/** A crawler, a headless browser or a test driver: never shown a suggestion. (A prerender is handled apart: it waits for activation.) */
export function isAutomatedVisit(nav: Pick<Navigator, 'userAgent'> & { webdriver?: boolean }): boolean {
  return nav.webdriver === true || BOT_AGENT.test(nav.userAgent);
}

export interface Suggestion {
  code: string;
  href: string;
  /** "page": the same page in that language; "hub": it has no translation of this page, so the link goes to its hub. */
  kind: 'page' | 'hub';
  lang: string;
  hreflang: string;
}

function readStored(storage: Pick<Storage, 'getItem'>, key: string): string | null {
  try {
    return storage.getItem(key);
  } catch {
    // Unreadable storage (private mode, blocked site data) is "nothing remembered"; the once-per-view flag stops a repeat
    return null;
  }
}

/** What to suggest on this page, or null. Pure apart from reading storage. */
export function decideSuggestion({ manifest, offerable, pathname, languages, storage }: {
  manifest: LocalePagesManifest;
  /** The live locales whose five strings are all present: only these are offered. */
  offerable: readonly string[];
  pathname: string;
  languages: readonly string[];
  storage: Pick<Storage, 'getItem'>;
}): Suggestion | null {
  // Translated pages and hubs are already in a language: the switcher is there for them
  const prefix = pathname.split('/')[1];
  if (manifest.locales.some((locale) => locale.code === prefix)) return null;
  const code = suggestedLocale(languages, offerable);
  if (code === null) return null;
  // A language chosen on purpose (menu, footer or this card) and a closed suggestion of that language are both final
  if (readStored(storage, LOCALE_CHOICE_KEY) !== null || readStored(storage, SUGGEST_DISMISSED_KEY) === code) return null;
  const link = switcherLinks(manifest, pathname, { hubFallback: true }).find((candidate) => candidate.code === code);
  if (!link || !SAFE_PATH.test(link.href)) return null;
  const hubPath = switcherLinks(manifest, '/', { hubFallback: true }).find((candidate) => candidate.code === code)?.href;
  return { code, href: link.href, kind: link.href === hubPath ? 'hub' : 'page', lang: link.lang, hreflang: link.hreflang };
}

export function hasAllStrings(strings: Partial<Record<string, string>> | undefined): strings is SuggestStrings {
  return strings !== undefined && SUGGEST_KEYS.every((key) => typeof strings[key] === 'string' && strings[key] !== '');
}

/** Builds the card (not yet in the page). The message is filled in by `reveal`, one frame after insertion, so it is announced. */
export function buildCard(suggestion: Suggestion, strings: SuggestStrings, doc: Document = document): { slot: HTMLElement; card: HTMLElement; message: HTMLElement; action: HTMLAnchorElement; dismiss: HTMLButtonElement; text: string } | null {
  const action = languageAnchor({ code: suggestion.code, label: strings['suggest.action'], lang: suggestion.lang, hreflang: suggestion.hreflang, href: suggestion.href, current: false }, doc);
  if (!action) return null;
  action.classList.add('btn', 'language-suggest-action');

  const slot = doc.createElement('div');
  slot.className = 'language-suggest-slot';
  const card = doc.createElement('section');
  card.className = 'language-suggest';
  card.lang = suggestion.lang;
  card.dataset['locale'] = suggestion.code;
  card.setAttribute('aria-label', strings['suggest.region_label']);

  // An empty polite status element that gets its text after insertion: that is what screen readers announce
  const message = doc.createElement('p');
  message.className = 'language-suggest-text';
  message.setAttribute('role', 'status');

  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'btn outline icon-btn language-suggest-dismiss';
  dismiss.setAttribute('aria-label', strings['suggest.dismiss']);
  const icon = createIcon('close', { classNames: ['icon'] })!;
  icon.setAttribute('aria-hidden', 'true');
  dismiss.appendChild(icon);

  card.append(message, action, dismiss);
  slot.appendChild(card);
  const text = suggestion.kind === 'hub' ? strings['suggest.message_hub'] : strings['suggest.message_page'];
  return { slot, card, message, action, dismiss, text };
}

export interface SuggestEnvironment {
  doc: Document;
  win: Window;
  nav: Navigator;
  storage: Storage | null;
  fetchStrings: () => Promise<SuggestCatalog | null>;
}

function browserEnvironment(): SuggestEnvironment {
  return {
    doc: document,
    win: window,
    nav: navigator,
    storage: (() => {
      try {
        return localStorage;
      } catch {
        return null;
      }
    })(),
    fetchStrings: async () => {
      try {
        const response = await fetch(`${SUGGEST_STRINGS_URL}?v=${encodeURIComponent(APP_VERSION)}`);
        if (!response.ok) return null;
        const parsed: unknown = await response.json();
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as SuggestCatalog) : null;
      } catch {
        return null;
      }
    }
  };
}

/** Once per page view, whatever happens to storage: set before anything is written, so a failing localStorage cannot bring the card back. */
let started = false;

/** Test hook: forget that a page view has already been handled. */
export function resetLanguageSuggest(): void {
  started = false;
}

/** Another notice, or an open header popup, is in the way. Notices are tracked in utils/notices.ts. */
function anotherNotice(doc: Document): boolean {
  return !noticeIsQuiet() || doc.querySelector('[aria-expanded="true"][aria-controls="locale-panel"]') !== null;
}

/**
 * Schedules the suggestion for this page view. Call once, after the first render. After load and an idle moment it
 * re-checks every condition; it gives up for the whole page view when any other notice is up, or appears while the card is.
 */
export function startLanguageSuggest(env: SuggestEnvironment = browserEnvironment()): void {
  if (started) return;
  started = true;
  const { doc, win, nav } = env;
  if (isAutomatedVisit(nav)) return;

  const run = (): void => {
    // Another notice may have come in while waiting, or the browser may turn out to be automated
    if (isAutomatedVisit(nav) || anotherNotice(doc)) return;
    const manifest = readLocaleManifest(doc);
    if (!manifest) return;
    const languages = nav.languages?.length ? nav.languages : [nav.language];
    // Cheap checks first: the strings are only fetched for a visitor who would get a suggestion
    const storage = env.storage ?? emptyStorage;
    const pathname = win.location.pathname;
    const live = manifest.locales.map((locale) => locale.code);
    if (!decideSuggestion({ manifest, offerable: live, pathname, languages, storage })) return;
    void env.fetchStrings().then((catalog) => {
      // The visitor may have moved to another page while the strings were loading
      if (win.location.pathname !== pathname || anotherNotice(doc)) return;
      // Only locales whose five strings are all there are offered, so a visitor never gets English text or a mixed card
      const offerable = live.filter((code) => hasAllStrings(catalog?.[code]));
      const suggestion = decideSuggestion({ manifest, offerable, pathname, languages, storage });
      const strings = suggestion ? catalog?.[suggestion.code] : undefined;
      if (suggestion && hasAllStrings(strings)) show(suggestion, strings, env);
    });
  };

  const schedule = (): void => {
    const idle = (win as Window & { requestIdleCallback?: (callback: () => void) => number }).requestIdleCallback;
    const after = (): void => void win.setTimeout(run, SHOW_DELAY_MS);
    if (typeof idle === 'function') idle.call(win, after);
    else win.setTimeout(after, 1);
  };
  const afterLoad = (): void => {
    if ((doc as Document & { prerendering?: boolean }).prerendering) doc.addEventListener('prerenderingchange', schedule, { once: true });
    else schedule();
  };
  if (doc.readyState === 'complete') afterLoad();
  else win.addEventListener('load', afterLoad, { once: true });
}

const emptyStorage: Pick<Storage, 'getItem'> = { getItem: () => null };

function remember(storage: Storage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    // Not remembered: the card does not come back in this page view anyway
  }
}

function show(suggestion: Suggestion, strings: SuggestStrings, env: SuggestEnvironment): void {
  const { doc, win } = env;
  const header = doc.querySelector('header');
  const built = buildCard(suggestion, strings, doc);
  if (!header || !built) return;
  const { slot, card, message, action, dismiss, text } = built;
  // Claim the screen now: a notice may have come in while the strings were loading
  let preempted = false;
  // (the page was checked for other notices just before, in the same turn, so this is always granted)
  requestNotice('language', {
    grant: () => {},
    preempt: () => {
      preempted = true;
      retire();
    },
  });
  const stops: Array<() => void> = [];
  function retire(): void {
    for (const stop of stops.splice(0)) stop();
    slot.remove();
    if (!preempted) releaseNotice('language');
  }

  try {
    header.after(slot);
    // Another notice takes the screen through utils/notices.ts (the preempt handler above); a header popup does it here.
    // Both leave for this page view only, and nothing is remembered.
    const appRoot = doc.getElementById('app');
    if (appRoot) {
      // A new route replaces the page (and with it the header and this slot)
      const routeWatch = new MutationObserver(() => {
        if (!slot.isConnected) retire();
      });
      routeWatch.observe(appRoot, { childList: true });
      stops.push(() => routeWatch.disconnect());
    }
    stops.push(closeOnOtherPopup('language-suggest', retire));

    // WCAG 2.4.11: focus that lands on something the card covers retires the card
    const onFocusIn = (event: FocusEvent): void => {
      const target = event.target;
      if (!(target instanceof Element) || card.contains(target)) return;
      const a = card.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) retire();
    };
    doc.addEventListener('focusin', onFocusIn, true);
    stops.push(() => doc.removeEventListener('focusin', onFocusIn, true));

    const close = (): void => {
      const hadFocus = card.contains(doc.activeElement);
      remember(env.storage, SUGGEST_DISMISSED_KEY, suggestion.code);
      retire();
      if (hadFocus) focusMain(doc);
    };
    dismiss.addEventListener('click', close);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
    // Following the link is a choice of that language, like the menus: the card does not come back
    action.addEventListener('click', () => remember(env.storage, LOCALE_CHOICE_KEY, suggestion.code));

    // One frame later: the status element gets its text (announced politely) and the card fades in
    win.requestAnimationFrame(() => {
      if (!slot.isConnected) return;
      message.textContent = text;
      card.classList.add('is-visible');
    });
  } catch (error) {
    // Mounting failed part way: take everything down again, so the screen is free for the next notice
    console.error('The language suggestion could not be shown', error);
    retire();
  }
}

/** Hands focus to the main landmark, the skip link's target, when the card that had it is gone. */
function focusMain(doc: Document): void {
  const main = doc.getElementById('main-content');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) {
    main.setAttribute('tabindex', '-1');
    main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
  }
  main.focus({ preventScroll: true });
}
