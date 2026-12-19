import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { LawService } from '../../src/services/laws.service.ts';
import type { CategoryService } from '../../src/services/categories.service.ts';
import { lawBreadcrumbTrail, renderLawBreadcrumb, renderLawCard } from '../../../shared/modules/law-card-markup.ts';
import { HtmlInjectionService } from '../../src/services/html-injection.service.ts';

const MINIMAL_TEMPLATE = `<!DOCTYPE html>
<html>
<head>
  <title>Default</title>
  <meta name="description" content="Default description">
  <link rel="canonical" href="https://example.com">
  <meta property="og:url" content="https://example.com">
  <meta property="og:title" content="Default">
  <meta property="og:description" content="Default">
  <meta property="og:image" content="https://example.com/og.png">
  <meta property="twitter:url" content="https://example.com">
  <meta property="twitter:title" content="Default">
  <meta property="twitter:description" content="Default">
  <meta property="twitter:image" content="https://example.com/og.png">
</head>
<body>
  <main id="main-content"><p>Loading...</p></main>
</body>
</html>`;

function extractJsonLd(html: string): Record<string, unknown> | null {
  const match = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  if (!match) return null;
  return JSON.parse(match[1]);
}

vi.mock('node:fs/promises', () => ({
  default: {
    readFile: vi.fn(),
  },
}));

/** The page's HTML for a reference that is already the law's own address (a redirect here is a test mistake). */
async function lawHtml(svc: HtmlInjectionService, ref: string): Promise<string | null> {
  const page = await svc.getLawPage(ref);
  if (page && 'redirectTo' in page) throw new Error(`unexpected redirect to ${page.redirectTo}`);
  return page ? page.html : null;
}

describe('HtmlInjectionService', () => {
  let mockLawService: { getLaw: ReturnType<typeof vi.fn> };
  let mockCategoryService: { getCategoryBySlug: ReturnType<typeof vi.fn> };
  let service: HtmlInjectionService;

  beforeEach(async () => {
    const fs = await import('node:fs/promises');
    vi.mocked(fs.default.readFile).mockResolvedValue(MINIMAL_TEMPLATE);

    mockLawService = { getLaw: vi.fn() };
    mockCategoryService = { getCategoryBySlug: vi.fn() };
    service = new HtmlInjectionService({
      lawService: mockLawService as unknown as LawService,
      categoryService: mockCategoryService as unknown as CategoryService,
    });
  });

  describe('getLawPage', () => {
    const law = { id: 2375, slug: 'greys-law', title: "Grey's Law", text: 'Any sufficiently advanced incompetence.' };

    it('serves the page at the slug address', async () => {
      mockLawService.getLaw.mockResolvedValue(law);
      const page = await service.getLawPage('greys-law');
      expect(page).toEqual({ html: expect.stringContaining('<link rel="canonical" href="https://murphys-laws.com/law/greys-law">') });
    });

    it('redirects the id, a zero-padded id and a differently cased slug to the lowercase slug', async () => {
      mockLawService.getLaw.mockResolvedValue(law);
      const lookups: Array<[string, number | string]> = [['2375', 2375], ['02375', 2375], ['Greys-Law', 'greys-law'], ['GREYS-LAW', 'greys-law']];
      for (const [ref, looked] of lookups) {
        mockLawService.getLaw.mockClear();
        expect(await service.getLawPage(ref)).toEqual({ redirectTo: '/law/greys-law' });
        expect(mockLawService.getLaw).toHaveBeenCalledWith(looked);
      }
    });

    it('redirects the slug address with a trailing slash to the one without', async () => {
      mockLawService.getLaw.mockResolvedValue(law);
      expect(await service.getLawPage('greys-law', true)).toEqual({ redirectTo: '/law/greys-law' });
    });

    it('serves a law without a slug at its id and redirects only the odd spellings of the id', async () => {
      mockLawService.getLaw.mockResolvedValue({ ...law, slug: null });
      expect(await service.getLawPage('2375')).toEqual({ html: expect.stringContaining('<link rel="canonical" href="https://murphys-laws.com/law/2375">') });
      expect(await service.getLawPage('02375')).toEqual({ redirectTo: '/law/2375' });
    });

    it('is null for a reference that is no law, so the caller answers 404', async () => {
      expect(await service.getLawPage('a_b')).toBeNull();
      mockLawService.getLaw.mockResolvedValue(undefined);
      expect(await service.getLawPage('2375')).toBeNull();
      expect(await service.getLawPage('no-such-law')).toBeNull();
    });
  });

  describe('the law page markup', () => {
    it('returns null for a reference that is neither an id nor a slug', async () => {
      expect(await lawHtml(service, '1.5')).toBeNull();
      expect(await lawHtml(service, 'a_b')).toBeNull();
      expect(mockLawService.getLaw).not.toHaveBeenCalled();
    });

    it('looks a slug up as a slug, and names the page by its slug everywhere but the image and the oEmbed link', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 2375, slug: 'greys-law', title: "Grey's Law", text: 'Any sufficiently advanced incompetence.' });
      const html = await lawHtml(service, 'greys-law');
      expect(mockLawService.getLaw).toHaveBeenCalledWith('greys-law');
      expect(html).toContain('<link rel="canonical" href="https://murphys-laws.com/law/greys-law">');
      expect(html).toContain('<meta property="og:url" content="https://murphys-laws.com/law/greys-law">');
      expect(extractJsonLd(html!)!['url']).toBe('https://murphys-laws.com/law/greys-law');
      expect(html).not.toContain('murphys-laws.com/law/2375');
    });

    it('keeps the id address for a law that has no slug yet', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 2375, slug: null, title: "Grey's Law", text: 'Any sufficiently advanced incompetence.' });
      expect(await lawHtml(service, '2375')).toContain('<link rel="canonical" href="https://murphys-laws.com/law/2375">');
    });

    it('returns null for an unknown slug', async () => {
      mockLawService.getLaw.mockResolvedValue(undefined);
      expect(await lawHtml(service, 'no-such-law')).toBeNull();
    });

    it('returns null for zero or negative law id', async () => {
      expect(await lawHtml(service, '0')).toBeNull();
      expect(await lawHtml(service, '-1')).toBeNull();
      expect(mockLawService.getLaw).not.toHaveBeenCalled();
    });

    it('returns null when law does not exist', async () => {
      mockLawService.getLaw.mockResolvedValue(null);
      expect(await lawHtml(service, '999')).toBeNull();
      expect(mockLawService.getLaw).toHaveBeenCalledWith(999);
    });

    it('returns injected HTML when law exists', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 1,
        title: "Murphy's Law",
        text: 'If it can go wrong, it will.',
        attributions: [],
      });

      const html = await lawHtml(service, '1');
      expect(html).not.toBeNull();
      expect(html).toContain("Murphy's Law");
      expect(html).toContain('If it can go wrong, it will.');
      expect(html).toContain('<main');
      expect(html).toContain('Murphy\'s Law Archive');
    });

    it('uses law text as title when law title is null', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 7,
        title: null,
        text: 'When in doubt, it will go wrong.',
        attributions: [],
      });

      const html = await lawHtml(service, '7');
      expect(html).not.toBeNull();
      expect(html).toContain('When in doubt, it will go wrong.');
    });

    it('uses the archive name when both the law title and text are missing', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 8,
        title: null,
        text: null,
        attributions: [],
      });

      const html = await lawHtml(service, '8');

      expect(html).toContain('<title>Murphy&#39;s Law #8 - Murphy&#39;s Law Archive</title>');
    });

    it('gives a generic-title law a unique title and description from its text', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 9,
        title: "Murphy's Law",
        text: "Night vision - isn't.",
        category_name: 'War',
        attributions: [],
      });

      const html = await lawHtml(service, '9');

      expect(html).toContain("<title>Night vision - isn&#39;t - Murphy&#39;s Law Archive</title>");
      expect(html).toContain('<meta name="description" content="Night vision - isn&#39;t.">');
      expect(html).toContain('<meta property="og:title" content="Night vision - isn&#39;t - Murphy&#39;s Law Archive">');
      expect(html).toContain('<meta property="twitter:title" content="Night vision - isn&#39;t - Murphy&#39;s Law Archive">');
      expect(extractJsonLd(html as string)?.headline).toBe("Night vision - isn't");
    });

    it('keeps a meaningful title and ignores a non-string category name', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 10,
        title: "Hofstadter's Law",
        text: 'It always takes longer than you expect, even when you take into account Hofstadter\'s Law.',
        category_name: 42,
        attributions: [],
      });

      const html = await lawHtml(service, '10');

      expect(html).toContain("<title>Hofstadter&#39;s Law - Murphy&#39;s Law Archive</title>");
    });

    it('advertises the oEmbed endpoint for the law', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 11, title: 'Test Law', text: 'Test text.', attributions: [] });

      const html = await lawHtml(service, '11');

      expect(html).toContain('<link rel="alternate" type="application/json+oembed" href="https://murphys-laws.com/api/v1/oembed?url=https%3A%2F%2Fmurphys-laws.com%2Flaw%2F11"');
    });

    it('advertises the oEmbed endpoint with the slug address of a law that has a slug', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 11, slug: 'test-law', title: 'Test Law', text: 'Test text.', attributions: [] });

      const html = await lawHtml(service, 'test-law');

      expect(html).toContain('oembed?url=https%3A%2F%2Fmurphys-laws.com%2Flaw%2Ftest-law"');
    });

    it('includes attribution when present', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 2,
        title: 'Test Law',
        text: 'Test text.',
        attributions: [{ name: 'John Doe' }],
      });

      const html = await lawHtml(service, '2');
      expect(html).not.toBeNull();
      expect(html).toContain('John Doe');
    });

    it('escapes HTML in title and text', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 3,
        title: '<script>alert(1)</script>',
        text: 'Text with "quotes" & <tags>',
        attributions: [],
      });

      const html = await lawHtml(service, '3');
      expect(html).not.toBeNull();
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;');
      expect(html).toContain('&quot;quotes&quot;');
      expect(html).toContain('&lt;tags&gt;');
    });

    it('uses empty string when law text is null', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 4,
        title: 'No Text',
        text: null,
        attributions: [],
      });

      const html = await lawHtml(service, '4');
      expect(html).not.toBeNull();
      expect(html).toContain('<blockquote class="law-text lod-quote-large"></blockquote>');
    });

    it('writes the app\'s law card: the large quote, the footer with disabled buttons and the vote counts', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 9, title: 'Fresh Law', text: 'A new law.', upvotes: 7, downvotes: '2', attributions: [{ name: 'Ann' }],
        category_slug: 'cars', category_name: 'Cars',
      });
      const html = (await lawHtml(service, '9'))!;
      expect(html).toContain('<article class="card card--section law-detail-card section-card mb-12">');
      expect(html).toContain('<h1 class="card-title section-title"><span class="accent-text">Fresh</span> Law</h1>');
      expect(html).toContain('<blockquote class="law-text lod-quote-large">A new law.</blockquote>');
      expect(html).toContain('<p class="attribution lod-attrib">- Ann</p>');
      expect(html).toContain('<span class="count-num" data-upvote-count>7</span>');
      expect(html).toContain('<span class="count-num" data-downvote-count>2</span>');
      expect(html).toContain('<footer class="card-footer section-footer">');
      expect(html).not.toContain('law-meta');
      expect(html).not.toMatch(/<button(?![^>]*disabled)/);
    });

    it('writes the app\'s breadcrumb with the category, and without one when the law has none', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 9, title: 'Fresh Law', text: 'T', attributions: [], category_slug: 'cars', category_name: 'Cars' });
      const withCategory = (await lawHtml(service, '9'))!;
      expect(withCategory).toContain('<nav class="breadcrumb" aria-label="Breadcrumb navigation">');
      expect(withCategory).toContain('<a class="breadcrumb-link" href="/category/cars">Cars</a>');
      expect(withCategory).toContain('<span class="breadcrumb-current" aria-current="page">Fresh Law</span>');
      expect(withCategory.match(/class="breadcrumb-item"/g)).toHaveLength(4);

      mockLawService.getLaw.mockResolvedValue({ id: 9, title: 'Fresh Law', text: 'T', attributions: [], category_slug: '', category_name: 7 });
      const without = (await lawHtml(service, '9'))!;
      expect(without).not.toContain('/category/');
      expect(without.match(/class="breadcrumb-item"/g)).toHaveLength(3);

      for (const category_name of [null, '']) {
        mockLawService.getLaw.mockResolvedValue({ id: 9, title: 'Fresh Law', text: 'T', attributions: [], category_slug: 'cars', category_name });
        const unnamed = (await lawHtml(service, '9'))!;
        expect(unnamed).not.toContain('/category/');
        expect(unnamed.match(/class="breadcrumb-item"/g)).toHaveLength(3);
        expect(unnamed).toContain('<span class="breadcrumb-current" aria-current="page">Fresh Law</span>');
      }
    });

    it('names an untitled law as the app does, not by its whole text, and gives a corollary its parent in the breadcrumb', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 5, title: null, text: 'Plain text of the law.', attributions: [] });
      const untitled = (await lawHtml(service, '5'))!;
      expect(untitled).toContain('<h1 class="card-title section-title"><span class="accent-text">Murphy&#39;s</span> Law</h1>');
      expect(untitled).toContain('<span class="breadcrumb-current" aria-current="page">Murphy&#39;s Law</span>');
      expect(untitled).toContain('data-law-title=""');

      mockLawService.getLaw.mockResolvedValue({
        id: 6, slug: 'child', title: 'Corollary', text: 'Nothing is as easy as it looks.', attributions: [],
        corollary_of: { id: 5, slug: 'parent', title: 'Murphy', text: 'T' },
      });
      const corollary = (await lawHtml(service, 'child'))!;
      expect(corollary).toContain('<a class="breadcrumb-link" href="/law/parent">Murphy</a>');
      expect(corollary).toContain('<span class="breadcrumb-current" aria-current="page">Nothing is as easy as it looks</span>');
    });

    it('wraps the law in <main class="flex-1"> only, so the law\'s own wrapper is the one container', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 1, slug: 'one', title: 'One', text: 'A law.', attributions: [] });
      const html = (await lawHtml(service, 'one'))!;
      const main = html.match(/<main[^>]*>/)?.[0] ?? '';
      expect(main).toContain('id="main-content"');
      expect(main.match(/class="([^"]*)"/)?.[1]).toBe('flex-1');
      // The wrapper inside it is still the page container.
      expect(html).toContain('<div class="container page law-detail pt-0">');
    });

    it('writes exactly the shared breadcrumb and card the static build writes', async () => {
      const law = { id: 5, slug: 'child', title: 'Corollary', text: 'A corollary.', upvotes: 4, downvotes: 3, attributions: [{ name: 'Ann' }], category_slug: 'cars', category_name: 'Cars', corollary_of: { id: 1, slug: 'parent', title: 'Murphy', text: 'T' } };
      mockLawService.getLaw.mockResolvedValue(law);
      const html = (await lawHtml(service, 'child'))!;
      expect(html).toContain(renderLawBreadcrumb(lawBreadcrumbTrail(law, { slug: 'cars', name: 'Cars' }, law.corollary_of)));
      expect(html).toContain(renderLawCard({ id: 5, title: 'Corollary', text: 'A corollary.', attributionName: 'Ann', upvotes: 4, downvotes: 3 }));
    });

    it('writes the corollary breadcrumb and a law with no counts as literal markup', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 5, slug: 'child', title: 'Corollary', text: 'A corollary.', attributions: [], category_slug: 'cars', category_name: 'Cars', corollary_of: { id: 1, slug: 'parent', title: 'Murphy', text: 'T' } });
      const html = (await lawHtml(service, 'child'))!;
      expect(html).toContain('<a class="breadcrumb-link" href="/category/cars">Cars</a>');
      expect(html).toContain('<a class="breadcrumb-link" href="/law/parent">Murphy</a>');
      expect(html).toContain('<span class="breadcrumb-current" aria-current="page">A corollary</span>');
      expect(html).toContain('data-upvote-count>0<');
      expect(html).toContain('data-downvote-count>0<');
    });

    it('writes law text containing replacement patterns as it is', async () => {
      mockLawService.getLaw.mockResolvedValue({ id: 8, slug: 'dollars', title: 'Dollars', text: "Costs $& more, $' and $$.", attributions: [] });
      const html = (await lawHtml(service, 'dollars'))!;
      expect(html).toContain("Costs $&amp; more, $&#39; and $$.");
    });

    it('omits attribution when attributions is not an array', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 5,
        title: 'No Attribution',
        text: 'Some text.',
        attributions: null,
      });

      const html = await lawHtml(service, '5');
      expect(html).not.toBeNull();
      expect(html).not.toContain('<p class="attribution">');
    });

    it('omits attribution when first attribution has no name', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 6,
        title: 'Unnamed',
        text: 'Text.',
        attributions: [{}],
      });

      const html = await lawHtml(service, '6');
      expect(html).not.toBeNull();
      expect(html).not.toContain('<p class="attribution">');
    });

    it('injects JSON-LD script into <head>', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 1,
        title: "Murphy's Law",
        text: 'If it can go wrong, it will.',
        attributions: [],
      });

      const html = await lawHtml(service, '1');
      expect(html).toContain('<script type="application/ld+json">');
    });

    it('JSON-LD contains valid parseable JSON with correct schema fields', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 10,
        title: 'Test Law',
        text: 'Things go wrong.',
        attributions: [],
      });

      const html = await lawHtml(service, '10');
      const schema = extractJsonLd(html!);
      expect(schema).not.toBeNull();
      expect(schema!['@context']).toBe('https://schema.org');
      expect(schema!['@type']).toContain('Quotation');
      expect(schema!['text']).toBe('Things go wrong.');
      expect(schema!['url']).toContain('/law/10');
    });

    it('declares a canonical URL without a trailing slash, because /law/N/ is redirected to /law/N', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 2513,
        title: 'Test Law',
        text: 'Things go wrong.',
        attributions: [],
      });

      const html = await lawHtml(service, '2513');
      const url = /<link rel="canonical" href="([^"]*)">/.exec(html!)?.[1];
      expect(url).toMatch(/\/law\/2513$/);
      expect(html).toContain(`<meta property="og:url" content="${url}">`);
      expect(html).toContain(`<meta property="twitter:url" content="${url}">`);
      const schema = extractJsonLd(html!);
      expect(schema!['url']).toBe(url);
      expect((schema!['mainEntityOfPage'] as { '@id': string })['@id']).toBe(url);
    });

    it('JSON-LD includes author when attribution is present', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 11,
        title: 'Attributed Law',
        text: 'Something goes wrong.',
        attributions: [{ name: 'Edward Murphy' }],
      });

      const html = await lawHtml(service, '11');
      const schema = extractJsonLd(html!);
      expect(schema).not.toBeNull();
      expect((schema!['author'] as { name: string }).name).toBe('Edward Murphy');
    });

    it('JSON-LD omits author when no attribution', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 12,
        title: 'No Author',
        text: 'No attribution here.',
        attributions: [],
      });

      const html = await lawHtml(service, '12');
      const schema = extractJsonLd(html!);
      expect(schema).not.toBeNull();
      expect(schema!['author']).toBeUndefined();
    });

    it('JSON-LD omits datePublished when the law has no created date', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 14,
        title: 'Undated Law',
        text: 'No publication date is available.',
        attributions: [],
      });

      const html = await lawHtml(service, '14');
      const schema = extractJsonLd(html!);

      expect(schema!['datePublished']).toBeUndefined();
    });

    it('JSON-LD includes datePublished when the law has a created date', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 15,
        title: 'Dated Law',
        text: 'A dated law.',
        created_at: '2026-10-08T00:00:00.000Z',
        attributions: [],
      });

      const html = await lawHtml(service, '15');
      const schema = extractJsonLd(html!);

      expect(schema!['datePublished']).toBe('2026-10-08T00:00:00.000Z');
    });

    it('escapes </script> in law text to prevent XSS via JSON-LD injection', async () => {
      mockLawService.getLaw.mockResolvedValue({
        id: 13,
        title: 'XSS Test',
        text: '</script><script>alert(1)</script>',
        attributions: [],
      });

      const html = await lawHtml(service, '13');
      expect(html).not.toContain('</script><script>alert(1)');
      expect(html).toContain('\\u003c/script>');
      // Structured data must still be valid JSON after unescaping
      const schema = extractJsonLd(html!);
      expect(schema).not.toBeNull();
      expect(schema!['text']).toBe('</script><script>alert(1)</script>');
    });
  });

  describe('getCategoryHtml', () => {
    it('returns null when category does not exist', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue(null);
      expect(await service.getCategoryHtml('nonexistent')).toBeNull();
      expect(mockCategoryService.getCategoryBySlug).toHaveBeenCalledWith('nonexistent');
    });

    it('returns injected HTML when category exists', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 1,
        slug: 'murphys-computers-laws',
        title: "Murphy's Computers Laws",
        description: 'Digital doom and gloom.',
        law_count: 5,
      });

      const html = await service.getCategoryHtml('murphys-computers-laws');
      expect(html).not.toBeNull();
      expect(html).toContain('Computers Laws');
      expect(html).toContain('5 law');
      expect(html).toContain('<main');
      // The category page keeps the container `<main>`, unlike the law page: its static page has no wrapper of its own.
      expect(html?.match(/<main[^>]*>/)?.[0]).toContain('class="flex-1 container page"');
    });

    it('uses singular "law" when law_count is 1', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 2,
        slug: 'tech',
        title: 'Tech',
        description: 'Tech laws.',
        law_count: 1,
      });

      const html = await service.getCategoryHtml('tech');
      expect(html).not.toBeNull();
      expect(html).toContain('1 law.');
      expect(html).not.toContain('1 laws');
    });

    it('escapes HTML in category title', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 3,
        slug: 'x',
        title: 'Title with <b>tags</b>',
        description: 'Desc',
        law_count: 0,
      });

      const html = await service.getCategoryHtml('x');
      expect(html).not.toBeNull();
      expect(html).not.toContain('<b>tags</b>');
      expect(html).toContain('&lt;b&gt;tags&lt;/b&gt;');
    });

    it('uses description fallback when category description is empty', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 4,
        slug: 'no-desc',
        title: 'No Description',
        description: '',
        law_count: 0,
      });

      const html = await service.getCategoryHtml('no-desc');
      expect(html).not.toBeNull();
      expect(html).toContain("Browse ");
      expect(html).toContain("Murphy's Law Archive");
    });

    it('uses description fallback when category description is null', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 9,
        slug: 'missing-description',
        title: 'Missing Description',
        description: null,
        law_count: 0,
      });

      const html = await service.getCategoryHtml('missing-description');

      expect(html).toContain('Browse Missing Description at Murphy&#39;s Law Archive.');
    });

    it('uses single-word accent title when category title has one word', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 5,
        slug: 'tech',
        title: 'Technology',
        description: 'Tech.',
        law_count: 2,
      });

      const html = await service.getCategoryHtml('tech');
      expect(html).not.toBeNull();
      expect(html).toContain('accent-text');
      expect(html).toContain('Technology');
    });

    it('handles category with undefined law_count', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 6,
        slug: 'misc',
        title: 'Misc',
        description: 'Misc laws.',
        law_count: undefined,
      });

      const html = await service.getCategoryHtml('misc');
      expect(html).not.toBeNull();
      expect(html).toContain('Explore');
    });

    it('uses slug with dashes replaced when category title is null', async () => {
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 7,
        slug: 'some-category',
        title: null,
        description: 'Desc.',
        law_count: 1,
      });

      const html = await service.getCategoryHtml('some-category');
      expect(html).not.toBeNull();
      expect(html).toContain('some category');
    });

    it('truncates long description to 160 characters', async () => {
      const longDesc = 'a'.repeat(200);
      mockCategoryService.getCategoryBySlug.mockResolvedValue({
        id: 8,
        slug: 'long',
        title: 'Long',
        description: longDesc,
        law_count: 0,
      });

      const html = await service.getCategoryHtml('long');
      expect(html).not.toBeNull();
      const match = html!.match(/content="([^"]*)"/);
      expect(match).not.toBeNull();
      expect(match![1].length).toBe(160);
    });
  });

  describe('readTemplate', () => {
    it('throws when index.html cannot be read', async () => {
      const fs = await import('node:fs/promises');
      vi.mocked(fs.default.readFile).mockRejectedValue(new Error('ENOENT'));
      const badService = new HtmlInjectionService({
        lawService: mockLawService as unknown as LawService,
        categoryService: mockCategoryService as unknown as CategoryService,
      });

      mockLawService.getLaw.mockResolvedValue({ id: 1, title: 'L', text: 'T', attributions: [] });

      await expect(lawHtml(badService, '1')).rejects.toThrow(/Could not read index.html/);
    });

    it('caches template after first read', async () => {
      const fs = await import('node:fs/promises');
      vi.mocked(fs.default.readFile).mockClear();
      mockLawService.getLaw.mockResolvedValue({ id: 1, title: 'L', text: 'T', attributions: [] });
      await lawHtml(service, '1');
      await lawHtml(service, '1');
      expect(fs.default.readFile).toHaveBeenCalledTimes(1);
    });

    it('uses WEB_DIST_PATH when set', async () => {
      const fs = await import('node:fs/promises');
      const prev = process.env.WEB_DIST_PATH;
      process.env.WEB_DIST_PATH = '/tmp/web-dist';
      vi.mocked(fs.default.readFile).mockClear();
      mockLawService.getLaw.mockResolvedValue({ id: 1, title: 'L', text: 'T', attributions: [] });

      const svc = new HtmlInjectionService({
        lawService: mockLawService as unknown as LawService,
        categoryService: mockCategoryService as unknown as CategoryService,
      });
      const html = await lawHtml(svc, '1');
      expect(html).not.toBeNull();
      expect(fs.default.readFile).toHaveBeenCalledWith(
        expect.stringContaining('index.html'),
        'utf-8'
      );
      if (prev !== undefined) process.env.WEB_DIST_PATH = prev;
      else delete process.env.WEB_DIST_PATH;
    });

    it('uses web/dist relative to cwd when cwd does not end with backend', async () => {
      const fs = await import('node:fs/promises');
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue('/home/runner/work/proj');
      vi.mocked(fs.default.readFile).mockClear();
      mockLawService.getLaw.mockResolvedValue({ id: 1, title: 'L', text: 'T', attributions: [] });

      const svc = new HtmlInjectionService({
        lawService: mockLawService as unknown as LawService,
        categoryService: mockCategoryService as unknown as CategoryService,
      });
      const html = await lawHtml(svc, '1');
      expect(html).not.toBeNull();
      expect(fs.default.readFile).toHaveBeenCalledWith(
        expect.stringMatching(/web[/\\]dist[/\\]index\.html$/),
        'utf-8'
      );
      cwdSpy.mockRestore();
    });
  });
});
