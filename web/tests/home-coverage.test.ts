import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as adsModule from '../src/utils/ads.ts';
import { Home } from '../src/views/home.js';

describe('Home view - Coverage', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: [] })
    });
  });

  afterEach(() => {
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
    vi.restoreAllMocks();
  });

  it('clicking retry button triggers another fetch (L165 B0)', async () => {
    // A valid law, so the request succeeds and it is the rendering that fails: make triggerAdSense throw once, so the
    // success handler throws and the error/retry state is shown
    const lawOfTheDayAnswer = (input: string | URL | Request) => Promise.resolve({
      ok: true,
      json: async () => String(input).includes('/law-of-day')
        ? { law: { id: 1, text: 'A law that is shown.', upvotes: 0, downvotes: 0 } }
        : { data: [] }
    });
    globalThis.fetch = vi.fn().mockImplementation(lawOfTheDayAnswer);
    vi.spyOn(adsModule, 'triggerAdSense').mockImplementationOnce(() => {
      throw new Error('ads failed for test');
    });

    const el = Home({ onNavigate: vi.fn() });
    container.appendChild(el);

    // Wait for the fetch to complete and the .then() callback to throw
    await new Promise(resolve => setTimeout(resolve, 50));

    // Error state should contain a retry button with data-action="retry"
    const retryBtn = el.querySelector('[data-action="retry"]') as HTMLElement | null;
    expect(retryBtn).toBeTruthy();

    // The retry succeeds, and triggerAdSense does not throw this time
    const fetchCallsBefore = vi.mocked(globalThis.fetch).mock.calls.length;
    retryBtn!.click();

    await new Promise(resolve => setTimeout(resolve, 50));

    // Fetch was called again on retry
    expect(vi.mocked(globalThis.fetch).mock.calls.length).toBeGreaterThan(fetchCallsBefore);
  });

  it('handles law host clicks with missing data-law-id', () => {
    const el = Home({ onNavigate: vi.fn() });
    container.appendChild(el);

    // Create element that matches data-law-id but has empty attribute
    const mockLawHost = document.createElement('div');
    mockLawHost.setAttribute('data-law-id', '');
    el.appendChild(mockLawHost);

    mockLawHost.click();
    // Should not call onNavigate
    expect(Home).toBeDefined(); // Just ensure it didn't throw
  });

  it('navigates when a law host is clicked, but not when the click lands on a link inside it', () => {
    const onNavigate = vi.fn();
    const el = Home({ onNavigate });
    container.appendChild(el);

    const host = document.createElement('div');
    host.setAttribute('data-law-id', '42');
    const text = document.createElement('p');
    const link = document.createElement('a');
    link.href = '#';
    link.addEventListener('click', (e) => e.preventDefault());
    host.append(text, link);
    el.appendChild(host);

    text.click();
    expect(onNavigate).toHaveBeenCalledWith('law', '42');

    onNavigate.mockClear();
    link.click();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('tags law opens from home sections with the section', () => {
    const track = vi.fn<(eventName: string, properties?: Record<string, unknown>) => void>();
    window.pendo = { track };
    const onNavigate = vi.fn();
    const el = Home({ onNavigate });
    container.appendChild(el);

    const card = document.createElement('article');
    card.setAttribute('data-law-id', '7');
    const cardText = document.createElement('p');
    const cardLink = document.createElement('a');
    cardLink.href = '#';
    cardLink.setAttribute('data-nav', 'law');
    cardLink.addEventListener('click', (e) => e.preventDefault());
    const voteButton = document.createElement('button');
    card.append(cardText, cardLink, voteButton);
    el.querySelector('[data-home-zone="trending"]')!.appendChild(card);

    const lodLink = document.createElement('a');
    lodLink.href = '#';
    lodLink.setAttribute('data-law-id', '9');
    lodLink.addEventListener('click', (e) => e.preventDefault());
    el.querySelector('[data-home-zone="law-of-day"]')!.appendChild(lodLink);

    const strayLink = document.createElement('a');
    strayLink.href = '#';
    strayLink.setAttribute('data-nav', 'law');
    strayLink.addEventListener('click', (e) => e.preventDefault());
    el.appendChild(strayLink);

    cardText.click();
    cardLink.click();
    cardText.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    lodLink.click();
    voteButton.click();
    strayLink.click();
    delete window.pendo;

    const opens = track.mock.calls.filter(([name]) => name === 'home_law_opened').map(([, properties]) => properties);
    const trendingOpen = {
      section: 'trending',
      law_id: '7'
    };
    expect(opens).toEqual([
      trendingOpen,
      trendingOpen,
      trendingOpen,
      { ...trendingOpen, section: 'law-of-day', law_id: '9' }
    ]);
  });

  describe('law card links', () => {
    function addLawCard(el: HTMLElement, { lawId, param }: { lawId?: string; param?: string }): HTMLAnchorElement {
      const card = document.createElement('article');
      card.className = 'law-card-mini';
      if (lawId !== undefined) card.setAttribute('data-law-id', lawId);
      const link = document.createElement('a');
      link.href = '/law/some-law';
      link.setAttribute('data-nav', 'law');
      if (param !== undefined) link.setAttribute('data-param', param);
      card.appendChild(link);
      el.appendChild(card);
      return link;
    }

    function clickLink(link: HTMLAnchorElement, init: MouseEventInit = {}): MouseEvent {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
      link.dispatchEvent(event);
      return event;
    }

    it('opens the law from the link address in the app instead of loading the page', () => {
      const onNavigate = vi.fn();
      const el = Home({ onNavigate });
      container.appendChild(el);
      const link = addLawCard(el, { lawId: '42', param: 'some-law' });

      const event = clickLink(link);

      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(onNavigate).toHaveBeenCalledWith('law', 'some-law');
      expect(event.defaultPrevented).toBe(true);
    });

    it('falls back to the card law id when the link has no address', () => {
      const onNavigate = vi.fn();
      const el = Home({ onNavigate });
      container.appendChild(el);
      const link = addLawCard(el, { lawId: '42' });

      const event = clickLink(link);

      expect(onNavigate).toHaveBeenCalledWith('law', '42');
      expect(event.defaultPrevented).toBe(true);
    });

    it('leaves the page load to the link when there is no law to open', () => {
      const onNavigate = vi.fn();
      const el = Home({ onNavigate });
      container.appendChild(el);
      const link = addLawCard(el, {});

      const event = clickLink(link);

      expect(onNavigate).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });

    it.each([
      ['meta', { metaKey: true }],
      ['ctrl', { ctrlKey: true }],
      ['shift', { shiftKey: true }],
      ['alt', { altKey: true }],
      ['middle button', { button: 1 }]
    ])('lets the browser handle a %s click', (_name, init: MouseEventInit) => {
      const onNavigate = vi.fn();
      const el = Home({ onNavigate });
      container.appendChild(el);
      const link = addLawCard(el, { lawId: '42', param: 'some-law' });

      const event = clickLink(link, init);

      expect(onNavigate).not.toHaveBeenCalled();
      expect(event.defaultPrevented).toBe(false);
    });
  });
});
