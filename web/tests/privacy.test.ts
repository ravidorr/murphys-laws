import { describe, it, expect, vi } from 'vitest';
import { Privacy } from '../src/views/privacy.js';
import metadata from '../../shared/content/metadata.json';
import * as exportContext from '../src/utils/export-context.js';

describe('Privacy page', () => {
  it('renders privacy page element', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.tagName).toBe('DIV');
    expect(el.className).toContain('content-page');
  });

  it('shows page title', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Privacy Policy/);
  });

  it('displays last updated date', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Last updated:/);
    expect(el.textContent).toContain(metadata.privacy.lastUpdated);
  });

  it('shows What We Collect section', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/What We Collect/);
    expect(el.textContent).toMatch(/Information You Share/);
    expect(el.textContent).toMatch(/Activity Signals/);
  });

  it('shows How We Use Data section', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/How We Use Data/);
    expect(el.textContent).toMatch(/Operate the archive/);
    expect(el.textContent).toMatch(/Improve the experience/);
    expect(el.textContent).toMatch(/Keep things safe/);
  });

  it('contains Cookies & Analytics information', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Cookies & Analytics/);
    expect(el.textContent).toMatch(/does not set cookies of its own/);
  });

  it('discloses Pendo analytics collection, retention, and opt-out', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Pendo \/ Novus by Pendo analytics/);
    expect(el.textContent).toMatch(/random visitor ID/);
    expect(el.textContent).toMatch(/retained under each provider's terms/);
    expect(el.textContent).toMatch(/request an opt-out from Pendo analytics/);
  });

  it('discloses Google Analytics, Sentry and AdSense with their opt-outs', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Google Analytics 4/);
    expect(el.textContent).toMatch(/Google Analytics opt-out browser add-on/);
    expect(el.textContent).toMatch(/Sentry does not record your screen/);
    expect(el.textContent).toMatch(/Google's Ad Settings/);
    expect(el.textContent).toMatch(/Do Not Track/);
    expect(el.textContent).toContain('cookies "_ga" and "_ga_XG7G6KRP0E",');
    expect(el.textContent).toContain('cookies "__gads", "__gpi" and "__eoi".');
    expect(el.querySelector('em, strong')?.textContent ?? '').not.toMatch(/_/);
    expect(el.querySelector('a[href="https://tools.google.com/dlpage/gaoptout"]')).not.toBeNull();
    expect(el.querySelector('a[href="https://adssettings.google.com"]')).not.toBeNull();
    expect(el.querySelector('a[href="mailto:contact@murphys-laws.com"]')).not.toBeNull();
  });

  it('shows Third-Party Services section', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Third-Party Services/);
    expect(el.textContent).toMatch(/email delivery/);
  });

  it('contains Data Retention information', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Data Retention/);
  });

  it('shows Your Choices section', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Your Choices/);
    expect(el.textContent).toMatch(/Control submissions/);
    expect(el.textContent).toMatch(/Access information/);
    expect(el.textContent).toMatch(/Opt out/);
  });

  it('contains Security Practices information', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Security Practices/);
    expect(el.textContent).toMatch(/encryption/);
  });

  it('shows Global Visitors section', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Global Visitors/);
    expect(el.textContent).toMatch(/United States/);
  });

  it('has navigation link to contact page', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    const contactLink = el.querySelector('[data-nav="contact"]');
    expect(contactLink).toBeTruthy();
  });

  it('triggers onNavigate when clicking contact link', () => {
    let navigated = '';
    const el = Privacy({
      onNavigate: (page) => { navigated = page; }
    });

    const contactLink = el.querySelector('[data-nav="contact"]');
    expect(contactLink).toBeTruthy();
    (contactLink as HTMLElement).click();
    expect(navigated).toBe('contact');
  });

  it('prevents default behavior when clicking nav links', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    const contactLink = el.querySelector('[data-nav="contact"]');
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    const preventDefaultSpy = { called: false };

    Object.defineProperty(event, 'preventDefault', {
      value: () => { preventDefaultSpy.called = true; }
    });

    expect(contactLink).toBeTruthy();
    contactLink!.dispatchEvent(event);
    expect(preventDefaultSpy.called).toBe(true);
  });

  it('does not trigger onNavigate for non-nav elements', () => {
    let navigated = '';
    const el = Privacy({
      onNavigate: (page) => { navigated = page; }
    });

    const article = el.querySelector('article');
    expect(article).toBeTruthy();
    article!.click();
    expect(navigated).toBe('');
  });

  it('has proper semantic structure', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.querySelector('article')).toBeTruthy();
    expect(el.querySelector('header')).toBeTruthy();
    expect(el.querySelectorAll('section').length).toBeGreaterThan(0);
  });

  it('contains Updates section', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Updates/);
  });

  it('has Contact section at the end', () => {
    const el = Privacy({
      onNavigate: () => {}
    });

    expect(el.textContent).toMatch(/Contact/);
    expect(el.textContent).toMatch(/Send us a note/);
  });

  it('does not trigger onNavigate when clicking non-HTMLElement target', () => {
    let navigated = '';
    const el = Privacy({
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
    const el = Privacy({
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
    const el = Privacy({ onNavigate: () => {} }) as HTMLDivElement & { cleanup: () => void };

    el.cleanup();

    expect(clearExportContent).toHaveBeenCalledOnce();
  });

});
