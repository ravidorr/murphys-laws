import { describe, it, expect, vi, afterEach } from 'vitest';
import { Contact, lawContactMailto } from '../src/views/contact.js';
import * as exportContext from '../src/utils/export-context.js';

describe('Contact page', () => {
  it('renders contact page element', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.tagName).toBe('DIV');
    expect(el.className).toContain('content-page');
  });

  it('shows page title', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Contact Murphy's Law Archive/);
  });

  it('contains Send a Message section', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Send a Message/);
  });

  it('shows Share a Law option', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Share a Law/);
    const submitLink = el.querySelector('[data-nav="submit"]');
    expect(submitLink).toBeTruthy();
  });

  it('displays email address', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/contact@murphys-laws.com/);
    const emailLink = el.querySelector('a[href="mailto:contact@murphys-laws.com"]');
    expect(emailLink).toBeTruthy();
  });

  it('contains Need Support section', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Need Support/);
    expect(el.textContent).toMatch(/Spot a glitch/);
  });

  it('shows When You\'ll Hear Back section', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/When You'll Hear Back/);
    expect(el.textContent).toMatch(/within a day/);
  });

  it('triggers onNavigate when clicking submit link', () => {
    let navigated = '';
    const el = Contact({
      onNavigate: (page) => { navigated = page; }
    });

    const submitLink = el.querySelector('[data-nav="submit"]');
    expect(submitLink).toBeTruthy();
    (submitLink as HTMLElement).click();
    expect(navigated).toBe('submit');
  });

  it('does not trigger onNavigate for non-nav elements', () => {
    let navigated = '';
    const el = Contact({
      onNavigate: (page) => { navigated = page; }
    });

    const article = el.querySelector('article');
    expect(article).toBeTruthy();
    article!.click();
    expect(navigated).toBe('');
  });

  it('has proper semantic structure', () => {
    const el = Contact({
      onNavigate: () => {}
    });

    expect(el.querySelector('article')).toBeTruthy();
    expect(el.querySelector('header')).toBeTruthy();
    expect(el.querySelectorAll('section').length).toBeGreaterThan(0);
  });

  it('does not trigger onNavigate when clicking non-HTMLElement target', () => {
    let navigated = '';
    const el = Contact({
      onNavigate: (page) => { navigated = page; }
    });

    // Create a mock event with a non-HTMLElement target
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', {
      value: { notAnHTMLElement: true },
      writable: true
    });

    el.dispatchEvent(event);
    expect(navigated).toBe('');
  });

  it('does not trigger onNavigate when navTarget is empty', () => {
    let navigated = '';
    const el = Contact({
      onNavigate: (page) => { navigated = page; }
    });

    // Create a nav button with empty data-nav attribute
    const navBtn = document.createElement('button');
    navBtn.setAttribute('data-nav', '');
    el.appendChild(navBtn);

    navBtn.click();
    expect(navigated).toBe('');
  });

  it('clears registered export content during cleanup', () => {
    const clearExportContent = vi.spyOn(exportContext, 'clearExportContent');
    const el = Contact({ onNavigate: () => {} }) as HTMLDivElement & { cleanup: () => void };

    el.cleanup();

    expect(clearExportContent).toHaveBeenCalledOnce();
  });

  describe('email link for a law', () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
      history.replaceState(null, '', '/');
    });

    function emailHref(el: HTMLElement): string {
      return el.querySelector('a[href^="mailto:contact@murphys-laws.com"]')?.getAttribute('href') ?? '';
    }

    function openContactFor(lawParam: string, response: Promise<unknown>) {
      history.replaceState(null, '', `/contact?law=${lawParam}`);
      globalThis.fetch = vi.fn().mockReturnValue(response);
      return Contact({ onNavigate: () => {} });
    }

    it('names the law by its title and page address once the law loads', async () => {
      const el = openContactFor('a-law', Promise.resolve({ ok: true, json: async () => ({ id: 7, slug: 'a-law', title: 'A Law', text: 'Text' }) }));
      const pageUrl = `${window.location.origin}/law/a-law`;

      expect(emailHref(el)).toBe(lawContactMailto(pageUrl));
      await vi.waitFor(() => expect(emailHref(el)).toBe(lawContactMailto(pageUrl, 'A Law')));
      expect(globalThis.fetch).toHaveBeenCalledWith(expect.stringContaining('/api/v1/laws/a-law'), expect.anything());
    });

    it('names a law with no title by its text, shortened for the subject', async () => {
      const text = 'x'.repeat(100);
      const el = openContactFor('12', Promise.resolve({ ok: true, json: async () => ({ id: 12, text: `  ${text}  ` }) }));

      await vi.waitFor(() => expect(emailHref(el)).toBe(lawContactMailto(`${window.location.origin}/law/12`, `${'x'.repeat(77)}...`)));
    });

    it('keeps the page address when the law has no title or text, or fails to load', async () => {
      const blank = openContactFor('a-law', Promise.resolve({ ok: true, json: async () => ({ id: 7, title: ' ', text: null }) }));
      const failed = openContactFor('a-law', Promise.reject(new Error('offline')));
      const expected = lawContactMailto(`${window.location.origin}/law/a-law`);

      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(emailHref(blank)).toBe(expected);
      expect(emailHref(failed)).toBe(expected);
    });

    it('leaves the email link plain without a law, or with a law value that is not a slug or id', () => {
      for (const search of ['/contact', '/contact?law=', '/contact?law=../admin', '/contact?law=a%20law']) {
        history.replaceState(null, '', search);
        globalThis.fetch = vi.fn();
        const el = Contact({ onNavigate: () => {} });

        expect(emailHref(el)).toBe('mailto:contact@murphys-laws.com');
        expect(globalThis.fetch).not.toHaveBeenCalled();
      }
    });

    it('writes the law into the subject and body of the email', () => {
      const href = lawContactMailto('https://murphys-laws.com/law/a-law', 'A "Law"');
      const params = new URLSearchParams(href.slice(href.indexOf('?') + 1));

      expect(href.startsWith('mailto:contact@murphys-laws.com?')).toBe(true);
      expect(params.get('subject')).toBe('About the law "A "Law""');
      expect(params.get('body')).toBe('Law: A "Law"\r\nPage: https://murphys-laws.com/law/a-law\r\n\r\n');
      expect(new URLSearchParams(lawContactMailto('https://murphys-laws.com/law/7').split('?')[1]).get('subject')).toBe('About a law');
    });
  });

});
