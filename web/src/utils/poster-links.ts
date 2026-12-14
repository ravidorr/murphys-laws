import { POSTERS, type Poster } from './posters.ts';
import type { InternalLink } from './internal-links.ts';

/** The id of a poster's tile on /posters: the target of the links into the page. */
export function posterAnchor(poster: Poster): string {
  return `poster-${poster.slug}`;
}

/** A law's text as the posters spell it: case, quotes, dashes, spacing and the final stop do not matter. */
export function posterLawKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*[—–-]+\s*/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]$/, '');
}

const SINGLE_POSTER_BY_CATEGORY = new Map<string, Poster>();
const SINGLE_POSTER_BY_LAW = new Map<string, Poster>();
for (const poster of POSTERS) {
  if (poster.kind !== 'single') continue;
  SINGLE_POSTER_BY_CATEGORY.set(poster.category, poster);
  SINGLE_POSTER_BY_LAW.set(posterLawKey(poster.law as string), poster);
}

/** The category's poster, if it has one: its single-law poster, which every category with a poster has. */
export function getCategoryPosterLink(categorySlug: string): InternalLink | null {
  const poster = SINGLE_POSTER_BY_CATEGORY.get(categorySlug);
  if (!poster) return null;
  return {
    href: `/posters#${posterAnchor(poster)}`,
    label: 'Free printable poster',
    description: 'Print this category as a poster.',
  };
}

/** A link to the poster of a law, only for the law that a single-law poster shows. */
export function getLawPosterLink(lawText: string | null | undefined): InternalLink | null {
  const poster = lawText ? SINGLE_POSTER_BY_LAW.get(posterLawKey(lawText)) : undefined;
  if (!poster) return null;
  return {
    href: `/posters#${posterAnchor(poster)}`,
    label: 'Free printable poster',
    description: 'This law is available as a free printable poster.',
  };
}
