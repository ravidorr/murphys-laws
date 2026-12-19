import { describe, expect, it } from 'vitest';
import { accentFirstWord, lawBreadcrumbTrail, renderLawBreadcrumb, renderLawCard } from './law-card-markup.ts';

describe('accentFirstWord', () => {
  it('accents the first word of a multi-word title and leaves a one-word title alone', () => {
    expect(accentFirstWord("Grey's Law")).toBe('<span class="accent-text">Grey\'s</span> Law');
    expect(accentFirstWord('Hofstadter')).toBe('Hofstadter');
  });
});

describe('renderLawBreadcrumb', () => {
  it('links every item but the last and escapes labels', () => {
    const html = renderLawBreadcrumb([{ label: 'A & B', href: '/category/a' }, { label: 'Here' }]);
    expect(html).toContain('<a class="breadcrumb-link" href="/browse">Browse</a>');
    expect(html).toContain('href="/category/a">A &amp; B</a>');
    expect(html).toContain('<span class="breadcrumb-current" aria-current="page">Here</span>');
  });

  it('writes the exact markup for one fixed trail', () => {
    const separator = '<span class="breadcrumb-separator" aria-hidden="true"> › </span>';
    expect(renderLawBreadcrumb([{ label: 'Here' }])).toBe(`<nav class="breadcrumb" aria-label="Breadcrumb navigation">
        <ol class="breadcrumb-list">
          <li class="breadcrumb-item"><a href="/" class="breadcrumb-link"><span class="icon breadcrumb-icon" data-icon="home" aria-hidden="true"></span><span>Home</span></a></li>
          <li class="breadcrumb-item">${separator}<a class="breadcrumb-link" href="/browse">Browse</a></li>
          <li class="breadcrumb-item">${separator}<span class="breadcrumb-current" aria-current="page">Here</span></li>
        </ol>
      </nav>`);
  });

  it('writes an empty address for a linked item without one', () => {
    expect(renderLawBreadcrumb([{ label: 'X' }, { label: 'Y' }])).toContain('href="">X</a>');
  });
});

describe('renderLawCard', () => {
  it('renders the card with counts, ids and escaped text', () => {
    const html = renderLawCard({ id: 3, title: 'A <b>', text: 'T "q"', attributionName: 'Ann', upvotes: 2, downvotes: 1 });
    expect(html).toContain('A &lt;b&gt;');
    expect(html).toContain('lod-quote-large">T &quot;q&quot;</blockquote>');
    expect(html).toContain('<p class="attribution lod-attrib">- Ann</p>');
    expect(html).toContain('data-upvote-count>2<');
    expect(html).toContain('data-id="3"');
  });

  it('falls back for a missing title, text, attribution and counts', () => {
    const html = renderLawCard({ id: 'x' });
    expect(html).toContain('<span class="accent-text">Murphy&#39;s</span> Law');
    expect(html).toContain('lod-quote-large"></blockquote>');
    expect(html).not.toContain('class="attribution');
    expect(html).toContain('data-upvote-count>0<');
    expect(html).toContain('data-downvote-count>0<');
  });
});

describe('lawBreadcrumbTrail', () => {
  it('lists the category and the law, naming an untitled law as the app does', () => {
    expect(lawBreadcrumbTrail({ id: 1, title: 'Grey', text: 'T' }, { slug: 'cars', name: 'Cars' }, null)).toEqual([
      { label: 'Cars', href: '/category/cars' },
      { label: 'Grey' },
    ]);
    expect(lawBreadcrumbTrail({ id: 1, title: null, text: 'T' }, { slug: 'cars', name: 'Cars' }, null)).toEqual([
      { label: 'Cars', href: '/category/cars' },
      { label: "Murphy's Law" },
    ]);
  });

  it('leaves the category out without a slug or without a name, as the app does', () => {
    expect(lawBreadcrumbTrail({ id: 1, title: 'Grey' }, { slug: '' }, null)).toEqual([{ label: 'Grey' }]);
    expect(lawBreadcrumbTrail({ id: 1, title: 'Grey' }, { slug: 'cars', name: null }, null)).toEqual([{ label: 'Grey' }]);
    expect(lawBreadcrumbTrail({ id: 1, title: 'Grey' }, { slug: 'cars', name: '' }, null)).toEqual([{ label: 'Grey' }]);
    expect(lawBreadcrumbTrail({ id: 1, title: 'Grey' }, { slug: 'cars' }, null)).toEqual([{ label: 'Grey' }]);
  });

  it('adds the parent and names a corollary by its display title', () => {
    const trail = lawBreadcrumbTrail(
      { id: 2, slug: 'child', title: 'Corollary', text: 'Nothing is as easy as it looks.' },
      { slug: 'cars', name: 'Cars' },
      { id: 1, slug: 'parent', title: 'Murphy', text: null }
    );
    expect(trail).toEqual([
      { label: 'Cars', href: '/category/cars' },
      { label: 'Murphy', href: '/law/parent' },
      { label: 'Nothing is as easy as it looks' },
    ]);
  });

  it('links a parent without a slug by its id and names a generic parent without text as the app does', () => {
    const trail = lawBreadcrumbTrail({ id: 2, title: 'Corollary', text: '' }, { slug: '' }, { id: 7, title: "Murphy's Law" });
    expect(trail).toEqual([
      { label: "Murphy's Law #7", href: '/law/7' },
      { label: "Murphy's Law #2" },
    ]);
  });
});
