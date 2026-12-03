import { describe, expect, it } from 'vitest';
import { localizeLinks } from './localize-links.ts';
import { findLocale } from './locales.ts';

const de = findLocale('de')!;
const zh = findLocale('zh')!;
const SITE = 'https://murphys-laws.com';
const slugs = new Set(['about', 'examples', 'examples/tech', 'privacy']);
const link = (href: string) => `<p><a href="${href}">text</a></p>`;
const localize = (href: string, available: ReadonlySet<string> = slugs) => localizeLinks(link(href), de, available, SITE);

describe('localizeLinks', () => {
  it('points an internal link to a page the locale has at the locale prefix', () => {
    expect(localize('/examples')).toBe(link('/de/examples'));
    expect(localize('/examples/tech')).toBe(link('/de/examples/tech'));
    expect(localizeLinks(link('/about'), zh, slugs, SITE)).toBe(link('/zh/about'));
  });

  it('handles the absolute address on the site and keeps its origin', () => {
    expect(localize(`${SITE}/examples/tech`)).toBe(link(`${SITE}/de/examples/tech`));
    expect(localize(`${SITE}/privacy`)).toBe(link(`${SITE}/de/privacy`));
  });

  it('keeps a trailing slash out, and keeps the query string and the fragment', () => {
    expect(localize('/examples/')).toBe(link('/de/examples'));
    expect(localize('/examples#top')).toBe(link('/de/examples#top'));
    expect(localize('/examples/tech?a=1&amp;b=2#x')).toBe(link('/de/examples/tech?a=1&amp;b=2#x'));
  });

  it('leaves the link alone when the locale does not have the page, so it opens the English page', () => {
    expect(localize('/origin-story')).toBe(link('/origin-story'));
    expect(localize(`${SITE}/origin-story`)).toBe(link(`${SITE}/origin-story`));
    expect(localize('/examples/travel')).toBe(link('/examples/travel'));
  });

  it('leaves the home page, app routes, other sites, relative and non-web links alone', () => {
    for (const href of ['/', SITE, `${SITE}/`, '/browse', '/law/12', '/category/murphys-laws', '/calculator/sods-law', '/api/v1/feed.rss', 'https://github.com/ravidorr/murphys-laws', 'https://example.com/about', `${SITE}.evil.example/about`, '//example.com/about', 'about', '#top', 'mailto:contact@murphys-laws.com']) {
      expect(localize(href)).toBe(link(href));
    }
  });

  it('never treats the empty slug as a translated page', () => {
    expect(localize('/', new Set(['']))).toBe(link('/'));
    expect(localize(SITE + '/', new Set(['']))).toBe(link(SITE + '/'));
  });

  it('does not touch a link that already has a locale prefix, or a locale code that is not a page', () => {
    expect(localize('/de/examples')).toBe(link('/de/examples'));
    expect(localize('/es/examples')).toBe(link('/es/examples'));
  });

  it('rewrites every anchor, keeps its other attributes and leaves addresses outside anchors alone', () => {
    const html = '<p><a class="x" href="/about" title="t">a</a> und <a href="/origin-story">b</a> und <a href="/privacy">c</a></p><pre><code>curl /about\nGET https://murphys-laws.com/examples</code></pre><img src="/about">';
    expect(localizeLinks(html, de, slugs, SITE)).toBe('<p><a class="x" href="/de/about" title="t">a</a> und <a href="/origin-story">b</a> und <a href="/de/privacy">c</a></p><pre><code>curl /about\nGET https://murphys-laws.com/examples</code></pre><img src="/about">');
  });

  it('leaves a link that is its own text alone, so the text and the target agree', () => {
    const autolink = `<p><a href="${SITE}/examples/tech">${SITE}/examples/tech</a> and <a href="/about">/about</a></p>`;
    expect(localizeLinks(autolink, de, slugs, SITE)).toBe(autolink);
  });

  it('handles single-quoted addresses, other attributes before the href and a title that names an address', () => {
    expect(localizeLinks("<a href='/about'>a</a>", de, slugs, SITE)).toBe("<a href='/de/about'>a</a>");
    expect(localizeLinks('<a data-href="/privacy" href="/about">a</a>', de, slugs, SITE)).toBe('<a data-href="/privacy" href="/de/about">a</a>');
    expect(localizeLinks('<a title="see href=&quot;/privacy&quot;" href="/about">a</a>', de, slugs, SITE)).toBe('<a title="see href=&quot;/privacy&quot;" href="/de/about">a</a>');
  });

  it('rewrites a link whose text spans lines or holds markup', () => {
    expect(localizeLinks('<a href="/about"><strong>a</strong>\nb</a>', de, slugs, SITE)).toBe('<a href="/de/about"><strong>a</strong>\nb</a>');
  });

  it('returns the html unchanged when the locale has no pages', () => {
    const html = link('/about');
    expect(localizeLinks(html, de, new Set(), SITE)).toBe(html);
  });
});
