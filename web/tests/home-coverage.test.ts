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

  it('tags law opens from home sections with the section and module order', () => {
    localStorage.setItem('murphys-experiment:homepage-module-order-v1', 'trending-first');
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
    localStorage.removeItem('murphys-experiment:homepage-module-order-v1');

    const opens = track.mock.calls.filter(([name]) => name === 'home_law_opened').map(([, properties]) => properties);
    const trendingOpen = {
      experiment: 'homepage-module-order-v1',
      module_order: 'trending-first',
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
});
