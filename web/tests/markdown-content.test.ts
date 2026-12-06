import { describe, it, expect, vi } from 'vitest';
import { getPageContent, getPageMetadata, getRawMarkdownContent, markdownToHtml, type ContentPage } from '../src/utils/markdown-content.ts';
import { isExternalLink } from '../src/utils/markdown-links.ts';
import { marked } from 'marked';
import { ContentPageView } from '../src/views/content-page.ts';
import * as exportContext from '../src/utils/export-context.ts';
import * as api from '../src/utils/api.ts';
import { EXAMPLE_TOPIC_PAGES } from '../src/utils/seo.ts';
import metadata from '../../shared/content/metadata.json';

describe('markdown-content.js', () => {
  describe('markdownToHtml', () => {
    it('converts markdown to HTML with card wrapper', () => {
      const markdown = '# Hello World\nThis is a test.';
      const html = markdownToHtml(markdown);
      
      expect(html).toContain('<article class="card card--content content-card">');
      expect(html).toContain('<h1>Hello World</h1>');
      expect(html).toContain('<p>This is a test.</p>');
      expect(html).toContain('</article>');
    });

    it('adds last updated date when provided', () => {
      const markdown = '# Hello World\nThis is a test.';
      const html = markdownToHtml(markdown, { lastUpdated: '2023-01-01' });
      
      expect(html).toContain('<header class="card-header content-header">');
      expect(html).toContain('Last updated: 2023-01-01');
      expect(html).toContain('<h1>Hello World</h1>');
    });

    it('handles content without h1 when adding last updated', () => {
      const markdown = 'Just a paragraph.';
      const html = markdownToHtml(markdown, { lastUpdated: '2023-01-01' });
      
      // Should append content if no h1 found
      expect(html).toContain('<p>Just a paragraph.</p>');
      // Implementation detail: it might NOT add the header if h1 is missing, or it might append.
      // Based on code: if (headerMatch) ... else output += html;
      // So if no h1, it just outputs html WITHOUT the header.
      expect(html).not.toContain('Last updated:');
    });
  });

  describe('getPageContent', () => {
    it('returns HTML content for about page', () => {
      const html = getPageContent('about');

      expect(html).toContain('<article class="card card--content content-card">');
      expect(html).toContain('<header class="card-header content-header">');
      expect(html).toContain('About');
      expect(html).toContain('Murphy');
      expect(html).toContain('</article>');
    });

    it('returns HTML content for privacy page', () => {
      const html = getPageContent('privacy');
      expect(html).toContain('Privacy');
      expect(html).toContain('Policy');
    });

    it('returns HTML content for terms page', () => {
      const html = getPageContent('terms');
      expect(html).toContain('Terms of Service');
    });

    it('returns HTML content for contact page', () => {
      const html = getPageContent('contact');
      expect(html).toContain('Contact');
    });

    it('returns HTML content for examples page (L199)', () => {
      const html = getPageContent('examples');
      expect(html).toBeDefined();
      expect(html).toContain('<article class="card card--content content-card">');
    });

    it('returns HTML content for why-murphys-law-feels-true page', () => {
      const html = getPageContent('why-murphys-law-feels-true');
      expect(html).toBeDefined();
      expect(html).toContain('<article class="card card--content content-card">');
      expect(html).toContain('Universe');
    });

    it('returns HTML content for murphys-law-project-management page', () => {
      const html = getPageContent('murphys-law-project-management');
      expect(html).toBeDefined();
      expect(html).toContain('<article class="card card--content content-card">');
      expect(html).toContain('Survival Guide');
    });

    it('returns HTML content for SEO hub pages', () => {
      expect(getPageContent('best-murphys-laws')).toContain('Best');
      expect(getPageContent('funniest-murphys-laws')).toContain('Funniest');
      expect(getPageContent('murphys-laws-about-work')).toContain('About Work');
      expect(getPageContent('murphys-laws-about-technology')).toContain('About Technology');
      expect(getPageContent('murphys-law-vs-sods-law')).toContain('Sod');
    });

    it("returns the Crane's Law article, linked to its law page and its sources", () => {
      const html = getPageContent('cranes-law');
      expect(html).toContain('<h1');
      expect(html).toContain('Free Lunch');
      expect(html).toContain('href="/law/2406"');
      expect(html).toContain('Arthur Bloch');
    });

    it('uses fallback metadata when an optional content entry is absent', () => {
      const localThis: { originalDevelopers: typeof metadata.developers } = {
        originalDevelopers: metadata.developers,
      };
      delete (metadata as { developers?: typeof metadata.developers }).developers;

      try {
        expect(getPageContent('developers')).toContain('Developers');
      } finally {
        metadata.developers = localThis.originalDevelopers;
      }
    });

    it('uses fallback metadata for every optional content entry when metadata is absent', () => {
      const optionalPages = [
        'examples',
        'developers',
        'best-murphys-laws',
        'funniest-murphys-laws',
        'murphys-laws-about-work',
        'murphys-laws-about-technology',
        'murphys-law-vs-sods-law',
        'cranes-law',
        'examples/work',
        'examples/travel',
        'examples/tech',
        'examples/everyday-life'
      ] as const;
      const store = metadata as unknown as Record<string, unknown>;
      const saved = optionalPages.map((page) => [page, store[page]] as const);
      optionalPages.forEach((page) => delete store[page]);

      try {
        for (const page of optionalPages) {
          expect(getPageContent(page)).toContain('<h1');
        }
      } finally {
        saved.forEach(([page, value]) => { store[page] = value; });
      }
    });

    it('uses concise technology hub intro copy to avoid visual clipping', () => {
      expect(getPageContent('murphys-laws-about-technology')).not.toContain('the one setting nobody remembers changing');
    });

    it('returns HTML content for examples subpages', () => {
      expect(getPageContent('examples/work')).toContain('Work');
      expect(getPageContent('examples/travel')).toContain('Travel');
      expect(getPageContent('examples/tech')).toContain('Technology');
      expect(getPageContent('examples/everyday-life')).toContain('Everyday');
    });

    it('includes last updated date for privacy page', () => {
      const html = getPageContent('privacy');
      expect(html).toContain('Last updated:');
      // Verify "Last updated:" appears only once
      const lastUpdatedMatches = html.match(/Last updated:/g);
      expect(lastUpdatedMatches).toBeTruthy();
      expect(lastUpdatedMatches!.length).toBe(1);
    });

    it('includes last updated date for terms page', () => {
      const html = getPageContent('terms');
      expect(html).toContain('Last updated:');
    });

    it('does not include last updated date for about page', () => {
      const html = getPageContent('about');
      expect(html).not.toContain('Last updated:');
    });

    it('does not include last updated date for contact page', () => {
      const html = getPageContent('contact');
      expect(html).not.toContain('Last updated:');
    });

    it('applies styling enhancements to h1 tags', () => {
      const html = getPageContent('about');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><span class="accent-text">');
    });

    it('applies styling enhancements to h2 tags', () => {
      const html = getPageContent('about');
      expect(html).toContain('<h2><span class="accent-text">');
    });

    it('applies styling enhancements to h3 tags', () => {
      const html = getPageContent('about');
      expect(html).toContain('<h3><span class="accent-text">');
    });

    it('wraps h2 sections properly', () => {
      const html = getPageContent('about');
      expect(html).toContain('<section class="content-section">');
    });

    it('enhanceMarkdownHtml closes sections and handles nextSectionIndex branches (L143-L165)', () => {
      const html = getPageContent('about');
      expect(html).toContain('<section class="content-section">');
      expect(html).toContain('</section>');
      const sectionCount = (html.match(/<section class="content-section">/g) || []).length;
      expect(sectionCount).toBeGreaterThanOrEqual(1);
    });

    it('includes lead paragraph in header for privacy page', () => {
      const html = getPageContent('privacy');
      expect(html).toContain('<p class="lead">');
    });

    it('throws error for unknown page', () => {
      expect(() => {
        getPageContent('unknown-page' as ContentPage);
      }).toThrow();
    });
  });

  describe('article links', () => {
    it.each(['origin-story', 'murphys-law-vs-sods-law'] as const)(
      'links %s to the examples hub from a sentence in its body copy',
      (page) => {
        const html = getPageContent(page);

        const doc = new DOMParser().parseFromString(html, 'text/html');
        const inBody = [...doc.querySelectorAll('p a[href="/examples"]')];

        expect(inBody.map(a => a.textContent)).toContain("real-life Murphy's Law examples");
        expect(inBody.some(a => a.closest('li') === null)).toBe(true);
      }
    );

    it('links the examples hub to each of its four topic pages', () => {
      const html = getPageContent('examples');

      for (const { slug } of EXAMPLE_TOPIC_PAGES) {
        expect(html).toContain(`<a href="/${slug}">`);
      }
    });

    it('opens external citations in a new tab with a screen-reader notice', () => {
      const html = getPageContent('origin-story');

      expect(html).toContain(
        '<a href="https://en.wikipedia.org/wiki/Edward_A._Murphy_Jr." target="_blank" rel="noopener noreferrer">Edward A. Murphy Jr.<span class="visually-hidden"> (opens in a new tab)</span></a>'
      );
    });

    it('keeps site links in the same tab', () => {
      const html = getPageContent('origin-story');

      expect(html).toContain('<a href="/category/murphys-laws">Read the original Murphy&#39;s Laws</a>');
      expect(html).not.toMatch(/<a href="\/[^"]*"[^>]*target=/);
    });

    it('puts Origin Story archive links ahead of its outside citations', () => {
      const html = getPageContent('origin-story');
      const firstArchiveLink = html.indexOf('href="/category/murphys-laws"');

      expect(firstArchiveLink).toBeGreaterThan(-1);
      expect(firstArchiveLink).toBeLessThan(html.indexOf('href="https://'));
      expect(html.indexOf('Start</span> Exploring')).toBeLessThan(html.indexOf('Edward</span> A. Murphy Jr.'));
    });

    it('opens the Sod\'s Law explainer with a two-sentence definition ahead of every heading', () => {
      const html = getPageContent('murphys-law-vs-sods-law');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const h1 = doc.querySelector('h1');
      const first = doc.body.querySelector('p');

      expect(first!.textContent).toBe(
        "Sod's Law is the British saying that if something can go wrong, it probably will, usually at the worst possible moment. " +
        "Murphy's Law is the related saying that anything that can go wrong will go wrong."
      );
      expect(h1!.compareDocumentPosition(first!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(first!.compareDocumentPosition(doc.querySelector('h2')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(first!.querySelector('a')).toBeNull();
      expect(first!.classList.contains('lead')).toBe(true);
    });

    it('closes the Sod\'s Law explainer with the origin story and the calculator, not a link list', () => {
      const html = getPageContent('murphys-law-vs-sods-law');

      expect(html).toContain('href="/origin-story"');
      expect(html).toContain('href="/calculator/sods-law"');
      expect(html.indexOf('href="/origin-story"')).toBeLessThan(html.indexOf('href="/calculator/sods-law"'));
      expect(html).not.toContain('href="/category/');
      expect(html).not.toContain('<ul');
    });

    it('treats only absolute http(s) links to other hosts as external', () => {
      expect(isExternalLink('https://en.wikipedia.org/wiki/John_Stapp')).toBe(true);
      expect(isExternalLink('http://example.com/page')).toBe(true);
      expect(isExternalLink('/category/murphys-laws')).toBe(false);
      expect(isExternalLink('#top')).toBe(false);
      expect(isExternalLink('mailto:contact@murphys-laws.com')).toBe(false);
      expect(isExternalLink('https://murphys-laws.com/browse')).toBe(false);
      expect(isExternalLink('https://www.murphys-laws.com/browse')).toBe(false);
    });

    it('escapes external link URLs and titles', () => {
      const html = marked.parse('[A & B](https://example.com/?a=1&b=2 "Say \\"hi\\" <now>")', { async: false });

      expect(html).toContain(
        '<a href="https://example.com/?a=1&amp;b=2" title="Say &quot;hi&quot; &lt;now&gt;" target="_blank" rel="noopener noreferrer">A &amp; B'
      );
    });
  });


  describe('ContentPageView', () => {
    it('renders a content page view with export cleanup', () => {
      const clearExportSpy = vi.spyOn(exportContext, 'clearExportContent');
      const el = ContentPageView({
        page: 'best-murphys-laws',
        title: "Best Murphy's Laws",
        description: 'Best laws page',
        onNavigate: () => {}
      });

      expect(el.className).toContain('content-page');
      expect(document.title).toContain("Best Murphy's Laws");
      expect(el.textContent).toContain('Best');
      const cleanable = el as HTMLDivElement & { cleanup?: () => void };
      expect(cleanable.cleanup).toBeTypeOf('function');
      cleanable.cleanup!();
      expect(clearExportSpy).toHaveBeenCalled();
    });

    it('handles content page navigation clicks', () => {
      const onNavigate = vi.fn();
      const el = ContentPageView({
        page: 'best-murphys-laws',
        title: "Best Murphy's Laws",
        description: 'Best laws page',
        onNavigate
      });
      const link = document.createElement('a');
      link.setAttribute('data-nav', 'browse');
      el.appendChild(link);

      link.click();

      expect(onNavigate).toHaveBeenCalledWith('browse');
    });

    it('adds the archive block to mapped article pages and opens featured laws by id', async () => {
      const fetchLaws = vi.spyOn(api, 'fetchLaws').mockResolvedValue({
        data: [{ id: 5, text: 'If something can go wrong for an unlucky person, it will.', upvotes: 2, downvotes: 0 }],
        total: 1,
        limit: 3,
        offset: 0
      });
      const onNavigate = vi.fn();
      const el = ContentPageView({
        page: 'murphys-law-vs-sods-law',
        title: "Murphy's Law vs Sod's Law",
        description: 'Comparison page',
        onNavigate
      });

      try {
        expect(el.querySelector('h1.page-title')!.nextElementSibling!.classList.contains('article-next-steps')).toBe(true);
        expect(el.querySelector('.article-next-steps a.btn.primary')?.getAttribute('href')).toBe('/browse');
        expect(fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ category_slug: 'murphys-laws' }));
        await vi.waitFor(() => {
          expect(el.querySelector('.article-featured-laws a.law-card-link')).not.toBeNull();
        });

        el.querySelector<HTMLAnchorElement>('.article-featured-laws a.law-card-link')!.click();
        el.querySelector('.article-featured-laws .law-card-mini')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

        expect(onNavigate).toHaveBeenNthCalledWith(1, 'law', '5');
        expect(onNavigate).toHaveBeenNthCalledWith(2, 'law', '5');
      } finally {
        fetchLaws.mockRestore();
      }
    });

    it('leaves unmapped content pages without the archive block', () => {
      const el = ContentPageView({
        page: 'best-murphys-laws',
        title: "Best Murphy's Laws",
        description: 'Best laws page'
      });

      expect(el.querySelector('.article-next-steps')).toBeNull();
      expect(el.querySelector('.article-featured-laws')).toBeNull();
    });

    it('lets data-nav links fall through without a navigation callback', () => {
      const el = ContentPageView({
        page: 'best-murphys-laws',
        title: "Best Murphy's Laws",
        description: 'Best laws page'
      });
      const link = document.createElement('a');
      link.setAttribute('data-nav', 'browse');
      el.appendChild(link);
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });

      link.dispatchEvent(event);

      expect(event.defaultPrevented).toBe(false);
    });

    it('ignores content page clicks without actionable navigation', () => {
      const onNavigate = vi.fn();
      const el = ContentPageView({
        page: 'best-murphys-laws',
        title: "Best Murphy's Laws",
        description: 'Best laws page',
        onNavigate
      });
      const emptyNav = document.createElement('a');
      emptyNav.setAttribute('data-nav', '');
      el.appendChild(emptyNav);

      emptyNav.click();
      el.click();

      expect(onNavigate).not.toHaveBeenCalled();
    });


    it('ignores non-HTMLElement click targets', () => {
      const onNavigate = vi.fn();
      const el = ContentPageView({
        page: 'best-murphys-laws',
        title: "Best Murphy's Laws",
        description: 'Best laws page',
        onNavigate
      });
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      el.appendChild(svg);

      svg.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      expect(onNavigate).not.toHaveBeenCalled();
    });
  });

  describe('getPageMetadata', () => {
    it('returns metadata for about page', () => {
      const metadata = getPageMetadata('about');
      expect(metadata).toBeDefined();
      expect(metadata!.version).toBeDefined();
    });

    it('returns undefined for unknown page', () => {
      const metadata = getPageMetadata('unknown-page' as ContentPage);
      expect(metadata).toBeUndefined();
    });
  });

  describe('edge cases and branch coverage', () => {
    it('does not style headings with nested HTML tags', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1><em>Italic</em> Heading</h1>');
      const html = getPageContent('about');
      expect(html).not.toContain('<span class="accent-text">');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><em>Italic</em> Heading</h1>');
      vi.restoreAllMocks();
    });

    it('handles empty heading text gracefully', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1> </h1>');
      const html = getPageContent('about');
      // Should NOT wrap empty string or space if trimmed is empty
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"> </h1>');
      expect(html).not.toContain('<span class="accent-text">');
      vi.restoreAllMocks();
    });

    it('handles headings without word characters', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1>!!!</h1>');
      const html = getPageContent('about');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><span class="accent-text">!!!</span></h1>');
      vi.restoreAllMocks();
    });

    it('handles headings with single word', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1>Single</h1>');
      const html = getPageContent('about');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><span class="accent-text">Single</span></h1>');
      vi.restoreAllMocks();
    });

    it('handles sections without closing tags correctly', () => {
      // Logic in enhanceMarkdownHtml adds closing tags
      vi.spyOn(marked, 'parse').mockReturnValueOnce(
        '<h1>Title</h1><p>Intro</p><h2>Section 1</h2><p>C1</p><h2>Section 2</h2><p>C2</p>'
      );
      const html = getPageContent('about');
      expect(html).toContain('</section>');
      
      // Should wrap both sections
      expect(html).toContain('<section class="content-section">\n      <h2><span class="accent-text">Section</span> 1</h2>');
      expect(html).toContain('<section class="content-section">\n      <h2><span class="accent-text">Section</span> 2</h2>');
      
      // Should have 2 sections
      const sections = (html.match(/<section class="content-section">/g) || []).length;
      expect(sections).toBe(2);
      vi.restoreAllMocks();
    });

    it('handles case where h1Match is null', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h2>No H1</h2><p>Content</p>');
      const html = getPageContent('about');
      expect(html).toContain('<article class="card card--content content-card">');
      vi.restoreAllMocks();
    });

    it('handles headings starting with HTML entities', () => {
      const html = getPageContent('origin-story');
      expect(html).toContain('&quot;<span class="accent-text">If</span>');
    });

    it('handles headings starting with hexadecimal HTML entities', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1>&#x22;Hello&#x22;</h1>');
      const html = getPageContent('about');
      expect(html).toContain('&#x22;<span class="accent-text">Hello</span>');
      vi.restoreAllMocks();
    });
    
    it('handles content without paragraph after h1', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1>Title</h1><h2>Section</h2>');
      const html = getPageContent('about');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><span class="accent-text">Title</span></h1>');
      // No header section for about page without lead paragraph
      expect(html).not.toContain('<header class="card-header content-header">');
      expect(html).not.toContain('<p class="lead">');
      vi.restoreAllMocks();
    });

    it('handles privacy page without first paragraph after h1', () => {
      // This tests privacy page with lastUpdated but no first <p> after h1
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1>Privacy Policy</h1><h2>Section</h2>');
      const html = getPageContent('privacy');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><span class="accent-text">Privacy</span> Policy</h1>');
      // Privacy page still shows Last updated in header even without lead paragraph
      expect(html).toContain('<header class="card-header content-header">');
      expect(html).toContain('Last updated:');
      expect(html).not.toContain('<p class="lead">');
      vi.restoreAllMocks();
    });

    it('handles terms page without first paragraph after h1', () => {
      // This also tests the alternate branch for terms page
      vi.spyOn(marked, 'parse').mockReturnValueOnce('<h1>Terms</h1><ul><li>Item</li></ul>');
      const html = getPageContent('terms');
      // H1 is now outside card with page-title class
      expect(html).toContain('<h1 class="page-title mb-4"><span class="accent-text">Terms</span></h1>');
      // Terms page still shows Last updated in header even without lead paragraph
      expect(html).toContain('<header class="card-header content-header">');
      expect(html).toContain('Last updated:');
      expect(html).not.toContain('<p class="lead">');
      vi.restoreAllMocks();
    });

    it('throws error for unknown page due to undefined content', () => {
      // The code throws because contentMap[page] is undefined
      // and destructuring undefined throws an error
      expect(() => {
        getPageContent('invalid-page-name' as ContentPage);
      }).toThrow();
    });

    it('enhanceMarkdownHtml closes section before next section when nextSectionIndex !== -1', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce(
        '<h1>T</h1><h2>A</h2><p>X</p><section class="content-section"><h2>B</h2><p>Y</p>'
      );
      const html = getPageContent('about');
      expect(html).toContain('</section>');
      vi.restoreAllMocks();
    });

    it('enhanceMarkdownHtml h2 match groups and nextSectionIndex branch (L143 L144 L145 L159)', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce(
        '<h1>Title</h1><h2>First</h2><p>P1</p><h2>Second</h2><p>P2</p>'
      );
      const html = getPageContent('about');
      expect(html).toContain('<section class="content-section">');
      expect(html).toContain('</section>');
      expect(html).toContain('Second');
      vi.restoreAllMocks();
    });

    it('enhanceMarkdownHtml closes last section when no nested section (L165)', () => {
      vi.spyOn(marked, 'parse').mockReturnValueOnce(
        '<h1>T</h1><h2>Only Section</h2><p>Content</p>'
      );
      const html = getPageContent('about');
      expect(html).toContain('</section>');
      expect(html).toContain('Content');
      vi.restoreAllMocks();
    });

    it('L147 B1: enhanceMarkdownHtml h2 regex open group used in replacement', () => {
      const spy = vi.spyOn(marked, 'parse').mockReturnValue('<h1>T</h1><p>Lead</p><h2>X</h2><p>P</p>');
      try {
        const html = getPageContent('about');
        expect(html).toContain('<section class="content-section">');
        expect(html).toContain('<h2>');
      } finally {
        spy.mockRestore();
      }
    });

    it('L148 B1: enhanceMarkdownHtml h2 regex content group used in replacement', () => {
      const spy = vi.spyOn(marked, 'parse').mockReturnValue('<h1>T</h1><p>Lead</p><h2>Content</h2><p>P</p>');
      try {
        const html = getPageContent('about');
        expect(html).toContain('Content');
      } finally {
        spy.mockRestore();
      }
    });

    it('L149 B1: enhanceMarkdownHtml h2 regex close group used in replacement', () => {
      const spy = vi.spyOn(marked, 'parse').mockReturnValue('<h1>T</h1><p>Lead</p><h2>Y</h2><p>P</p>');
      try {
        const html = getPageContent('about');
        expect(html).toContain('</h2>');
      } finally {
        spy.mockRestore();
      }
    });

    it('L163 B1: enhanceMarkdownHtml closes before next section when nextSectionIndex !== -1', () => {
      const spy = vi.spyOn(marked, 'parse').mockReturnValue(
        '<h1>T</h1><p>Lead</p><h2>A</h2><p>X</p><h2>B</h2><p>Y</p>'
      );
      try {
        const html = getPageContent('about');
        expect(html).toContain('</section>');
        expect(html).toContain('B');
      } finally {
        spy.mockRestore();
      }
    });

    it('L169 B0: enhanceMarkdownHtml closes last section at end', () => {
      const spy = vi.spyOn(marked, 'parse').mockReturnValue('<h1>T</h1><p>Lead</p><h2>Only</h2><p>P</p>');
      try {
        const html = getPageContent('about');
        expect(html).toContain('</section>');
        expect(html).toContain('Only');
      } finally {
        spy.mockRestore();
      }
    });

    it('L205 B0: getPageContent throws for unknown page when markdown missing', () => {
      expect(() => {
        getPageContent('unknown-page' as ContentPage);
      }).toThrow();
    });
  });

  describe('getRawMarkdownContent', () => {
    it('returns raw markdown for known page', () => {
      const raw = getRawMarkdownContent('about');
      expect(typeof raw).toBe('string');
      expect(raw.length).toBeGreaterThan(0);
      expect(raw).toContain('Murphy');
    });

    it('returns raw markdown for article pages why-murphys-law-feels-true and murphys-law-project-management', () => {
      const raw1 = getRawMarkdownContent('why-murphys-law-feels-true');
      expect(raw1.length).toBeGreaterThan(0);
      expect(raw1).toMatch(/^# /);

      const raw2 = getRawMarkdownContent('murphys-law-project-management');
      expect(raw2.length).toBeGreaterThan(0);
      expect(raw2).toMatch(/^# /);
    });

    it('returns empty string for unknown page', () => {
      const raw = getRawMarkdownContent('unknown-page' as ContentPage);
      expect(raw).toBe('');
    });
  });
});
