import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Examples } from '../src/views/examples.js';
import * as markdownContent from '../src/utils/markdown-content.js';
import * as structuredData from '../src/modules/structured-data.js';
import * as ads from '../src/utils/ads.js';
import * as exportContext from '../src/utils/export-context.js';
import * as dom from '../src/utils/dom.js';
import * as api from '../src/utils/api.js';
import { buildExamplesPageJsonLd, EXAMPLES_PAGE_JSONLD_ID } from '../src/utils/seo.js';

vi.mock('../src/utils/markdown-content.js', () => ({
  getPageContent: vi.fn().mockReturnValue('<article><h1>Examples</h1><p>Content</p></article>'),
  getRawMarkdownContent: vi.fn().mockReturnValue('# Examples\n\nContent')
}));

vi.mock('../src/modules/structured-data.js', () => ({
  setJsonLd: vi.fn()
}));

vi.mock('../src/utils/ads.js', () => ({
  triggerAdSense: vi.fn()
}));

vi.mock('../src/utils/export-context.js', () => ({
  setExportContent: vi.fn(),
  clearExportContent: vi.fn(),
  ContentType: { CONTENT: 'CONTENT' }
}));

vi.mock('../src/utils/dom.js', () => ({
  updateMetaDescription: vi.fn()
}));

describe('Examples view', () => {
  const localThis: { el: HTMLDivElement | null; originalTitle: string } = {
    el: null,
    originalTitle: ''
  };

  beforeEach(() => {
    localThis.originalTitle = document.title;
    vi.clearAllMocks();
  });

  afterEach(() => {
    if (localThis.el?.parentNode) {
      localThis.el.parentNode.removeChild(localThis.el);
    }
    if (localThis.el && 'cleanup' in localThis.el && typeof (localThis.el as unknown as { cleanup: () => void }).cleanup === 'function') {
      (localThis.el as unknown as { cleanup: () => void }).cleanup();
    }
    localThis.el = null;
    document.title = localThis.originalTitle;
    vi.restoreAllMocks();
  });

  it('renders the examples page', () => {
    localThis.el = Examples();

    expect(localThis.el).toBeTruthy();
    expect(localThis.el!.className).toContain('container');
    expect(localThis.el!.className).toContain('content-page');
  });

  it('sets the page title', () => {
    localThis.el = Examples();

    expect(document.title).toContain("Murphy's Law Examples");
    expect(document.title).toContain('Real-Life Situations');
  });

  it('updates meta description', () => {
    localThis.el = Examples();

    expect(dom.updateMetaDescription).toHaveBeenCalledWith(
      "Real-life Murphy's Law examples from tech, work and travel: proof that anything that can go wrong, will go wrong."
    );
  });

  it('loads content from getPageContent', () => {
    localThis.el = Examples();

    expect(markdownContent.getPageContent).toHaveBeenCalledWith('examples');
    expect(localThis.el!.innerHTML).toContain('Examples');
  });

  it('triggers AdSense', () => {
    localThis.el = Examples();

    expect(ads.triggerAdSense).toHaveBeenCalledWith(localThis.el!);
  });

  it('sets export content', () => {
    localThis.el = Examples();

    expect(exportContext.setExportContent).toHaveBeenCalledWith({
      type: 'CONTENT',
      title: "Murphy's Law Examples",
      data: expect.any(String)
    });
    expect(markdownContent.getRawMarkdownContent).toHaveBeenCalledWith('examples');
  });

  it('sets structured data', () => {
    localThis.el = Examples();

    expect(structuredData.setJsonLd).toHaveBeenCalledTimes(1);
    expect(structuredData.setJsonLd).toHaveBeenCalledWith(EXAMPLES_PAGE_JSONLD_ID, buildExamplesPageJsonLd());
    const [, data] = vi.mocked(structuredData.setJsonLd).mock.calls[0]!;
    expect(data['@type']).toBe('CollectionPage');
    expect(data).not.toHaveProperty('author');
    expect(data).not.toHaveProperty('dateModified');
  });

  it('handles navigation clicks', () => {
    const onNavigateMock = vi.fn();
    localThis.el = Examples({ onNavigate: onNavigateMock });
    document.body.appendChild(localThis.el!);

    // Create a navigation element
    const navLink = document.createElement('a');
    navLink.setAttribute('data-nav', 'home');
    navLink.textContent = 'Home';
    localThis.el!.appendChild(navLink);

    // Click the navigation link
    navLink.click();

    expect(onNavigateMock).toHaveBeenCalledWith('home');
  });

  it('adds the archive block and opens featured laws by their data-param id', async () => {
    vi.mocked(markdownContent.getPageContent).mockReturnValueOnce(
      '<h1 class="page-title mb-4">Examples</h1><article class="card card--content content-card"><p>Content</p></article>'
    );
    vi.spyOn(api, 'fetchLaws').mockResolvedValue({
      data: [{ id: 12, text: 'The printer jams before the meeting.', upvotes: 2, downvotes: 0 }],
      total: 1,
      limit: 3,
      offset: 0
    });
    const onNavigateMock = vi.fn();
    localThis.el = Examples({ onNavigate: onNavigateMock });
    document.body.appendChild(localThis.el!);

    const buttons = localThis.el!.querySelectorAll('.article-next-steps a.article-cta');
    expect(Array.from(buttons, (button) => button.getAttribute('href'))).toEqual([
      '/category/murphys-technology-laws',
      '/category/murphys-office-laws',
      '/category/murphys-travel-laws',
      '/categories',
      '/submit'
    ]);
    await vi.waitFor(() => {
      expect(localThis.el!.querySelector('.article-featured-laws a.law-card-link')).not.toBeNull();
    });

    localThis.el!.querySelector<HTMLAnchorElement>('.article-featured-laws a.law-card-link')!.click();

    expect(api.fetchLaws).toHaveBeenCalledWith(expect.objectContaining({ category_slug: 'murphys-laws' }));
    expect(onNavigateMock).toHaveBeenCalledWith('law', '12');
  });

  it('renders the Submit your own button as an outline CTA in the top row', () => {
    vi.mocked(markdownContent.getPageContent).mockReturnValueOnce(
      '<h1 class="page-title mb-4">Examples</h1><article class="card card--content content-card"><p>Content</p></article>'
    );
    vi.spyOn(api, 'fetchLaws').mockResolvedValue({ data: [], total: 0, limit: 3, offset: 0 });
    localThis.el = Examples();

    const submit = localThis.el.querySelector<HTMLAnchorElement>('.article-next-steps a.article-cta--submit');

    expect(submit).not.toBeNull();
    expect(submit!.textContent).toBe('Submit your own');
    expect(submit!.getAttribute('href')).toBe('/submit');
    expect(submit!.getAttribute('data-nav')).toBe('submit');
    expect(submit!.classList.contains('outline')).toBe(true);
  });

  it('keeps the Submit your own button when the featured laws fail to load', async () => {
    vi.mocked(markdownContent.getPageContent).mockReturnValueOnce(
      '<h1 class="page-title mb-4">Examples</h1><article class="card card--content content-card"><p>Content</p></article>'
    );
    const fetchLaws = vi.spyOn(api, 'fetchLaws').mockRejectedValue(new Error('network down'));
    localThis.el = Examples();
    document.body.appendChild(localThis.el);

    await vi.waitFor(() => {
      expect(fetchLaws).toHaveBeenCalled();
      expect(localThis.el!.querySelector<HTMLElement>('.article-featured-laws')!.hidden).toBe(true);
    });

    expect(localThis.el.querySelector('.article-next-steps a[data-nav="submit"]')).not.toBeNull();
  });

  it('does not navigate when onNavigate is not provided', () => {
    localThis.el = Examples(); // No onNavigate
    document.body.appendChild(localThis.el!);

    const navLink = document.createElement('a');
    navLink.setAttribute('data-nav', 'home');
    localThis.el!.appendChild(navLink);

    // Should not throw
    expect(() => navLink.click()).not.toThrow();
  });

  it('does not navigate when clicking non-nav elements', () => {
    const onNavigateMock = vi.fn();
    localThis.el = Examples({ onNavigate: onNavigateMock });
    document.body.appendChild(localThis.el!);

    // Click directly on the container (not a nav element)
    localThis.el!.click();

    expect(onNavigateMock).not.toHaveBeenCalled();
  });

  it('handles click events on non-HTMLElement targets gracefully', () => {
    const onNavigateMock = vi.fn();
    localThis.el = Examples({ onNavigate: onNavigateMock });

    // Create event with non-HTMLElement target
    const textNode = document.createTextNode('text');
    const event = new MouseEvent('click', { bubbles: true });
    Object.defineProperty(event, 'target', { value: textNode });
    localThis.el!.dispatchEvent(event);

    expect(onNavigateMock).not.toHaveBeenCalled();
  });

  it('clears export content on cleanup', () => {
    localThis.el = Examples();

    expect(localThis.el).toBeTruthy();
    expect((localThis.el as { cleanup?: () => void }).cleanup).toBeDefined();
    (localThis.el as unknown as { cleanup: () => void }).cleanup();

    expect(exportContext.clearExportContent).toHaveBeenCalled();
  });

  it('does not navigate when navTarget is empty', () => {
    const onNavigateMock = vi.fn();
    localThis.el = Examples({ onNavigate: onNavigateMock });
    document.body.appendChild(localThis.el!);

    // Create nav element with empty data-nav
    const navLink = document.createElement('a');
    navLink.setAttribute('data-nav', '');
    localThis.el!.appendChild(navLink);

    navLink.click();

    // Should not call onNavigate with empty string
    expect(onNavigateMock).not.toHaveBeenCalled();
  });
});
