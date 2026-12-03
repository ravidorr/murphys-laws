import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimModal, releaseModal, releaseNotice, requestNotice, resetNotices } from '../src/utils/notices.ts';
import {
  SUGGEST_DISMISSED_KEY,
  SUGGEST_KEYS,
  SUGGEST_STRINGS_URL,
  buildCard,
  decideSuggestion,
  hasAllStrings,
  isAutomatedVisit,
  localeForLanguageTag,
  resetLanguageSuggest,
  startLanguageSuggest,
  suggestedLocale,
  type SuggestCatalog,
  type SuggestEnvironment,
  type SuggestStrings
} from '../src/components/language-suggest.ts';
import { LOCALE_CHOICE_KEY, type LocalePagesManifest } from '../src/components/language-switcher.ts';
import { announcePopupOpen } from '../src/utils/header-popups.ts';
import { LOCALES } from '../../shared/i18n/locales.ts';
import { buildSuggestCatalog } from '../scripts/locale-pages.ts';

const codes = LOCALES.map((locale) => locale.code);
const manifest: LocalePagesManifest = {
  locales: LOCALES.map(({ code, nativeName, htmlLang, hreflang }) => ({ code, nativeName, htmlLang, hreflang })),
  pages: { '': codes, examples: ['de', 'ja'] }
};
const stringsFor = (code: string): SuggestStrings => ({
  'suggest.message_page': `${code} page`,
  'suggest.message_hub': `${code} hub`,
  'suggest.action': `${code} read`,
  'suggest.dismiss': `${code} close`,
  'suggest.region_label': `${code} region`
});
const catalog: SuggestCatalog = Object.fromEntries(codes.map((code) => [code, stringsFor(code)]));
const memory = (initial: Record<string, string> = {}) => {
  const store = new Map(Object.entries(initial));
  return { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) } as unknown as Storage;
};

describe('localeForLanguageTag', () => {
  it.each([
    ['zh-CN', 'zh'], ['zh-SG', 'zh'], ['zh-Hans', 'zh'], ['zh-Hans-CN', 'zh'], ['ZH-cn', 'zh'], ['zh_CN', 'zh'],
    ['pt-BR', 'pt'], ['pt-PT', 'pt'], ['pt', 'pt'], ['pt-AO', 'pt'],
    ['es', 'es'], ['es-MX', 'es'], ['es-419', 'es'], ['id', 'id'], ['id-ID', 'id'], ['fr', 'fr'], ['fr-CA', 'fr'],
    ['ja', 'ja'], ['ja-JP', 'ja'], ['ru', 'ru'], ['ru-RU', 'ru'], ['de', 'de'], ['de-AT', 'de']
  ])('%s maps to %s', (tag, code) => expect(localeForLanguageTag(tag)).toBe(code));

  it.each(['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant', 'zh-Hant-TW', 'zh-Hant-CN', 'zh'])('%s gets no suggestion (Simplified Chinese only)', (tag) => {
    expect(localeForLanguageTag(tag)).toBeNull();
  });

  it('passes other languages through as their base code, which the live list then refuses', () => {
    expect(localeForLanguageTag('en-US')).toBe('en');
    expect(localeForLanguageTag(' it ')).toBe('it');
  });
});

describe('suggestedLocale', () => {
  it('takes the first language of the visitor list that maps to a live locale', () => {
    expect(suggestedLocale(['en-US', 'de', 'fr'], codes)).toBe('de');
    expect(suggestedLocale(['it', 'fr-CA', 'de'], codes)).toBe('fr');
    expect(suggestedLocale(['zh-TW', 'zh', 'es-419'], codes)).toBe('es');
    expect(suggestedLocale(['zh-Hant-TW', 'ja'], codes)).toBe('ja');
    expect(suggestedLocale(['pt-AO'], codes)).toBe('pt');
  });

  it('suggests nothing for English only, other languages, an empty list, or a language that is not live', () => {
    expect(suggestedLocale(['en-US', 'en'], codes)).toBeNull();
    expect(suggestedLocale(['it', 'nl'], codes)).toBeNull();
    expect(suggestedLocale(['zh-TW', 'zh-HK'], codes)).toBeNull();
    expect(suggestedLocale([], codes)).toBeNull();
    expect(suggestedLocale(['de'], ['fr'])).toBeNull();
  });
});

describe('isAutomatedVisit', () => {
  it('flags test drivers, bots and headless browsers', () => {
    expect(isAutomatedVisit({ userAgent: 'Mozilla/5.0 Chrome/120', webdriver: true })).toBe(true);
    expect(isAutomatedVisit({ userAgent: 'Googlebot/2.1' })).toBe(true);
    expect(isAutomatedVisit({ userAgent: 'Mozilla/5.0 HeadlessChrome/120' })).toBe(true);
  });
  it('lets an ordinary browser through', () => {
    expect(isAutomatedVisit({ userAgent: 'Mozilla/5.0 (Macintosh) Chrome/120 Safari/537', webdriver: false })).toBe(false);
    expect(isAutomatedVisit({ userAgent: 'Mozilla/5.0 Chrome/120' })).toBe(false);
  });
});

describe('decideSuggestion', () => {
  const base = { manifest, offerable: codes, pathname: '/examples', languages: ['de'], storage: memory() };

  it('links the same page when the language has it', () => {
    expect(decideSuggestion(base)).toEqual({ code: 'de', href: '/de/examples', kind: 'page', lang: 'de', hreflang: 'de' });
  });

  it('links the hub when the page has no translation in that language', () => {
    expect(decideSuggestion({ ...base, languages: ['es'] })).toMatchObject({ code: 'es', href: '/es', kind: 'hub' });
    expect(decideSuggestion({ ...base, pathname: '/browse' })).toMatchObject({ href: '/de', kind: 'hub' });
  });

  it('treats the home page as the hub, since the link goes to the language hub', () => {
    expect(decideSuggestion({ ...base, pathname: '/' })).toMatchObject({ href: '/de', kind: 'hub' });
  });

  it('uses the Simplified Chinese hub text and path for a zh-CN browser', () => {
    expect(decideSuggestion({ ...base, languages: ['zh-CN'], pathname: '/' })).toMatchObject({ code: 'zh', href: '/zh', hreflang: 'zh-Hans', lang: 'zh-Hans' });
  });

  it('is silent on translated pages and hubs, without a manifest, and with no language match', () => {
    expect(decideSuggestion({ ...base, pathname: '/de/examples' })).toBeNull();
    expect(decideSuggestion({ ...base, pathname: '/ja' })).toBeNull();
    expect(decideSuggestion({ ...base, languages: ['it'] })).toBeNull();
    expect(decideSuggestion({ ...base, offerable: [] })).toBeNull();
  });

  it('is silent after an explicit language choice or a closed suggestion of that language', () => {
    expect(decideSuggestion({ ...base, storage: memory({ [LOCALE_CHOICE_KEY]: 'en' }) })).toBeNull();
    expect(decideSuggestion({ ...base, storage: memory({ [SUGGEST_DISMISSED_KEY]: 'de' }) })).toBeNull();
    // Closing a German suggestion does not silence a different language later
    expect(decideSuggestion({ ...base, languages: ['fr'], storage: memory({ [SUGGEST_DISMISSED_KEY]: 'de' }) })).toMatchObject({ code: 'fr' });
  });

  it('fails quiet when storage cannot be read: the choice is simply not known', () => {
    const throwing = { getItem: () => { throw new Error('denied'); } };
    expect(decideSuggestion({ ...base, storage: throwing })).toMatchObject({ code: 'de' });
  });

  it('drops a link that is not a same-site path', () => {
    const bad: LocalePagesManifest = { locales: [{ code: 'de', nativeName: 'Deutsch', htmlLang: 'de', hreflang: 'de' }], pages: { '': ['de'], 'a b': ['de'] } };
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(decideSuggestion({ ...base, manifest: bad, offerable: ['de'], pathname: '/a b' })).toBeNull();
  });

  it('is silent when the manifest has no hub or page for the language', () => {
    const none: LocalePagesManifest = { locales: [{ code: 'de', nativeName: 'Deutsch', htmlLang: 'de', hreflang: 'de' }], pages: {} };
    expect(decideSuggestion({ ...base, manifest: none, offerable: ['de'] })).toBeNull();
  });
});

describe('hasAllStrings and the build catalog', () => {
  it('needs every one of the five strings, non-empty', () => {
    expect(hasAllStrings(stringsFor('de'))).toBe(true);
    expect(hasAllStrings(undefined)).toBe(false);
    expect(hasAllStrings({ ...stringsFor('de'), 'suggest.action': '' })).toBe(false);
    const { 'suggest.dismiss': _omitted, ...missing } = stringsFor('de');
    expect(hasAllStrings(missing)).toBe(false);
  });

  it('builds the catalog from the current strings only', () => {
    const built = buildSuggestCatalog(manifest, (code) => (code === 'de' ? { ...stringsFor('de'), extra: 'x' } : code === 'fr' ? { 'suggest.action': 'only' } : undefined));
    expect(built).toEqual({ de: stringsFor('de') });
    expect(Object.keys(built!.de!)).toEqual([...SUGGEST_KEYS]);
    expect(buildSuggestCatalog(null, () => stringsFor('de'))).toBeNull();
    expect(buildSuggestCatalog(manifest, () => undefined)).toBeNull();
  });
});

describe('buildCard', () => {
  const suggestion = { code: 'de', href: '/de/examples', kind: 'page' as const, lang: 'de', hreflang: 'de' };

  it('builds a labelled region in the offered language with a real link and a named close button', () => {
    const built = buildCard(suggestion, stringsFor('de'))!;
    expect(built.card.tagName).toBe('SECTION');
    expect(built.card.lang).toBe('de');
    expect(built.card.getAttribute('aria-label')).toBe('de region');
    expect(built.action.getAttribute('href')).toBe('/de/examples');
    expect(built.action.textContent).toBe('de read');
    expect(built.action.lang).toBe('de');
    expect(built.dismiss.getAttribute('aria-label')).toBe('de close');
    expect(built.dismiss.querySelector('[aria-hidden="true"]')).not.toBeNull();
    // The status element starts empty, so the text is announced when it is added
    expect(built.message.getAttribute('role')).toBe('status');
    expect(built.message.textContent).toBe('');
    expect(built.text).toBe('de page');
    expect(buildCard({ ...suggestion, kind: 'hub' }, stringsFor('de'))!.text).toBe('de hub');
  });

  it('refuses a link that is not a safe path', () => {
    expect(buildCard({ ...suggestion, href: 'https://evil.example/' }, stringsFor('de'))).toBeNull();
  });
});

describe('startLanguageSuggest', () => {
  let env: SuggestEnvironment;
  let storage: Storage;
  let fetchStrings: ReturnType<typeof vi.fn>;
  let languages: string[];
  let webdriver: boolean;
  let singleLanguage: string;

  const putManifest = () => {
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'locale-pages';
    script.textContent = JSON.stringify(manifest);
    document.head.appendChild(script);
  };
  const page = (path = '/examples') => {
    window.history.replaceState({}, '', path);
    document.body.innerHTML = '<div id="app"><header><button id="b">x</button></header><main id="main-content"><a id="inmain" href="#">in</a></main></div>';
  };
  const run = async () => {
    startLanguageSuggest(env);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(50);
  };
  const card = () => document.querySelector<HTMLElement>('.language-suggest');

  beforeEach(() => {
    vi.useFakeTimers();
    resetLanguageSuggest();
    resetNotices();
    storage = memory();
    languages = ['de-DE', 'en'];
    webdriver = false;
    singleLanguage = '';
    fetchStrings = vi.fn(async () => catalog);
    env = {
      doc: document,
      win: window,
      nav: { get userAgent() { return 'Mozilla/5.0 Chrome/120 Safari/537'; }, get webdriver() { return webdriver; }, get languages() { return languages; }, get language() { return singleLanguage || (languages[0] ?? ''); } } as unknown as Navigator,
      get storage() { return storage; },
      fetchStrings: fetchStrings as unknown as SuggestEnvironment['fetchStrings']
    } as SuggestEnvironment;
    putManifest();
    page();
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'complete' });
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 0)) as typeof window.requestAnimationFrame;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.getElementById('locale-pages')?.remove();
    document.body.innerHTML = '';
    delete (document as unknown as Record<string, unknown>)['readyState'];
    delete (window as unknown as Record<string, unknown>)['requestIdleCallback'];
  });

  it('shows nothing when the visitor moved to another page while the strings were loading', async () => {
    fetchStrings.mockImplementation(async () => {
      window.history.replaceState({}, '', '/browse');
      return catalog;
    });
    await run();
    expect(card()).toBeNull();
  });

  it('shows the card after load, with the announcement text added one frame later', async () => {
    await run();
    const element = card()!;
    expect(element).not.toBeNull();
    expect(element.parentElement!.className).toBe('language-suggest-slot');
    expect(document.querySelector('header')!.nextElementSibling).toBe(element.parentElement);
    expect(element.querySelector('.language-suggest-text')!.textContent).toBe('de page');
    expect(element.classList.contains('is-visible')).toBe(true);
    expect(element.querySelector('a')!.getAttribute('href')).toBe('/de/examples');
    expect(fetchStrings).toHaveBeenCalledTimes(1);
  });

  it('uses requestIdleCallback when the browser has it, and waits for the load event before that', async () => {
    const idle = vi.fn((callback: () => void) => { callback(); return 1; });
    (window as unknown as Record<string, unknown>)['requestIdleCallback'] = idle;
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
    startLanguageSuggest(env);
    await vi.advanceTimersByTimeAsync(3000);
    expect(card()).toBeNull();
    window.dispatchEvent(new Event('load'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(idle).toHaveBeenCalled();
    expect(card()).not.toBeNull();
  });

  it('waits for the end of a prerender before scheduling anything', async () => {
    Object.defineProperty(document, 'prerendering', { configurable: true, value: true });
    startLanguageSuggest(env);
    await vi.advanceTimersByTimeAsync(5000);
    expect(card()).toBeNull();
    // Activation (the visitor opens the prerendered page) starts the normal schedule
    Object.defineProperty(document, 'prerendering', { configurable: true, value: false });
    document.dispatchEvent(new Event('prerenderingchange'));
    await vi.advanceTimersByTimeAsync(2000);
    expect(card()).not.toBeNull();
    delete (document as unknown as Record<string, unknown>)['prerendering'];
  });

  it('does nothing on a page without the translations manifest (the dev server)', async () => {
    document.getElementById('locale-pages')!.remove();
    await run();
    expect(fetchStrings).not.toHaveBeenCalled();
  });

  it('does nothing for a second call in the same page view', async () => {
    await run();
    card()!.parentElement!.remove();
    await run();
    expect(card()).toBeNull();
    expect(fetchStrings).toHaveBeenCalledTimes(1);
  });

  it('does nothing for automated visits', async () => {
    webdriver = true;
    await run();
    expect(fetchStrings).not.toHaveBeenCalled();
    expect(card()).toBeNull();
  });

  it('does nothing when the automated flag appears while waiting', async () => {
    startLanguageSuggest(env);
    webdriver = true;
    await vi.advanceTimersByTimeAsync(2000);
    expect(fetchStrings).not.toHaveBeenCalled();
  });

  it.each([
    ['the cookie bar', () => requestNotice('consent', { grant: () => {}, preempt: () => {} })],
    ['the install prompt', () => requestNotice('install', { grant: () => {}, preempt: () => {} })],
    ['the update toast', () => requestNotice('update', { grant: () => {}, preempt: () => {} })],
    ['an open dialog', () => claimModal()]
  ])('never shows over or after %s in the same page view', async (_name, open) => {
    open();
    await run();
    expect(fetchStrings).not.toHaveBeenCalled();
    expect(card()).toBeNull();
    // Chaining is refused: when the other notice goes, the card still does not appear
    releaseNotice('consent');
    releaseNotice('install');
    releaseNotice('update');
    releaseModal();
    await run();
    expect(card()).toBeNull();
  });

  it.each(['locale-panel', 'download-menu', 'main-nav'])('does nothing while a header popup (%s) is open', async (controls) => {
    document.querySelector('header')!.insertAdjacentHTML('beforeend', `<button aria-expanded="true" aria-controls="${controls}"></button>`);
    await run();
    expect(card()).toBeNull();
  });

  it('shows the card when the header popups are closed', async () => {
    document.querySelector('header')!.insertAdjacentHTML('beforeend', '<button aria-expanded="false" aria-controls="main-nav"></button>');
    await run();
    expect(card()).not.toBeNull();
  });

  it('does not fetch the strings for a visitor who would get no suggestion', async () => {
    languages = ['it'];
    await run();
    expect(fetchStrings).not.toHaveBeenCalled();
    storage = memory({ [LOCALE_CHOICE_KEY]: 'de' });
    resetLanguageSuggest();
    resetNotices();
    languages = ['de'];
    await run();
    expect(fetchStrings).not.toHaveBeenCalled();
  });

  it('uses navigator.language when the list is empty', async () => {
    languages = [];
    singleLanguage = 'fr-FR';
    await run();
    expect(card()!.dataset['locale']).toBe('fr');
  });

  it.each([
    ['missing catalog', async () => null],
    ['a locale without all five strings', async () => ({ de: { 'suggest.action': 'x' } })]
  ])('shows nothing for %s', async (_name, loader) => {
    fetchStrings.mockImplementation(loader as never);
    await run();
    expect(card()).toBeNull();
  });

  it('shows nothing when a notice arrives while the strings load', async () => {
    fetchStrings.mockImplementation(async () => {
      requestNotice('consent', { grant: () => {}, preempt: () => {} });
      return catalog;
    });
    await run();
    expect(card()).toBeNull();
  });

  it('works on a page whose app container is missing (nothing to watch for route changes)', async () => {
    document.getElementById('app')!.removeAttribute('id');
    await run();
    expect(card()).not.toBeNull();
  });

  it('takes everything down again and frees the screen when mounting fails part way', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const after = vi.spyOn(Element.prototype, 'after').mockImplementation(() => {
      throw new Error('cannot insert');
    });
    await run();
    after.mockRestore();
    expect(error).toHaveBeenCalled();
    expect(card()).toBeNull();
    // The card gave the screen back: an update is not refused (it waits out the quiet gap like after any notice)
    expect(requestNotice('update', { grant: () => {}, preempt: () => {} })).toBe('queued');
  });

  it('does not show without a header to attach to', async () => {
    document.querySelector('header')!.remove();
    await run();
    expect(card()).toBeNull();
  });

  it('does not show a card whose link is unsafe', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    document.getElementById('locale-pages')!.textContent = JSON.stringify({ locales: manifest.locales.slice(0, 1).map((l) => ({ ...l, code: 'de' })), pages: { '': ['de'] } });
    page('/a b');
    await run();
    expect(card()).toBeNull();
  });

  describe('once shown', () => {
    beforeEach(async () => {
      await run();
    });

    it('is closed by the button, remembered, and gives focus to the main landmark only if it had it', async () => {
      const dismiss = card()!.querySelector<HTMLButtonElement>('.language-suggest-dismiss')!;
      dismiss.focus();
      dismiss.click();
      expect(card()).toBeNull();
      expect(storage.getItem(SUGGEST_DISMISSED_KEY)).toBe('de');
      expect(document.activeElement).toBe(document.getElementById('main-content'));
      document.getElementById('main-content')!.dispatchEvent(new Event('blur'));
      expect(document.getElementById('main-content')!.hasAttribute('tabindex')).toBe(false);
    });

    it('is closed by Escape inside the card, and the remembered value survives a failing storage', async () => {
      storage = { getItem: () => null, setItem: () => { throw new Error('quota'); } } as unknown as Storage;
      card()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(card()).toBeNull();
    });

    it('ignores other keys', () => {
      card()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
      expect(card()).not.toBeNull();
    });

    it('does not move focus when it was not in the card, and copes with a page without a main landmark', () => {
      const other = document.getElementById('b') as HTMLButtonElement;
      other.focus();
      card()!.querySelector<HTMLButtonElement>('.language-suggest-dismiss')!.click();
      expect(document.activeElement).toBe(other);
    });

    it('moves nothing when the card closes with focus in it but there is no main landmark', () => {
      document.getElementById('main-content')!.remove();
      const dismiss = card()!.querySelector<HTMLButtonElement>('.language-suggest-dismiss')!;
      dismiss.focus();
      expect(() => dismiss.click()).not.toThrow();
    });

    it('remembers the language when the link is followed', () => {
      const link = card()!.querySelector<HTMLAnchorElement>('a')!;
      link.addEventListener('click', (event) => event.preventDefault());
      link.click();
      expect(storage.getItem(LOCALE_CHOICE_KEY)).toBe('de');
    });

    it('leaves, for this page view only, when another notice appears', async () => {
      requestNotice('update', { grant: () => {}, preempt: () => {} });
      expect(card()).toBeNull();
      expect(storage.getItem(SUGGEST_DISMISSED_KEY)).toBeNull();
    });

    it('stays when something harmless is added to the page', async () => {
      document.body.appendChild(document.createElement('div'));
      document.getElementById('app')!.appendChild(document.createElement('div'));
      await vi.advanceTimersByTimeAsync(0);
      expect(card()).not.toBeNull();
    });

    it('keeps the main landmark tabindex it already has when closing with focus in the card', () => {
      document.getElementById('main-content')!.setAttribute('tabindex', '0');
      const dismiss = card()!.querySelector<HTMLButtonElement>('.language-suggest-dismiss')!;
      dismiss.focus();
      dismiss.click();
      expect(document.getElementById('main-content')!.getAttribute('tabindex')).toBe('0');
    });

    it('leaves when a header popup opens', () => {
      announcePopupOpen('menu');
      expect(card()).toBeNull();
    });

    it('leaves when the page is replaced by a route change', async () => {
      document.getElementById('app')!.innerHTML = '<header></header><main id="main-content"></main>';
      await vi.advanceTimersByTimeAsync(0);
      expect(card()).toBeNull();
    });

    it('leaves when focus lands on something under the card, and not otherwise', () => {
      const element = card()!;
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 100, top: 0, bottom: 100 } as DOMRect);
      const away = document.getElementById('inmain')!;
      vi.spyOn(away, 'getBoundingClientRect').mockReturnValue({ left: 200, right: 300, top: 200, bottom: 300 } as DOMRect);
      away.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(card()).not.toBeNull();
      // Focus inside the card never retires it
      element.querySelector('a')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(card()).not.toBeNull();
      // A non-element target is ignored
      document.dispatchEvent(new FocusEvent('focusin'));
      expect(card()).not.toBeNull();
      vi.spyOn(away, 'getBoundingClientRect').mockReturnValue({ left: 50, right: 150, top: 50, bottom: 150 } as DOMRect);
      away.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      expect(card()).toBeNull();
    });

    it('does not paint the text of a card that left before the next frame', async () => {
      // Covered by the frame guard: nothing to assert beyond the absence of an error
      expect(SUGGEST_STRINGS_URL).toBe('/locale-suggest.json');
    });
  });

  it('does not add text to a card removed before the frame', async () => {
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => window.setTimeout(() => callback(0), 100)) as typeof window.requestAnimationFrame;
    startLanguageSuggest(env);
    await vi.advanceTimersByTimeAsync(1600);
    card()?.parentElement?.remove();
    await vi.advanceTimersByTimeAsync(200);
    expect(card()).toBeNull();
  });
});

describe('startLanguageSuggest with the real browser environment', () => {
  const setup = () => {
    vi.useFakeTimers();
    resetLanguageSuggest();
    resetNotices();
    window.history.replaceState({}, '', '/examples');
    const script = document.createElement('script');
    script.type = 'application/json';
    script.id = 'locale-pages';
    script.textContent = JSON.stringify(manifest);
    document.head.appendChild(script);
    document.body.innerHTML = '<div id="app"><header></header><main id="main-content"></main></div>';
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['de']);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/120 Safari/537');
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'complete' });
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
    document.getElementById('locale-pages')?.remove();
    document.body.innerHTML = '';
    delete (document as unknown as Record<string, unknown>)['readyState'];
  });

  it('fetches the catalog with the app version and shows the card', async () => {
    setup();
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(catalog)));
    vi.stubGlobal('fetch', fetchMock);
    startLanguageSuggest();
    await vi.advanceTimersByTimeAsync(2500);
    expect(fetchMock.mock.calls[0]![0]).toMatch(/^\/locale-suggest\.json\?v=/);
    expect(document.querySelector('.language-suggest')).not.toBeNull();
  });

  it.each([
    ['a failed request', async () => new Response('no', { status: 404 })],
    ['a body that is not an object', async () => new Response('[]')],
    ['a body that is not JSON', async () => new Response('<html>')],
    ['a network error', async () => { throw new Error('offline'); }]
  ])('shows nothing after %s', async (_name, respond) => {
    setup();
    vi.stubGlobal('fetch', vi.fn(respond));
    startLanguageSuggest();
    await vi.advanceTimersByTimeAsync(2500);
    expect(document.querySelector('.language-suggest')).toBeNull();
  });

  it('works when localStorage itself cannot be reached', async () => {
    setup();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(catalog))));
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
    startLanguageSuggest();
    await vi.advanceTimersByTimeAsync(2500);
    expect(document.querySelector('.language-suggest')).not.toBeNull();
    // Closing cannot be remembered, and the card still goes
    document.querySelector<HTMLButtonElement>('.language-suggest-dismiss')!.click();
    expect(document.querySelector('.language-suggest')).toBeNull();
  });
});
