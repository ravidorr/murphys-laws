import {
  buildBreadcrumbList,
  buildCanonicalUrl,
  buildExamplesPageJsonLd,
  EXAMPLE_TOPIC_PAGES,
  EXAMPLES_PAGE_JSONLD_ID,
  buildLawSeo,
  buildUniqueLawSeo,
  cutAtWord,
  isGenericLawTitle,
  truncateTitle
} from '../src/utils/seo.ts';
import { setJsonLd } from '../src/modules/structured-data.ts';
import { CONTENT_PAGES, buildContentPageJsonLd, generateJsonLd } from '../scripts/ssg.ts';

describe('SEO utilities', () => {
  describe('truncateTitle', () => {
    // Default suffix is " - Murphy's Law Archive" (23 chars)
    // Max total length is 60 chars (reduced from 70 for better SERP display)
    // So max title length is 37 chars
    const localThis: { maxTitleLength: number; defaultSuffix: string } = {
      maxTitleLength: 37,
      defaultSuffix: " - Murphy's Law Archive",
    };

    it('returns title unchanged when under max length', () => {
      const title = "Murphy's Laws"; // 13 chars
      const result = truncateTitle(title);
      expect(result).toBe(title);
    });

    it('returns title unchanged when exactly at max length', () => {
      // Create a title exactly 37 chars long
      const title = "Murphy's Laws of Something Really ZZZ"; // 37 chars
      expect(title.length).toBe(localThis.maxTitleLength);
      const result = truncateTitle(title);
      expect(result).toBe(title);
    });

    it('truncates title when over max length', () => {
      const title = "Murphy's Role-Playing by Internet Message Board Laws"; // 53 chars
      expect(title.length).toBeGreaterThan(localThis.maxTitleLength);
      const result = truncateTitle(title);
      expect(result.endsWith('...')).toBe(true);
      expect(result.length + localThis.defaultSuffix.length).toBeLessThanOrEqual(60);
    });

    it('truncates at word boundary when possible', () => {
      const title = "Murphy's Role-Playing by Internet Message Board Laws";
      const result = truncateTitle(title);
      // Should not cut in the middle of a word - truncates at trailing space boundary
      expect(result).toBe("Murphy's Role-Playing by Internet...");
    });

    it('keeps total length under 60 chars with default suffix', () => {
      const title = "Murphy's Role-Playing by Internet Message Board Laws";
      const result = truncateTitle(title);
      const totalLength = result.length + localThis.defaultSuffix.length;
      expect(totalLength).toBeLessThanOrEqual(60);
    });

    it('handles custom suffix length', () => {
      const title = "Murphy's Role-Playing by Internet Laws"; // 39 chars
      const customSuffix = " | Site"; // 7 chars
      const result = truncateTitle(title, customSuffix);
      // Max title length = 60 - 7 = 53 chars
      // Title is 39 chars, so no truncation needed
      expect(result).toBe(title);
    });

    it('truncates with custom suffix when needed', () => {
      const title = "This is a very long title that will definitely need to be truncated for SEO";
      const customSuffix = " | Site"; // 7 chars, max title = 53 chars
      const result = truncateTitle(title, customSuffix);
      expect(result.endsWith('...')).toBe(true);
      expect(result.length + customSuffix.length).toBeLessThanOrEqual(60);
    });

    it('handles short titles', () => {
      const title = "Laws";
      const result = truncateTitle(title);
      expect(result).toBe(title);
    });

    it('handles single word long titles', () => {
      // A very long single word - should still truncate even without word boundary
      const title = "Supercalifragilisticexpialidociouslawsofmurphy12345";
      const result = truncateTitle(title);
      expect(result.endsWith('...')).toBe(true);
      expect(result.length + localThis.defaultSuffix.length).toBeLessThanOrEqual(60);
    });

    it('preserves apostrophes and special characters', () => {
      const title = "Murphy's Laws";
      const result = truncateTitle(title);
      expect(result).toContain("'");
    });
  });

  describe('buildCanonicalUrl', () => {
    it('normalizes paths against the canonical apex host', () => {
      expect(buildCanonicalUrl('/law/123')).toBe('https://murphys-laws.com/law/123');
      expect(buildCanonicalUrl('categories')).toBe('https://murphys-laws.com/categories');
    });

    it('removes www host variants and query strings from canonical URLs', () => {
      expect(buildCanonicalUrl('https://www.murphys-laws.com/browse?q=toast')).toBe('https://murphys-laws.com/browse');
    });

    it('keeps root canonical URL slash', () => {
      expect(buildCanonicalUrl('/')).toBe('https://murphys-laws.com/');
    });
  });
});

describe('law SEO helpers', () => {
  describe('cutAtWord', () => {
    it('returns short text with collapsed whitespace', () => {
      expect(cutAtWord('  a   b  ', 20)).toBe('a b');
    });

    it('cuts at a word boundary and adds an ellipsis', () => {
      const result = cutAtWord('The quick brown fox jumps over the lazy dog again', 30);
      expect(result.length).toBeLessThanOrEqual(30);
      expect(result.endsWith('...')).toBe(true);
      expect(result).toBe('The quick brown fox jumps...');
    });

    it('can cut without an ellipsis', () => {
      expect(cutAtWord('The quick brown fox jumps over the lazy dog', 20, false)).toBe('The quick brown fox');
    });

    it('cuts mid-word when no usable space exists', () => {
      expect(cutAtWord('Supercalifragilisticexpialidocious', 12)).toBe('Supercali...');
    });
  });

  describe('isGenericLawTitle', () => {
    it.each([undefined, null, '', '  ', "Murphy's Law", 'corollary', 'LAW'])('treats %j as generic', (title) => {
      expect(isGenericLawTitle(title as string | null | undefined)).toBe(true);
    });

    it('keeps meaningful titles', () => {
      expect(isGenericLawTitle("Hofstadter's Law")).toBe(false);
    });
  });

  describe('buildLawSeo', () => {
    it('keeps a meaningful law title', () => {
      const seo = buildLawSeo({ id: 1, title: "Hofstadter's Law", text: 'It always takes longer than you expect, even when you take into account Hofstadter\'s Law.' });
      expect(seo.title).toBe("Hofstadter's Law - Murphy's Law Archive");
      expect(seo.headline).toBe("Hofstadter's Law");
    });

    it('derives the title from the text for generic titles', () => {
      const seo = buildLawSeo({ id: 2, title: "Murphy's Law", text: "Night vision - isn't." });
      expect(seo.title).toBe("Night vision - isn't - Murphy's Law Archive");
      expect(seo.headline).toBe("Night vision - isn't");
    });

    it('keeps derived titles within 60 characters', () => {
      const seo = buildLawSeo({ id: 3, title: 'Corollary', text: 'Every instructor assumes that you have nothing else to do except study for that course.' });
      expect(seo.title.length).toBeLessThanOrEqual(60);
      expect(seo.title.endsWith("... - Murphy's Law Archive")).toBe(true);
    });

    it('falls back to the id when title and text are both empty', () => {
      const seo = buildLawSeo({ id: 4, title: '', text: '' });
      expect(seo.title).toBe("Murphy's Law #4 - Murphy's Law Archive");
      expect(seo.description).toBe("A Murphy's Law from the Murphy's Law Archive.");
    });

    it('uses the law text alone for short laws, without a category tail', () => {
      const seo = buildLawSeo({ id: 5, text: 'Anything that can go wrong will', category_name: 'General' });
      expect(seo.description).toBe('Anything that can go wrong will');
      expect(seo.description).not.toContain('category');
    });

    it('names the title from the text when a law is titled generically', () => {
      const seo = buildLawSeo({ id: 10, title: 'Law', text: "Lackland's Laws:", category_name: 'War' });
      expect(seo.title).toBe("Lackland's Laws - Murphy's Law Archive");
      expect(seo.description).toBe("Lackland's Laws");
    });

    it('keeps a description of exactly 120 characters and cuts one of 121', () => {
      const exact = `${'word '.repeat(23)}wordy`.slice(0, 120);
      expect(exact).toHaveLength(120);
      expect(buildLawSeo({ id: 7, text: exact }).description).toBe(exact);
      const over = buildLawSeo({ id: 7, text: `${exact}x` }).description;
      expect(over.length).toBeLessThanOrEqual(120);
      expect(over.endsWith('...')).toBe(true);
    });

    it('leaves short descriptions untouched', () => {
      const text = 'A'.repeat(100);
      expect(buildLawSeo({ id: 7, text }).description).toBe(text);
    });

    it('truncates long descriptions at a word boundary', () => {
      const text = 'word '.repeat(60);
      const { description } = buildLawSeo({ id: 8, text });
      expect(description.length).toBeLessThanOrEqual(120);
      expect(description.endsWith('...')).toBe(true);
    });

    it('adds the law id to a short description without cutting it, and to the empty fallback', () => {
      expect(buildLawSeo({ id: 12345, text: 'Short law.' }, { disambiguateDescription: true }).description).toBe('Short law. (Law #12345)');
      const fallback = buildLawSeo({ id: 4, text: '' }, { disambiguateDescription: true }).description;
      expect(fallback).toBe("A Murphy's Law from the Murphy's Law Archive. (Law #4)");
      const long = buildLawSeo({ id: 12345, text: 'word '.repeat(40) }, { disambiguateDescription: true }).description;
      expect(long.length).toBeLessThanOrEqual(120);
      expect(long.endsWith('(Law #12345)')).toBe(true);
    });

    it('can disambiguate title and description with the law id', () => {
      const seo = buildLawSeo(
        { id: 9, title: 'Corollary', text: 'Same text for two laws that is quite long and identical, honestly.' },
        { disambiguateTitle: true, disambiguateDescription: true }
      );
      expect(seo.title).toBe("Same text for two laws that is #9 - Murphy's Law Archive");
      expect(seo.title.length).toBeLessThanOrEqual(60);
      expect(seo.title).not.toContain('...');
      expect(seo.description.endsWith('(Law #9)')).toBe(true);
      expect(seo.description.length).toBeLessThanOrEqual(120);
      expect(seo.description).not.toContain('... (Law');
    });
  });

  describe('buildUniqueLawSeo', () => {
    it('keeps unique laws unchanged and disambiguates collisions', () => {
      const laws = [
        { id: 1, title: 'Law', text: 'Identical text that is long and identical in this fixture, really yes.' },
        { id: 2, title: 'Corollary', text: 'Identical text that is long and identical in this fixture, really yes.' },
        { id: 3, title: "Hofstadter's Law", text: 'It always takes longer than you expect, even when you take into account Hofstadter\'s Law.' }
      ];
      const result = buildUniqueLawSeo(laws);
      expect(result.get('3')?.title).toBe("Hofstadter's Law - Murphy's Law Archive");
      expect(result.get('1')?.title).not.toBe(result.get('2')?.title);
      expect(result.get('1')?.description).not.toBe(result.get('2')?.description);
      expect(new Set([...result.values()].map((seo) => seo.title)).size).toBe(3);
    });
  });
});

describe('buildBreadcrumbList', () => {
  it('numbers items and resolves paths against the site url', () => {
    const list = buildBreadcrumbList([
      { name: 'Home', path: '/' },
      { name: 'Categories', path: '/categories' }
    ]) as { itemListElement: Array<{ position: number; item: string }> };
    expect(list.itemListElement).toEqual([
      expect.objectContaining({ position: 1, item: 'https://murphys-laws.com' }),
      expect.objectContaining({ position: 2, item: 'https://murphys-laws.com/categories' })
    ]);
  });

  describe('buildExamplesPageJsonLd', () => {
    const data = buildExamplesPageJsonLd() as {
      '@context': string; '@type': string; url: string; isPartOf: Record<string, string>;
      mainEntity: { '@type': string; numberOfItems: number; itemListElement: Array<{ '@type': string; position: number; name: string; url: string }> };
    };

    it('is a schema.org CollectionPage on the canonical /examples URL', () => {
      expect(data['@context']).toBe('https://schema.org');
      expect(data['@type']).toBe('CollectionPage');
      expect(data.url).toBe('https://murphys-laws.com/examples');
      expect(data.isPartOf).toEqual({ '@type': 'WebSite', name: "Murphy's Law Archive", url: 'https://murphys-laws.com' });
    });

    it('lists exactly the four topic pages, in order, with absolute canonical URLs', () => {
      expect(data.mainEntity['@type']).toBe('ItemList');
      expect(data.mainEntity.numberOfItems).toBe(4);
      expect(data.mainEntity.itemListElement.map(item => item.url)).toEqual([
        'https://murphys-laws.com/examples/tech',
        'https://murphys-laws.com/examples/work',
        'https://murphys-laws.com/examples/travel',
        'https://murphys-laws.com/examples/everyday-life'
      ]);
      expect(data.mainEntity.itemListElement.map(item => item.position)).toEqual([1, 2, 3, 4]);
      data.mainEntity.itemListElement.forEach(item => expect(item['@type']).toBe('ListItem'));
    });

    it('names each topic page as its real page title and points at a real prerendered route', () => {
      for (const topic of EXAMPLE_TOPIC_PAGES) {
        const page = CONTENT_PAGES.find(candidate => candidate.slug === topic.slug);
        expect(page, topic.slug).toBeDefined();
        expect(page!.title).toBe(topic.name);
        const listed = data.mainEntity.itemListElement.find(item => item.name === topic.name);
        expect(listed?.url).toBe(buildCanonicalUrl(`/${page!.slug}`));
      }
    });

    it('makes no claims about authors, dates, ratings or reviews', () => {
      const keys = new Set<string>();
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) value.forEach(walk);
        else if (value && typeof value === 'object') {
          Object.entries(value).forEach(([key, child]) => { keys.add(key); walk(child); });
        }
      };
      walk(data);
      for (const key of ['author', 'datePublished', 'dateModified', 'aggregateRating', 'review', 'reviewRating']) {
        expect(keys.has(key), key).toBe(false);
      }
      expect(data['@type']).not.toBe('FAQPage');
    });

    it('survives the prerender serialiser as valid JSON and cannot close the script element', () => {
      const html = generateJsonLd(data, `jsonld-${EXAMPLES_PAGE_JSONLD_ID}`);
      expect(html.startsWith('<script type="application/ld+json" id="jsonld-examples-page">')).toBe(true);
      const body = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'));
      expect(JSON.parse(body)).toEqual(data);
      expect(body).not.toContain('<');
    });

    it('escapes script-closing and comment-opening text from any value', () => {
      const html = generateJsonLd({ name: '</script><!-- x' });
      expect(html.match(/<\/script>/g)).toHaveLength(1);
      expect(html).not.toContain('<!--');
      expect(JSON.parse(html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>'))).name).toBe('</script><!-- x');
    });

    const scriptsIn = (html: string) => [...html.matchAll(/<script type="application\/ld\+json"([^>]*)>([\s\S]*?)<\/script>/g)];

    it('prerenders the examples hub as one CollectionPage block with the id the app reuses, and no Article', () => {
      const hub = CONTENT_PAGES.find(page => page.slug === 'examples')!;
      const scripts = scriptsIn(buildContentPageJsonLd(hub));

      expect(scripts).toHaveLength(1);
      expect(scripts[0]![1]).toBe(` id="jsonld-${EXAMPLES_PAGE_JSONLD_ID}"`);
      expect(JSON.parse(scripts[0]![2]!)).toEqual(buildExamplesPageJsonLd());
    });

    it('keeps the Article block for the other content pages, including the examples topic pages', () => {
      for (const slug of ['about', 'examples/work']) {
        const page = CONTENT_PAGES.find(candidate => candidate.slug === slug)!;
        const [script] = scriptsIn(buildContentPageJsonLd(page, '2026-01-01'));

        expect(JSON.parse(script![2]!)).toMatchObject({ '@type': 'Article', url: `https://murphys-laws.com/${slug}`, dateModified: '2026-01-01' });
        expect(script![1]).toBe('');
      }
    });

    it('is replaced in place, not duplicated, when the app sets the same data under the same id', () => {
      const hub = CONTENT_PAGES.find(page => page.slug === 'examples')!;
      document.head.innerHTML = buildContentPageJsonLd(hub);

      setJsonLd(EXAMPLES_PAGE_JSONLD_ID, buildExamplesPageJsonLd());

      const blocks = document.head.querySelectorAll('script[type="application/ld+json"]');
      expect(blocks).toHaveLength(1);
      expect(blocks[0]!.id).toBe(`jsonld-${EXAMPLES_PAGE_JSONLD_ID}`);
      expect(JSON.parse(blocks[0]!.textContent!)).toEqual(buildExamplesPageJsonLd());
      document.head.innerHTML = '';
    });
  });
});
