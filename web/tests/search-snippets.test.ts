import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { HOME_PAGE_SNIPPET, ORIGIN_STORY_SNIPPET, SODS_LAW_VS_MURPHYS_SNIPPET } from '../src/utils/constants.ts';
import { CONTENT_PAGES, applyPageMetadata, buildHomeWebSiteJsonLd, contentPageHeadTitle, generateJsonLd } from '../scripts/ssg.ts';
import { ContentPageView } from '../src/views/content-page.ts';
import { OriginStory } from '../src/views/origin-story.ts';
import { setHomeStructuredData, setSiteStructuredData } from '../src/modules/structured-data.ts';

vi.mock('../src/utils/ads.js', () => ({ triggerAdSense: vi.fn() }));

const SNIPPETS = [HOME_PAGE_SNIPPET, ORIGIN_STORY_SNIPPET, SODS_LAW_VS_MURPHYS_SNIPPET];
const webRoot = path.resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(path.join(webRoot, file), 'utf-8');
const escapeAttr = (text: string) => text.replace(/&/g, '&amp;');

function metaContent(html: string, attr: 'name' | 'property', key: string): string {
  const match = html.match(new RegExp(`<meta\\s+${attr}="${key}"\\s+content="([^"]*)"`));
  return match?.[1] ?? '';
}

function currentDescription(): string {
  return document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '';
}

describe('search snippets of the home page and the two articles', () => {
  beforeEach(() => {
    document.head.innerHTML = '<meta name="description" content="">';
  });

  it('keep titles and descriptions inside the lengths a result shows', () => {
    for (const { title, description } of SNIPPETS) {
      expect(title.length).toBeGreaterThanOrEqual(45);
      expect(title.length).toBeLessThanOrEqual(60);
      expect(description.length).toBeGreaterThanOrEqual(120);
      expect(description.length).toBeLessThanOrEqual(160);
    }
  });

  it('are unique per page', () => {
    expect(new Set(SNIPPETS.map((snippet) => snippet.title)).size).toBe(SNIPPETS.length);
    expect(new Set(SNIPPETS.map((snippet) => snippet.description)).size).toBe(SNIPPETS.length);
  });

  it.each([
    ['origin-story', ORIGIN_STORY_SNIPPET],
    ['murphys-law-vs-sods-law', SODS_LAW_VS_MURPHYS_SNIPPET]
  ])('are what the prerender of /%s writes as title, description, Open Graph and Twitter tags', (slug, snippet) => {
    const page = CONTENT_PAGES.find((entry) => entry.slug === slug)!;
    const html = applyPageMetadata(read('index.html'), {
      title: contentPageHeadTitle(page),
      description: page.description,
      canonicalPath: `/${page.slug}`,
      type: 'article'
    });
    // Parsed, so the build's HTML escaping of apostrophes and ampersands does not matter.
    const head = new DOMParser().parseFromString(html, 'text/html');
    const content = (selector: string) => head.querySelector(selector)?.getAttribute('content');
    expect(head.title).toBe(snippet.title);
    expect(content('meta[name="description"]')).toBe(snippet.description);
    for (const key of ['og:title', 'twitter:title']) expect(content(`meta[property="${key}"]`)).toBe(snippet.title);
    for (const key of ['og:description', 'twitter:description']) expect(content(`meta[property="${key}"]`)).toBe(snippet.description);
  });

  it('keep the site-name suffix in the prerender for content pages that do not opt out', () => {
    const about = CONTENT_PAGES.find((entry) => entry.slug === 'about')!;
    expect(contentPageHeadTitle(about)).toBe(`${about.title} - Murphy's Law Archive`);
  });

  it('use a shorter head title where the headline plus the site name would pass 70 characters', () => {
    const page = CONTENT_PAGES.find((entry) => entry.slug === 'murphys-law-project-management')!;
    const headTitle = contentPageHeadTitle(page);
    expect(headTitle).toBe("Murphy's Law in Project Management - Murphy's Law Archive");
    expect(headTitle.length).toBeLessThan(70);
  });

  it('keep the head title of both long-headline articles within 60 characters, keyword first', () => {
    for (const [slug, expected] of [
      ['why-murphys-law-feels-true', "Why Murphy's Law Feels True - Murphy's Law Archive"],
      ['murphys-law-project-management', "Murphy's Law in Project Management - Murphy's Law Archive"]
    ] as const) {
      const headTitle = contentPageHeadTitle(CONTENT_PAGES.find((entry) => entry.slug === slug)!);
      expect(headTitle).toBe(expected);
      expect(headTitle.length).toBeLessThanOrEqual(60);
    }
  });

  it('are what the prerendered home page template carries, including Open Graph and Twitter', () => {
    const html = read('index.html');
    expect(html).toContain(`<title>${escapeAttr(HOME_PAGE_SNIPPET.title)}</title>`);
    expect(metaContent(html, 'name', 'description')).toBe(HOME_PAGE_SNIPPET.description);
    expect(metaContent(html, 'property', 'og:title')).toBe(HOME_PAGE_SNIPPET.title);
    expect(metaContent(html, 'property', 'og:description')).toBe(HOME_PAGE_SNIPPET.description);
    expect(metaContent(html, 'property', 'twitter:title')).toBe(HOME_PAGE_SNIPPET.title);
    expect(metaContent(html, 'property', 'twitter:description')).toBe(HOME_PAGE_SNIPPET.description);
  });

  it('are what the app sets on /origin-story once it runs', () => {
    OriginStory();
    expect(document.title).toBe(ORIGIN_STORY_SNIPPET.title);
    expect(currentDescription()).toBe(ORIGIN_STORY_SNIPPET.description);
  });

  it('are what the app sets on /murphys-law-vs-sods-law once it runs', () => {
    ContentPageView({ page: 'murphys-law-vs-sods-law', ...SODS_LAW_VS_MURPHYS_SNIPPET, fullTitle: true });
    expect(document.title).toBe(SODS_LAW_VS_MURPHYS_SNIPPET.title);
    expect(currentDescription()).toBe(SODS_LAW_VS_MURPHYS_SNIPPET.description);
  });

  it('keep the site-name suffix on content pages that do not opt out', () => {
    ContentPageView({ page: 'about', title: 'About', description: 'About the archive.' });
    expect(document.title).toBe("About | Murphy's Law Archive");
  });

  it('are the values the app routes in main.ts read, not copies that can drift', () => {
    const main = read('src/main.ts');
    expect(main).toContain('title: HOME_PAGE_SNIPPET.title');
    expect(main).toContain('description: HOME_PAGE_SNIPPET.description');
    expect(main).toContain('title: SODS_LAW_VS_MURPHYS_SNIPPET.title, description: SODS_LAW_VS_MURPHYS_SNIPPET.description, fullTitle: true');
    expect(main).not.toContain('The difference between Murphy');
  });

  it('are the description the home page JSON-LD carries, in the app and in the prerender', () => {
    document.head.innerHTML = '';
    setSiteStructuredData();
    setHomeStructuredData();
    const descriptions = [...document.querySelectorAll('script[type="application/ld+json"]')]
      .map((el) => JSON.parse(el.textContent ?? '{}').description)
      .filter((description) => description !== undefined);
    expect(descriptions).toEqual([HOME_PAGE_SNIPPET.description, HOME_PAGE_SNIPPET.description]);
    // The prerender writes the home WebSite JSON-LD into the template, next to the meta description it must match.
    const prerendered = new DOMParser().parseFromString(
      read('index.html').replace('</head>', `${generateJsonLd(buildHomeWebSiteJsonLd())}\n</head>`),
      'text/html'
    );
    const prerenderedLd = JSON.parse(prerendered.querySelector('script[type="application/ld+json"]:last-of-type')?.textContent ?? '{}');
    expect(prerenderedLd['@type']).toBe('WebSite');
    expect(prerenderedLd.description).toBe(prerendered.querySelector('meta[name="description"]')?.getAttribute('content'));
  });
});
