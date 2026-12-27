import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Footer, AD_ANCHOR_SHOWN_EVENT } from '../src/components/footer.js';
import * as thirdParty from '../src/utils/third-party.ts';
import { grantConsent, forgetConsent } from './helpers/consent.ts';

describe('Footer ad position inside page content', () => {
  let main: HTMLElement;
  let footer: HTMLElement | null = null;

  /** A page's main element with enough text for an ad and an in-content ad position. */
  function page({ contentHidden }: { contentHidden: boolean }): void {
    main = document.createElement('main');
    main.innerHTML = `<div data-content${contentHidden ? ' hidden' : ''}><p>${'A law and its context. '.repeat(30)}</p><div data-ad-anchor></div></div>`;
    document.body.appendChild(main);
  }

  function mount(el: HTMLElement): HTMLElement {
    document.body.appendChild(el);
    footer = el;
    return el;
  }

  const anchor = () => main.querySelector<HTMLElement>('[data-ad-anchor]')!;

  beforeEach(() => {
    grantConsent();
    window.adsbygoogle = [];
    Object.defineProperty(document, 'readyState', { value: 'loading', writable: true, configurable: true });
  });

  afterEach(() => {
    footer?.remove();
    footer = null;
    main.remove();
    forgetConsent();
    Object.defineProperty(document, 'readyState', { value: 'complete', writable: true, configurable: true });
  });

  it('moves the one slot into the anchor and keeps its label above the ad', () => {
    page({ contentHidden: false });
    const el = mount(Footer({ onNavigate: () => { } }));

    window.dispatchEvent(new Event('load'));
    el.dispatchEvent(new Event('adslot:init'));

    const slot = anchor().querySelector<HTMLElement>('[data-ad-slot]')!;
    expect(el.querySelector('[data-ad-slot]')).toBeNull();
    expect([...slot.children].map((child) => child.className)).toEqual(['footer-ad-label', 'adsbygoogle footer-ad']);
    expect(document.querySelectorAll('ins.adsbygoogle')).toHaveLength(1);
  });

  it('hides the slot among the content when AdSense leaves it unfilled', async () => {
    page({ contentHidden: false });
    const el = mount(Footer({ onNavigate: () => { } }));
    window.dispatchEvent(new Event('load'));
    el.dispatchEvent(new Event('adslot:init'));
    const slot = anchor().querySelector<HTMLElement>('[data-ad-slot]')!;

    slot.querySelector('ins')!.setAttribute('data-ad-status', 'unfilled');
    await Promise.resolve();

    expect(slot.classList.contains('hidden')).toBe(true);
  });

  it('still places the ad in a browser without MutationObserver', () => {
    const original = window.MutationObserver;
    (window as { MutationObserver?: unknown }).MutationObserver = undefined;
    try {
      page({ contentHidden: false });
      const el = mount(Footer({ onNavigate: () => { } }));
      window.dispatchEvent(new Event('load'));
      el.dispatchEvent(new Event('adslot:init'));

      expect(anchor().querySelector('ins.adsbygoogle')).not.toBeNull();
    } finally {
      window.MutationObserver = original;
    }
  });

  it('marks the slot filled, so its label and spacing show only with an ad', async () => {
    page({ contentHidden: false });
    const el = mount(Footer({ onNavigate: () => { } }));
    window.dispatchEvent(new Event('load'));
    el.dispatchEvent(new Event('adslot:init'));
    const slot = anchor().querySelector<HTMLElement>('[data-ad-slot]')!;
    expect(slot.hasAttribute('data-filled')).toBe(false);

    slot.querySelector('ins')!.setAttribute('data-ad-status', 'filled');
    await Promise.resolve();

    expect(slot.hasAttribute('data-filled')).toBe(true);
    expect(slot.classList.contains('hidden')).toBe(false);
  });

  it('places one ad when the visitor changed page before the window load event', () => {
    page({ contentHidden: false });
    const first = mount(Footer({ onNavigate: () => { } }));
    first.remove();
    const second = mount(Footer({ onNavigate: () => { } }));

    window.dispatchEvent(new Event('load'));
    first.dispatchEvent(new Event('adslot:init'));
    second.dispatchEvent(new Event('adslot:init'));

    expect(anchor().querySelectorAll('[data-ad-slot].footer-ad-shell')).toHaveLength(1);
    expect(anchor().querySelectorAll('ins.adsbygoogle')).toHaveLength(1);
  });

  it('waits for hidden content to be shown before placing the slot', () => {
    page({ contentHidden: true });
    const el = mount(Footer({ onNavigate: () => { } }));

    window.dispatchEvent(new Event('load'));
    expect(anchor().children).toHaveLength(0);

    main.querySelector('[data-content]')!.removeAttribute('hidden');
    document.dispatchEvent(new CustomEvent(AD_ANCHOR_SHOWN_EVENT));

    expect(anchor().querySelector('[data-ad-slot]')).not.toBeNull();
    expect(el.querySelector('[data-ad-slot]')).toBeNull();
  });

  it('does not place the slot for a footer that navigation has replaced', () => {
    page({ contentHidden: true });
    const el = mount(Footer({ onNavigate: () => { } }));
    window.dispatchEvent(new Event('load'));
    el.remove();

    main.querySelector('[data-content]')!.removeAttribute('hidden');
    document.dispatchEvent(new CustomEvent(AD_ANCHOR_SHOWN_EVENT));

    expect(anchor().children).toHaveLength(0);
  });

  it('leaves the slot in the footer on a page without an anchor', () => {
    page({ contentHidden: false });
    anchor().remove();
    const el = mount(Footer({ onNavigate: () => { } }));

    window.dispatchEvent(new Event('load'));
    el.dispatchEvent(new Event('adslot:init'));

    expect(el.querySelector('[data-ad-slot] ins.adsbygoogle')).not.toBeNull();
    expect(el.querySelector('[data-ad-slot] .footer-ad-label')).toBeNull();
  });

  it('reserves the room as soon as the content is shown, before the page has loaded', () => {
    page({ contentHidden: true });
    const el = mount(Footer({ onNavigate: () => { } }));

    main.querySelector('[data-content]')!.removeAttribute('hidden');
    document.dispatchEvent(new CustomEvent(AD_ANCHOR_SHOWN_EVENT));

    const slot = anchor().querySelector<HTMLElement>('[data-ad-slot]')!;
    expect(el.querySelector('[data-ad-slot]')).toBeNull();
    expect(slot.classList.contains('hidden')).toBe(false);
    expect(slot.querySelector('ins')).toBeNull();

    window.dispatchEvent(new Event('load'));
    expect(slot.classList.contains('hidden')).toBe(false);
  });

  it('reserves nothing among content too thin for an ad', () => {
    page({ contentHidden: false });
    main.querySelector('p')!.textContent = 'Short.';
    mount(Footer({ onNavigate: () => { } }));

    document.dispatchEvent(new CustomEvent(AD_ANCHOR_SHOWN_EVENT));

    expect(anchor().children).toHaveLength(0);
  });

  it('gives up the reserved room when the ad script cannot be loaded', async () => {
    const failing = vi.spyOn(thirdParty, 'ensureAdsense').mockRejectedValue(new Error('blocked'));
    try {
      page({ contentHidden: false });
      const el = mount(Footer({ onNavigate: () => { } }));
      window.dispatchEvent(new Event('load'));
      el.dispatchEvent(new Event('adslot:init'));
      await Promise.resolve();

      expect(anchor().querySelector('[data-ad-slot]')!.classList.contains('hidden')).toBe(true);
    } finally {
      failing.mockRestore();
    }
  });
});
