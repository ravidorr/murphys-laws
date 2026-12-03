import { pagePath } from './alternates.ts';
import type { Locale } from './locales.ts';

/**
 * Links inside a translated page keep the English address the translator was given ("/examples/tech", never
 * translated, so an import cannot change it). A reader of "/es/examples" should stay in Spanish, so the build
 * points such a link at the same page under the locale prefix ("/es/examples/tech") when that locale has the page.
 * A link to a page the locale does not have, to the home page, to an app route ("/browse", "/law/12") or to
 * another site stays as it is: it opens the English page.
 *
 * Both forms of an internal link are handled: the path ("/examples/tech") and the absolute address on the site
 * ("https://murphys-laws.com/examples/tech"). A query string or fragment is kept ("/examples#top"). The text is
 * the HTML of the rendered page, so the address of a link in a code block, which is not an anchor, is never touched,
 * and a link that is its own text (a bare address turned into a link) is left alone, so its text and target agree.
 */
const ANCHOR = /(<a\s(?:[^>]*?\s)?href=)(["'])([^"']*)\2([^>]*>)([\s\S]*?)<\/a>/g;

function localizeHref(href: string, locale: Locale, translatedSlugs: ReadonlySet<string>, baseUrl: string): string {
  let origin = '';
  let rest = href;
  if (href.startsWith(`${baseUrl}/`)) {
    origin = baseUrl;
    rest = href.slice(baseUrl.length);
  } else if (!href.startsWith('/') || href.startsWith('//')) {
    return href;
  }
  const cut = rest.search(/[?#]/);
  const suffix = cut < 0 ? '' : rest.slice(cut);
  const slug = (cut < 0 ? rest : rest.slice(0, cut)).replace(/^\/+|\/+$/g, '');
  if (slug === '' || !translatedSlugs.has(slug)) return href;
  return `${origin}${pagePath(slug, locale)}${suffix}`;
}

/**
 * The HTML with each internal link to a page that `locale` has (a slug in `translatedSlugs`) pointed at that
 * translation. `baseUrl` is the site address without a trailing slash.
 */
export function localizeLinks(html: string, locale: Locale, translatedSlugs: ReadonlySet<string>, baseUrl: string): string {
  if (translatedSlugs.size === 0) return html;
  return html.replace(ANCHOR, (anchor: string, head: string, quote: string, href: string, tail: string, text: string) => {
    if (text === href) return anchor;
    return `${head}${quote}${localizeHref(href, locale, translatedSlugs, baseUrl)}${quote}${tail}${text}</a>`;
  });
}
