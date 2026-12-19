// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildStaticLawDetailContent } from '../scripts/ssg.ts';
import templateHtml from '@views/templates/law-detail.html?raw';
import breadcrumbTemplate from '@components/templates/breadcrumb.html?raw';
import { lawBreadcrumbTrail, renderLawBreadcrumb, renderLawCard } from '../../shared/modules/law-card-markup.ts';
import { getDefaultLawContext } from '../src/utils/law-context-copy.ts';
import { getLawDetailInternalLinks } from '../src/utils/internal-links.ts';

// The law page's largest contentful paint is the law text. The prerendered card must look like the
// card the app renders after its API request, or the app's card becomes a later, larger LCP element.
const template = new DOMParser().parseFromString(templateHtml, 'text/html');
const hydratedCard = (template.querySelector('template[data-law-card-template]') as HTMLTemplateElement).content;

function prerenderedCard(overrides: Record<string, unknown> = {}): Element {
  const html = buildStaticLawDetailContent({
    id: 2375,
    title: "Grey's Law",
    text: 'Any sufficiently advanced incompetence is indistinguishable from malice.',
    category_slug: 'murphys-laws',
    category_name: "Murphy's Laws",
    attributions: [{ name: 'Robert J. Hanlon' }],
    upvotes: 5,
    downvotes: 1,
    ...overrides
  });
  return new DOMParser().parseFromString(html, 'text/html').querySelector('.law-detail-card')!;
}

const classesOf = (el: Element | null): string[] => [...(el?.classList ?? [])].sort();
const sharedClasses = (a: Element | null, b: Element | null): string[] => classesOf(a).filter((c) => classesOf(b).includes(c));

describe('prerendered law card matches the hydrated card', () => {
  const pairs: Array<[string, string]> = [
    ['article', '.law-detail-card'],
    ['header', 'header'],
    ['title', 'h1'],
    ['body', '.card-body'],
    ['quote', 'blockquote'],
  ];

  it.each(pairs)('gives the %s the classes that size it in the hydrated card', (_name, selector) => {
    const hydrated = hydratedCard.querySelector(selector);
    const prerendered = selector === '.law-detail-card' ? prerenderedCard() : prerenderedCard().querySelector(selector);
    expect(hydrated).not.toBeNull();
    // Every class the hydrated element has (except its data-* hooks, which are not classes) is on the prerendered one
    for (const cls of classesOf(hydrated)) expect(classesOf(prerendered)).toContain(cls);
  });

  it('gives the attribution the hydrated attribution classes', () => {
    const hydrated = hydratedCard.querySelector('[data-law-attribution]');
    expect(sharedClasses(prerenderedCard().querySelector('.attribution'), hydrated)).toEqual(classesOf(hydrated));
  });

  it('holds the law text in the same element the app renders it in', () => {
    const quote = prerenderedCard().querySelector('blockquote');
    expect(quote?.textContent).toBe('Any sufficiently advanced incompetence is indistinguishable from malice.');
    expect(prerenderedCard().querySelector('h1 .accent-text')?.textContent).toBe("Grey's");
  });

  it('puts nothing above the law text that the hydrated card lacks', () => {
    const card = prerenderedCard();
    expect(card.querySelector('header')?.children).toHaveLength(1);
    // The quote is the first thing in the body, as in the hydrated card, so it sits at the same height
    expect(card.querySelector('.card-body')?.firstElementChild?.tagName).toBe('BLOCKQUOTE');
    expect(hydratedCard.querySelector('.card-body')?.firstElementChild?.tagName).toBe('BLOCKQUOTE');
  });

  it('ends the card with the footer the hydrated card has, so the content under it does not move', () => {
    const hydrated = hydratedCard.querySelector('footer')!;
    const card = prerenderedCard();
    const footer = card.querySelector('footer')!;
    expect(card.lastElementChild).toBe(footer);
    for (const cls of classesOf(hydrated)) expect(classesOf(footer)).toContain(cls);
    for (const selector of ['.left .vote-group', '.right .btn.outline', '.right .btn:not(.outline)', '[data-vote="up"]', '[data-vote="down"]', '.left [data-favorite-btn]']) {
      expect(footer.querySelector(selector), selector).not.toBeNull();
    }
    expect(footer.querySelector('[data-upvote-count]')?.textContent).toBe('5');
    expect(footer.querySelector('[data-downvote-count]')?.textContent).toBe('1');
    expect(footer.querySelector('[data-vote="up"]')?.getAttribute('data-id')).toBe('2375');
    // Nothing answers the buttons before the app runs, so the build writes them disabled
    expect([...footer.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
    // Up and down votes, the save button and the random law button
    expect(footer.querySelectorAll('button').length).toBe(4);
    expect(hydrated.querySelector('.left [data-favorite-btn]')).not.toBeNull();
  });

  it('puts the source status in its own section, as the app does', () => {
    const html = buildStaticLawDetailContent({ id: 7, title: 'No attribution here', text: 'A law.' });
    const section = new DOMParser().parseFromString(html, 'text/html').querySelector('[aria-labelledby="law-provenance-heading"]');
    expect(section?.textContent).toContain('Source not yet verified by the archive.');
    const attributed = new DOMParser().parseFromString(
      buildStaticLawDetailContent({ id: 7, title: 'Attributed', text: 'A law.', attributions: [{ name: 'Edward A. Murphy Jr.' }] }),
      'text/html'
    );
    expect(attributed.querySelector('[aria-labelledby="law-provenance-heading"]')?.textContent).toContain('Attributed to Edward A. Murphy Jr.');
    expect(attributed.querySelector('.attribution')?.className).toBe('attribution lod-attrib');
  });

  it('renders no attribution line for a law without one, and the context paragraph the app renders', () => {
    const doc = new DOMParser().parseFromString(buildStaticLawDetailContent({ id: 7, title: 'Plain', text: 'A law.' }), 'text/html');
    expect(doc.querySelector('.attribution')).toBeNull();
    const context = doc.querySelector('[aria-labelledby="law-context-heading"] .law-context-inner > p.law-context-text');
    expect(context?.textContent).toBe(getDefaultLawContext());
  });

  it('uses the breadcrumb markup of the app, so the page is as tall before the app as after', () => {
    const doc = new DOMParser().parseFromString(buildStaticLawDetailContent({ id: 7, title: 'Plain', text: 'A law.', category_slug: 'cars', category_name: 'Cars' }), 'text/html');
    const appCrumb = new DOMParser().parseFromString(breadcrumbTemplate, 'text/html');
    expect(doc.querySelector('nav.breadcrumb')?.getAttribute('aria-label')).toBe(appCrumb.querySelector('nav')?.getAttribute('aria-label'));
    expect(doc.querySelector('nav.breadcrumb > ol.breadcrumb-list')).not.toBeNull();
    expect(doc.querySelectorAll('.breadcrumb-item')).toHaveLength(4);
    expect(doc.querySelector('.breadcrumb-current[aria-current="page"]')?.textContent).toBe('Plain');
    expect(doc.querySelector('.breadcrumb-link[href="/category/cars"]')?.textContent).toBe('Cars');
  });

  it('leaves a one-word title unaccented, as the app does', () => {
    expect(prerenderedCard({ title: 'Hofstadter' }).querySelector('h1')?.innerHTML).toBe('Hofstadter');
  });

  it('lists the same poster link as the app does, for a law that a single-law poster shows', () => {
    const poster = { title: 'Smile', text: 'Smile. Tomorrow will be worse.' };
    const links = (html: string): string[] => [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('.internal-link-list a')].map((a) => a.getAttribute('href') as string);
    const prerendered = links(buildStaticLawDetailContent({ id: 938, category_slug: 'murphys-laws', category_name: "Murphy's Laws", ...poster }));
    expect(prerendered).toContain('/posters#poster-laws-print');
    expect(prerendered).toEqual(getLawDetailInternalLinks({ categorySlug: 'murphys-laws', categoryName: "Murphy's Laws", lawTitle: poster.title, lawText: poster.text }).map((link) => link.href));
    expect(links(buildStaticLawDetailContent({ id: 1, category_slug: 'murphys-laws', category_name: "Murphy's Laws", title: 'Other', text: 'No poster shows this law.' }))).not.toContain('/posters#poster-laws-print');
  });

  it.each([
    ['a titled law', {}, null],
    ['an untitled law', { title: undefined }, null],
    ['a law with a category slug but no category name', { category_name: undefined }, null],
    ['a law with a category slug and an empty category name', { category_name: '' }, null],
    ['a corollary', { title: 'Corollary', text: 'Nothing is as easy as it looks.' }, { id: 1, slug: 'murphys-law', title: "Murphy's Law", text: 'Anything that can go wrong will.' }],
  ])('writes the shared card and breadcrumb for %s, as the backend does for a law added after the build', (_name, overrides, parent) => {
    // The build and the backend's injected page both render from the shared module; this pins the build's call to it
    // (the backend's test pins its own), and the hydrated-template tests above pin the markup itself
    const law = { id: 2375, title: "Grey's Law", text: 'Any sufficiently advanced incompetence is indistinguishable from malice.', category_slug: 'murphys-laws', category_name: "Murphy's Laws", attributions: [{ name: 'Robert J. Hanlon' }], upvotes: 5, downvotes: 1, slug: 'greys-law', ...overrides };
    const html = buildStaticLawDetailContent(law, [], { corollaries: [], parent });
    expect(html).toContain(renderLawBreadcrumb(lawBreadcrumbTrail(law, { slug: law.category_slug, name: law.category_name }, parent)));
    expect(html).toContain(renderLawCard({ id: law.id, title: law.title, text: law.text, attributionName: 'Robert J. Hanlon', upvotes: 5, downvotes: 1 }));
  });
});
