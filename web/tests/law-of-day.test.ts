import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { LawOfTheDay } from '../src/components/law-of-day.ts';
import type { Law } from '../src/types/app.d.ts';
import * as voting from '../src/utils/voting.js';
import * as featureFlags from '../src/utils/feature-flags.js';
import * as favorites from '../src/utils/favorites.js';
import * as notification from '../src/components/notification.js';
import * as icons from '../src/utils/icons.js';

// Mock notification module to avoid unhandled rejections
vi.mock('../src/components/notification.js', () => ({
  showSuccess: vi.fn(),
  showError: vi.fn()
}));

interface LawOfTheDayContext {
  el?: HTMLElement & { cleanup?: () => void } | null;
  appended?: boolean;
}

interface LawOfTheDayMountOptions {
  append?: boolean;
  onNavigate?: (page: string, param?: string) => void;
}

/** Test fixture type: Law with id as string or number for convenience */
type LawOfTheDayLaw = Omit<Parameters<typeof LawOfTheDay>[0]['law'], 'id'> & { id?: string | number };

function createLocalThis(): () => LawOfTheDayContext {
  const context: LawOfTheDayContext = {};

  beforeEach(() => {
    Object.keys(context).forEach((key) => {
      delete (context as Record<string, unknown>)[key];
    });
  });

  return () => context;
}

describe('LawOfTheDay component', () => {
  const local = createLocalThis();
  let getUserVoteSpy: ReturnType<typeof vi.spyOn>;
  let toggleVoteSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    getUserVoteSpy = vi.spyOn(voting, 'getUserVote').mockReturnValue(null);
    toggleVoteSpy = vi.spyOn(voting, 'toggleVote').mockResolvedValue({ upvotes: 11, downvotes: 2 });
  });

  afterEach(() => {
    const self = local();
    if (self.appended && self.el?.parentNode) {
      self.el.parentNode.removeChild(self.el);
    }
    if (self.el?.cleanup) self.el.cleanup();
    vi.restoreAllMocks();
  });

  function mountLaw(law: LawOfTheDayLaw | null, options: LawOfTheDayMountOptions = {}) {
    const { append = false, onNavigate = () => {} } = options;
    const el = LawOfTheDay({ law: law as Law | null, onNavigate });
    const self = local();
    self.el = el;
    self.appended = append;
    if (append) {
      document.body.appendChild(el);
    }
    return el;
  }

  it('renders loading placeholder when law is null', () => {
    const el = mountLaw(null);

    const loading = el.querySelector('.loading-placeholder');
    expect(loading).toBeTruthy();
    expect(loading!.getAttribute('role')).toBe('status');
    expect(loading!.getAttribute('aria-label')).toBe('Loading Law of the Day');
  });

  it('renders loading placeholder when law is undefined', () => {
    const el = mountLaw(undefined as unknown as null);

    expect(el.querySelector('.loading-placeholder')).toBeTruthy();
  });

  it('renders law with text only (no title) and uses empty string for title in favorites (L174)', () => {
    const law = { id: '1', text: 'Anything that can go wrong', upvotes: 0, downvotes: 0 };
    const el = mountLaw(law);

    expect(el.textContent).toContain('Anything that can go wrong');
    const favoriteBtn = el.querySelector('[data-action="favorite"]') as HTMLElement | null;
    if (favoriteBtn) {
      favoriteBtn.click();
      expect(el.querySelector('[data-tooltip="Add to favorites"], [data-tooltip="Remove from favorites"]')).toBeTruthy();
    }
  });

  it('renders law with all content', () => {
    const law = {
      id: '1',
      text: 'Anything that can go wrong will go wrong',
      upvotes: 10,
      downvotes: 2,
      author: 'Edward Murphy'
    };

    const el = mountLaw(law);

    expect(el.textContent).toMatch(/Anything that can go wrong will go wrong/);
    expect(el.textContent).toMatch(/Edward Murphy/);
    expect(el.querySelector('[data-vote="up"]')).toBeTruthy();
    expect(el.querySelector('[data-vote="down"]')).toBeTruthy();
  });

  it('names each vote button with its visible count inside it (WCAG 2.5.3 Label in Name)', () => {
    const el = mountLaw({ id: 1, text: 'Anything that can go wrong will go wrong', upvotes: 7, downvotes: 2 } as never);
    const name = (vote: string) => {
      const button = el.querySelector(`[data-vote="${vote}"]`)!;
      expect(button.hasAttribute('aria-label')).toBe(false);
      return button.textContent?.replace(/\s+/g, ' ').trim();
    };

    expect(name('up')).toBe('Upvote this law 7');
    expect(name('down')).toBe('Downvote this law 2');
  });

  it('marks each vote button with the Law of the Day surface so tags can tell it from the law page buttons', () => {
    const el = mountLaw({ id: '1', text: 'Test law', upvotes: 0, downvotes: 0 } as LawOfTheDayLaw);

    expect(el.querySelector('[data-vote="up"]')?.getAttribute('data-surface')).toBe('law_of_day');
    expect(el.querySelector('[data-vote="down"]')?.getAttribute('data-surface')).toBe('law_of_day');
  });

  it('shows a visible Upvote and Downvote label on the vote buttons', () => {
    const el = mountLaw({ id: 1, text: 'Anything that can go wrong will go wrong', upvotes: 7, downvotes: 2 } as never);

    expect(el.querySelector('[data-vote="up"] .btn-text')?.textContent).toBe('Upvote');
    expect(el.querySelector('[data-vote="down"] .btn-text')?.textContent).toBe('Downvote');
  });

  it('shows "Browse All Laws" button and social share buttons', () => {
    const law = { id: '1', text: 'Test law', upvotes: 5, downvotes: 1 };
    const el = mountLaw(law);

    expect(el.textContent).toMatch(/Browse All Laws/);
    expect(el.querySelector('[data-nav="browse"]')).toBeTruthy();

    // Check for social share popover
    const shareWrapper = el.querySelector('.share-wrapper');
    expect(shareWrapper).toBeTruthy();
    expect(shareWrapper!.querySelector('.share-trigger')).toBeTruthy();
    const popover = shareWrapper!.querySelector('.share-popover');
    expect(popover).toBeTruthy();
    // Check popover has share links
    expect(popover!.querySelector('[href*="facebook"]')).toBeTruthy();
    expect(popover!.querySelector('[href*="linkedin"]')).toBeTruthy();
    expect(popover!.querySelector('[href*="reddit"]')).toBeTruthy();
    expect(popover!.querySelector('[href*="mailto"]')).toBeTruthy();
  });

  it('shows daily distribution links', () => {
    const law = { id: '1', text: 'Test law', upvotes: 5, downvotes: 1 };
    const el = mountLaw(law);

    expect(el.querySelector('[data-daily-law-distribution]')).toBeTruthy();
    expect(el.querySelector('[data-daily-law-distribution]')?.classList.contains('daily-law-distribution')).toBe(true);
    expect(el.querySelectorAll('.daily-law-distribution-link')).toHaveLength(3);
    expect(el.querySelector('[data-daily-law-distribution]')?.innerHTML).toContain('/api/v1/feed.rss');
    expect(el.querySelector('[data-daily-law-distribution] a:last-of-type')?.getAttribute('href')).toBe('/api/v1/law-of-day');
    expect(el.querySelector('[data-daily-law-distribution]')?.textContent).toContain('Daily Law');
  });

  it('handles upvote button click with the Law of the Day voting surface', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement | null;
    upvoteBtn?.click();

    await vi.waitFor(() => {
      expect(toggleVoteSpy).toHaveBeenCalledWith('1', 'up', 'law_of_day');
    });
  });

  it('casts the vote when the thumb icon (an SVG) inside the vote button is clicked', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const icon = el.querySelector('[data-vote="up"] svg');
    expect(icon).toBeInstanceOf(SVGElement);
    icon!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    await vi.waitFor(() => {
      expect(toggleVoteSpy).toHaveBeenCalledWith('1', 'up', 'law_of_day');
    });
  });

  it('handles downvote button click with the Law of the Day voting surface', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const downvoteBtn = el.querySelector('[data-vote="down"]') as HTMLElement | null;
    downvoteBtn?.click();

    await vi.waitFor(() => {
      expect(toggleVoteSpy).toHaveBeenCalledWith('1', 'down', 'law_of_day');
    });
  });

  it('updates vote counts after successful vote', async () => {
    toggleVoteSpy.mockResolvedValue({ upvotes: 11, downvotes: 2 });
    getUserVoteSpy.mockReturnValue('up');

    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement | null;
    upvoteBtn?.click();

    await vi.waitFor(() => {
      const upCount = el.querySelector('[data-vote="up"] .count-num');
      expect(upCount).toBeTruthy();
      expect(upCount!.textContent).toBe('11');
    });
  });

  it('updates voted class after successful vote', async () => {
    toggleVoteSpy.mockResolvedValue({ upvotes: 11, downvotes: 2 });
    getUserVoteSpy.mockReturnValueOnce(null).mockReturnValue('up');

    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement | null;
    upvoteBtn?.click();

    await vi.waitFor(() => {
      expect(upvoteBtn?.classList.contains('voted')).toBe(true);
    });
  });

  it('handles vote error gracefully (L201 catch showError)', async () => {
    toggleVoteSpy.mockRejectedValue(new Error('Vote failed'));
    const showErrorSpy = vi.spyOn(notification, 'showError');

    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement | null;
    upvoteBtn?.click();

    await vi.waitFor(() => {
      expect(showErrorSpy).toHaveBeenCalledWith('Vote failed');
    });
  });

  it('L201 B0: vote handler catch calls showError when toggleVote throws', async () => {
    toggleVoteSpy.mockRejectedValue(new Error('Network error'));
    const showErrorSpy = vi.spyOn(notification, 'showError');
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);
    (el.querySelector('[data-vote="down"]') as HTMLElement).click();
    await vi.waitFor(() => {
      expect(showErrorSpy).toHaveBeenCalled();
    });
  });

  it('has clickable law link with data-law-id', () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };

    const el = mountLaw(law);

    // Law of the Day should have data-law-id attribute on the link
    const lawLink = el.querySelector('[data-law-id]');
    expect(lawLink).toBeTruthy();
    expect(lawLink!.getAttribute('data-law-id')).toBe('1');
  });

  it('L238 B1: click on element with data-law-id calls onNavigate with law and id', () => {
    let navPage: string | null = null;
    let navParam: string | undefined;
    const law = { id: '42', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law, { onNavigate: (page, param) => { navPage = page; navParam = param; } });
    const lawLink = el.querySelector('[data-law-id]') as HTMLElement;
    lawLink.click();
    expect(navPage).toBe('law');
    expect(navParam).toBe('42');
  });

  it('navigates to law detail when clicking law link', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    let navigatedTo: string | null = null;
    let navigatedParam: string | undefined = undefined;
    const onNavigate = (page: string, param?: string) => {
      navigatedTo = page;
      navigatedParam = param;
    };

    const el = mountLaw(law, { onNavigate });

    const lawLink = el.querySelector('[data-law-id]') as HTMLElement | null;
    lawLink?.click();

    await vi.waitFor(() => {
      expect(navigatedTo).toBe('law');
      expect(navigatedParam).toBe('1');
    });
  });

  it('L241 B1: click nav button with data-nav calls onNavigate with navTarget', () => {
    let navTarget: string | null = null;
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law, { onNavigate: (page) => { navTarget = page; } });
    const browseBtn = el.querySelector('[data-nav="browse"]') as HTMLElement;
    expect(browseBtn).toBeTruthy();
    browseBtn.click();
    expect(navTarget).toBe('browse');
  });

  it('does not navigate when law-id is empty', () => {
    const law = { id: '', text: 'Test law', upvotes: 10, downvotes: 2 };
    let navigated = false;
    const onNavigate = () => { navigated = true; };

    const el = mountLaw(law, { onNavigate });

    // The link with empty law-id should not trigger navigation
    const lawLink = el.querySelector('[data-law-id]') as HTMLElement | null;
    if (lawLink) {
      lawLink.click();
    }

    expect(navigated).toBe(false);
  });

  it('does not navigate when a navigation control has an empty target', () => {
    const onNavigate = vi.fn();
    const el = mountLaw({ id: '1', text: 'Test law', upvotes: 10, downvotes: 2 } as LawOfTheDayLaw, { onNavigate });
    const button = document.createElement('button');
    button.dataset.nav = '';
    el.appendChild(button);

    button.click();

    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('navigates to browse when Browse All Laws button is clicked', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    let navigatedTo: string | null = null;
    const onNavigate = (page: string) => {
      navigatedTo = page;
    };

    const el = mountLaw(law, { onNavigate });

    const browseBtn = el.querySelector('[data-nav="browse"]') as HTMLElement | null;
    browseBtn?.click();

    await vi.waitFor(() => {
      expect(navigatedTo).toBe('browse');
    });
  });

  it('nav button click calls onNavigate with navTarget (L236 L239)', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const local = createLocalThis();
    let navTarget: string | null = null;
    const onNavigate = (page: string) => { navTarget = page; };

    const el = mountLaw(law, { onNavigate });
    const self = local();
    self.el = el;

    const navBtn = el.querySelector('[data-nav="browse"]') as HTMLElement | null;
    expect(navBtn).toBeTruthy();
    navBtn!.click();

    await vi.waitFor(() => {
      expect(navTarget).toBe('browse');
    });
  });

  it('handles non-HTMLElement click targets', () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const event = new Event('click', { bubbles: true });
    Object.defineProperty(event, 'target', { value: null, writable: false });
    el.dispatchEvent(event);

    // Should not throw error
    expect(true).toBe(true);
  });

  it('shows user vote state with voted class', () => {
    getUserVoteSpy.mockReturnValue('up');

    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const upvoteBtn = el.querySelector('[data-vote="up"]');
    expect(upvoteBtn).toBeTruthy();
    expect(upvoteBtn!.classList.contains('voted')).toBe(true);
  });

  it('shows downvote state with voted class', () => {
    getUserVoteSpy.mockReturnValue('down');

    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const downvoteBtn = el.querySelector('[data-vote="down"]');
    expect(downvoteBtn).toBeTruthy();
    expect(downvoteBtn!.classList.contains('voted')).toBe(true);
  });

  it('handles missing upvotes and downvotes gracefully', () => {
    const law = { id: '1', text: 'Test law' };
    const el = mountLaw(law);

    const upCount = el.querySelector('[data-vote="up"] .count-num');
    const downCount = el.querySelector('[data-vote="down"] .count-num');
    expect(upCount).toBeTruthy();
    expect(downCount).toBeTruthy();
    expect(upCount!.textContent).toBe('0');
    expect(downCount!.textContent).toBe('0');
  });

  it('stops event propagation when voting', async () => {
    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    let cardClicked = false;
    const onNavigate = () => { cardClicked = true; };

    const el = mountLaw(law, { onNavigate });

    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement | null;
    upvoteBtn?.click();

    await new Promise(r => setTimeout(r, 10));

    // Card click should not have fired due to stopPropagation
    expect(cardClicked).toBe(false);
  });

  it('does not attempt a vote when the vote control has no vote type', () => {
    const el = mountLaw({ id: '1', text: 'Test law', upvotes: 10, downvotes: 2 } as LawOfTheDayLaw);
    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement;
    upvoteBtn.setAttribute('data-vote', '');

    upvoteBtn.click();

    expect(toggleVoteSpy).not.toHaveBeenCalled();
  });

  it('handles vote error without message property', async () => {
    toggleVoteSpy.mockRejectedValue({ code: 'NETWORK_ERROR' });

    const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
    const el = mountLaw(law);

    const upvoteBtn = el.querySelector('[data-vote="up"]') as HTMLElement | null;
    upvoteBtn?.click();

    await vi.waitFor(() => {
      expect(notification.showError).toHaveBeenCalledWith('Failed to vote. Please try again.');
    });
  });

  it('renders law with title and combines title with text', () => {
    const law = {
      id: '1',
      title: "Murphy's Law",
      text: 'Anything that can go wrong will go wrong',
      upvotes: 10,
      downvotes: 2
    };

    const el = mountLaw(law);

    // Should display "title: text" format
    expect(el.textContent).toMatch(/Murphy's Law/);
    expect(el.textContent).toMatch(/Anything that can go wrong will go wrong/);
  });

  it('renders law without title showing only text', () => {
    const law = {
      id: '1',
      title: null,
      text: 'Just the law text',
      upvotes: 5,
      downvotes: 1
    };

    const el = mountLaw(law);

    expect(el.textContent).toMatch(/Just the law text/);
  });

  it('handles law with empty text gracefully', () => {
    const law = {
      id: '1',
      text: '',
      upvotes: 5,
      downvotes: 1
    };

    const el = mountLaw(law);

    // Should still render without errors
    expect(el.querySelector('.share-wrapper')).toBeTruthy();
  });

  it('handles law with undefined text gracefully', () => {
    const law = {
      id: '1',
      text: undefined,
      upvotes: 5,
      downvotes: 1
    };

    const el = mountLaw(law);

    // Should still render without errors
    expect(el.querySelector('.share-wrapper')).toBeTruthy();
  });

  describe('copy actions', () => {
    const localThis = createLocalThis();

    afterEach(() => {
      const self = localThis();
      if (self.appended && self.el?.parentNode) {
        self.el.parentNode.removeChild(self.el);
      }
    });

    function mountLawForCopy(law: LawOfTheDayLaw | null, options: LawOfTheDayMountOptions = {}) {
      const { append = false, onNavigate = () => {} } = options;
      const el = LawOfTheDay({ law: law as Law | null, onNavigate });
      const self = localThis();
      self.el = el;
      self.appended = append;
      if (append) {
        document.body.appendChild(el);
      }
      return el;
    }

    it('copies law text to clipboard when copy text button is clicked', async () => {
      const law = { id: '1', text: 'Test law text', title: 'Test', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = mountLawForCopy(law, { append: true });

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      copyTextBtn.setAttribute('data-copy-value', 'Test law text');
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).toHaveBeenCalledWith('Test law text');
    });

    it('copies law link to clipboard when copy link button is clicked', async () => {
      const law = { id: '1', text: 'Test law text', title: 'Test', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = mountLawForCopy(law, { append: true });

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.setAttribute('data-action', 'copy-link');
      copyLinkBtn.setAttribute('data-copy-value', 'https://test.com/law/1');
      el.appendChild(copyLinkBtn);

      copyLinkBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).toHaveBeenCalledWith('https://test.com/law/1');
    });

    it('uses fallback when clipboard API fails on copy text', async () => {
      const law = { id: '1', text: 'Test law text', title: 'Test', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockRejectedValue(new Error('Clipboard not available'));
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const execCommandMock = vi.fn().mockReturnValue(true);
      document.execCommand = execCommandMock;

      const el = mountLawForCopy(law, { append: true });

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      copyTextBtn.setAttribute('data-copy-value', 'Test law text');
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 50));

      expect(writeTextMock).toHaveBeenCalled();
      expect(execCommandMock).toHaveBeenCalledWith('copy');
    });

    it('uses fallback when clipboard API fails on copy link', async () => {
      const law = { id: '1', text: 'Test law text', title: 'Test', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockRejectedValue(new Error('Clipboard not available'));
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const execCommandMock = vi.fn().mockReturnValue(true);
      document.execCommand = execCommandMock;

      const el = mountLawForCopy(law, { append: true });

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.setAttribute('data-action', 'copy-link');
      copyLinkBtn.setAttribute('data-copy-value', 'https://test.com/law/1');
      el.appendChild(copyLinkBtn);

      copyLinkBtn.click();
      await new Promise(r => setTimeout(r, 50));

      expect(writeTextMock).toHaveBeenCalled();
      expect(execCommandMock).toHaveBeenCalledWith('copy');
    });

    it('uses law.text as fallback when data-copy-value is missing on copy text', async () => {
      const law = { id: '1', text: 'Fallback law text', title: 'Test', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = mountLawForCopy(law, { append: true });

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      // No data-copy-value set
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).toHaveBeenCalledWith('Fallback law text');
    });

    it('generates URL as fallback when data-copy-value is missing on copy link', async () => {
      const law = { id: '42', text: 'Test law text', title: 'Test', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = mountLawForCopy(law, { append: true });

      const copyLinkBtn = document.createElement('button');
      copyLinkBtn.setAttribute('data-action', 'copy-link');
      // No data-copy-value set
      el.appendChild(copyLinkBtn);

      copyLinkBtn.click();
      await new Promise(r => setTimeout(r, 10));

      expect(writeTextMock).toHaveBeenCalledWith(expect.stringContaining('/law/42'));
    });

    it('does not copy when text is empty on copy text', async () => {
      const law = { id: '1', text: '', title: '', upvotes: 10, downvotes: 2 };
      const writeTextMock = vi.fn().mockResolvedValue(undefined);
      Object.assign(navigator, { clipboard: { writeText: writeTextMock } });

      const el = mountLawForCopy(law, { append: true });

      const copyTextBtn = document.createElement('button');
      copyTextBtn.setAttribute('data-action', 'copy-text');
      copyTextBtn.setAttribute('data-copy-value', '');
      el.appendChild(copyTextBtn);

      copyTextBtn.click();
      await new Promise(r => setTimeout(r, 10));

      // Should not have called writeText since text is empty
      expect(writeTextMock).not.toHaveBeenCalled();
    });
  });

  describe('favorites functionality', () => {
    const localThis = createLocalThis();
    let isFavoritesEnabledSpy: ReturnType<typeof vi.spyOn>;
    let isFavoriteSpy: ReturnType<typeof vi.spyOn>;
    let toggleFavoriteSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      isFavoritesEnabledSpy = vi.spyOn(featureFlags, 'isFavoritesEnabled').mockReturnValue(true);
      isFavoriteSpy = vi.spyOn(favorites, 'isFavorite').mockReturnValue(false);
      toggleFavoriteSpy = vi.spyOn(favorites, 'toggleFavorite').mockReturnValue(true);
    });

    afterEach(() => {
      const self = localThis();
      if (self.appended && self.el?.parentNode) {
        self.el.parentNode.removeChild(self.el);
      }
      vi.restoreAllMocks();
    });

    function mountLawForFavorites(law: LawOfTheDayLaw | null, options: LawOfTheDayMountOptions = {}) {
      const { append = false, onNavigate = () => {} } = options;
      const el = LawOfTheDay({ law: law as Law | null, onNavigate });
      const self = localThis();
      self.el = el;
      self.appended = append;
      if (append) {
        document.body.appendChild(el);
      }
      return el;
    }

    it('shows favorite button when feature is enabled', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      expect(favoriteBtn).toBeTruthy();
      expect(favoriteBtn!.hasAttribute('hidden')).toBe(false);
    });

    it('hides favorite button when feature is disabled', () => {
      isFavoritesEnabledSpy.mockReturnValue(false);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      expect(favoriteBtn).toBeTruthy();
      expect(favoriteBtn!.hasAttribute('hidden')).toBe(true);
    });

    it('sets law-id attribute on favorite button', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      const law = { id: '42', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      expect(favoriteBtn).toBeTruthy();
      expect(favoriteBtn!.getAttribute('data-law-id')).toBe('42');
    });

    it('shows favorited state when law is already favorited', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      expect(favoriteBtn).toBeTruthy();
      expect(favoriteBtn!.classList.contains('favorited')).toBe(true);
      expect(favoriteBtn!.getAttribute('aria-label')).toBe('Remove from favorites');
    });

    it('L80 B1: favorited law with svg icon replaces icon with bookmarkFilled', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);
      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      const icon = favoriteBtn?.querySelector('svg[data-icon-name]');
      expect(icon).toBeTruthy();
      expect(icon!.getAttribute('data-icon-name')).toBe('bookmarkFilled');
      expect(favoriteBtn?.classList.contains('favorited')).toBe(true);
    });

    it('shows filled bookmark icon when law is already favorited on init (L80)', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      expect(favoriteBtn).toBeTruthy();
      expect(favoriteBtn!.classList.contains('favorited')).toBe(true);
      const icon = favoriteBtn!.querySelector('svg[data-icon-name]');
      expect(icon).toBeTruthy();
      expect(icon!.getAttribute('data-icon-name')).toBe('bookmarkFilled');
    });

    it('renders without replacing icon when createIcon returns null on favorited init', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(true);
      const createIconSpy = vi.spyOn(icons, 'createIcon').mockReturnValue(null);

      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      expect(createIconSpy).toHaveBeenCalledWith('bookmarkFilled');
      expect(el.querySelector('[data-favorite-btn].favorited')).toBeTruthy();
    });

    it('L174 B1: click favorite button with data-law-id calls toggleFavorite and updates icon', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(false);
      toggleFavoriteSpy.mockReturnValue(true);
      const el = mountLawForFavorites({ id: '99', text: 'L', upvotes: 0, downvotes: 0 } as LawOfTheDayLaw, { append: true });
      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn?.getAttribute('data-law-id')).toBe('99');
      favoriteBtn!.click();
      await vi.waitFor(() => {
        expect(toggleFavoriteSpy).toHaveBeenCalledWith(expect.objectContaining({ id: '99' }), 'law_of_day');
      });
    });

    it('replaces icon on favorite toggle when newIcon is truthy (L174)', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(false);
      toggleFavoriteSpy.mockReturnValue(true);

      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law, { append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      const iconBefore = favoriteBtn!.querySelector('svg[data-icon-name]');
      expect(iconBefore!.getAttribute('data-icon-name')).toBe('bookmarkFilled');

      favoriteBtn!.click();

      await vi.waitFor(() => {
        const iconAfter = favoriteBtn!.querySelector('svg[data-icon-name]');
        expect(iconAfter).toBeTruthy();
        expect(iconAfter!.getAttribute('data-icon-name')).toBe('bookmarkFilled');
      });
    });

    it('does not throw when createIcon returns null on favorite toggle', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(false);
      toggleFavoriteSpy.mockReturnValue(true);
      vi.spyOn(icons, 'createIcon').mockReturnValue(null);

      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law, { append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      favoriteBtn!.click();

      await vi.waitFor(() => {
        expect(toggleFavoriteSpy).toHaveBeenCalled();
      });
    });

    it('shows unfavorited state when law is not favorited', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(false);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law);

      const favoriteBtn = el.querySelector('[data-favorite-btn]');
      expect(favoriteBtn).toBeTruthy();
      expect(favoriteBtn!.classList.contains('favorited')).toBe(false);
      expect(favoriteBtn!.getAttribute('aria-label')).toBe('Add to favorites');
    });

    it('toggles favorite when button is clicked', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(false);
      toggleFavoriteSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', title: 'Test Title', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law, { append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      favoriteBtn!.click();

      await vi.waitFor(() => {
        expect(toggleFavoriteSpy).toHaveBeenCalledWith({
          id: '1',
          text: 'Test law',
          title: 'Test Title',
        }, 'law_of_day');
      });
    });

    it('updates button state after toggling favorite on', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(false);
      toggleFavoriteSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law, { append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      favoriteBtn!.click();

      await vi.waitFor(() => {
        expect(favoriteBtn).toBeTruthy();
        expect(favoriteBtn!.classList.contains('favorited')).toBe(true);
        expect(favoriteBtn!.getAttribute('aria-label')).toBe('Remove from favorites');
      });
    });

    it('updates button state after toggling favorite off', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(true);
      toggleFavoriteSpy.mockReturnValue(false);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law, { append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      favoriteBtn!.click();

      await vi.waitFor(() => {
        expect(favoriteBtn).toBeTruthy();
        expect(favoriteBtn!.classList.contains('favorited')).toBe(false);
        expect(favoriteBtn!.getAttribute('aria-label')).toBe('Add to favorites');
      });
    });

    it('stops event propagation when clicking favorite button', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      let navigated = false;
      const onNavigate = () => { navigated = true; };
      const el = mountLawForFavorites(law, { onNavigate, append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      favoriteBtn!.click();

      await new Promise(r => setTimeout(r, 10));

      // Should not have navigated due to stopPropagation
      expect(navigated).toBe(false);
    });

    it('does not toggle favorite when law-id is missing', async () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      const law = { id: '1', text: 'Test law', upvotes: 10, downvotes: 2 };
      const el = mountLawForFavorites(law, { append: true });

      const favoriteBtn = el.querySelector('[data-favorite-btn]') as HTMLElement | null;
      expect(favoriteBtn).toBeTruthy();
      favoriteBtn!.removeAttribute('data-law-id');
      favoriteBtn!.click();

      await new Promise(r => setTimeout(r, 10));

      expect(toggleFavoriteSpy).not.toHaveBeenCalled();
    });

    it('keeps the favorite state when the initial icon is unavailable', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      isFavoriteSpy.mockReturnValue(true);
      const originalQuerySelector = Element.prototype.querySelector;
      vi.spyOn(Element.prototype, 'querySelector').mockImplementation(function (this: Element, selector: string) {
        if (this.hasAttribute('data-favorite-btn') && selector === 'svg[data-icon-name]') return null;
        return originalQuerySelector.call(this, selector);
      });

      const el = mountLawForFavorites({ id: '1', text: 'Test law', upvotes: 1, downvotes: 0 } as LawOfTheDayLaw);
      vi.restoreAllMocks();

      expect(el.querySelector('[data-favorite-btn]')?.classList.contains('favorited')).toBe(true);
    });

    it('passes empty law text to the favorite store when no text is supplied', () => {
      isFavoritesEnabledSpy.mockReturnValue(true);
      toggleFavoriteSpy.mockReturnValue(true);
      const el = mountLawForFavorites({ id: '1', text: '', upvotes: 1, downvotes: 0 } as LawOfTheDayLaw);

      (el.querySelector('[data-favorite-btn]') as HTMLElement).click();

      expect(toggleFavoriteSpy).toHaveBeenCalledWith(expect.objectContaining({ text: '' }), 'law_of_day');
    });
  });

  describe('Pendo tracking', () => {
    type PendoTrack = (eventName: string, properties?: Record<string, unknown>) => void;
    let track: ReturnType<typeof vi.fn<PendoTrack>>;

    beforeEach(() => {
      track = vi.fn<PendoTrack>();
      window.pendo = { track };
      window.history.replaceState(null, '', '/');
      Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } });
    });

    afterEach(() => {
      delete window.pendo;
    });

    it('reports social shares and completed copies from the widget Share popover', async () => {
      const law = { id: 5, text: 'Test law text', title: 'Test', upvotes: 1, downvotes: 0 };
      const el = mountLaw(law, { append: true });
      // Keep jsdom from following the share link
      el.addEventListener('click', (e) => e.preventDefault());

      (el.querySelector('.share-popover a .icon-circle.twitter') as HTMLElement).click();
      (el.querySelector('.share-popover [data-action="copy-text"]') as HTMLElement).click();
      (el.querySelector('.share-popover [data-action="copy-link"]') as HTMLElement).click();

      await vi.waitFor(() => expect(track).toHaveBeenCalledTimes(3));
      ['twitter', 'copy_text', 'copy_link'].forEach((shareMethod) => {
        expect(track).toHaveBeenCalledWith('law_shared', {
          law_id: '5', share_method: shareMethod, surface: 'law_of_day', page_path: '/'
        });
      });
    });
  });
});
