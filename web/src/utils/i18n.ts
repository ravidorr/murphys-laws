import englishStrings from '../../../shared/content-i18n/chrome.en.json';
import { createTranslator, type ChromeStrings, type ChromeVars } from '../../../shared/i18n/chrome.ts';

/** The id of the JSON script the build puts in a translated page: the locale's current interface strings. */
export const CHROME_STRINGS_SCRIPT_ID = 'chrome-strings';

let overrides: ChromeStrings | null = null;
let translate = createTranslator(englishStrings, null);

/** An interface string in the active language, falling back key by key to English (see shared/i18n/chrome.ts). */
export function t(key: string, vars?: ChromeVars): string {
  return translate(key, vars);
}

/** Makes the strings of a translated page the active ones; null returns to English. */
export function setChromeStrings(strings: ChromeStrings | null): void {
  overrides = strings;
  translate = createTranslator(englishStrings, strings);
}

/**
 * The strings the build inlined into this page. Null and silent only when there are none (an English page, or a locale
 * without any); damaged data is also null, and says so in the console.
 */
export function readChromeStrings(doc: Document = document): ChromeStrings | null {
  const element = doc.getElementById(CHROME_STRINGS_SCRIPT_ID);
  if (!element) return null;
  try {
    const parsed: unknown = JSON.parse(element.textContent!);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    }
  } catch {
    // Reported below
  }
  console.warn(`The interface strings (#${CHROME_STRINGS_SCRIPT_ID}) are damaged; the page uses English.`);
  return null;
}

/** The app is on a translated page: use that page's strings; anywhere else the interface is English. */
export function syncChromeStrings(onTranslatedPage: boolean, doc: Document = document): void {
  setChromeStrings(onTranslatedPage ? readChromeStrings(doc) : null);
}

/**
 * Applies the active language to the static markup of a template: `data-i18n="key"` sets the element's text and
 * `data-i18n-attrs="aria-label:key;placeholder:key"` sets attributes. A key the active language does not override is
 * left alone, so the English in the template stays (the template text must equal the English catalog, which a test checks).
 */
export function localizeTree(root: ParentNode): void {
  if (overrides === null) return;
  const has = (key: string): boolean => Boolean(overrides && Object.hasOwn(overrides, key) && overrides[key]);
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
    const key = element.dataset['i18n']!;
    if (has(key)) element.textContent = t(key);
  }
  for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-attrs]')) {
    for (const pair of element.dataset['i18nAttrs']!.split(';')) {
      const [attribute, key] = pair.split(':');
      // A pair without an attribute or a key is skipped (the template test rejects it)
      if (attribute && key && has(key)) element.setAttribute(attribute, t(key));
    }
  }
}
