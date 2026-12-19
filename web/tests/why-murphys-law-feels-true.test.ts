import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { WhyMurphysLawFeelsTrue } from '../src/views/why-murphys-law-feels-true.js';
import * as structuredData from '../src/modules/structured-data.js';
import * as exportContext from '../src/utils/export-context.js';
import * as api from '../src/utils/api.js';

vi.mock('../src/modules/structured-data.js');
vi.mock('../src/utils/constants.js', async (importOriginal) => ({
  ...(await importOriginal() as Record<string, unknown>),
  SITE_URL: 'https://murphys-laws.com',
  SITE_NAME: "Murphy's Law Archive"
}));
vi.mock('../src/utils/ads.js', () => ({
  triggerAdSense: vi.fn()
}));

describe('WhyMurphysLawFeelsTrue view', () => {
  beforeEach(() => {
    vi.spyOn(api, 'fetchLaws').mockResolvedValue({
      data: [{ id: 21, text: 'Paper is always strongest at the perforations.', upvotes: 1, downvotes: 0 }],
      total: 1,
      limit: 3,
      offset: 0
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the article content', () => {
    const el = WhyMurphysLawFeelsTrue({ onNavigate: vi.fn() });
    expect(el.innerHTML).toContain('Universe');
  });

  it('sets a document title of 60 characters or fewer, keyword first', () => {
    WhyMurphysLawFeelsTrue({ onNavigate: vi.fn() });
    expect(document.title).toBe("Why Murphy's Law Feels True | Murphy's Law Archive");
    expect(document.title.length).toBeLessThanOrEqual(60);
  });

  it('adds office-law archive links and opens featured laws by their data-param id', async () => {
    const onNavigate = vi.fn();
    const el = WhyMurphysLawFeelsTrue({ onNavigate });

    expect(el.querySelector('.article-next-steps a.btn.primary')?.getAttribute('href')).toBe('/category/murphys-office-laws');
    await vi.waitFor(() => {
      expect(el.querySelector('.article-featured-laws a.law-card-link')).not.toBeNull();
    });
    el.querySelector<HTMLAnchorElement>('.article-featured-laws a.law-card-link')!.click();

    expect(onNavigate).toHaveBeenCalledWith('law', '21');
  });

  it('sets structured data for the article', () => {
    WhyMurphysLawFeelsTrue({ onNavigate: vi.fn() });
    expect(structuredData.setJsonLd).toHaveBeenCalledWith('why-murphys-law-feels-true-article', expect.objectContaining({
      '@type': 'Article',
      'headline': "Why the Universe Hates Your Toast (And Other Lies We Tell Ourselves)"
    }));
  });

  it('renders without onNavigate provided', () => {
    const el = WhyMurphysLawFeelsTrue();
    expect(el.innerHTML).toContain('Universe');
  });

  it('L54 B1: navTarget truthy calls onNavigate', () => {
    const onNavigate = vi.fn();
    const el = WhyMurphysLawFeelsTrue({ onNavigate });
    const navBtn = document.createElement('a');
    navBtn.setAttribute('data-nav', 'about');
    el.appendChild(navBtn);
    navBtn.click();
    expect(onNavigate).toHaveBeenCalledWith('about');
  });

  it('handles navigation click with data-nav attribute', () => {
    const onNavigate = vi.fn();
    const el = WhyMurphysLawFeelsTrue({ onNavigate });
    const navBtn = document.createElement('a');
    navBtn.setAttribute('data-nav', 'about');
    el.appendChild(navBtn);
    navBtn.click();
    expect(onNavigate).toHaveBeenCalledWith('about');
  });

  it('ignores click when target has no data-nav', () => {
    const onNavigate = vi.fn();
    const el = WhyMurphysLawFeelsTrue({ onNavigate });
    const btn = document.createElement('button');
    el.appendChild(btn);
    btn.click();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('ignores click when onNavigate not provided', () => {
    const el = WhyMurphysLawFeelsTrue();
    const navBtn = document.createElement('a');
    navBtn.setAttribute('data-nav', 'about');
    el.appendChild(navBtn);
    expect(() => navBtn.click()).not.toThrow();
  });

  it('does not navigate when the navigation target is empty', () => {
    const onNavigate = vi.fn();
    const el = WhyMurphysLawFeelsTrue({ onNavigate });
    const navBtn = document.createElement('a');
    navBtn.setAttribute('data-nav', '');
    el.appendChild(navBtn);

    navBtn.click();

    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('ignores click on non-HTMLElement target', () => {
    const onNavigate = vi.fn();
    const el = WhyMurphysLawFeelsTrue({ onNavigate });
    const event = new Event('click', { bubbles: true });
    Object.defineProperty(event, 'target', { value: null });
    el.dispatchEvent(event);
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('clears registered export content during cleanup', () => {
    const clearExportContent = vi.spyOn(exportContext, 'clearExportContent');
    const el = WhyMurphysLawFeelsTrue() as HTMLDivElement & { cleanup: () => void };

    el.cleanup();

    expect(clearExportContent).toHaveBeenCalledOnce();
  });
});
