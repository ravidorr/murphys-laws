import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { marked } from 'marked';
import { parseFrontMatter } from '../../shared/i18n/front-matter.ts';
import { localeCodes } from '../../shared/i18n/locales.ts';
import { renderEditorialNoteFooter } from '../src/utils/law-enrichment.ts';
import { CALCULATOR_META_DESCRIPTIONS, CRANES_LAW_PAGE } from '../src/utils/constants.ts';
import { Home, renderHome } from '../src/views/home.ts';
import { ARCHIVE_SEARCH_HTML } from '../src/views/home-archive-search.ts';
import { API_BASE_PLACEHOLDER, injectEarlyApiBase, unreplacedEarlyApiBase } from '../scripts/early-api-base.ts';
import {
  wrapFirstWordWithAccent,
  enhanceMarkdownHtml,
  wrapInCardStructure,
  CONTENT_PAGES,
  buildStaticFavoritesContent,
  buildStaticSubmitContent,
  buildStaticCalculatorContent,
  buildStaticLawDetailContent,
  buildStaticArticleArchive,
  buildStaticHomeContent,
  buildStaticCategoryContent,
  buildStaticCategoriesContent,
  buildNotFoundPage,
  validateNotFoundPage,
  applyPageMetadata,
  generateLawPage,
  buildSitemapXml,
  validateGeneratedPage,
  injectBreadcrumbJsonLd,
  holdAppEntry,
  validateHomePage,
  buildContentBreadcrumbTrail,
  fetchWithRetry,
  fetchAllCategories,
  fetchAllLaws,
  fetchFirstPageOfLaws,
  checkCategoryLawCounts,
  mergeReviewedLawDetails,
  REVIEWED_LAW_TITLES,
  categorySitemapPaths,
  pickRelatedLaws,
  pickRelatedStandaloneLaws,
  relatedLawsForPage,
  renderLawLinkList,
  buildCorollaryIndex
} from '@scripts/ssg';

const metadataTemplate = `<!doctype html><html><head>
<title>Home</title>
<meta name="description" content="Home description">
<link rel="canonical" href="https://murphys-laws.com/">
<link rel="alternate" hreflang="en" href="https://murphys-laws.com/">
<link rel="alternate" hreflang="x-default" href="https://murphys-laws.com/">
<meta property="og:type" content="website">
<meta property="og:url" content="https://murphys-laws.com/">
<meta property="og:title" content="Home">
<meta property="og:description" content="Home description">
<meta property="og:image" content="https://murphys-laws.com/social/home.png">
<meta property="twitter:url" content="https://murphys-laws.com/">
<meta property="twitter:title" content="Home">
<meta property="twitter:description" content="Home description">
<meta property="twitter:image" content="https://murphys-laws.com/social/home.png">
</head><body><h1>Home</h1></body></html>`;

describe('SSG Utilities', () => {
  it('applies consistent route metadata to every social and canonical field', () => {
    const result = applyPageMetadata(metadataTemplate, {
      title: 'Submit a Law',
      description: 'Submit a reviewed law.',
      canonicalPath: '/submit',
      type: 'article'
    });

    expect(result).toContain('<title>Submit a Law</title>');
    expect(result).toContain('rel="canonical" href="https://murphys-laws.com/submit"');
    expect(result).toContain('property="og:title" content="Submit a Law"');
    expect(result).toContain('property="twitter:description" content="Submit a reviewed law."');
    expect(result).not.toContain('Home description');
  });

  it('rejects duplicate headings, contributor email links, and missing category navigation', () => {
    const invalid = metadataTemplate
      .replace('</body>', '<h1>Duplicate</h1><a href="mailto:person@example.com">Email</a></body>');

    expect(validateGeneratedPage(invalid, {
      canonicalPath: '/',
      forbidContactDetails: true,
      requireCategoryLink: true
    })).toEqual(expect.arrayContaining([
      'expected one h1, found 2',
      'contains a public mailto link',
      'missing navigable category link'
    ]));
  });

  describe('contact details in generated pages', () => {
    const check = (body: string) => validateGeneratedPage(
      metadataTemplate.replace('</body>', `${body}</body>`),
      { canonicalPath: '/', forbidContactDetails: true }
    );

    it.each([
      ['a bare address in a law text', '<p class="law-text">Sent by Karacourt@aol.com.</p>'],
      ['an address whose domain contains an image extension', '<p>Sent by pic@png.example.com</p>'],
      ['an address with a dotted domain and plus tag', '<p>Sent by first.last+tag@interactive.rogers.com</p>'],
      ['an address as an attribution name', '<p class="attribution">- Eppeguy@aol.com</p>']
    ])('rejects %s', (_label, body) => {
      expect(check(body)).toContain('contains a public email address');
    });

    it.each([
      ['a link cut inside the mailto target', '<h2>Sent [by Takura Razemba](mailto</h2>'],
      ['MAILTO in capitals', '<a href="MAILTO:x">x</a>'],
      ['a mailto link', '<a href="mailto:person@example.com">Email</a>']
    ])('rejects %s', (_label, body) => {
      expect(check(body)).toContain('contains a public mailto link');
    });

    it.each([
      ['an image name with a pixel ratio', '<img src="/img/logo@2x.png" alt="">'],
      ['an upper-case image name', '<img src="/img/LOGO@2X.PNG" alt="">'],
      ['asset names with other extensions', '<link href="/s/sprite@2x.css"><script src="/a/app@1.js"></script><link href="/f/font@1.woff2">'],
      ['an image name with another extension', '<img src="/img/hero@3x.webp" alt=""><img src="/img/a@2x.jpeg" alt="">'],
      ['JSON-LD keywords', '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Quotation"}</script>'],
      ['a symbol-laden word', '<p>that mother@#?!&amp;* upside the head</p>'],
      ['a handle', '<p>Follow @murphyslaws today</p>']
    ])('accepts %s', (_label, body) => {
      expect(check(body)).toEqual([]);
    });

    it('reports a mailto link and an address together', () => {
      expect(check('<a href="mailto:person@example.com">x</a>')).toEqual([
        'contains a public mailto link',
        'contains a public email address'
      ]);
    });

    it('does not apply to pages that are not checked for contact details', () => {
      const html = metadataTemplate.replace('</body>', '<p>Write to contact@murphys-laws.com</p></body>');
      expect(validateGeneratedPage(html, { canonicalPath: '/' })).toEqual([]);
    });
  });

  describe('early API base placeholder', () => {
    const readIndexHtml = () => readFileSync(resolve(__dirname, '../index.html'), 'utf8');

    it('fails a generated page that still has the placeholder, which means the early-api-base plugin did not run', () => {
      const unbuilt = metadataTemplate.replace('</head>', `<script>var url = '${API_BASE_PLACEHOLDER}/api/v1/law-of-day';</script></head>`);

      const failures = validateGeneratedPage(unbuilt, { canonicalPath: '/' });

      expect(failures).toHaveLength(1);
      expect(failures[0]).toContain(API_BASE_PLACEHOLDER);
      expect(failures[0]).toContain('early-api-base plugin');
      expect(validateGeneratedPage(unbuilt.replace(API_BASE_PLACEHOLDER, ''), { canonicalPath: '/' })).toEqual([]);
    });

    it('fails the 404 page that still has the placeholder', () => {
      const shell = metadataTemplate.replace('</head>', `<script>var url = '${API_BASE_PLACEHOLDER}';</script></head>`);

      expect(validateNotFoundPage(buildNotFoundPage(shell, [])).join(' ')).toContain(API_BASE_PLACEHOLDER);
    });

    it('catches the source index.html as it is before the build and passes it once built', () => {
      const source = readIndexHtml();

      expect(source).toContain(API_BASE_PLACEHOLDER);
      expect(unreplacedEarlyApiBase(source)).toContain(API_BASE_PLACEHOLDER);
      expect(unreplacedEarlyApiBase(injectEarlyApiBase(source, ''))).toBeNull();
      expect(unreplacedEarlyApiBase(injectEarlyApiBase(source, 'https://api.example.com'))).toBeNull();
    });
  });

  it('keeps calculator meta descriptions unique, sized for search results, and plain text', () => {
    const descriptions = Object.values(CALCULATOR_META_DESCRIPTIONS);

    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const description of descriptions) {
      expect(description.length).toBeGreaterThanOrEqual(150);
      expect(description.length).toBeLessThanOrEqual(160);
      expect(description).not.toMatch(/[–—]/);
      expect(description).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('requires route description, og:description, and twitter:description to match', () => {
    const description = CALCULATOR_META_DESCRIPTIONS.sodsLaw;
    const matching = applyPageMetadata(metadataTemplate, {
      title: 'Calculator',
      description,
      canonicalPath: '/calculator/sods-law'
    });

    expect(validateGeneratedPage(matching, { canonicalPath: '/calculator/sods-law', description }))
      .not.toContain('og:description does not match the route description');
    expect(validateGeneratedPage(metadataTemplate, { canonicalPath: '/', description }))
      .toEqual(expect.arrayContaining([
        'description does not match the route description',
        'og:description does not match the route description',
        'twitter:description does not match the route description'
      ]));
  });

  it('requires the article photo on pages that should have one', () => {
    const withFigure = metadataTemplate.replace(
      '</body>',
      '<figure class="content-figure"><img src="/img/sledtrk.jpg" alt="Sled"></figure></body>'
    );

    expect(validateGeneratedPage(metadataTemplate, { canonicalPath: '/', requireContentFigure: true }))
      .toContain('missing article photo');
    expect(validateGeneratedPage(withFigure, { canonicalPath: '/', requireContentFigure: true }))
      .not.toContain('missing article photo');
  });

  describe('wrapFirstWordWithAccent', () => {
    it('wraps first word with accent-text span for multi-word text', () => {
      const result = wrapFirstWordWithAccent('About Murphy\'s Law');
      expect(result).toBe('<span class="accent-text">About</span> Murphy\'s Law');
    });

    it('wraps single word with accent-text span', () => {
      const result = wrapFirstWordWithAccent('Contact');
      expect(result).toBe('<span class="accent-text">Contact</span>');
    });

    it('handles empty string', () => {
      const result = wrapFirstWordWithAccent('');
      expect(result).toBe('<span class="accent-text"></span>');
    });
  });

  describe('enhanceMarkdownHtml', () => {
    it('wraps h1 first word with accent-text', () => {
      const html = '<h1>About Us</h1>';
      const result = enhanceMarkdownHtml(html);
      expect(result).toContain('<h1><span class="accent-text">About</span> Us</h1>');
    });

    it('wraps h2 first word and creates section', () => {
      const html = '<h2>Our Mission</h2><p>Some content</p>';
      const result = enhanceMarkdownHtml(html);
      expect(result).toContain('<section class="content-section">');
      expect(result).toContain('<h2><span class="accent-text">Our</span> Mission</h2>');
    });

    it('wraps h3 first word with accent-text', () => {
      const html = '<h3>Sub Section</h3>';
      const result = enhanceMarkdownHtml(html);
      expect(result).toContain('<h3><span class="accent-text">Sub</span> Section</h3>');
    });

    it('handles multiple h2 sections correctly', () => {
      const html = '<h1>Title</h1><h2>Section One</h2><p>Content 1</p><h2>Section Two</h2><p>Content 2</p>';
      const result = enhanceMarkdownHtml(html);
      
      // Should have two content-section wrappers
      const sectionCount = (result.match(/<section class="content-section">/g) || []).length;
      expect(sectionCount).toBe(2);
      
      // Should close sections properly
      expect(result).toContain('</section>');
    });

    it('removes orphaned closing section tag before first section', () => {
      const html = '<h1>Title</h1><h2>First Section</h2>';
      const result = enhanceMarkdownHtml(html);
      
      // Should not start with </section>
      expect(result.trim().startsWith('</section>')).toBe(false);
    });
  });

  describe('wrapInCardStructure', () => {
    it('extracts h1 into card-header', () => {
      const html = '<h1>Page Title</h1><p>Body content</p>';
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<header class="card-header content-header">');
      expect(result).toContain('<h1>Page Title</h1>');
      expect(result).toContain('</header>');
    });

    it('extracts first paragraph as lead text', () => {
      const html = '<h1>Title</h1><p>Lead paragraph text.</p><p>More content</p>';
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<p class="lead">Lead paragraph text.</p>');
      expect(result).toContain('<div class="card-body">');
    });

    it('puts remaining content in card-body', () => {
      const html = '<h1>Title</h1><p>Lead text</p><section>Body section</section>';
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<div class="card-body">');
      expect(result).toContain('Body section');
      expect(result).toContain('</div>');
    });

    it('wraps in article with content-card class', () => {
      const html = '<h1>Title</h1><p>Content</p>';
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<article class="card card--content content-card">');
      expect(result).toContain('</article>');
    });

    it('includes lastUpdated when provided', () => {
      const html = '<h1>Privacy Policy</h1><p>Lead text</p>';
      const result = wrapInCardStructure(html, { lastUpdated: '2025-01-15' });
      
      expect(result).toContain('<p class="small">Last updated: 2025-01-15</p>');
    });

    it('omits lastUpdated when not provided', () => {
      const html = '<h1>About</h1><p>Lead text</p>';
      const result = wrapInCardStructure(html);
      
      expect(result).not.toContain('Last updated');
    });

    it('handles HTML without h1 by wrapping all in card-body', () => {
      const html = '<p>Just some content without a heading</p>';
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<article class="card card--content content-card">');
      expect(result).toContain('<div class="card-body">');
      expect(result).toContain('Just some content without a heading');
      expect(result).not.toContain('<header');
    });

    it('handles h1 without following paragraph', () => {
      const html = '<h1>Title Only</h1><section>Section content</section>';
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<header class="card-header content-header">');
      expect(result).toContain('<h1>Title Only</h1>');
      expect(result).not.toContain('<p class="lead">');
      expect(result).toContain('<div class="card-body">');
      expect(result).toContain('Section content');
    });

    it('handles complex HTML with enhanced markdown', () => {
      const html = '<h1><span class="accent-text">About</span> Murphy\'s Law</h1>' +
        '<p>Welcome to the archive.</p>' +
        '<section class="content-section"><h2>Our Mission</h2><p>To preserve laws.</p></section>';
      
      const result = wrapInCardStructure(html);
      
      expect(result).toContain('<header class="card-header content-header">');
      expect(result).toContain('<span class="accent-text">About</span>');
      expect(result).toContain('<p class="lead">Welcome to the archive.</p>');
      expect(result).toContain('<div class="card-body">');
      expect(result).toContain('content-section');
    });
  });
});

describe('SSG Static Route Content', () => {
  it('uses the category API as the sitemap source of truth', async () => {
    const fetchRequest = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        data: [
          { slug: 'murphys-computer-laws', title: "Murphy's Computer Laws", law_count: 161 },
          { slug: 'murphys-law-of-the-open-road', title: "Murphy's Law of the Open Road", law_count: 20 }
        ]
      })
    });

    const categories = await fetchAllCategories(fetchRequest);

    expect(categorySitemapPaths(categories)).toEqual([
      '/category/murphys-computer-laws',
      '/category/murphys-law-of-the-open-road'
    ]);
    expect(categorySitemapPaths(categories)).not.toContain('/category/murphys-computers-laws');
  });

  it('includes developers as a generated content page', () => {
    expect(CONTENT_PAGES.map((page) => page.slug)).toContain('developers');
  });

  it('includes SEO hub pages as generated content pages', () => {
    expect(CONTENT_PAGES.map((page) => page.slug)).toEqual(expect.arrayContaining([
      'best-murphys-laws',
      'funniest-murphys-laws',
      'murphys-laws-about-work',
      'murphys-laws-about-technology',
      'murphys-law-vs-sods-law',
      'cranes-law'
    ]));
  });

  it('gives the examples page a description that fits a phone result and matches the app', () => {
    const page = CONTENT_PAGES.find((entry) => entry.slug === 'examples')!;
    expect(page.description).toBe("Real-life Murphy's Law examples from tech, work and travel: proof that anything that can go wrong, will go wrong.");
    expect(page.description.length).toBeLessThanOrEqual(120);
    expect(page.description).toContain('anything that can go wrong, will go wrong');
  });

  it('keeps every translated /examples description within a phone result and on the law it quotes', () => {
    // The law as each language's description words it (the page body words ja a little differently).
    const lawByLocale: Record<string, string> = {
      zh: '凡是可能出错的事，终究会出错',
      es: 'todo lo que puede salir mal, saldrá mal',
      id: 'apa pun yang bisa berantakan, pasti akan berantakan',
      pt: 'tudo o que pode dar errado vai dar errado',
      fr: 'tout ce qui peut mal tourner finira par mal tourner',
      ja: '失敗する可能性があることは、必ず失敗します',
      ru: 'если что-то может пойти не так, оно пойдёт не так',
      de: 'Alles, was schiefgehen kann, geht auch schief'
    };
    // A language added to shared/i18n/locales.ts must be added here too.
    expect(Object.keys(lawByLocale).sort()).toEqual(localeCodes().sort());
    const root = resolve(__dirname, '..', '..', 'shared', 'content-i18n');
    for (const locale of localeCodes()) {
      const { data, hasFrontMatter } = parseFrontMatter(readFileSync(resolve(root, locale, 'examples.md'), 'utf8'));
      expect(hasFrontMatter, `${locale} has front matter`).toBe(true);
      const description = (data.description ?? '').normalize('NFC');
      expect(description.length, `${locale} description is not empty`).toBeGreaterThan(0);
      expect([...description].length, `${locale} description length`).toBeLessThanOrEqual(120);
      expect(description.toLowerCase(), `${locale} description names the law`).toContain(lawByLocale[locale]!.normalize('NFC').toLowerCase());
    }
  });

  it("gives the Crane's Law page a head title and description that fit in search results", () => {
    const page = CONTENT_PAGES.find((entry) => entry.slug === 'cranes-law')!;
    expect(page).toMatchObject(CRANES_LAW_PAGE);
    expect(page.title.startsWith("Crane's Law")).toBe(true);
    expect(`${page.title} - Murphy's Law Archive`.length).toBeLessThanOrEqual(60);
    expect(page.description.length).toBeLessThanOrEqual(160);
  });

  it('includes examples subpages as generated content pages', () => {
    expect(CONTENT_PAGES.map((page) => page.slug)).toEqual(expect.arrayContaining([
      'examples/work',
      'examples/travel',
      'examples/tech',
      'examples/everyday-life'
    ]));
  });

  it('renders a useful static favorites empty state', () => {
    const html = buildStaticFavoritesContent();

    expect(html).toContain('My Favorites');
    expect(html).toContain('stored in your browser');
    expect(html).toContain('Select the bookmark');
    expect(html).toContain('data-icon="bookmarkFilled"');
    expect(html).toContain('/browse');
    expect(html).not.toMatch(/Loading favorites/i);
  });

  it('renders static submit guidance with moderation and attribution copy', () => {
    const html = buildStaticSubmitContent();

    expect(html).toContain("Submit a Murphy's Law");
    expect(html).toMatch(/reviewed by a human/i);
    expect(html).toMatch(/attribution/i);
    expect(html).toContain('/contact');
    expect(html).not.toMatch(/Loading the archive/i);
  });

  it('renders static calculator explainer content for Sod and toast calculators', () => {
    const sod = buildStaticCalculatorContent('sods-law');
    const toast = buildStaticCalculatorContent('buttered-toast');

    expect(sod).toContain("Sod's Law Calculator");
    expect(sod).toMatch(/Urgency/i);
    expect(sod).toMatch(/for entertainment/i);
    expect(toast).toContain('Buttered Toast');
    expect(toast).toMatch(/assumptions/i);
    expect(toast).toMatch(/simulator/i);
  });

  it('renders law detail pages as destination pages', () => {
    const html = buildStaticLawDetailContent({
      id: 42,
      title: 'Test Law',
      text: 'Anything tested can fail.',
      category_slug: 'murphys-technology-laws',
      category_name: "Murphy's Technology Laws",
      attributions: [{ name: 'QA Engineer' }],
      upvotes: 7,
      downvotes: 2,
      editorial: {
        explanation: 'A reviewed explanation.',
        practical_example: 'A practical example.',
        source_label: 'Primary source',
        source_url: 'https://example.com/source',
        reviewed_at: '2026-07-21'
      }
    });

    expect(html).toContain('Anything tested can fail.');
    expect(html).toContain('QA Engineer');
    expect(html).toContain('aria-labelledby="law-provenance-heading"');
    expect(html).toMatch(/In context/i);
    expect(html).toMatch(/Related laws/i);
    expect(html).toContain('card--section law-detail-card');
    expect(html).toContain('/category/murphys-technology-laws');
    expect(html).toContain('/examples/tech');
    expect(html).toContain('Technology hub');
    expect(html).toContain('<a href="/contact?law=42" data-law-report-link>Report an issue</a>');
    expect(html).not.toContain('<a href="/contact" data-law-report-link>Report an issue</a>');
    expect(html).toContain('A reviewed explanation.');
    expect(html).toContain('https://example.com/source');
    expect(html).toContain('datetime="2026-07-21"');
  });

  it.each(['origin-story.md', 'murphys-law-vs-sods-law.md'])('prerenders a body-copy link to /examples in %s', (file) => {
    const md = readFileSync(resolve(__dirname, '..', '..', 'shared', 'content', file), 'utf8');
    const doc = new DOMParser().parseFromString(enhanceMarkdownHtml(marked.parse(md, { async: false })), 'text/html');
    const links = [...doc.querySelectorAll('p a[href="/examples"]')];

    expect(links.length).toBeGreaterThan(0);
    expect(links.some(link => /real-life Murphy.s Law examples/.test(link.textContent ?? ''))).toBe(true);
  });

  it('renders static homepage content around the primary loops', () => {
    const html = buildStaticHomeContent();

    expect(html).toContain('Search the Archive');
    expect(html).toContain('Human-reviewed');
    expect(html).toContain('submissions');
    expect(html).toContain('since 1998');
    expect(html).toContain('home-proof-point');
    expect(html).toContain('/categories');
    expect(html).toContain('/submit');
    expect(html).toContain('Trending</span> Now');
    expect(html).toContain('<a href="/examples" class="btn outline">Real-life Murphy\'s Law examples</a>');
    expect(html).not.toMatch(/Loading/i);
  });

  it('prerenders the Law of the Day zone with the app reserved height and title so the early paint does not shift the page', () => {
    const html = buildStaticHomeContent({ id: 7, text: 'Everything takes longer.', upvotes: 1, downvotes: 0 });

    expect(html).toContain('<div class="min-h-400" data-home-zone="law-of-day" data-prerendered>');
    expect(html).toContain('<span class="accent-text">Murphy\'s</span> Law of the Day');
    expect(html).toContain('<div class="section-body">');
  });

  it('prerenders the same Search the Archive card the app renders, and keeps it working without JavaScript', () => {
    const html = buildStaticHomeContent();

    expect(html).toContain(ARCHIVE_SEARCH_HTML.trim());
    expect(html).toContain('<form action="/browse" method="get" role="search"');
    expect(html).toContain('<input type="search" name="q"');
    expect(html).toContain('<div class="container page pt-0 min-h-400">');
  });

  it('puts the Murphy\'s Law definition under the home h1, as plain text with a separate link to the explainer', () => {
    const html = buildStaticHomeContent();
    const h1 = html.indexOf('<h1 id="browse-cta-heading"');
    const definition = html.indexOf("Murphy's Law is the saying that anything that can go wrong will go wrong. Its British cousin, Sod's Law, says it will happen at the worst possible moment.");

    expect(h1).toBeGreaterThan(-1);
    expect(definition).toBeGreaterThan(h1);
    expect(html).toContain('<a href="/murphys-law-vs-sods-law" data-nav="murphys-law-vs-sods-law">See how the two differ.</a>');
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it('prerenders the same skeleton the app renders around the Law of the Day, so the early paint and the app agree on geometry', () => {
    // A pending request keeps the app in its loading state; only the structure around the law is compared
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));
    const app = Home({ onNavigate: () => {} });
    vi.unstubAllGlobals();
    const prerendered = document.createElement('div');
    prerendered.innerHTML = buildStaticHomeContent({ id: 7, text: 'Everything takes longer.', upvotes: 1, downvotes: 0 });
    const staticRoot = prerendered.firstElementChild!;
    const icons = (markup: string) => markup.replace(/<svg[\s\S]*?<\/svg>/g, '<icon>').replace(/<span class="icon"[^>]*><\/span>/g, '<icon>').replace(/\s+/g, ' ');
    const zone = (root: Element) => root.querySelector('[data-home-zone="law-of-day"]')!;

    expect(staticRoot.className).toBe(app.className);
    expect([...staticRoot.children].slice(0, 2).map((el) => el.getAttribute('data-home-zone')))
      .toEqual([...app.children].slice(0, 2).map((el) => el.getAttribute('data-home-zone')));
    expect(icons(staticRoot.querySelector('[data-home-zone="archive-search"]')!.outerHTML))
      .toBe(icons(app.querySelector('[data-home-zone="archive-search"]')!.outerHTML));
    expect(zone(staticRoot).className).toBe(zone(app).className);
    expect(zone(staticRoot).firstElementChild!.className).toBe(zone(app).firstElementChild!.className);
    const loaded = document.createElement('div');
    renderHome(loaded, { id: 7, text: 'Everything takes longer.', upvotes: 1, downvotes: 0 }, [], () => {});
    expect(zone(staticRoot).querySelector('.section-header .section-title')!.textContent)
      .toBe(zone(loaded).querySelector('.section-header .section-title')!.textContent);
  });

  it('keeps words separated without relying on flex gap in static home markup', () => {
    const html = buildStaticHomeContent();

    expect(html).toContain('<strong>Complete</strong> <span>archive</span>');
    expect(html).toContain('<strong>Human-reviewed</strong> <span>submissions</span>');
  });

  it('renders a featured law in the static Law of the Day zone', () => {
    const html = buildStaticHomeContent({ id: 7, text: 'Everything takes longer.', upvotes: 1, downvotes: 0 });

    expect(html).toContain('/law/7');
    expect(html).toContain('Everything takes longer.');
    expect(html).toContain('Browse the full archive');
    expect(html).not.toContain('Enable JavaScript');
  });

  it('shows an accurate fallback when no law is available for the static Law of the Day zone', () => {
    const html = buildStaticHomeContent();

    expect(html).toContain('could not be loaded');
    expect(html).not.toContain('Enable JavaScript');
  });

  it('renders the article archive row and the top three laws from the featured category', () => {
    const laws = [
      { id: 1, text: 'Low scorer', upvotes: 1, downvotes: 1, category_slug: 'murphys-laws' },
      { id: 2, text: 'If anything can go wrong, it will.', upvotes: 9, downvotes: 0, category_slug: 'murphys-laws' },
      { id: 3, text: 'Office law', upvotes: 50, downvotes: 0, category_slug: 'murphys-office-laws' },
      { id: 4, text: 'Tied on score, more upvotes', upvotes: 6, downvotes: 2, category_slug: 'murphys-laws' },
      { id: 5, text: 'Tied on score, fewer upvotes', upvotes: 4, downvotes: 0, category_slug: 'murphys-laws' },
      { id: 6, text: 'No votes yet', category_slug: 'murphys-laws' }
    ];

    const { nextSteps, featuredLaws, submitAction } = buildStaticArticleArchive('origin-story', laws);

    expect(nextSteps).toContain('class="section card card--section section-card article-next-steps" aria-label="Explore and contribute"');
    expect(nextSteps).toContain('<a href="/category/murphys-laws" class="btn primary article-cta article-cta--category" data-nav="category/murphys-laws">');
    expect(featuredLaws).toContain('card card--law-list law-list-card law-list-card--reserved article-featured-laws');
    expect(featuredLaws).toContain('<span class="accent-text">Laws</span> behind this story');
    expect(featuredLaws.match(/law-card-mini/g)).toHaveLength(3);
    expect(featuredLaws).not.toContain('Office law');
    expect(featuredLaws).not.toContain('Low scorer');
    expect(featuredLaws.indexOf('If anything can go wrong')).toBeLessThan(featuredLaws.indexOf('more upvotes'));
    expect(featuredLaws.indexOf('more upvotes')).toBeLessThan(featuredLaws.indexOf('fewer upvotes'));
    expect(featuredLaws).toContain('href="/law/2"');
    // First paint carries the same law-card-link markup as the client-rendered cards
    expect(featuredLaws.match(/<a class="law-card-link" href="\/law\/\d+">/g)).toHaveLength(3);
    expect(featuredLaws).toContain("See all Murphy's Laws");
    expect(featuredLaws).not.toContain('href="/submit"');
    expect(submitAction).toContain('article-submit-action');
    expect(submitAction).toContain('href="/submit"');
  });

  it('keeps the archive row and Submit when the featured category has no laws and skips unmapped pages', () => {
    const laws = [{ id: 9, text: 'Office law', upvotes: 1, downvotes: 0, category_slug: 'murphys-office-laws' }];

    expect(buildStaticArticleArchive('examples/travel', laws)).toEqual({
      nextSteps: expect.stringContaining('/category/murphys-travel-laws'),
      endLink: '',
      featuredLaws: '',
      submitAction: expect.stringContaining('href="/submit"')
    });
    expect(buildStaticArticleArchive('about', laws)).toEqual({ nextSteps: '', endLink: '', featuredLaws: '', submitAction: '' });
  });

  it('adds the end-of-article next step only to pages that set one', () => {
    const { endLink } = buildStaticArticleArchive('murphys-law-vs-sods-law', []);

    expect(endLink).toContain('article-end-link');
    expect(endLink).toContain('<a href="/origin-story" class="btn primary article-cta article-cta--origin-story" data-nav="origin-story">');
    expect(buildStaticArticleArchive('origin-story', []).endLink).toBe('');
  });

  it('opens external Markdown links in a new tab and keeps site links in place', () => {
    const html = marked.parse('[Wikipedia](https://en.wikipedia.org/wiki/Murphy%27s_law) and [the archive](/browse)', { async: false });

    expect(html).toContain('<a href="https://en.wikipedia.org/wiki/Murphy%27s_law" target="_blank" rel="noopener noreferrer">Wikipedia<span class="visually-hidden"> (opens in a new tab)</span></a>');
    expect(html).toContain('<a href="/browse">the archive</a>');
  });
  it('injects absolute BreadcrumbList data with a client-matching script id', () => {
    const html = injectBreadcrumbJsonLd('<html><head></head></html>', 'calculator-sod-breadcrumbs', [
      { name: "Sod's Law Calculator", path: '/calculator/sods-law' }
    ]);
    const match = html.match(/<script type="application\/ld\+json" id="jsonld-calculator-sod-breadcrumbs">([\s\S]*?)<\/script>/);
    expect(match).toBeTruthy();
    const data = JSON.parse(match![1]!);

    expect(data['@type']).toBe('BreadcrumbList');
    expect(data.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://murphys-laws.com' },
      { '@type': 'ListItem', position: 2, name: "Sod's Law Calculator", item: 'https://murphys-laws.com/calculator/sods-law' }
    ]);
    expect(html.indexOf('</script>')).toBeLessThan(html.indexOf('</head>'));
  });

  it('builds content breadcrumb trails with examples subpages nested under Examples', () => {
    expect(buildContentBreadcrumbTrail({ slug: 'about', title: 'About' })).toEqual([{ name: 'About', path: '/about' }]);
    expect(buildContentBreadcrumbTrail({ slug: 'examples/work', title: 'Work Examples' })).toEqual([
      { name: "Murphy's Law Examples", path: '/examples' },
      { name: 'Work Examples', path: '/examples/work' }
    ]);
    for (const page of CONTENT_PAGES) {
      const trail = buildContentBreadcrumbTrail(page);
      expect(trail[trail.length - 1]!.path).toBe(`/${page.slug}`);
    }
  });
});

describe('holdAppEntry', () => {
  const entry = '<script type="module" crossorigin src="/assets/index-AbCd1234.js"></script>';
  const shell = `<head><script type="module">window.__vite_is_modern_browser=true</script>${entry}<link rel="stylesheet" crossorigin href="/assets/style-X.css"></head>`;

  it('replaces the bundle script with an inert placeholder that names the bundle', () => {
    const held = holdAppEntry(shell);

    expect(held).toContain('<script type="text/plain" id="app-entry" data-src="/assets/index-AbCd1234.js"></script>');
    expect(held).not.toContain('crossorigin src="/assets/index-AbCd1234.js"');
  });

  it('leaves the rest of the shell, including the inline module scripts and the stylesheet, as it was', () => {
    expect(holdAppEntry(shell)).toBe(shell.replace(entry, '<script type="text/plain" id="app-entry" data-src="/assets/index-AbCd1234.js"></script>'));
  });

  it.each([
    ['no bundle script', '<head></head>', 0],
    ['two bundle scripts', `<head>${entry}${entry}</head>`, 2],
    ['a bundle script written another way', '<head><script type="module" src="/assets/index-AbCd1234.js"></script></head>', 0],
  ])('fails the build for %s, so the gain is never lost silently', (_name, html, found) => {
    expect(() => holdAppEntry(html)).toThrow(`Expected one app module script in the page shell, found ${found}`);
  });
});

describe('validateHomePage', () => {
  const held = '<head><script>getElementById(\'app-entry\')</script><script type="text/plain" id="app-entry" data-src="/assets/index-AbCd1234.js"></script></head>';

  it('accepts a home page that holds the bundle', () => {
    expect(validateHomePage(held)).toEqual([]);
  });

  it('flags a page that kept the ordinary bundle script, lacks the placeholder, or lacks the loader', () => {
    const ordinary = '<head><script type="module" crossorigin src="/assets/index-AbCd1234.js"></script></head>';
    expect(validateHomePage(ordinary)).toEqual([
      'expected one app entry placeholder, found 0',
      'still has an ordinary app module script',
      'missing the app bundle loader',
    ]);
    expect(validateHomePage(held.replace('<script>getElementById(\'app-entry\')</script>', ''))).toEqual(['missing the app bundle loader']);
  });

  it('flags each fault on its own', () => {
    const ordinary = '<script type="module" crossorigin src="/assets/index-AbCd1234.js"></script>';
    expect(validateHomePage(held + held)).toEqual(['expected one app entry placeholder, found 2']);
    expect(validateHomePage(held + ordinary)).toEqual(['still has an ordinary app module script']);
    expect(validateHomePage(held.replace('/assets/index-AbCd1234.js', '/x.js'))).toEqual(['expected one app entry placeholder, found 0']);
  });

  it('does not take the loader from a comment or a script that only names the placeholder', () => {
    const commented = held.replace('<script>getElementById(\'app-entry\')</script>', '<!-- getElementById(\'app-entry\') -->');
    expect(validateHomePage(commented)).toEqual(['missing the app bundle loader']);
  });

  it('reads script tags as a browser does: any case, whitespace or attributes on the end tag; the placeholder only as the loader accepts it', () => {
    const upper = held.replace('<script>getElementById(\'app-entry\')</script>', '<SCRIPT >getElementById(\'app-entry\')</SCRIPT >')
      .replace('</script></head>', '</script foo="bar"></head>');
    expect(validateHomePage(upper)).toEqual([]);
    expect(validateHomePage(held.replace('<script type="text/plain"', '<SCRIPT type="text/plain"'))).toEqual(['expected one app entry placeholder, found 0']);
    expect(validateHomePage(held + '<script type="module" crossorigin src="/assets/index-AbCd1234.js"></script foo="bar">')).toEqual(['still has an ordinary app module script']);
    expect(validateHomePage(held + '<SCRIPT type="module" crossorigin src="/assets/index-AbCd1234.js"></SCRIPT >')).toEqual(['still has an ordinary app module script']);
    expect(validateHomePage(held + '<LINK REL="modulepreload" href="/assets/vendor-X.js">')).toEqual(['preloads the app bundle or its chunks, which defeats holding it back']);
  });

  it('takes the loader only from an inline script, not from one with a src or a type', () => {
    const withoutLoader = held.replace('<script>getElementById(\'app-entry\')</script>', '');
    expect(validateHomePage(withoutLoader + '<script src="/x.js">getElementById(\'app-entry\')</script>')).toEqual(['missing the app bundle loader']);
    expect(validateHomePage(withoutLoader + '<script type="text/plain">getElementById(\'app-entry\')</script>')).toEqual(['missing the app bundle loader']);
    expect(validateHomePage(withoutLoader + '<script nomodule>getElementById(\'app-entry\')</script >')).toEqual([]);
  });

  it('flags a placeholder the loader would refuse, so a build that moved the assets fails instead of losing the app', () => {
    for (const src of ['https://cdn.example/assets/index-AbCd1234.js', '/assets/index-AbCd1234.js?v=1', '/assets/index-a/b.js']) {
      expect(validateHomePage(held.replace('/assets/index-AbCd1234.js', src))).toEqual(['expected one app entry placeholder, found 0']);
    }
  });

  it('flags a preload of the bundle or of a chunk, which would fetch it while it is held back', () => {
    expect(validateHomePage(held + '<link rel="modulepreload" crossorigin href="/assets/vendor-X.js">'))
      .toEqual(['preloads the app bundle or its chunks, which defeats holding it back']);
  });
});

describe('buildNotFoundPage', () => {
  const shell = `<!doctype html><html><head>
<title>Home</title>
<meta name="description" content="Home description">
<meta name="robots" content="index, follow">
<link rel="canonical" href="https://murphys-laws.com/">
<link rel="alternate" hreflang="en" href="https://murphys-laws.com/">
<link rel="alternate" hreflang="x-default" href="https://murphys-laws.com/">
<meta property="og:type" content="website">
<meta property="og:url" content="https://murphys-laws.com/">
<meta property="og:title" content="Home">
<meta property="og:description" content="Home description">
<meta property="og:image" content="https://murphys-laws.com/social/home.png">
<meta property="twitter:url" content="https://murphys-laws.com/">
<meta property="twitter:title" content="Home">
<meta property="twitter:description" content="Home description">
<meta property="twitter:image" content="https://murphys-laws.com/social/home.png">
</head><body><header class="site-header">Header</header>
<main id="main-content" class="flex-1 container page" aria-label="Main content"><p>Loading</p></main>
</body></html>`;

  it('keeps the site shell and is noindex', () => {
    const html = buildNotFoundPage(shell, []);
    expect(html).toContain('<header class="site-header">Header</header>');
    expect(html).toContain('<title>Page Not Found - Murphy&#039;s Laws</title>');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toContain('Loading');
  });

  it('keeps the canonical, hreflang, og:url and twitter:url tags so the app can update them', () => {
    const html = buildNotFoundPage(shell, []);
    expect(html).toContain('rel="canonical"');
    expect(html).toContain('hreflang="en"');
    expect(html).toContain('hreflang="x-default"');
    expect(html).toContain('property="og:url"');
    expect(html).toContain('property="twitter:url"');
  });

  it('passes validation for its own output and flags a bad page', () => {
    expect(validateNotFoundPage(buildNotFoundPage(shell, []))).toEqual([]);
    expect(validateNotFoundPage('<html><h1>a</h1><h1>b</h1></html>')).toEqual([
      'missing noindex',
      'missing 404 content',
      'expected one h1',
    ]);
  });

  it('renders the 404 content with suggested laws', () => {
    const html = buildNotFoundPage(shell, [{ id: 5, text: 'Anything can fail.' } as never]);
    expect(html).toContain('class="not-found-code"');
    expect(html).toContain('href="/law/5"');
    expect((html.match(/<h1\b/g) || []).length).toBe(1);
  });
});

describe('SSG SEO output', () => {
  const lawTemplate = metadataTemplate
    .replace('<head>', '<head><meta name="robots" content="index, follow">')
    .replace('<body>', '<body><main class="flex-1 container page"><p>Loading</p></main>');

  it('applies a robots override only when requested', () => {
    const indexable = applyPageMetadata(lawTemplate, { title: 'A', description: 'B', canonicalPath: '/a' });
    expect(indexable).toContain('<meta name="robots" content="index, follow">');
    const hidden = applyPageMetadata(lawTemplate, { title: 'A', description: 'B', canonicalPath: '/a', robots: 'noindex, follow' });
    expect(hidden).toContain('<meta name="robots" content="noindex, follow">');
    expect(hidden).not.toContain('<meta name="robots" content="index, follow">');
  });

  it('gives generic-title laws a unique title and description from their text', () => {
    const law = { id: 2464, title: "Murphy's Law", text: "Night vision - isn't.", category_name: 'Military', category_slug: 'military' };
    const html = generateLawPage(law, lawTemplate);
    expect(html).toContain("<title>Night vision - isn&#039;t - Murphy&#039;s Law Archive</title>");
    expect(html).toContain('<meta name="description" content="Night vision - isn&#039;t.">');
    expect(html).not.toContain('Law from the Military category.');
    expect(html).toContain('"headline": "Night vision - isn\'t"');
    expect(html).toContain('"@type": "BreadcrumbList"');
  });

  it('numbers the BreadcrumbList by the crumbs the page shows, with the category only when it has a name', () => {
    const breadcrumbItems = (html: string): { position: number; name: string; item: string }[] => {
      const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => JSON.parse(match[1] ?? ''));
      return blocks.find((block) => block['@type'] === 'BreadcrumbList').itemListElement;
    };
    const named = breadcrumbItems(generateLawPage({ id: 5, title: 'Grey', text: 'T', category_slug: 'cars', category_name: 'Cars' }, lawTemplate));
    expect(named.map((entry) => [entry.position, entry.name])).toEqual([[1, 'Home'], [2, 'Browse'], [3, 'Cars'], [4, 'Grey']]);
    expect(named[2]?.item).toBe('https://murphys-laws.com/category/cars');
    for (const category_name of [undefined, '']) {
      const unnamed = breadcrumbItems(generateLawPage({ id: 5, title: 'Grey', text: 'T', category_slug: 'cars', category_name }, lawTemplate));
      expect(unnamed.map((entry) => [entry.position, entry.name])).toEqual([[1, 'Home'], [2, 'Browse'], [3, 'Grey']]);
      expect(unnamed.some((entry) => entry.item.includes('/category/'))).toBe(false);
    }
  });

  it('advertises the oEmbed endpoint on every law page', () => {
    const html = generateLawPage({ id: 31, title: 'Hofstadter', text: 'It takes longer.' }, lawTemplate);
    expect(html).toContain('<link rel="alternate" type="application/json+oembed" href="https://murphys-laws.com/api/v1/oembed?url=https%3A%2F%2Fmurphys-laws.com%2Flaw%2F31"');
  });

  it('advertises the oEmbed endpoint with the slug address of a law that has a slug', () => {
    const html = generateLawPage({ id: 31, slug: 'hofstadters-law', title: 'Hofstadter', text: 'It takes longer.' }, lawTemplate);
    expect(html).toContain('oembed?url=https%3A%2F%2Fmurphys-laws.com%2Flaw%2Fhofstadters-law"');
  });

  describe('corollaries', () => {
    const parent = { id: 10, title: 'The Start-Stop Synchronicity', text: 'A red light turns green one second after the engine stops.', category_slug: 'cars', category_name: 'Cars' };
    const second = { id: 12, title: 'Corollary', text: 'The light stays green just long enough to miss it.', upvotes: 2, downvotes: 1, corollary_of_id: 10 };
    const first = { id: 11, title: 'The Ignition Corollary', text: 'The restart feels twice as long with a horn behind you.', upvotes: 4, downvotes: 0, corollary_of_id: 10 };
    const orphan = { id: 13, title: 'Corollary', text: 'A corollary whose parent is not published.', corollary_of_id: 99 };
    const index = buildCorollaryIndex([second, parent, first, { id: 14, text: 'A plain law.', corollary_of_id: null }]);

    it('indexes children under their parent in id order and the parent under each child', () => {
      expect(index.get(10)?.corollaries.map((child) => child.id)).toEqual([11, 12]);
      expect(index.get(10)?.corollaries[1]).toEqual({ id: 12, slug: null, title: 'Corollary', text: second.text, upvotes: 2, downvotes: 1 });
      expect(index.get(10)?.parent).toBeNull();
      expect(index.get(11)?.parent).toEqual({ id: 10, slug: null, title: 'The Start-Stop Synchronicity', text: parent.text });
      expect(index.get(11)?.corollaries).toEqual([]);
    });

    it('carries the slug of a child and of its parent, so their links name the slug', () => {
      const slugged = buildCorollaryIndex([
        { id: 1, slug: 'parent-law', title: 'P', text: 'p' },
        { id: 2, slug: 'child-law', title: 'C', text: 'c', corollary_of_id: 1 }
      ]);
      expect(slugged.get(1)?.corollaries[0]?.slug).toBe('child-law');
      expect(slugged.get(2)?.parent?.slug).toBe('parent-law');
    });

    it('ignores laws that are not corollaries', () => {
      expect(index.has(14)).toBe(false);
    });

    it('stops the build when a child names a parent the list does not have', () => {
      expect(() => buildCorollaryIndex([orphan])).toThrow(/Law 13 is a corollary of law 99/);
    });

    it('fills in missing fields on a child and its parent', () => {
      const sparse = buildCorollaryIndex([{ id: 1 }, { id: 2, corollary_of_id: 1 }]);
      expect(sparse.get(1)?.corollaries).toEqual([{ id: 2, slug: null, title: null, text: '', upvotes: 0, downvotes: 0 }]);
      expect(sparse.get(2)?.parent).toEqual({ id: 1, slug: null, title: null, text: '' });
    });

    it('renders the Corollaries section into a parent page, above Related laws', () => {
      const html = buildStaticLawDetailContent(parent, [], index.get(10));
      expect(html).toContain('class="corollary-list');
      expect(html).toContain('2 consequences of this law');
      expect(html).toContain('<a href="/law/11" data-corollary-link data-law-id="11">The Ignition Corollary</a>');
      expect(html).toContain('<a href="/law/12" data-corollary-link data-law-id="12">The light stays green just long enough to miss it</a>');
      expect(html).toContain('2 up, 1 down');
      // Only the law's own card has buttons; the corollary cards under it are links
      expect(html.slice(html.indexOf('class="corollary-list'))).not.toContain('<button');
      expect(html).not.toContain('class="parent-banner"');
      expect(html.indexOf('corollary-list')).toBeLessThan(html.indexOf('related-laws-heading'));
    });

    it('prerenders the parent page in the order the app shows: card, Corollaries, context, related laws', () => {
      const html = buildStaticLawDetailContent(parent, [], index.get(10));
      const order = ['<article class="card card--section law-detail-card', 'class="corollary-list', 'aria-labelledby="law-context-heading"', 'aria-labelledby="related-laws-heading"'].map((marker) => html.indexOf(marker));
      expect(order.every((position) => position > -1)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it('prerenders the "Corollary of" banner after the law card and before the context, as the app does', () => {
      const html = buildStaticLawDetailContent({ ...first, category_slug: 'cars', category_name: 'Cars' }, [], index.get(11));
      const card = html.indexOf('<article class="card card--section law-detail-card');
      const banner = html.indexOf('<a class="parent-banner"');
      const context = html.indexOf('aria-labelledby="law-context-heading"');
      expect(card).toBeGreaterThan(-1);
      expect(banner).toBeGreaterThan(card);
      expect(context).toBeGreaterThan(banner);
      // Neither the card's own markup nor the context section holds the banner
      expect(html.slice(card, html.indexOf('</article>', card))).not.toContain('parent-banner');
      expect(html.indexOf('</article>', card)).toBeLessThan(banner);
    });

    it('prerenders a disabled save button on the law card with the law it saves, escaped', () => {
      const html = buildStaticLawDetailContent({ id: 7, title: 'A "quoted" <law>', text: 'Text & more', upvotes: 0, downvotes: 0 });
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const button = doc.querySelector<HTMLButtonElement>('.law-detail-card [data-favorite-btn]')!;
      expect(button.disabled).toBe(true);
      expect(button.type).toBe('button');
      expect(button.getAttribute('data-action')).toBe('favorite');
      expect(button.dataset.id).toBe('7');
      expect(button.dataset.lawText).toBe('Text & more');
      expect(button.dataset.lawTitle).toBe('A "quoted" <law>');
      expect(button.getAttribute('aria-label')).toBe('Save to favorites');
      expect(button.querySelector('.btn-text')?.textContent).toBe('Save');
      // The group around the button must not keep the old name, which would contradict the button's
      expect(button.closest('[role="group"]')?.getAttribute('aria-label')).toBe('Favorites');
      expect(button.querySelector('[data-icon="bookmarkFilled"]')).toBeTruthy();
    });

    it('prerenders the save button with empty text and title for a law that has none', () => {
      const html = buildStaticLawDetailContent({ id: 8, upvotes: 0, downvotes: 0 } as never);
      const button = new DOMParser().parseFromString(html, 'text/html').querySelector<HTMLButtonElement>('[data-favorite-btn]')!;
      expect(button.dataset.lawText).toBe('');
      expect(button.dataset.lawTitle).toBe('');
    });

    it('gives the prerendered law card the mb-12 class the app card has, so the gap below it matches', () => {
      expect(buildStaticLawDetailContent({ ...first }, [], index.get(11))).toMatch(/<article class="[^"]*\blaw-detail-card\b[^"]*\bmb-12\b/);
    });

    it('renders the parent banner and breadcrumb into a corollary page', () => {
      const html = buildStaticLawDetailContent({ ...first, category_slug: 'cars', category_name: 'Cars' }, [], index.get(11));
      expect(html).toContain('<a class="parent-banner" href="/law/10"');
      expect(html).toContain('Corollary of');
      expect(html).toContain('<a class="breadcrumb-link" href="/law/10">The Start-Stop Synchronicity</a></li>');
      expect(html).toContain('<span class="breadcrumb-current" aria-current="page">The Ignition Corollary</span>');
      expect(html).not.toContain('class="corollary-list');
    });

    it('names a generic-title corollary from its text in the breadcrumb', () => {
      const html = buildStaticLawDetailContent({ ...second }, [], index.get(12));
      expect(html).toContain('<span class="breadcrumb-current" aria-current="page">The light stays green just long enough to miss it</span>');
      expect(html).toContain('<h1 class="card-title section-title">Corollary</h1>');
    });

    it('escapes the parent title in the static breadcrumb and banner', () => {
      const html = buildStaticLawDetailContent(
        { ...first },
        [],
        { corollaries: [], parent: { id: 10, title: '<b>x</b>', text: 'Parent text that is long enough.' } }
      );
      expect(html).toContain('<a class="breadcrumb-link" href="/law/10">&lt;b&gt;x&lt;/b&gt;</a></li>');
      expect(html).toContain('<span class="parent-banner-title">&lt;b&gt;x&lt;/b&gt;</span>');
      expect(html).not.toContain('<b>x');
    });

    it("leads the prerendered Crane's law page's related links with its article, and no other law's", () => {
      const html = buildStaticLawDetailContent({ id: 2406, title: "Crane's law", text: 'There is no such thing as a free lunch.', category_slug: 'murphys-laws', category_name: "Murphy's Laws" });
      const links = html.slice(html.indexOf('internal-link-list'));
      expect(links.indexOf('href="/cranes-law"')).toBeGreaterThan(-1);
      expect(links.indexOf('href="/cranes-law"')).toBeLessThan(links.indexOf('href="/category/murphys-laws"'));
      expect(buildStaticLawDetailContent({ id: 1, title: 'Other law', text: 'Some text.' })).not.toContain('/cranes-law');
    });

    it('renders the origin and sources of an enriched law after its editorial note, without the source status line the badge replaces', () => {
      const html = buildStaticLawDetailContent({
        id: 2375,
        title: "Grey's Law",
        text: 'Any sufficiently advanced incompetence is indistinguishable from malice.',
        editorial: {
          explanation: 'e', practical_example: 'p', source_label: 's', source_url: 'https://example.com', reviewed_at: '2026-12-01',
          origin_status: 'unknown',
          origin_summary: 'No source names who first said it.',
          sources: [{ label: 'A source', url: 'https://example.com/a' }]
        }
      });

      expect(html).not.toContain('law-provenance-heading');
      expect(html).toContain('origin-status--unknown">Origin unknown<');
      expect(html).toContain('data-law-origin');
      expect(html).toContain('data-law-sources');
      expect(html.indexOf('law-editorial-heading')).toBeLessThan(html.indexOf('law-origin-heading'));
      expect(html.indexOf('law-sources-heading')).toBeLessThan(html.indexOf('related-laws-heading'));
    });

    it('prints an assistant-written note and origin as unchecked, the same wording the app shows, and a reviewed note as Reviewed', () => {
      const editorial = { explanation: 'e', practical_example: 'p', source_label: 's', source_url: 'https://example.com', reviewed_at: '2026-12-01' };
      const unchecked = buildStaticLawDetailContent({
        id: 7, title: 'Unchecked', text: 'A law.',
        editorial: { ...editorial, editorial_assistant_written_at: '2026-12-01', origin_assistant_written_at: '2026-12-01', origin_status: 'unknown' }
      });
      const mixed = buildStaticLawDetailContent({
        id: 8, title: 'Mixed', text: 'A law.',
        editorial: { ...editorial, reviewed_at: '2026-07-21', origin_assistant_written_at: '2026-12-01', origin_status: 'disputed' }
      });
      const reviewed = buildStaticLawDetailContent({ id: 9, title: 'Reviewed', text: 'A law.', editorial: { ...editorial, reviewed_at: '2026-07-21' } });

      expect(unchecked).toContain(`<p class="small">${renderEditorialNoteFooter({ ...editorial, editorial_assistant_written_at: '2026-12-01' })}</p>`);
      expect(unchecked).toContain('Written <time datetime="2026-12-01">2026-12-01</time> by an assistant; not yet checked by a person');
      expect(unchecked).not.toContain('Reviewed');
      expect(mixed).toContain('Reviewed <time datetime="2026-07-21">2026-07-21</time>');
      expect(mixed).toContain('data-law-origin-unchecked');
      expect(reviewed).toContain('Reviewed <time datetime="2026-07-21">2026-07-21</time>');
      expect(reviewed).not.toContain('by an assistant');
    });

    it('keeps the source status section of a law with sources but no origin text', () => {
      const html = buildStaticLawDetailContent({
        id: 6, title: 'Sources only', text: 'A law.',
        editorial: { explanation: 'e', practical_example: 'p', source_label: 's', source_url: 'https://example.com', reviewed_at: '2026-12-01', sources: [{ label: 'A source', url: 'https://example.com/a' }] }
      });

      expect(html).toContain('<p>Source not yet verified by the archive.</p>');
      expect(html).toContain('data-law-sources');
      expect(html).not.toContain('data-law-origin');
    });

    it('adds no origin or sources section to a law whose editorial note has no origin research', () => {
      const html = buildStaticLawDetailContent({
        id: 5, title: 'Reviewed', text: 'A reviewed law.',
        editorial: { explanation: 'e', practical_example: 'p', source_label: 's', source_url: 'https://example.com', reviewed_at: '2026-07-21' }
      });

      expect(html).toContain('law-editorial-heading');
      expect(html).not.toContain('data-law-origin');
      expect(html).not.toContain('data-law-sources');
      expect(html).toContain('<p>Source not yet verified by the archive.</p>');
    });

    it('renders no corollary markup for a law without any', () => {
      const html = buildStaticLawDetailContent({ id: 20, title: 'Plain', text: 'A plain law.' });
      expect(html).not.toContain('corollary');
      expect(html).not.toContain('parent-banner');
      expect(html).toContain('<span class="breadcrumb-current" aria-current="page">Plain</span>');
    });

    it('keeps the self-canonical and adds no new structured data on a corollary page', () => {
      const withContext = generateLawPage(first, lawTemplate, [], undefined, index.get(11));
      const without = generateLawPage(first, lawTemplate);
      expect(withContext).toContain('<link rel="canonical" href="https://murphys-laws.com/law/11">');
      expect(withContext.match(/application\/ld\+json/g)).toEqual(without.match(/application\/ld\+json/g));
      expect(withContext).toContain('parent-banner');
    });
  });

  describe('buildSitemapXml', () => {
    const xml = buildSitemapXml({
      baseUrl: 'https://murphys-laws.com',
      laws: [
        { id: 1, category_slug: 'tech', updated_at: '2026-05-01T10:00:00Z', created_at: '2026-01-01T00:00:00Z' },
        { id: 2, category_slug: 'tech', created_at: '2026-03-01T00:00:00Z' },
        { id: 3 }
      ],
      categories: [{ slug: 'tech', title: 'Technology', law_count: 2 }, { slug: 'empty', title: 'Empty', law_count: 0 }],
      contentPages: [
        { slug: 'about', file: 'about.md', title: 'About', description: 'About' },
        { slug: 'examples', file: 'examples.md', title: 'Examples', description: 'Examples' }
      ],
      contentMetadata: { about: { lastUpdated: '2025-03-09' }, examples: {} },
      staticRoutePaths: ['calculator/sods-law']
    });

    it('omits changefreq and priority', () => {
      expect(xml).not.toContain('changefreq');
      expect(xml).not.toContain('priority');
    });

    it('does not list non-indexable routes', () => {
      expect(xml).not.toContain('/favorites');
      expect(xml).toContain('https://murphys-laws.com/calculator/sods-law');
    });

    it('derives lastmod from real dates', () => {
      expect(xml).toContain('<loc>https://murphys-laws.com/about</loc>\n    <lastmod>2025-03-09</lastmod>');
      expect(xml).toContain('<loc>https://murphys-laws.com/law/1</loc>\n    <lastmod>2026-05-01</lastmod>');
      expect(xml).toContain('<loc>https://murphys-laws.com/category/tech</loc>\n    <lastmod>2026-05-01</lastmod>');
      expect(xml).toContain('<loc>https://murphys-laws.com/</loc>\n    <lastmod>2026-05-01</lastmod>');
    });

    it('does not invent dates for URLs with no known date', () => {
      expect(xml).toContain('<loc>https://murphys-laws.com/category/empty</loc>\n  </url>');
      expect(xml).toContain('<loc>https://murphys-laws.com/law/3</loc>\n  </url>');
      expect(xml).toContain('<loc>https://murphys-laws.com/calculator/sods-law</loc>\n  </url>');
      expect(xml).toContain('<loc>https://murphys-laws.com/examples</loc>\n  </url>');
    });

    it('declares the xhtml namespace and adds no alternates to a page without translations', () => {
      expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
      expect(xml).not.toContain('<xhtml:link');
    });

    it('lists translations with their own lastmod and the hreflang cluster on every member', () => {
      const es = { code: 'es', nativeName: 'Español', htmlLang: 'es', ogLocale: 'es_ES', hreflang: 'es', status: 'live' as const };
      const alternates = [
        { hreflang: 'en', href: 'https://murphys-laws.com/about' },
        { hreflang: 'es', href: 'https://murphys-laws.com/es/about' },
        { hreflang: 'x-default', href: 'https://murphys-laws.com/about' }
      ];
      const withTranslation = buildSitemapXml({
        baseUrl: 'https://murphys-laws.com',
        laws: [],
        categories: [],
        contentPages: [{ slug: 'about', file: 'about.md', title: 'About', description: 'About' }],
        contentMetadata: { about: { lastUpdated: '2025-03-09' } },
        staticRoutePaths: [],
        alternatesBySlug: new Map([['about', alternates]]),
        translationEntries: [{ locale: es, slug: 'about', lastmod: '2026-12-01', alternates }]
      });
      expect(withTranslation).toContain('<loc>https://murphys-laws.com/es/about</loc>\n    <lastmod>2026-12-01</lastmod>');
      expect(withTranslation.match(/<xhtml:link /g)).toHaveLength(6);
      expect(withTranslation).toContain('<xhtml:link rel="alternate" hreflang="es" href="https://murphys-laws.com/es/about"/>');
    });

    it('leaves lastmod out of an entry only when no date is known', () => {
      const bare = buildSitemapXml({
        baseUrl: 'https://murphys-laws.com',
        laws: [],
        categories: [],
        contentPages: [{ slug: 'about', file: 'about.md', title: 'About', description: 'About' }],
        contentMetadata: {},
        staticRoutePaths: []
      });
      expect(bare).not.toContain('lastmod');
      expect(bare).toContain('<loc>https://murphys-laws.com/about</loc>');
    });
  });

  describe('pickRelatedLaws', () => {
    const ring = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));

    it('never picks the law itself and returns three distinct laws', () => {
      const laws = ring(50);
      for (const law of laws) {
        const related = pickRelatedLaws(law, laws);
        expect(related).toHaveLength(3);
        expect(new Set(related.map((r) => r.id)).size).toBe(3);
        expect(related.map((r) => r.id)).not.toContain(law.id);
      }
    });

    it('links every law in a category from exactly three others', () => {
      const laws = ring(228);
      const inbound = new Map<number, number>();
      for (const law of laws) {
        for (const related of pickRelatedLaws(law, laws)) inbound.set(related.id, (inbound.get(related.id) || 0) + 1);
      }
      expect(inbound.size).toBe(228);
      expect([...inbound.values()].every((count) => count === 3)).toBe(true);
    });

    it('is deterministic and uses the next law, then strides further on', () => {
      const laws = ring(100);
      expect(pickRelatedLaws(laws[0]!, laws).map((r) => r.id)).toEqual([2, 11, 21]);
      expect(pickRelatedLaws(laws[98]!, laws).map((r) => r.id)).toEqual([100, 9, 19]);
    });

    it('fills from the following laws in small categories', () => {
      expect(pickRelatedLaws({ id: 1 }, ring(4)).map((r) => r.id)).toEqual([2, 3, 4]);
      expect(pickRelatedLaws({ id: 1 }, ring(3)).map((r) => r.id)).toEqual([2, 3]);
      expect(pickRelatedLaws({ id: 1 }, ring(2)).map((r) => r.id)).toEqual([2]);
    });

    it('returns nothing for a category of one and falls back to the head of the list for a law not in it', () => {
      expect(pickRelatedLaws({ id: 1 }, ring(1))).toEqual([]);
      expect(pickRelatedLaws({ id: 99 }, ring(10)).map((r) => r.id)).toEqual([1, 2, 3]);
      expect(pickRelatedLaws({ id: 1 }, [])).toEqual([]);
    });
  });

  describe('pickRelatedStandaloneLaws', () => {
    type TestLaw = { id: number; corollary_of_id?: number | null };
    // Laws 1-40, every fifth one a corollary of law 1
    const category: TestLaw[] = Array.from({ length: 40 }, (_, i) => ({ id: i + 1, corollary_of_id: (i + 1) % 5 === 0 ? 1 : null }));
    const standalone = category.filter((law) => law.corollary_of_id == null);

    it('never links a corollary from a standalone law', () => {
      for (const law of standalone) {
        const related = pickRelatedStandaloneLaws(law, category);
        expect(related).toHaveLength(3);
        expect(related.every((r) => r.corollary_of_id == null)).toBe(true);
        expect(related.map((r) => r.id)).not.toContain(law.id);
      }
    });

    it('walks the ring over the standalone laws only', () => {
      // 32 standalone laws, so a stride of 6 through the list 1, 2, 3, 4, 6, 7, 8, 9, 11, ...
      expect(pickRelatedStandaloneLaws(category[0]!, category).map((r) => r.id)).toEqual([2, 8, 16]);
      expect(pickRelatedStandaloneLaws(category[38]!, category).map((r) => r.id)).toEqual([1, 7, 14]);
    });

    it('links every standalone law from exactly three other standalone laws', () => {
      const inbound = new Map<number, number>();
      for (const law of standalone) {
        for (const related of pickRelatedStandaloneLaws(law, category)) inbound.set(related.id, (inbound.get(related.id) || 0) + 1);
      }
      expect(inbound.size).toBe(standalone.length);
      expect([...inbound.values()].every((count) => count === 3)).toBe(true);
    });

    it('starts a corollary page at the place its id would take among the standalone laws', () => {
      // Corollary 5 sits between standalone laws 4 and 6, so the walk starts with 6
      expect(pickRelatedStandaloneLaws(category[4]!, category).map((r) => r.id)).toEqual([6, 12, 19]);
      // Corollary 40 is after every standalone law, so the walk wraps around to the first one
      expect(pickRelatedStandaloneLaws(category[39]!, category).map((r) => r.id)).toEqual([1, 7, 14]);
    });

    it('gives a corollary three standalone laws, not itself', () => {
      for (const law of category.filter((candidate) => candidate.corollary_of_id != null)) {
        const related = pickRelatedStandaloneLaws(law, category);
        expect(related).toHaveLength(3);
        expect(related.every((r) => r.corollary_of_id == null)).toBe(true);
        expect(related.map((r) => r.id)).not.toContain(law.id);
      }
    });

    it('gives different corollaries different related laws', () => {
      const [first, second] = category.filter((candidate) => candidate.corollary_of_id != null);
      expect(pickRelatedStandaloneLaws(first!, category).map((r) => r.id)).not.toEqual(pickRelatedStandaloneLaws(second!, category).map((r) => r.id));
    });

    it('counts a law with a null or missing corollary_of_id as standalone', () => {
      const laws: TestLaw[] = [{ id: 1 }, { id: 2, corollary_of_id: null }, { id: 3, corollary_of_id: 1 }];
      expect(pickRelatedStandaloneLaws(laws[0]!, laws).map((r) => r.id)).toEqual([2]);
      expect(pickRelatedStandaloneLaws(laws[1]!, laws).map((r) => r.id)).toEqual([1]);
    });

    it('returns nothing for a lone standalone law whose category only has corollaries besides it', () => {
      const lonely: TestLaw[] = [{ id: 1 }, { id: 2, corollary_of_id: 1 }];
      expect(pickRelatedStandaloneLaws(lonely[0]!, lonely)).toEqual([]);
    });

    it('gives a corollary the standalone law of its category', () => {
      const lonely: TestLaw[] = [{ id: 1 }, { id: 2, corollary_of_id: 1 }];
      expect(pickRelatedStandaloneLaws(lonely[1]!, lonely).map((r) => r.id)).toEqual([1]);
    });
  });

  describe('relatedLawsForPage', () => {
    type PageLaw = { id: number; category_slug?: string; corollary_of_id?: number | null };
    const laws: PageLaw[] = [
      { id: 1, category_slug: 'tech' },
      { id: 2, category_slug: 'tech', corollary_of_id: 1 },
      { id: 3, category_slug: 'tech' },
      { id: 4 }
    ];
    const byCategory = new Map<string, PageLaw[]>([['tech', laws.slice(0, 3)]]);

    it('links standalone laws of the same category and leaves corollaries out', () => {
      expect(relatedLawsForPage(laws[0]!, byCategory).map((r) => r.id)).toEqual([3]);
      expect(relatedLawsForPage(laws[1]!, byCategory).map((r) => r.id)).toEqual([3, 1]);
    });

    it('has no related laws for a law without a category, or whose category has no laws listed', () => {
      expect(relatedLawsForPage(laws[3]!, byCategory)).toEqual([]);
      expect(relatedLawsForPage({ id: 9, category_slug: 'humor' }, byCategory)).toEqual([]);
    });
  });

  describe('renderLawLinkList', () => {
    it('renders escaped labels as links, using the unique SEO headline when there is one', () => {
      const seo = new Map([['5', { title: 't', description: 'd', headline: 'Unique <b> headline' }]]);
      const html = renderLawLinkList([
        { id: 5, title: 'Murphy\'s Law', text: 'Anything that can go wrong will.' },
        { id: 6, title: 'Sod\'s Law', text: 'Toast lands butter side down every single time you drop it.' }
      ], seo);
      expect(html).toContain('<li><a href="/law/5">Unique &lt;b&gt; headline</a></li>');
      expect(html).toContain('<a href="/law/6">');
      expect(html.match(/<li>/g)).toHaveLength(2);
    });

    it('renders nothing for no laws', () => {
      expect(renderLawLinkList([], new Map())).toBe('');
    });
  });
});

describe('SSG law data from the API', () => {
  type Reply = { ok: boolean; status: number; json(): Promise<unknown> };
  const reply = (body: unknown, status = 200): Reply => ({ ok: status < 400, status, json: async () => body });
  const law = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: `Law ${id}`, text: `Text ${id}`, ...extra });

  describe('fetchAllLaws', () => {
    it('pages through the API until every law is read and asks for an order that votes cannot change', async () => {
      const request = vi.fn()
        .mockResolvedValueOnce(reply({ data: [law(1), law(2)], total: 3 }))
        .mockResolvedValueOnce(reply({ data: [law(3)], total: 3 }));

      const laws = await fetchAllLaws(request, 'https://api.test');

      expect(laws.map((item) => item.id).sort()).toEqual([1, 2, 3]);
      expect(request).toHaveBeenNthCalledWith(1, 'https://api.test/api/v1/laws?limit=100&offset=0&sort=created_at&order=asc');
      expect(request).toHaveBeenNthCalledWith(2, 'https://api.test/api/v1/laws?limit=100&offset=2&sort=created_at&order=asc');
    });

    it('returns laws in the API default order, highest score first', async () => {
      const request = vi.fn().mockResolvedValue(reply({
        data: [law(1, { score: 1, upvotes: 1 }), law(2, { score: 5, upvotes: 9 }), law(3, { score: 5, upvotes: 9 }), law(4, { score: 5, upvotes: 2 }), law(5)],
        total: 5
      }));

      const laws = await fetchAllLaws(request, 'https://api.test');

      expect(laws.map((item) => item.id)).toEqual([3, 2, 4, 1, 5]);
    });

    it('throws when the API answers with an error, instead of building a site with no law pages', async () => {
      await expect(fetchAllLaws(vi.fn().mockResolvedValue(reply({}, 503)), 'https://api.test')).rejects.toThrow('Law API returned 503');
    });

    it('throws when the API cannot be reached', async () => {
      await expect(fetchAllLaws(vi.fn().mockRejectedValue(new TypeError('fetch failed')), 'https://api.test')).rejects.toThrow('fetch failed');
    });

    it.each([
      ['no data array', { total: 1 }],
      ['no total', { data: [law(1)] }],
      ['a total that is not a number', { data: [law(1)], total: '1' }],
    ])('throws on a payload with %s', async (_name, body) => {
      await expect(fetchAllLaws(vi.fn().mockResolvedValue(reply(body)), 'https://api.test')).rejects.toThrow('unexpected payload');
    });

    it('throws when the API has no laws', async () => {
      await expect(fetchAllLaws(vi.fn().mockResolvedValue(reply({ data: [], total: 0 })), 'https://api.test')).rejects.toThrow('no laws');
    });

    it('throws when the pages add up to fewer laws than the total', async () => {
      const request = vi.fn()
        .mockResolvedValueOnce(reply({ data: [law(1), law(2)], total: 5 }))
        .mockResolvedValueOnce(reply({ data: [], total: 5 }));

      await expect(fetchAllLaws(request, 'https://api.test')).rejects.toThrow('2 of 5 laws');
    });

    it('throws when a later page fails, not only the first', async () => {
      const request = vi.fn()
        .mockResolvedValueOnce(reply({ data: [law(1)], total: 2 }))
        .mockResolvedValueOnce(reply({}, 503));

      await expect(fetchAllLaws(request, 'https://api.test')).rejects.toThrow('Law API returned 503');
    });

    it.each([
      ['a total that is not a whole number', { data: [law(1)], total: Number.NaN }],
      ['a negative total', { data: [law(1)], total: -1 }],
      ['a law without an ID', { data: [{ title: 'No ID' }], total: 1 }],
      ['a null entry', { data: [null], total: 1 }],
    ])('throws on %s', async (_name, body) => {
      await expect(fetchAllLaws(vi.fn().mockResolvedValue(reply(body)), 'https://api.test')).rejects.toThrow('unexpected payload');
    });

    it('throws when the API returns more laws than its total', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [law(1), law(2), law(3)], total: 2 }));

      await expect(fetchAllLaws(request, 'https://api.test')).rejects.toThrow('3 of 2 laws');
    });

    it('treats a missing score as zero when sorting', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [law(1, { score: -1 }), law(2), law(3, { score: 1 })], total: 3 }));

      expect((await fetchAllLaws(request, 'https://api.test')).map((item) => item.id)).toEqual([3, 2, 1]);
    });

    it('throws when the total changes while the pages are read, because a page boundary may have shifted', async () => {
      const request = vi.fn()
        .mockResolvedValueOnce(reply({ data: [law(1), law(2)], total: 3 }))
        .mockResolvedValueOnce(reply({ data: [law(3)], total: 2 }));

      await expect(fetchAllLaws(request, 'https://api.test')).rejects.toThrow('total changed from 3 to 2');
    });

    it('stops instead of looping when the API ignores the offset and keeps sending the same page', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [law(1), law(2)], total: 5 }));

      await expect(fetchAllLaws(request, 'https://api.test')).rejects.toThrow(/more than once|of 5 laws/);
      expect(request.mock.calls.length).toBeLessThan(10);
    });

    it('throws when one law came back twice', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [law(1), law(1)], total: 2 }));

      await expect(fetchAllLaws(request, 'https://api.test')).rejects.toThrow('more than once');
    });
  });

  describe('fetchFirstPageOfLaws', () => {
    it('asks for the first page, in the API default order, with the category when one is given', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [law(1)], total: 1 }));

      const page = await fetchFirstPageOfLaws({ limit: 25, category_slug: 'murphys-laws', category_id: 3 }, request, 'https://api.test');

      expect(page).toEqual({ data: [law(1)], total: 1 });
      expect(request).toHaveBeenCalledWith('https://api.test/api/v1/laws?limit=25&offset=0&sort=score&order=desc&category_id=3&category_slug=murphys-laws');
    });

    it('accepts a page that is empty because the category has no laws', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [], total: 0 }));

      expect(await fetchFirstPageOfLaws({ limit: 25 }, request, 'https://api.test')).toEqual({ data: [], total: 0 });
    });

    it('throws when the API answers with an error, instead of building a page with no laws on it', async () => {
      await expect(fetchFirstPageOfLaws({ limit: 25 }, vi.fn().mockResolvedValue(reply({}, 503)), 'https://api.test')).rejects.toThrow('Law API returned 503');
    });

    it('throws when the request itself fails', async () => {
      await expect(fetchFirstPageOfLaws({ limit: 25 }, vi.fn().mockRejectedValue(new TypeError('fetch failed')), 'https://api.test')).rejects.toThrow('fetch failed');
    });

    it.each([
      ['data that is not a list', { data: 'x', total: 1 }],
      ['no total', { data: [] }],
      ['a total that is not a number', { data: [], total: '3' }],
      ['a negative total', { data: [], total: -1 }],
    ])('throws on %s', async (_name, body) => {
      await expect(fetchFirstPageOfLaws({ limit: 25 }, vi.fn().mockResolvedValue(reply(body)), 'https://api.test')).rejects.toThrow('unexpected payload');
    });

    it('throws on an empty page that comes with a positive total', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [], total: 40 }));

      await expect(fetchFirstPageOfLaws({ limit: 25 }, request, 'https://api.test')).rejects.toThrow('reports 40');
    });
  });

  describe('mergeReviewedLawDetails', () => {
    const annotation = { explanation: 'e', practical_example: 'p', source_label: 's', source_url: 'https://example.com', reviewed_at: '2026-07-21' };
    // Production numbers these laws 2381 and up; a freshly built archive numbers them 2, 4, 8 and so on
    const reviewedLaws = () => REVIEWED_LAW_TITLES.map((title, index) => law(2381 + index, { title }));

    function detailRequest(annotatedIds: number[], status = 200) {
      return vi.fn(async (url: string) => {
        const id = Number(url.split('/').pop());
        return reply(annotatedIds.includes(id) ? { ...law(id), editorial: annotation } : law(id), status);
      });
    }

    it('keeps the list unchanged when there are no laws', async () => {
      const request = vi.fn();
      expect(await mergeReviewedLawDetails([], request, 'https://api.test')).toEqual([]);
      expect(request).not.toHaveBeenCalled();
    });

    it('finds each reviewed law by title, whatever its ID, and merges its annotation', async () => {
      const laws = [law(1), ...reviewedLaws()];
      const request = detailRequest(laws.slice(1).map((item) => item.id));

      const merged = await mergeReviewedLawDetails(laws, request, 'https://api.test');

      expect(merged).toHaveLength(laws.length);
      expect(merged[0]).toEqual(law(1));
      expect(merged.slice(1).every((item) => item.editorial?.explanation === 'e')).toBe(true);
      expect(request).toHaveBeenCalledWith('https://api.test/api/v1/laws/2381');
      expect(request).not.toHaveBeenCalledWith('https://api.test/api/v1/laws/2');
    });

    it('matches titles without regard to case or surrounding space', async () => {
      const laws = reviewedLaws().map((item, index) => index === 0 ? { ...item, title: `  ${item.title!.toUpperCase()} ` } : item);

      const merged = await mergeReviewedLawDetails(laws, detailRequest(laws.map((item) => item.id)), 'https://api.test');

      expect(merged[0]!.editorial).toBeDefined();
    });

    it('picks the annotated law when another law shares the title', async () => {
      const laws = [...reviewedLaws(), law(974, { title: REVIEWED_LAW_TITLES[12] })];
      const request = detailRequest(reviewedLaws().map((item) => item.id));

      const merged = await mergeReviewedLawDetails(laws, request, 'https://api.test');

      expect(merged.find((item) => item.id === 974)!.editorial).toBeUndefined();
      expect(merged.find((item) => item.id === 2381 + 12)!.editorial).toBeDefined();
    });

    it('throws when a reviewed law is not in the list', async () => {
      const laws = reviewedLaws().slice(1);

      await expect(mergeReviewedLawDetails(laws, detailRequest([]), 'https://api.test')).rejects.toThrow(`"${REVIEWED_LAW_TITLES[0]}" is not in the API law list`);
    });

    it('throws instead of dropping reviewed content when the annotation is missing', async () => {
      const laws = reviewedLaws();

      await expect(mergeReviewedLawDetails(laws, detailRequest([]), 'https://api.test')).rejects.toThrow('missing its editorial annotation');
    });

    it('throws when two laws with the same title both carry an annotation', async () => {
      const laws = [...reviewedLaws(), law(974, { title: REVIEWED_LAW_TITLES[0] })];

      await expect(mergeReviewedLawDetails(laws, detailRequest(laws.map((item) => item.id)), 'https://api.test')).rejects.toThrow('more than one law');
    });

    it('keeps the list fields of a reviewed law that the detail answer leaves out', async () => {
      const laws = reviewedLaws().map((item, index) => index === 0 ? { ...item, score: 5, category_slug: 'murphys-laws' } : item);
      const request = vi.fn(async (url: string) => {
        const id = Number(url.split('/').pop());
        return reply({ id, title: laws.find((item) => item.id === id)!.title, editorial: annotation });
      });

      const merged = await mergeReviewedLawDetails(laws, request, 'https://api.test');

      expect(merged[0]).toMatchObject({ score: 5, category_slug: 'murphys-laws', editorial: annotation });
    });

    it('throws when the detail answer is for a different law than the one asked for', async () => {
      const request = vi.fn(async () => reply({ ...law(1), editorial: annotation }));

      await expect(mergeReviewedLawDetails(reviewedLaws(), request, 'https://api.test')).rejects.toThrow('API answered with law 1');
    });

    it('lists exactly the laws that migration 016 annotates, once each', () => {
      const migration = readFileSync(resolve(__dirname, '..', '..', 'backend', 'db', 'migrations', '016_add_reviewed_law_annotations.sql'), 'utf8');
      const slugs = [...migration.matchAll(/WHERE slug = '([^']+)'/g)].map((match) => match[1]);
      const slugify = (title: string) => title.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

      expect(new Set(REVIEWED_LAW_TITLES).size).toBe(REVIEWED_LAW_TITLES.length);
      expect(REVIEWED_LAW_TITLES.map(slugify).sort()).toEqual([...slugs].sort());
    });

    it('also fetches a law the list flags as having an editorial note, without it being in the reviewed list', async () => {
      const laws = [law(1), law(2375, { has_editorial: true }), ...reviewedLaws()];
      const request = detailRequest(laws.slice(1).map((item) => item.id));

      const merged = await mergeReviewedLawDetails(laws, request, 'https://api.test');

      expect(request).toHaveBeenCalledWith('https://api.test/api/v1/laws/2375');
      expect(request).not.toHaveBeenCalledWith('https://api.test/api/v1/laws/1');
      expect(merged.find((item) => item.id === 2375)!.editorial?.explanation).toBe('e');
      expect(merged[0]).toEqual(law(1));
    });

    it('fetches only the laws the list flags with the boolean true', async () => {
      const laws = [law(7, { has_editorial: false }), law(8, { has_editorial: 1 as never }), law(9, { has_editorial: 'true' as never }), ...reviewedLaws()];
      const request = detailRequest(reviewedLaws().map((item) => item.id));

      await mergeReviewedLawDetails(laws, request, 'https://api.test');

      for (const id of [7, 8, 9]) expect(request).not.toHaveBeenCalledWith(`https://api.test/api/v1/laws/${id}`);
    });

    it('fetches a law that is both flagged and in the reviewed list only once', async () => {
      const laws = reviewedLaws().map((item, index) => index === 0 ? { ...item, has_editorial: true } : item);
      const request = detailRequest(laws.map((item) => item.id));

      await mergeReviewedLawDetails(laws, request, 'https://api.test');

      expect(request.mock.calls.filter(([url]) => url === 'https://api.test/api/v1/laws/2381')).toHaveLength(1);
    });

    describe('a law the list flags', () => {
      const flaggedLaws = () => [law(2375, { has_editorial: true }), ...reviewedLaws()];
      const reviewedIds = () => reviewedLaws().map((item) => item.id);

      it('stops the build when its detail has no editorial note', async () => {
        await expect(mergeReviewedLawDetails(flaggedLaws(), detailRequest(reviewedIds()), 'https://api.test'))
          .rejects.toThrow('Law 2375 is flagged as having an editorial note, but its detail has none');
      });

      it('stops the build when the API answers with another law', async () => {
        const request = vi.fn(async (url: string) => {
          const id = Number(url.split('/').pop());
          return reply(id === 2375 ? { ...law(1), editorial: annotation } : { ...law(id), editorial: annotation });
        });

        await expect(mergeReviewedLawDetails(flaggedLaws(), request, 'https://api.test')).rejects.toThrow('API answered with law 1');
      });

      it('stops the build when it cannot be fetched', async () => {
        const request = vi.fn(async (url: string) => {
          const id = Number(url.split('/').pop());
          return id === 2375 ? reply(law(id), 500) : reply({ ...law(id), editorial: annotation });
        });

        await expect(mergeReviewedLawDetails(flaggedLaws(), request, 'https://api.test')).rejects.toThrow('Could not fetch reviewed law 2375: API returned 500');
      });
    });

    it('throws when a detail request fails', async () => {
      await expect(mergeReviewedLawDetails(reviewedLaws(), detailRequest([], 500), 'https://api.test')).rejects.toThrow('API returned 500');
    });
  });

  describe('fetchWithRetry', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const answer = (body: string, status = 200) => ({ ok: status < 400, status, text: async () => body });
    type RetryFetch = NonNullable<NonNullable<Parameters<typeof fetchWithRetry>[1]>['fetchImpl']>;
    const options = (fetchImpl: ReturnType<typeof vi.fn>) => ({
      fetchImpl: fetchImpl as unknown as RetryFetch,
      retryDelayMs: 2000,
      sleep: vi.fn().mockResolvedValue(undefined)
    });

    it('returns a good answer on the first attempt without waiting', async () => {
      const opts = options(vi.fn().mockResolvedValue(answer('{"a":1}')));

      const response = await fetchWithRetry('https://api.test/x', opts);

      expect(response.ok).toBe(true);
      expect(await response.json()).toEqual({ a: 1 });
      expect(opts.fetchImpl).toHaveBeenCalledTimes(1);
      expect(opts.fetchImpl).toHaveBeenCalledWith('https://api.test/x', { signal: expect.any(AbortSignal) });
      expect(opts.sleep).not.toHaveBeenCalled();
    });

    it('tries a network error once more after the pause', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const opts = options(vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(answer('{"ok":true}')));

      const response = await fetchWithRetry('https://api.test/x', opts);

      expect(await response.json()).toEqual({ ok: true });
      expect(opts.fetchImpl).toHaveBeenCalledTimes(2);
      expect(opts.sleep).toHaveBeenCalledWith(2000);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('fetch failed'));
    });

    it.each([429, 500, 503])('tries an HTTP %i answer once more', async (status) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const opts = options(vi.fn().mockResolvedValueOnce(answer('', status)).mockResolvedValueOnce(answer('[]')));

      const response = await fetchWithRetry('https://api.test/x', opts);

      expect(response.ok).toBe(true);
      expect(opts.fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('hands the last 5xx answer to the caller when the retry fails too, and logs the URL and the start of the body', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const opts = options(vi.fn().mockResolvedValue(answer('upstream connect error', 503)));

      const response = await fetchWithRetry('https://api.test/x', opts);

      expect(response).toMatchObject({ ok: false, status: 503 });
      expect(logged).toHaveBeenCalledWith('https://api.test/x answered 503 after 2 attempts: upstream connect error');
      expect(opts.fetchImpl).toHaveBeenCalledTimes(2);
      expect(opts.sleep).toHaveBeenCalledTimes(1);
    });

    it.each([400, 404])('does not retry an HTTP %i answer', async (status) => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      const opts = options(vi.fn().mockResolvedValue(answer('', status)));

      const response = await fetchWithRetry('https://api.test/x', opts);

      expect(response.status).toBe(status);
      expect(logged).toHaveBeenCalledWith(`https://api.test/x answered ${status} after 1 attempt: `);
      expect(opts.fetchImpl).toHaveBeenCalledTimes(1);
      expect(opts.sleep).not.toHaveBeenCalled();
    });

    it('stops with the URL, the cause and the attempt count when every attempt throws', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const opts = options(vi.fn().mockRejectedValue(new TypeError('connect ECONNREFUSED')));

      await expect(fetchWithRetry('https://api.test/x', opts))
        .rejects.toThrow('https://api.test/x failed after 2 attempts: connect ECONNREFUSED');
      expect(opts.fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('reports a request that outlives its deadline as a timeout', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
      const opts = { ...options(vi.fn().mockRejectedValue(timeout)), timeoutMs: 5000, retries: 0 };

      await expect(fetchWithRetry('https://api.test/x', opts))
        .rejects.toThrow(/https:\/\/api\.test\/x failed after 1 attempts?: no complete answer within 5 seconds/);
      expect(opts.sleep).not.toHaveBeenCalled();
    });

    it('applies the deadline to reading the body, and retries a body that cannot be read', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const aborted = Object.assign(new Error('aborted'), { name: 'AbortError' });
      const brokenBody = { ok: true, status: 200, text: async () => { throw aborted; } };
      const opts = options(vi.fn().mockResolvedValueOnce(brokenBody).mockResolvedValueOnce(answer('{"ok":1}')));

      expect(await (await fetchWithRetry('https://api.test/x', opts)).json()).toEqual({ ok: 1 });
      expect(opts.fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('gives each attempt a signal that expires after the configured deadline', async () => {
      const timeoutSignal = vi.spyOn(AbortSignal, 'timeout');
      const opts = { ...options(vi.fn().mockResolvedValue(answer('{}'))), timeoutMs: 1234 };

      await fetchWithRetry('https://api.test/x', opts);

      expect(timeoutSignal).toHaveBeenCalledWith(1234);
    });

    it('stops a request that never answers once its deadline passes', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const hangs = (_url: string, init: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(init.signal.reason));
      });

      await expect(fetchWithRetry('https://api.test/x', {
        fetchImpl: hangs as unknown as RetryFetch, timeoutMs: 20, retries: 0, sleep: vi.fn()
      })).rejects.toThrow('no complete answer within 0.02 seconds');
    });

    it('reports a thrown value that is not an Error', async () => {
      const opts = { ...options(vi.fn().mockRejectedValue('boom')), retries: 0 };

      await expect(fetchWithRetry('https://api.test/x', opts)).rejects.toThrow('failed after 1 attempts: boom');
    });

    it('names the URL when the answer is not JSON', async () => {
      const response = await fetchWithRetry('https://api.test/x', options(vi.fn().mockResolvedValue(answer('<html>maintenance</html>'))));

      await expect(response.json()).rejects.toThrow('https://api.test/x answered 200 with something that is not JSON: <html>maintenance</html>');
    });

    it('uses the global fetch with the default pause and deadline', async () => {
      const globalFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"ok":true}'));
      const timeoutSignal = vi.spyOn(AbortSignal, 'timeout');

      const response = await fetchWithRetry('https://api.test/x');

      expect(await response.json()).toEqual({ ok: true });
      expect(globalFetch).toHaveBeenCalledWith('https://api.test/x', { signal: expect.any(AbortSignal) });
      expect(timeoutSignal).toHaveBeenCalledWith(30_000);
    });

    it('waits the default pause between attempts', async () => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const fetchImpl = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(answer('{}'));

      const pending = fetchWithRetry('https://api.test/x', { fetchImpl: fetchImpl as unknown as RetryFetch });
      await vi.advanceTimersByTimeAsync(1999);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);

      expect((await pending).ok).toBe(true);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });
  });

  describe('the API readers use the retrying fetch by default', () => {
    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    const flaky = (body: unknown) => {
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      return vi.spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('', { status: 503 }))
        .mockResolvedValueOnce(new Response(JSON.stringify(body)));
    };

    it.each([
      ['fetchAllLaws', (): Promise<unknown> => fetchAllLaws(undefined, 'https://api.test'), { data: [law(1)], total: 1 }],
      ['fetchAllCategories', (): Promise<unknown> => fetchAllCategories(undefined, 'https://api.test'), { data: [{ slug: 'a', title: 'A', law_count: 1 }] }],
      ['fetchFirstPageOfLaws', (): Promise<unknown> => fetchFirstPageOfLaws({ limit: 5 }, undefined, 'https://api.test'), { data: [law(1)], total: 1 }]
    ])('%s retries a 503 from the real fetch', async (_name, read, body) => {
      const globalFetch = flaky(body);

      const pending = read();
      await vi.advanceTimersByTimeAsync(2000);

      await expect(pending).resolves.toBeTruthy();
      expect(globalFetch).toHaveBeenCalledTimes(2);
    });

    it('mergeReviewedLawDetails retries a 503 from the real fetch', async () => {
      const laws = REVIEWED_LAW_TITLES.map((title, index) => law(index + 1, { title }));
      vi.useFakeTimers();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      let failedOnce = false;
      const globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        if (!failedOnce) {
          failedOnce = true;
          return new Response('', { status: 503 });
        }
        const id = Number(String(url).split('/').pop());
        return new Response(JSON.stringify({ ...laws[id - 1], editorial: { note: 'reviewed' } }));
      });

      const pending = mergeReviewedLawDetails(laws, undefined, 'https://api.test');
      await vi.advanceTimersByTimeAsync(2000);

      await expect(pending).resolves.toHaveLength(laws.length);
      expect(globalFetch).toHaveBeenCalledTimes(laws.length + 1);
    });
  });

  describe('checkCategoryLawCounts', () => {
    it('accepts a category whose two counts agree', () => {
      expect(() => checkCategoryLawCounts('computers', 12, 12)).not.toThrow();
    });

    it.each([
      ['the first page reports every law', 2453, 12],
      ['the first page is empty', 0, 12],
      ['the category list counts another number', 12, 13]
    ])('stops the build when %s', (_case, firstPageTotal, categoryCount) => {
      expect(() => checkCategoryLawCounts('computers', firstPageTotal, categoryCount))
        .toThrow(`Category "computers" disagrees with itself: the category list says ${categoryCount} laws and its first page reports ${firstPageTotal}; run the build again.`);
    });
  });

  describe('fetchAllCategories base URL', () => {
    it('reads the categories from the given API', async () => {
      const request = vi.fn().mockResolvedValue(reply({ data: [{ slug: 'a', title: 'A', law_count: 1 }] }));

      await fetchAllCategories(request, 'https://api.test');

      expect(request).toHaveBeenCalledWith('https://api.test/api/v1/categories');
    });
  });
});

describe('buildStaticCategoryContent', () => {
  const content = buildStaticCategoryContent({
    slug: 'murphys-office-laws',
    title: "Murphy's Office Laws",
    descriptionText: 'Office laws.',
    lawCardsSection: '<div class="ssg-law-cards">CARDS</div>',
    lawIndex: '<section class="section">LAW-INDEX</section>'
  });

  it('places the Explore nearby links after the pre-rendered law cards, as the client view does', () => {
    const cards = content.indexOf('CARDS');
    const nearby = content.indexOf('category-internal-links-murphys-office-laws');
    expect(cards).toBeGreaterThan(-1);
    expect(nearby).toBeGreaterThan(cards);
    expect(content.indexOf('LAW-INDEX')).toBeGreaterThan(nearby);
  });

  it('links a category that has a poster to its tile on /posters, and one that has none to nothing there', () => {
    const page = (slug: string): string => buildStaticCategoryContent({ slug, title: 'T', descriptionText: 'D', lawCardsSection: '', lawIndex: '' });
    expect(page('murphys-travel-laws')).toContain('href="/posters#poster-travel-laws-print"');
    expect(page('murphys-no-such-laws')).not.toContain('/posters');
  });

  it('keeps the heading and description first and links to the category hub pages', () => {
    expect(content.indexOf('<h1')).toBeLessThan(content.indexOf('CARDS'));
    expect(content).toContain('<span class="accent-text">Explore</span> nearby');
    expect(content).toContain('href="/murphys-laws-about-work"');
  });
});

describe('buildStaticCategoriesContent', () => {
  const categories = [
    { slug: 'murphys-computer-laws', title: "Murphy's Computer Laws[^1]", description: 'Digital doom.', law_count: 182 },
    { slug: 'murphys-love-laws', title: "Murphy's Love Laws", law_count: 1 }
  ];
  const content = buildStaticCategoriesContent(categories);

  it('renders the same heading, intro and cluster markup as the app', () => {
    expect(content).toContain('<h1 class="page-title">');
    expect(content).toContain('class="text-muted-fg mb-6 max-w-2xl"');
    expect(content).toContain('<div class="category-clusters">');
    expect(content).toContain('data-category-cluster="Technology"');
    expect(content).toContain('data-category-cluster="Relationships"');
  });

  it('shows each category with its real description, count and arrow, and no footnote marker', () => {
    expect(content).toContain('<h3 class="category-card-title">Murphy&#39;s Computer Laws</h3>');
    expect(content).toContain('<p class="category-card-description">Digital doom.</p>');
    expect(content).toContain('<span class="category-card-count">182 laws</span>');
    expect(content).toContain('<span class="category-card-count">1 law</span>');
    expect(content).toContain('<span class="category-card-arrow" aria-hidden="true"></span>');
    expect(content).toContain('<p class="category-card-description">Explore laws in this category.</p>');
  });
});

describe('buildStaticCategoriesContent against the app template', () => {
  it('uses the heading and intro text of the app, so the pre-render and the app read the same', () => {
    const template = readFileSync(resolve(__dirname, '../src/views/templates/categories.html'), 'utf8');
    const text = (html: string, tag: string) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return (doc.querySelector(tag)?.textContent ?? '').replace(/\s+/g, ' ').trim();
    };
    const content = buildStaticCategoriesContent([{ slug: 'murphys-love-laws', title: 'Love', law_count: 2 }]);

    expect(text(content, 'h1')).toBe(text(template, 'h1'));
    expect(text(content, 'p')).toBe(text(template, 'p'));
    expect(text(content, 'h1')).toContain('Laws by Category');
  });

  it('links each card to its category and strips a footnote from a description', () => {
    const content = buildStaticCategoriesContent([{ slug: 'murphys-love-laws', title: 'Love', description: 'Hearts.[^2]', law_count: 2 }]);

    expect(content).toContain('href="/category/murphys-love-laws"');
    expect(content).not.toMatch(/<a [^>]*category-card[^>]*aria-label=/);
    expect(content).toContain('aria-labelledby="category-cluster-relationships"');
    expect(content).toContain('<p class="category-card-description">Hearts.</p>');
  });
});

describe('fetchAllCategories descriptions', () => {
  const respond = (data: unknown[]) => vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ data }) });

  it('keeps a category description, trimmed, and leaves it out when missing, blank or not text', async () => {
    const categories = await fetchAllCategories(respond([
      { slug: 'a', title: 'A', description: '  About A.  ', law_count: 1 },
      { slug: 'b', title: 'B', law_count: 2 },
      { slug: 'c', title: 'C', description: 7, law_count: 3 },
      { slug: 'd', title: 'D', description: '   ', law_count: 4 }
    ]));

    expect(categories).toEqual([
      { slug: 'a', title: 'A', description: 'About A.', law_count: 1 },
      { slug: 'b', title: 'B', law_count: 2 },
      { slug: 'c', title: 'C', law_count: 3 },
      { slug: 'd', title: 'D', law_count: 4 }
    ]);
  });
});
