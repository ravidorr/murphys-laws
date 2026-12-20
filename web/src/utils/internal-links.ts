import type { ContentPage } from './markdown-content.ts';
import { getCategoryPosterLink, getLawPosterLink } from './poster-links.ts';

export interface InternalLink {
  href: string;
  label: string;
  description: string;
}

/** A button into the archive (a category, Browse, Categories, or Submit). */
export interface ArticleArchiveLink {
  href: string;
  label: string;
}

/** Archive entry points for a long-form article page. */
export interface ArticleArchiveLinks {
  /** Category whose top-scoring laws are featured after the article. */
  featuredCategory: { slug: string; name: string };
  /** Button row under the article title. The first link is the primary call to action. */
  links: ArticleArchiveLink[];
  /** One next step shown right after the article card, before the featured laws. */
  endLink?: ArticleArchiveLink;
}

interface LawLinkContext {
  lawText?: string | null;
  categorySlug?: string | null;
  categoryName?: string | null;
  lawTitle?: string | null;
}

const HUB_LINKS: InternalLink[] = [
  { href: '/best-murphys-laws', label: "Best Murphy's Laws", description: 'Start with the strongest archive entries.' },
  { href: '/funniest-murphys-laws', label: "Funniest Murphy's Laws", description: 'Browse the sharpest comic failures.' },
  { href: '/murphys-laws-about-work', label: "Murphy's Laws About Work", description: 'Office, project, and meeting mishaps.' },
  { href: '/murphys-laws-about-technology', label: "Murphy's Laws About Technology", description: 'Software, systems, and technical failures.' },
  { href: '/murphys-law-vs-sods-law', label: "Murphy's Law vs Sod's Law", description: 'Understand the difference between the two maxims.' },
];

const CATEGORY_LINKS: Record<string, InternalLink[]> = {
  'murphys-technology-laws': [
    { href: '/murphys-laws-about-technology', label: 'Technology hub', description: 'A curated technology-focused Murphy hub.' },
    { href: '/examples/tech', label: 'Technology examples', description: 'Real situations where tech goes sideways.' },
    { href: '/calculator/sods-law', label: "Sod's Law Calculator", description: 'Model task risk with urgency and complexity.' },
  ],
  'murphys-computer-laws': [
    { href: '/murphys-laws-about-technology', label: 'Technology hub', description: 'Software, hardware, and system failures.' },
    { href: '/examples/tech', label: 'Technology examples', description: 'Common tech scenarios with linked laws.' },
    { href: '/category/murphys-technology-laws', label: 'Related technology laws', description: 'A broader technical category.' },
  ],
  'murphys-office-laws': [
    { href: '/murphys-laws-about-work', label: 'Work hub', description: 'Murphy at meetings, email, and planning.' },
    { href: '/examples/work', label: 'Work examples', description: 'Real workplace scenarios.' },
    { href: '/calculator/sods-law', label: "Sod's Law Calculator", description: 'Estimate risk before the deadline does.' },
  ],
  'murphys-travel-laws': [
    { href: '/examples/travel', label: 'Travel examples', description: 'Flights, luggage, weather, and timing.' },
    { href: '/category/murphys-bus-laws', label: 'Bus laws', description: 'Related transport frustrations.' },
    { href: '/calculator/sods-law', label: "Sod's Law Calculator", description: 'Model what pressure does to travel plans.' },
  ],
  'murphys-love-laws': [
    { href: '/examples/everyday-life', label: 'Everyday examples', description: 'Life and relationship-adjacent mishaps.' },
    { href: '/funniest-murphys-laws', label: 'Funny laws', description: 'Humor that starts with painful recognition.' },
  ],
};

export function getHubLinks(): InternalLink[] {
  return [...HUB_LINKS];
}

// Laws that have a long-form article about them: the law page leads with a link to it.
// Keyed by exact title because law ids differ between environments and the API does not return a law's slug.
const LAW_ARTICLE_LINKS: Record<string, InternalLink> = {
  "Crane's law": {
    href: '/cranes-law',
    label: "Crane's Law: No Free Lunch",
    description: 'Where the name and the saying come from.',
  },
};

export function getLawDetailInternalLinks(context: LawLinkContext): InternalLink[] {
  const articleLink = context.lawTitle ? LAW_ARTICLE_LINKS[context.lawTitle] : undefined;
  const lead = articleLink ? [articleLink] : [];
  // After the four-link cap: a poster link is a bonus, never a reason to drop a category link
  const poster = getLawPosterLink(context.lawText, context.lawTitle);
  const withPoster = (links: InternalLink[]): InternalLink[] => (poster ? [...links, poster] : links);

  if (!context.categorySlug) {
    return withPoster([
      ...lead,
      { href: '/browse', label: 'Browse all laws', description: 'Search the complete archive.' },
      { href: '/categories', label: 'Browse categories', description: 'Find laws by topic.' },
      HUB_LINKS[0]!,
    ]);
  }

  return withPoster([
    ...lead,
    {
      href: `/category/${context.categorySlug}`,
      label: context.categoryName || 'Same category',
      description: 'Read more laws in this category.',
    },
    ...(CATEGORY_LINKS[context.categorySlug] ?? []),
  ].slice(0, 4));
}

export function getCategoryHubLinks(categorySlug: string): InternalLink[] {
  const links = CATEGORY_LINKS[categorySlug] ?? [
    { href: '/best-murphys-laws', label: "Best Murphy's Laws", description: 'A curated starting point.' },
    { href: '/categories', label: 'All categories', description: 'Find neighboring topics.' },
  ];
  const poster = getCategoryPosterLink(categorySlug);
  return poster ? [...links, poster] : links;
}

export function getCalculatorScenarioLinks(calculator: 'sods-law' | 'buttered-toast'): InternalLink[] {
  if (calculator === 'sods-law') {
    return [
      { href: '/murphys-law-vs-sods-law', label: "Murphy's Law vs Sod's Law", description: 'Why this calculator uses Sod’s framing.' },
      { href: '/examples/work', label: 'Work examples', description: 'Deadline and meeting scenarios.' },
      { href: '/category/murphys-office-laws', label: 'Office laws', description: 'Where pressure tends to break plans.' },
    ];
  }

  return [
    { href: '/examples/everyday-life', label: 'Everyday examples', description: 'Small domestic failures with familiar timing.' },
    { href: '/funniest-murphys-laws', label: 'Funny laws', description: 'More memorable failures.' },
    { href: '/category/murphys-gravity-laws', label: 'Gravity laws', description: 'Related falling-object trouble.' },
  ];
}

const ORIGINAL_LAWS = { slug: 'murphys-laws', name: "Murphy's Laws" };
const OFFICE_LAWS = { slug: 'murphys-office-laws', name: "Murphy's Office Laws" };
const BROWSE_LINK: ArticleArchiveLink = { href: '/browse', label: 'Browse all laws' };
const CATEGORIES_LINK: ArticleArchiveLink = { href: '/categories', label: 'All categories' };
const ORIGINAL_LAWS_LINK: ArticleArchiveLink = { href: '/category/murphys-laws', label: "Murphy's original laws" };
const TECHNOLOGY_LAWS_LINK: ArticleArchiveLink = { href: '/category/murphys-technology-laws', label: 'Technology laws' };
const OFFICE_LAWS_LINK: ArticleArchiveLink = { href: '/category/murphys-office-laws', label: 'Office laws' };
const TRAVEL_LAWS_LINK: ArticleArchiveLink = { href: '/category/murphys-travel-laws', label: 'Travel laws' };
const SUBMIT_LINK: ArticleArchiveLink = { href: '/submit', label: 'Submit your own' };

// Article pages render Markdown prose only; these give each one a way into the archive.
// Pages without an entry render no archive block.
const ARTICLE_ARCHIVE_LINKS: Partial<Record<ContentPage, ArticleArchiveLinks>> = {
  'origin-story': {
    featuredCategory: ORIGINAL_LAWS,
    links: [
      { href: '/category/murphys-laws', label: "Read the original Murphy's Laws" },
      TECHNOLOGY_LAWS_LINK,
      BROWSE_LINK,
    ],
    endLink: { href: '/category/murphys-laws', label: "Read Murphy's original laws" },
  },
  examples: {
    featuredCategory: ORIGINAL_LAWS,
    links: [TECHNOLOGY_LAWS_LINK, OFFICE_LAWS_LINK, TRAVEL_LAWS_LINK, CATEGORIES_LINK, SUBMIT_LINK],
  },
  // The article text links the examples, the origin story and the calculator, so this row offers
  // the two archive entry points the text does not link.
  'murphys-law-vs-sods-law': {
    featuredCategory: ORIGINAL_LAWS,
    links: [BROWSE_LINK, CATEGORIES_LINK],
    endLink: { href: '/origin-story', label: 'Read the origin story' },
  },
  'cranes-law': {
    featuredCategory: ORIGINAL_LAWS,
    links: [ORIGINAL_LAWS_LINK, BROWSE_LINK, SUBMIT_LINK],
  },
  'why-murphys-law-feels-true': {
    featuredCategory: OFFICE_LAWS,
    links: [OFFICE_LAWS_LINK, ORIGINAL_LAWS_LINK, BROWSE_LINK],
  },
  'murphys-law-project-management': {
    featuredCategory: OFFICE_LAWS,
    links: [OFFICE_LAWS_LINK, TECHNOLOGY_LAWS_LINK, BROWSE_LINK],
  },
  'murphys-laws-about-work': {
    featuredCategory: OFFICE_LAWS,
    links: [OFFICE_LAWS_LINK, BROWSE_LINK],
  },
  'examples/work': {
    featuredCategory: OFFICE_LAWS,
    links: [OFFICE_LAWS_LINK, BROWSE_LINK],
  },
  'examples/travel': {
    featuredCategory: { slug: 'murphys-travel-laws', name: "Murphy's Travel Laws" },
    links: [TRAVEL_LAWS_LINK, { href: '/category/murphys-bus-laws', label: 'Bus laws' }, BROWSE_LINK],
  },
  'examples/tech': {
    featuredCategory: { slug: 'murphys-technology-laws', name: "Murphy's Technology Laws" },
    links: [TECHNOLOGY_LAWS_LINK, { href: '/category/murphys-computer-laws', label: 'Computer laws' }, BROWSE_LINK],
  },
  'examples/everyday-life': {
    featuredCategory: ORIGINAL_LAWS,
    links: [ORIGINAL_LAWS_LINK, { href: '/category/murphys-gravity-laws', label: 'Gravity laws' }, CATEGORIES_LINK],
  },
};

export function getArticleArchiveLinks(page: ContentPage): ArticleArchiveLinks | null {
  return ARTICLE_ARCHIVE_LINKS[page] ?? null;
}

/**
 * Renders an archive button. `data-nav` is the route without its leading slash
 * ("category/<slug>", "browse"); onNavigate splits compound routes.
 */
function renderArticleCta(link: ArticleArchiveLink, variant: 'primary' | 'outline'): string {
  const route = link.href.slice(1);
  const kind = route.startsWith('category/') ? 'category' : route;
  return `<a href="${link.href}" class="btn ${variant} article-cta article-cta--${kind}" data-nav="${route}">${link.label}</a>`;
}

/** A card of article buttons: the one markup the next-steps row and the end-of-article step share. `position` is what a click reports. */
function renderArticleNav(className: string, position: string, label: string, buttons: string): string {
  return `<nav class="section card card--section section-card ${className}" aria-label="${label}" data-cta-position="${position}"><div class="section-body"><div class="not-found-actions">${buttons}</div></div></nav>`;
}

/** One compact button row into the archive, rendered under an article's title. */
export function renderArticleNextSteps(archive: ArticleArchiveLinks | null): string {
  if (!archive) return '';

  return renderArticleNav(
    'article-next-steps',
    'next_steps',
    'Explore and contribute',
    archive.links.map((link, index) => renderArticleCta(link, index === 0 ? 'primary' : 'outline')).join(''),
  );
}

/**
 * The single next step right after an article's card, for pages whose archive
 * entry sets `endLink`. Other pages get an empty string.
 */
export function renderArticleEndLink(archive: ArticleArchiveLinks | null): string {
  return archive?.endLink ? renderArticleNav('article-end-link mt-8', 'end_of_article', 'Next step', renderArticleCta(archive.endLink, 'primary')) : '';
}

/** Button under an article's featured laws: the whole category. */
export function renderArticleFeaturedLawsActions({ slug, name }: ArticleArchiveLinks['featuredCategory']): string {
  return `<div class="not-found-actions">${renderArticleCta({ href: `/category/${slug}`, label: `See all ${name}` }, 'primary')}</div>`;
}

/**
 * Submit button after an article, outside the featured-laws card so it still
 * shows when that card hides itself (no laws, or the request fails).
 */
export function renderArticleSubmitAction(): string {
  return `<div class="article-submit-action mt-8" data-cta-position="featured_laws"><div class="not-found-actions">${renderArticleCta({ href: '/submit', label: 'Submit your own' }, 'outline')}</div></div>`;
}

export function renderInternalLinkList(links: InternalLink[]): string {
  return `
    <ul class="internal-link-list">
      ${links.map((link) => `
        <li>
          <a href="${link.href}">${link.label}</a>
          <span>${link.description}</span>
        </li>
      `).join('')}
    </ul>`;
}
