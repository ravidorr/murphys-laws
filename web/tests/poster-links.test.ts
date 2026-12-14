import { describe, expect, it } from 'vitest';
import { getCategoryHubLinks, getLawDetailInternalLinks } from '../src/utils/internal-links.ts';
import { getCategoryPosterLink, getLawPosterLink, posterAnchor, posterLawKey } from '../src/utils/poster-links.ts';
import { POSTERS, renderPostersPage } from '../src/utils/posters.ts';

const singles = POSTERS.filter((poster) => poster.kind === 'single');
const page = renderPostersPage();

describe('poster links', () => {
  it('uses the anchor format /posters#poster-<slug>', () => {
    expect(getCategoryPosterLink('murphys-laws')?.href).toBe('/posters#poster-laws-print');
    expect(getCategoryPosterLink('murphys-4x4-car-laws')?.href).toBe('/posters#poster-cars-4x4-laws-print');
  });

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
    expect(getLawPosterLink('  Smile.   Tomorrow will be worse!  ')?.href).toBe(expected);
  });

  it('matches a law stored with its submitter credit, as the local archive build keeps it', () => {
    const poster = singles.find((entry) => entry.law === 'Pizza makes a complete meal, hot or cold.')!;
    expect(poster).toBeTruthy();
    expect(getLawPosterLink('Pizza makes a complete meal, hot or cold. Sent by John Hofstra.')?.href).toBe(`/posters#${posterAnchor(poster)}`);
    expect(posterLawKey('A law. Sent by A. Person\nand more')).toBe('a law');
  });

  it('ignores curly quotes, dash variants and spacing', () => {
    expect(posterLawKey('Murphy’s “law” — it  holds – always')).toBe('murphy\'s "law" - it holds - always');
    expect(posterLawKey('A`b´c ‘d’')).toBe("a'b'c 'd'");
  });

  it('does not link a law that is only on a collection poster, or has no text', () => {
    const collection = POSTERS.find((poster) => poster.kind === 'collection' && poster.laws?.some((law) => !singles.some((single) => posterLawKey(single.law as string) === posterLawKey(law))));
    const only = (collection?.laws ?? []).find((law) => !singles.some((single) => posterLawKey(single.law as string) === posterLawKey(law)));
    expect(only).toBeTruthy();
    expect(getLawPosterLink(only)).toBeNull();
    expect(getLawPosterLink(null)).toBeNull();
    expect(getLawPosterLink('')).toBeNull();
  });

  it('links a law whose poster sets it as "Title: text"', () => {
    const titled = singles.find((poster) => (poster.law as string).startsWith('The Least Credible Sentence in Conducting: '))!;
    expect(titled).toBeTruthy();
    expect(getLawPosterLink('One more time.', 'The Least Credible Sentence in Conducting')?.href).toBe(`/posters#${posterAnchor(titled)}`);
    expect(getLawPosterLink('One more time.', 'Some other title')).toBeNull();
    expect(getLawPosterLink('One more time.')).toBeNull();
  });

  it('gives a poster to every category that has a collection poster', () => {
    for (const collection of POSTERS.filter((poster) => poster.kind === 'collection')) {
      expect(singles.some((single) => single.category === collection.category), collection.slug).toBe(true);
    }
  });

  it('gives every single-law poster a distinct key', () => {
    expect(new Set(singles.map((poster) => posterLawKey(poster.law as string))).size).toBe(singles.length);
  });

  it('adds the poster link to the category hub and law page lists, after the existing links', () => {
    const hub = getCategoryHubLinks('murphys-travel-laws');
    expect(hub.at(-1)?.description).toBe('A poster of one law from this category.');
    expect(hub.length).toBeGreaterThan(1);
    expect(getCategoryHubLinks('murphys-no-such-category').some((link) => link.href.startsWith('/posters'))).toBe(false);

    const withCategory = getLawDetailInternalLinks({ categorySlug: 'murphys-travel-laws', categoryName: "Murphy's Travel Laws", lawText: 'Smile. Tomorrow will be worse.' });
    // Four links under the cap, then the poster link: the category link is never displaced
    expect(withCategory).toHaveLength(5);
    expect(withCategory.some((link) => link.href === '/category/murphys-travel-laws')).toBe(true);
    expect(withCategory.at(-1)?.description).toBe('This law is available as a free printable poster.');
    const withoutCategory = getLawDetailInternalLinks({ lawText: 'Smile. Tomorrow will be worse.' });
    expect(withoutCategory.at(-1)?.href).toBe('/posters#poster-laws-print');
    expect(getLawDetailInternalLinks({ categorySlug: 'murphys-laws', lawText: 'No poster has this law' }).some((link) => link.href.startsWith('/posters'))).toBe(false);
  });
});
