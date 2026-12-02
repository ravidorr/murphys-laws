import { splitLocalePath } from '../../../shared/i18n/locales.ts';

/**
 * The prerendered content of a translated page, for the app's `localized` route. The server sends the whole page
 * (head, canonical, hreflang and body), so the app keeps that markup instead of rendering the English app around
 * a locale prefix. Null when there is none (a client-side visit, the dev server, the offline fallback or the 404 page).
 */
export function prerenderedContent(prerendered: HTMLElement | null | undefined, pathname: string = location.pathname): HTMLElement | null {
  const content = prerendered?.firstElementChild;
  // Only the build's own wrapper counts, and only for its own locale: the dev server's loading text, the offline
  // fallback's English home page and a 404 page are not translated pages
  const locale = splitLocalePath(pathname)?.locale.code;
  return content instanceof HTMLElement && locale !== undefined && content.dataset['localePage'] === locale ? content : null;
}

const RELOAD_KEY_PREFIX = 'localized-reload:';

/**
 * A translated page reached without the server's markup (Back or Forward from an app page, or a link inside the app)
 * is loaded again from the server once, which prerenders it. Returns false when this address was already reloaded
 * (the server has no such page, or the dev server prerenders nothing) or when storage is unavailable (no reload is
 * attempted, because the guard could not be kept), so the caller shows the 404 page instead of looping.
 */
export function reloadForPrerender(pathname: string, reload: () => void = () => location.reload()): boolean {
  const key = `${RELOAD_KEY_PREFIX}${pathname}`;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
  } catch {
    return false;
  }
  reload();
  return true;
}

/** Back to the English defaults once the app leaves a translated page: the document language and the locale meta. */
export function resetLocaleHead(): void {
  document.documentElement.lang = 'en';
  document.querySelector('meta[property="og:locale"]')?.remove();
}

/** Forgets the reload of an address once its page has loaded from the server, so a later Back to it can reload again. */
export function clearReloadMarker(pathname: string): void {
  try {
    sessionStorage.removeItem(`${RELOAD_KEY_PREFIX}${pathname}`);
  } catch {
    // Storage is unavailable: nothing was recorded either
  }
}
