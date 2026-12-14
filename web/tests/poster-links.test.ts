import { describe, expect, it } from 'vitest';
import { getCategoryHubLinks, getLawDetailInternalLinks } from '../src/utils/internal-links.ts';
import { getCategoryPosterLink, getLawPosterLink, posterAnchor, posterLawKey } from '../src/utils/poster-links.ts';
import { POSTERS, renderPostersPage } from '../src/utils/posters.ts';

const singles = POSTERS.filter((poster) => poster.kind === 'single');
const page = renderPostersPage();

describe('poster links', () => {
  it('points every category that has a poster at its single-law tile on /posters', () => {
    for (const poster of singles) {
      const link = getCategoryPosterLink(poster.category);
      expect(link?.href, poster.category).toBe(`/posters#${posterAnchor(poster)}`);
      expect(page, poster.slug).toContain(`id="${posterAnchor(poster)}"`);
    }
  });

  it('has no link for a category without a poster', () => {
    expect(getCategoryPosterLink('murphys-golf-laws-no-such-category')).toBeNull();
    expect(getCategoryPosterLink('murphys-travel-laws')).not.toBeNull();
  });

  it('links a law that a single-law poster shows, whatever its case, quotes or final stop', () => {
    const poster = singles.find((entry) => entry.slug === 'laws-print')!;
    const expected = `/posters#${posterAnchor(poster)}`;
    expect(getLawPosterLink('Smile. Tomorrow will be worse.')?.href).toBe(expected);
    expect(getLawPosterLink('smile. tomorrow will be worse')?.href).toBe(expected);
  });

  it('does not link a law that is only on a collection poster, or has no text', () => {
    const collection = POSTERS.find((poster) => poster.kind === 'collection' && poster.laws?.some((law) => !singles.some((single) => posterLawKey(single.law as string) === posterLawKey(law))));
    const only = (collection?.laws ?? []).find((law) => !singles.some((single) => posterLawKey(single.law as string) === posterLawKey(law)));
    expect(only).toBeTruthy();
    expect(getLawPosterLink(only)).toBeNull();
    expect(getLawPosterLink(null)).toBeNull();
    expect(getLawPosterLink('')).toBeNull();
  });

  it('gives every single-law poster a distinct key', () => {
    expect(new Set(singles.map((poster) => posterLawKey(poster.law as string))).size).toBe(singles.length);
  });

  it('adds the poster link to the category hub and law page lists, after the existing links', () => {
    const hub = getCategoryHubLinks('murphys-travel-laws');
    expect(hub.at(-1)?.description).toBe('Print this category as a poster.');
    expect(hub.length).toBeGreaterThan(1);
    expect(getCategoryHubLinks('murphys-no-such-category').some((link) => link.href.startsWith('/posters'))).toBe(false);

    const withCategory = getLawDetailInternalLinks({ categorySlug: 'murphys-laws', categoryName: "Murphy's Laws", lawText: 'Smile. Tomorrow will be worse.' });
    expect(withCategory.at(-1)?.description).toBe('This law is available as a free printable poster.');
    const withoutCategory = getLawDetailInternalLinks({ lawText: 'Smile. Tomorrow will be worse.' });
    expect(withoutCategory.at(-1)?.href).toContain('/posters#');
    expect(getLawDetailInternalLinks({ categorySlug: 'murphys-laws', lawText: 'No poster has this law' }).some((link) => link.href.startsWith('/posters'))).toBe(false);
  });
});
