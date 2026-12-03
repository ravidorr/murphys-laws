import {
  buildBreadcrumbList,
  buildCanonicalUrl,
  buildExamplesPageJsonLd,
  EXAMPLE_TOPIC_PAGES,
  EXAMPLES_PAGE_JSONLD_ID,
  buildLawSeo,
  buildUniqueLawSeo,
  cutAtWord,
  cutForSnippet,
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

  describe('cutForSnippet', () => {
    it('returns text that fits, with its whitespace collapsed', () => {
      expect(cutForSnippet('  Short   law  ', 30)).toBe('Short law');
    });

    it('ends on the last whole sentence when that keeps most of the room, without an ellipsis', () => {
      expect(cutForSnippet('One short sentence here. A second sentence that runs on and on and on.', 40)).toBe('One short sentence here.');
      expect(cutForSnippet('He asked "why?" Nobody answered the question for a very long time.', 20)).toBe('He asked "why?"');
    });

    it('does not end on an abbreviation or a very short sentence, and cuts at a word instead', () => {
      expect(cutForSnippet('Ask Dr. Smith about the machine that always breaks at the worst possible time.', 30)).toBe('Ask Dr. Smith about...');
      expect(cutForSnippet('I. am here to tell you that everything will go wrong sooner or later.', 30)).toBe('I. am here to tell you...');
    });

    it('ignores a first sentence shorter than the share asked for and cuts at a word', () => {
      const text = 'Hi there. Everything you plan will take longer than you thought it would take today.';
      expect(cutForSnippet(text, 60)).toBe('Hi there. Everything you plan will take longer than you...');
      expect(cutForSnippet(text, 60, true, 0.1)).toBe('Hi there.');
      expect(cutForSnippet(text, 60, true, 0.15)).toBe('Hi there.');
      expect(cutForSnippet(text, 60, true, 0.16)).toBe('Hi there. Everything you plan will take longer than you...');
    });

    it('keeps a bracket or quotation mark that opens in the first nine characters', () => {
      expect(cutForSnippet('A "quote that never ends and keeps going on and on and on forever', 30)).toBe('A "quote that never ends...');
      expect(cutForSnippet('(Ab) c never ends and keeps going on and on and on forever and', 30)).toBe('(Ab) c never ends and keeps...');
    });

    it('cuts at a word and adds one ellipsis, never after punctuation', () => {
      expect(cutForSnippet('If your advance is going well, you are walking into an ambush', 35)).toBe('If your advance is going well...');
      expect(cutForSnippet('Anything that can go wrong; murphy, at the worst moment possible', 40)).toBe('Anything that can go wrong; murphy...');
    });

    it('steps back past words that need the next one', () => {
      expect(cutForSnippet('Everything you build is going to be torn down by the time of the next release', 49)).toBe('Everything you build is going to be torn down...');
      expect(cutForSnippet('The shortest path between two points is a detour that goes around the lake', 55)).toBe('The shortest path between two points is a detour...');
    });

    it('does not leave an opened bracket or quotation mark unclosed', () => {
      expect(cutForSnippet('Alder\'s razor (Newton\'s flaming laser sword) says what cannot be settled is not worth it', 30)).toBe("Alder's razor...");
      expect(cutForSnippet('Any helicopter pilot story that starts "There I was" will be true or false', 50)).toBe('Any helicopter pilot story that starts...');
      expect(cutForSnippet('Say "this will not take long" and it will take the whole day and more', 50)).toBe('Say "this will not take long" and it will take...');
    });

    it('can cut without an ellipsis', () => {
      expect(cutForSnippet('Same text for two laws that is quite long and identical, honestly', 30, false)).toBe('Same text for two laws');
    });

    it('cuts a single long word without splitting a character pair, and keeps text it cannot step back from', () => {
      expect(cutForSnippet('Supercalifragilisticexpialidocious', 12)).toBe('Supercali...');
      expect(cutForSnippet(`${'a'.repeat(9)}\u{1F600}\u{1F600}\u{1F600}`, 10, false)).toBe(`${'a'.repeat(9)}`);
      expect(cutForSnippet('the of and or but nor in on', 10)).toBe('the...');
    });

    it('keeps a word cut that lands exactly on a word boundary whole', () => {
      expect(cutForSnippet('Never trust a computer that you cannot lift', 17, false)).toBe('Never trust');
      expect(cutForSnippet('alpha beta gamma', 11, false)).toBe('alpha beta');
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

    it('keeps derived titles within 55 characters, dropping the site name rather than cutting the law for it', () => {
      const seo = buildLawSeo({ id: 3, title: 'Corollary', text: 'Every instructor assumes that you have nothing else to do except study for that course.' });
      expect(seo.title).toBe('Every instructor assumes that you have nothing else...');
      expect(seo.title.length).toBeLessThanOrEqual(55);
    });

    it('keeps the site name only when the whole title fits in 55 characters', () => {
      const fits = 'a'.repeat(32);
      expect(buildLawSeo({ id: 1, title: fits, text: 'x' }).title).toBe(`${fits} - Murphy's Law Archive`);
      expect(buildLawSeo({ id: 1, title: fits, text: 'x' }).title).toHaveLength(55);
      const noRoom = 'a'.repeat(33);
      expect(buildLawSeo({ id: 1, title: noRoom, text: 'x' }).title).toBe(noRoom);
      const wholeWidth = 'a'.repeat(55);
      expect(buildLawSeo({ id: 1, title: wholeWidth, text: 'x' }).title).toBe(wholeWidth);
    });

    it('drops the full stop a named law carries from its title, but not from its headline', () => {
      const seo = buildLawSeo({ id: 17, title: "Grey's law.", text: 'Any sufficiently advanced incompetence is indistinguishable from malice.' });
      expect(seo.title).toBe("Grey's law - Murphy's Law Archive");
      expect(seo.headline).toBe("Grey's law.");
    });

    it('keeps a question or exclamation mark, drops one full stop only', () => {
      const question = buildLawSeo({ id: 40, title: '', text: 'Who moved my cheese and where did it go? Nobody ever tells you the answer in time.' });
      expect(question.title).toBe('Who moved my cheese and where did it go?');
      const etc = buildLawSeo({ id: 41, title: 'Tools, fasteners, etc.', text: 'x' });
      expect(etc.title).toBe("Tools, fasteners, etc - Murphy's Law Archive");
    });

    it('adds the id to a short disambiguated title and still shows the site name when it fits', () => {
      expect(buildLawSeo({ id: 5, title: 'abc', text: 'x' }, { disambiguateTitle: true }).title).toBe("abc #5 - Murphy's Law Archive");
      const sentence = buildLawSeo({ id: 6, title: '', text: 'A very short first sentence. And then a second one that goes on and on for a long time.' }, { disambiguateTitle: true });
      expect(sentence.title).toBe("A very short first sentence #6 - Murphy's Law Archive");
    });

    it('uses a short named law as it is, without cutting it to make room for the site name', () => {
      const seo = buildLawSeo({ id: 17, title: "Alder's razor (Newton's flaming laser sword)", text: 'What cannot be settled by experiment is not worth debating.' });
      expect(seo.title).toBe("Alder's razor (Newton's flaming laser sword)");
    });

    it('ends a long title on a whole sentence, without a full stop, when one fits', () => {
      const seo = buildLawSeo({ id: 20, title: '', text: 'Radio clocks never go off. They wait for the one morning you really need them to ring.' });
      expect(seo.title).toBe("Radio clocks never go off - Murphy's Law Archive");
      const long = buildLawSeo({ id: 21, title: '', text: 'The sign at the front of the bus says nothing. It is merely decoration.' });
      expect(long.title).toBe('The sign at the front of the bus says nothing');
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

    it('ends a long description on a whole sentence when one fits, without an ellipsis', () => {
      const first = 'Whatever you plan for the weekend, the weather will change its mind, and so will everyone you invited.';
      const { description } = buildLawSeo({ id: 30, text: `${first} Then the car will not start.` });
      expect(description).toBe(first);
      expect(description.length).toBeLessThanOrEqual(120);
    });

    it('never ends a cut description on punctuation or a dangling word before the ellipsis', () => {
      const { description } = buildLawSeo({ id: 31, text: 'If your advance is going well, you are walking into an ambush, and nobody will warn you about the other side of the hill.' });
      expect(description).toBe('If your advance is going well, you are walking into an ambush, and nobody will warn you about the other side...');
      expect(description).not.toMatch(/[,;:-]\.\.\.$/);
    });

    it('keeps quotes and stored entities as written, counting them toward the 120 characters', () => {
      const quoted = buildLawSeo({ id: 32, text: 'He said "it can\'t happen to us" & then it happened to everyone, which is how the story always goes in the end.' });
      expect(quoted.description.length).toBeLessThanOrEqual(120);
      expect(quoted.description).not.toMatch(/&\w*$/);
      const entity = buildLawSeo({ id: 33, text: `${'word '.repeat(22)}Tom &amp; Jerry always cause trouble together at once` });
      expect(entity.description).toBe(`${'word '.repeat(22)}Tom...`);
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
      expect(seo.title).toBe('Same text for two laws that is quite long #9');
      expect(seo.title.length).toBeLessThanOrEqual(55);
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

    it('tags only the field that collides', () => {
      const title = 'Same title';
      const sameTitle = buildUniqueLawSeo([{ id: 1, title, text: 'First text.' }, { id: 2, title, text: 'Second text.' }]);
      expect(sameTitle.get('1')?.title).toBe("Same title #1 - Murphy's Law Archive");
      expect(sameTitle.get('1')?.description).toBe('First text.');
      const sameText = buildUniqueLawSeo([{ id: 3, title: 'One', text: 'Shared text.' }, { id: 4, title: 'Two', text: 'Shared text.' }]);
      expect(sameText.get('3')?.title).toBe("One - Murphy's Law Archive");
      expect(sameText.get('3')?.description).toBe('Shared text. (Law #3)');
    });

    it('tells apart laws that share their first words, within the title and description limits', () => {
      const shared = 'The more complicated the plan for the launch of the new system is, the more things there are that can go wrong';
      const laws = [
        { id: 7, title: 'Corollary', text: `${shared} on the first day.` },
        { id: 8, title: 'Corollary', text: `${shared} in the second week.` },
        { id: 9, title: 'Corollary', text: `${shared} during the audit.` }
      ];
      const result = buildUniqueLawSeo(laws);
      expect(new Set([...result.values()].map((seo) => seo.title)).size).toBe(3);
      expect(new Set([...result.values()].map((seo) => seo.description)).size).toBe(3);
      for (const seo of result.values()) {
        expect(seo.title.length).toBeLessThanOrEqual(55);
        expect(seo.description.length).toBeLessThanOrEqual(120);
      }
      expect(result.get('8')?.title).toMatch(/ #8$/);
      expect(result.get('8')?.description).toMatch(/\(Law #8\)$/);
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
