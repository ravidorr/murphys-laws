/**
 * The prerendered content of a translated page, for the app's `localized` route. The server sends the whole page
 * (head, canonical, hreflang and body), so the app keeps that markup instead of rendering the English app around
 * a locale prefix. Null when there is none (a client-side visit or the dev server): the page is then not known
 * here, and the route shows the 404 page.
 */
export function prerenderedContent(prerendered: HTMLElement | null | undefined): HTMLElement | null {
  const content = prerendered?.firstElementChild;
  return content instanceof HTMLElement ? content : null;
}

const RELOAD_KEY_PREFIX = 'localized-reload:';

/**
 * A translated page reached without the server's markup (Back or Forward from an app page, or a link inside the app)
 * is loaded again from the server once, which prerenders it. Returns false when this address was already reloaded
 * (the server has no such page, or the dev server prerenders nothing), so the caller shows the 404 page instead of
 * looping.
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
