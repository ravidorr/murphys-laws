import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { canonicalPathFor, createErrorState, updateSocialMetaTags, updateMetaDescription, updatePageMetadata } from '../src/utils/dom.ts';

describe('DOM utilities', () => {
  describe('createErrorState', () => {
    it('creates error element with default message', () => {
      const el = createErrorState();

      expect(el.className).toBe('error-state');
      expect(el.getAttribute('role')).toBe('alert');
      expect(el.getAttribute('aria-live')).toBe('assertive');
      expect(el.textContent).toContain('Something went wrong. Please try again.');
    });

    it('creates error element with custom message', () => {
      const el = createErrorState('Something went wrong!');

      expect(el.textContent).toContain('Something went wrong!');
    });
  });

  // Note: Loading functionality moved to web/src/components/loading.js
  // See web/tests/loading.test.js for loading component tests

  describe('updateSocialMetaTags', () => {
    beforeEach(() => {
      // Create a minimal head with meta tags
      document.head.innerHTML = `
        <meta property="og:title" content="">
        <meta property="og:description" content="">
        <meta property="og:url" content="">
        <meta property="og:image" content="">
        <meta property="twitter:title" content="">
        <meta property="twitter:description" content="">
        <meta property="twitter:url" content="">
        <meta property="twitter:image" content="">
      `;
    });

    afterEach(() => {
      document.head.innerHTML = '';
    });

    it('updates all meta tags when provided', () => {
      updateSocialMetaTags({
        title: 'Test Title',
        description: 'Test Description',
        url: 'https://test.com',
        image: 'https://test.com/image.png'
      });

      expect(document.querySelector('meta[property="og:title"]')!.getAttribute('content')).toBe('Test Title');
      expect(document.querySelector('meta[property="og:description"]')!.getAttribute('content')).toBe('Test Description');
      expect(document.querySelector('meta[property="og:url"]')!.getAttribute('content')).toBe('https://test.com');
      expect(document.querySelector('meta[property="og:image"]')!.getAttribute('content')).toBe('https://test.com/image.png');
      expect(document.querySelector('meta[property="twitter:title"]')!.getAttribute('content')).toBe('Test Title');
      expect(document.querySelector('meta[property="twitter:description"]')!.getAttribute('content')).toBe('Test Description');
      expect(document.querySelector('meta[property="twitter:url"]')!.getAttribute('content')).toBe('https://test.com');
      expect(document.querySelector('meta[property="twitter:image"]')!.getAttribute('content')).toBe('https://test.com/image.png');
      expect(document.title).toBe('Test Title');
    });

    it('updates only provided fields', () => {
      document.title = 'Original Title';
      updateSocialMetaTags({
        title: 'New Title',
        description: 'New Description'
      });

      expect(document.querySelector('meta[property="og:title"]')!.getAttribute('content')).toBe('New Title');
      expect(document.querySelector('meta[property="og:description"]')!.getAttribute('content')).toBe('New Description');
      expect(document.title).toBe('New Title');
    });

    it('handles missing meta tags gracefully', () => {
      document.head.innerHTML = '';

      expect(() => {
        updateSocialMetaTags({
          title: 'Test Title',
          description: 'Test Description',
          url: 'https://test.com',
          image: 'https://test.com/image.png'
        });
      }).not.toThrow();
    });

    it('does nothing when document is undefined (SSR)', () => {
      const g = globalThis as unknown as { document?: Document };
      const savedDocument = g.document;
      g.document = undefined;

      expect(() => {
        updateSocialMetaTags({
          title: 'Test Title'
        });
      }).not.toThrow();

      g.document = savedDocument;
    });

    it('skips updating when value is missing', () => {
      document.head.innerHTML = '<meta property="og:title" content="Original">';
      
      updateSocialMetaTags({
        title: undefined,
        description: undefined
      });

      expect(document.querySelector('meta[property="og:title"]')!.getAttribute('content')).toBe('Original');
    });
  });

  describe('updateMetaDescription', () => {
    beforeEach(() => {
      document.head.innerHTML = '<meta name="description" content="Original description">';
    });

    afterEach(() => {
      document.head.innerHTML = '';
    });

    it('updates the meta description content', () => {
      updateMetaDescription('New description');

      expect(document.querySelector('meta[name="description"]')!.getAttribute('content')).toBe('New description');
    });

    it('handles missing meta tag gracefully', () => {
      document.head.innerHTML = '';

      expect(() => {
        updateMetaDescription('Test description');
      }).not.toThrow();
    });

    it('does nothing when description is empty', () => {
      updateMetaDescription('');

      expect(document.querySelector('meta[name="description"]')!.getAttribute('content')).toBe('Original description');
    });

    it('does nothing when description is null', () => {
      updateMetaDescription(null as unknown as string);

      expect(document.querySelector('meta[name="description"]')!.getAttribute('content')).toBe('Original description');
    });

    it('does nothing when description is undefined', () => {
      updateMetaDescription(undefined as unknown as string);

      expect(document.querySelector('meta[name="description"]')!.getAttribute('content')).toBe('Original description');
    });

    it('does nothing when document is undefined (SSR)', () => {
      const g = globalThis as unknown as { document?: Document };
      const savedDocument = g.document;
      g.document = undefined;

      expect(() => {
        updateMetaDescription('Test description');
      }).not.toThrow();

      g.document = savedDocument;
    });
  });

  describe('updatePageMetadata', () => {
    beforeEach(() => {
      document.head.innerHTML = `
        <link rel="canonical" href="">
        <link rel="alternate" hreflang="en" href="">
        <meta name="description" content="">
        <meta property="og:type" content="">
        <meta property="og:title" content="">
        <meta property="og:description" content="">
        <meta property="og:url" content="">
        <meta property="og:image" content="">
      `;
    });

    it('normalizes a trailing slash and updates canonical metadata', () => {
      updatePageMetadata({
        title: 'Category',
        description: 'Category description',
        path: '/category/test/',
        type: 'article'
      });

      expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://murphys-laws.com/category/test');
      expect(document.querySelector('link[rel="alternate"]')?.getAttribute('href')).toBe('https://murphys-laws.com/category/test');
      expect(document.querySelector('meta[property="og:type"]')?.getAttribute('content')).toBe('article');
    });

    it('keeps a translation cluster as prerendered while its page is shown', () => {
      document.head.innerHTML = `
        <link rel="canonical" href="https://murphys-laws.com/es/about">
        <link rel="alternate" hreflang="en" href="https://murphys-laws.com/about">
        <link rel="alternate" hreflang="es" href="https://murphys-laws.com/es/about">
        <link rel="alternate" hreflang="x-default" href="https://murphys-laws.com/about">
      `;
      updatePageMetadata({ path: '/es/about' });
      const hrefs = Array.from(document.querySelectorAll('link[hreflang]')).map((l) => `${l.getAttribute('hreflang')} ${l.getAttribute('href')}`);
      expect(hrefs).toEqual([
        'en https://murphys-laws.com/about',
        'es https://murphys-laws.com/es/about',
        'x-default https://murphys-laws.com/about'
      ]);
    });

    it('drops the translation links and follows the new URL once the app navigates elsewhere', () => {
      document.head.innerHTML = `
        <link rel="canonical" href="https://murphys-laws.com/about">
        <link rel="alternate" hreflang="en" href="https://murphys-laws.com/about">
        <link rel="alternate" hreflang="es" href="https://murphys-laws.com/es/about">
        <link rel="alternate" hreflang="x-default" href="https://murphys-laws.com/about">
      `;
      updatePageMetadata({ path: '/browse' });
      const hrefs = Array.from(document.querySelectorAll('link[hreflang]')).map((l) => `${l.getAttribute('hreflang')} ${l.getAttribute('href')}`);
      expect(hrefs).toEqual(['en https://murphys-laws.com/browse', 'x-default https://murphys-laws.com/browse']);
    });

    it('drops one translation cluster when the app moves to another translated page', () => {
      document.head.innerHTML = `
        <link rel="canonical" href="https://murphys-laws.com/es/about">
        <link rel="alternate" hreflang="en" href="https://murphys-laws.com/about">
        <link rel="alternate" hreflang="es" href="https://murphys-laws.com/es/about">
        <link rel="alternate" hreflang="x-default" href="https://murphys-laws.com/about">
      `;
      updatePageMetadata({ path: '/es/privacy' });
      const hrefs = Array.from(document.querySelectorAll('link[hreflang]')).map((l) => l.getAttribute('hreflang'));
      expect(hrefs).toEqual(['en', 'x-default']);
    });

    it('drops translation links when the page has no canonical to compare with', () => {
      document.head.innerHTML = '<link rel="alternate" hreflang="es" href="https://murphys-laws.com/es/about">';
      updatePageMetadata({ path: '/es/about' });
      expect(document.querySelectorAll('link[hreflang]')).toHaveLength(0);
    });

    it('treats a trailing slash on the same translated page as no navigation', () => {
      document.head.innerHTML = `
        <link rel="canonical" href="https://murphys-laws.com/es/about">
        <link rel="alternate" hreflang="es" href="https://murphys-laws.com/es/about">
      `;
      updatePageMetadata({ path: '/es/about/' });
      expect(document.querySelectorAll('link[hreflang]')).toHaveLength(1);
    });

    it('preserves the root URL and allows omitted title and description', () => {
      document.title = 'Existing';
      updatePageMetadata({ path: '/' });

      expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe('https://murphys-laws.com/');
      expect(document.title).toBe('Existing');
      expect(document.querySelector('meta[name="description"]')?.getAttribute('content')).toBe('');
    });

    it('skips page metadata updates during server rendering', () => {
      const localThis: { originalDocument: Document | undefined } = { originalDocument: globalThis.document };
      (globalThis as unknown as { document: Document | undefined }).document = undefined;

      try {
        expect(() => updatePageMetadata({ path: '/server' })).not.toThrow();
      } finally {
        (globalThis as unknown as { document: Document | undefined }).document = localThis.originalDocument;
      }
    });
  });
});

describe('setRobotsMeta', () => {
  it('sets the robots meta content and ignores a missing tag', async () => {
    const { setRobotsMeta } = await import('../src/utils/dom.ts');
    setRobotsMeta('noindex, follow');
    document.head.innerHTML = '<meta name="robots" content="index, follow">';
    setRobotsMeta('noindex, follow');
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, follow');
    document.head.innerHTML = '';
  });

  describe('canonicalPathFor', () => {
    afterEach(() => {
      document.head.innerHTML = '';
    });

    function setCanonical(href: string) {
      document.head.innerHTML = `<link rel="canonical" href="${href}">`;
    }

    it('keeps the id URL the head names when a law is visited by slug', () => {
      setCanonical('https://murphys-laws.com/law/2375');
      expect(canonicalPathFor('/law/greys-law')).toBe('/law/2375');
      expect(canonicalPathFor('/law/greys-law/')).toBe('/law/2375');
    });

    it('follows the address when the head names no law id, or the address is not a slug visit', () => {
      setCanonical('https://murphys-laws.com/');
      expect(canonicalPathFor('/law/greys-law')).toBe('/law/greys-law');
      document.head.innerHTML = '';
      expect(canonicalPathFor('/law/greys-law')).toBe('/law/greys-law');
      setCanonical('https://murphys-laws.com/law/2375');
      expect(canonicalPathFor('/law/2375')).toBe('/law/2375');
      expect(canonicalPathFor('/browse')).toBe('/browse');
      expect(canonicalPathFor('/law/a/b')).toBe('/law/a/b');
    });
  });
});
