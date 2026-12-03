/**
 * The interface strings ("chrome": navigation, buttons, labels, notices) as one flat key -> text catalog.
 * `shared/content-i18n/chrome.en.json` is the English source; a locale's `<code>/chrome.json` has the same keys.
 * Lookup falls back key by key to English, so a missing, empty or stale string never renders blank. This module is
 * pure (no Node APIs) because the browser bundle imports it too.
 */

export type ChromeStrings = Readonly<Record<string, string>>;
export type ChromeVars = Readonly<Record<string, string | number>>;
export type Translator = (key: string, vars?: ChromeVars) => string;

/** Replaces `{name}` with vars.name; a placeholder with no value is left as written. */
export function interpolate(text: string, vars?: ChromeVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (token, name: string) => (Object.hasOwn(vars, name) ? String(vars[name]) : token));
}

/**
 * A lookup over the English catalog and the strings of one locale. A key the locale does not have (or has empty)
 * is read from English; a key English does not have is returned as written, so a typo shows up instead of vanishing.
 */
export function createTranslator(english: ChromeStrings, overrides?: ChromeStrings | null): Translator {
  return (key, vars) => {
    const translated = overrides && Object.hasOwn(overrides, key) ? overrides[key] : undefined;
    const source = Object.hasOwn(english, key) ? english[key] : undefined;
    return interpolate(translated !== undefined && translated !== '' ? translated : (source ?? key), vars);
  };
}

/** The one serialisation of a catalog file, used by the import and the check, so an English round trip is byte for byte. */
export function formatChromeJson(strings: ChromeStrings): string {
  return `${JSON.stringify(strings, null, 2)}\n`;
}

/** The `{name}` placeholders of a string, sorted, for checking that a translation kept every one. */
export function placeholdersOf(text: string): string[] {
  return (text.match(/\{\w+\}/g) ?? []).sort();
}
