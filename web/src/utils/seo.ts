/**
 * SEO utility functions
 */
import { SITE_NAME, SITE_URL } from './constants.ts';

export function buildCanonicalUrl(pathOrUrl: string): string {
  const base = new URL(SITE_URL);
  const input = pathOrUrl.startsWith('http')
    ? new URL(pathOrUrl)
    : new URL(pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`, base);
  input.protocol = base.protocol;
  input.host = base.host;
  input.search = '';
  input.hash = '';
  return input.toString().replace(/\/$/, input.pathname === '/' ? '/' : '');
}

export {
  buildLawSeo,
  buildUniqueLawSeo,
  cutAtWord,
  cutForSnippet,
  isGenericLawTitle,
  lawDisplayTitle,
  truncateTitle
} from '@shared/modules/law-seo.ts';
export type { LawSeo, LawSeoInput, LawSeoOptions } from '@shared/modules/law-seo.ts';

export interface BreadcrumbItem {
  name: string;
  /** Site-relative path such as `/categories`; use `/` for the home page. */
  path: string;
}

/**
 * Build a schema.org BreadcrumbList for the given trail (home first).
 */
export function buildBreadcrumbList(items: BreadcrumbItem[]): Record<string, unknown> {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': items.map((item, index) => ({
      '@type': 'ListItem',
      'position': index + 1,
      'name': item.name,
      'item': item.path === '/' ? SITE_URL : `${SITE_URL}${item.path}`
    }))
  };
}

/** The four topic pages under the `/examples` hub, in the order the hub lists them. */
export const EXAMPLE_TOPIC_PAGES: ReadonlyArray<{ slug: string; name: string }> = [
  { slug: 'examples/tech', name: "Murphy's Law Technology Examples" },
  { slug: 'examples/work', name: "Murphy's Law Work Examples" },
  { slug: 'examples/travel', name: "Murphy's Law Travel Examples" },
  { slug: 'examples/everyday-life', name: "Everyday Murphy's Law Examples" }
];

/** Script id (without the `jsonld-` prefix) shared by the prerender and the app so one block is ever present. */
export const EXAMPLES_PAGE_JSONLD_ID = 'examples-page';

/**
 * schema.org CollectionPage for the `/examples` hub: a page that gathers examples and lists the four topic pages it
 * links to. Every listed page is linked from the hub's intro; no author, dates, ratings or counts beyond the list itself.
 * The prerender (web/scripts/ssg.ts) and the app (web/src/views/examples.ts) both call this, so they cannot drift.
 */
export function buildExamplesPageJsonLd(): Record<string, unknown> {
  const url = buildCanonicalUrl('/examples');
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    'name': "Murphy's Law Examples",
    'url': url,
    'description': "Real-life Murphy's Law examples from technology, work, travel, and everyday situations.",
    'isPartOf': { '@type': 'WebSite', 'name': SITE_NAME, 'url': SITE_URL },
    'mainEntity': {
      '@type': 'ItemList',
      'name': "Murphy's Law examples by topic",
      'numberOfItems': EXAMPLE_TOPIC_PAGES.length,
      'itemListElement': EXAMPLE_TOPIC_PAGES.map((page, index) => ({
        '@type': 'ListItem',
        'position': index + 1,
        'name': page.name,
        'url': buildCanonicalUrl(`/${page.slug}`)
      }))
    }
  };
}
