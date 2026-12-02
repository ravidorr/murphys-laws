import { describe, expect, it } from 'vitest';
import { buildAlternates, pagePath, renderHreflangLinks, renderSitemapAlternates } from './alternates.ts';
import { findLocale } from './locales.ts';

const es = findLocale('es')!;
const zh = findLocale('zh')!;

describe('alternates', () => {
  it('builds paths with and without a locale prefix', () => {
    expect(pagePath('examples/tech')).toBe('/examples/tech');
    expect(pagePath('examples/tech', es)).toBe('/es/examples/tech');
  });

  it('keeps the en and x-default pair for a page without translations', () => {
    expect(buildAlternates('https://x.test', 'about', [])).toEqual([
      { hreflang: 'en', href: 'https://x.test/about' },
      { hreflang: 'x-default', href: 'https://x.test/about' }
    ]);
  });

  it('puts each indexable translation between en and x-default, with the locale hreflang code', () => {
    const alternates = buildAlternates('https://x.test', 'about', [{ locale: zh, slug: 'about' }, { locale: es, slug: 'about' }]);
    expect(alternates.map((a) => a.hreflang)).toEqual(['en', 'zh-Hans', 'es', 'x-default']);
    expect(alternates[1]!.href).toBe('https://x.test/zh/about');
    expect(alternates[3]!.href).toBe('https://x.test/about');
  });

  it('renders link tags and sitemap alternates, and no sitemap alternates for the bare pair', () => {
    const pair = buildAlternates('https://x.test', 'about', []);
    const full = buildAlternates('https://x.test', 'about', [{ locale: es, slug: 'about' }]);
    expect(renderHreflangLinks(pair)).toBe('<link rel="alternate" hreflang="en" href="https://x.test/about">\n  <link rel="alternate" hreflang="x-default" href="https://x.test/about">');
    expect(renderSitemapAlternates(pair)).toBe('');
    expect(renderSitemapAlternates(full)).toContain('<xhtml:link rel="alternate" hreflang="es" href="https://x.test/es/about"/>');
    expect(renderSitemapAlternates(full).match(/xhtml:link/g)).toHaveLength(3);
  });
});
