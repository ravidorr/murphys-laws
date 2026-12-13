import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AMAZON_ASSOCIATE_DISCLOSURE } from '../src/utils/books.ts';
import {
  AMAZON_POSTERS,
  OWN_POSTERS,
  POSTERS_PAGE_TITLE,
  POSTER_HEIGHT,
  POSTER_WIDTH,
  posterPath,
  renderPosterSvg,
  renderPostersPage,
  wrapText,
  type AmazonPoster,
  type OwnPoster
} from '../src/utils/posters.ts';
import { generatePosters } from '../scripts/generate-posters.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const lawsFile = path.resolve(here, '..', '..', 'shared', 'data', 'murphys-laws', 'murphys-laws.md');
const publicPosters = path.resolve(here, '..', 'public', 'posters');

function render(own?: readonly OwnPoster[], amazon?: readonly AmazonPoster[]): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = renderPostersPage(own, amazon);
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the poster list', () => {
  it('has distinct slugs and texts', () => {
    expect(new Set(OWN_POSTERS.map((poster) => poster.slug)).size).toBe(OWN_POSTERS.length);
    expect(new Set(OWN_POSTERS.map((poster) => poster.text)).size).toBe(OWN_POSTERS.length);
    for (const poster of OWN_POSTERS) expect(poster.slug).toMatch(/^[a-z0-9-]+$/);
  });

  it('uses only laws that are in the archive', () => {
    const laws = fs.readFileSync(lawsFile, 'utf-8');
    for (const poster of OWN_POSTERS) expect(laws, poster.text).toContain(poster.text);
  });

  it('has no Amazon poster until one is checked', () => {
    expect(AMAZON_POSTERS).toEqual([]);
  });
});

describe('wrapText', () => {
  it('wraps at the limit and gives a long word a line of its own', () => {
    expect(wrapText('If anything can go wrong, it will.')).toEqual(['If anything', 'can go wrong,', 'it will.']);
    expect(wrapText('an extraordinarily long word', 10)).toEqual(['an', 'extraordinarily', 'long word']);
    expect(wrapText('   ')).toEqual([]);
  });
});

describe('the poster SVG', () => {
  it('is a labelled A-series poster that fits every line inside the frame', () => {
    expect(POSTER_HEIGHT / POSTER_WIDTH).toBeCloseTo(Math.SQRT2, 2);
    for (const poster of OWN_POSTERS) {
      const svg = renderPosterSvg(poster);
      expect(svg).toContain(`viewBox="0 0 ${POSTER_WIDTH} ${POSTER_HEIGHT}"`);
      expect(svg).toContain('role="img"');
      expect(svg).toContain('<title>');
      expect(svg).toContain('murphys-laws.com');
      // 84px bold type is about 0.6em per character; the frame leaves 760 units inside the border
      for (const line of wrapText(poster.text)) expect(line.length * 84 * 0.6, line).toBeLessThan(POSTER_WIDTH - 80);
    }
  });

  it('escapes the text', () => {
    const svg = renderPosterSvg({ slug: 'x', name: 'A&B', text: '<script>"x"</script>' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('>A&amp;B<');
    expect(svg).toContain('&lt;script&gt;');
  });

  it('matches the files in public/posters, one per poster and nothing else', () => {
    for (const poster of OWN_POSTERS) {
      expect(fs.readFileSync(path.join(publicPosters, `${poster.slug}.svg`), 'utf-8'), `run npm run posters in web/ (${poster.slug})`).toBe(renderPosterSvg(poster));
    }
    expect(fs.readdirSync(publicPosters).sort()).toEqual(OWN_POSTERS.map((poster) => `${poster.slug}.svg`).sort());
  });

  it('is written by the generator', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posters-'));
    try {
      const files = generatePosters(path.join(directory, 'nested'));
      expect(files).toHaveLength(OWN_POSTERS.length);
      for (const [index, file] of files.entries()) expect(fs.readFileSync(file, 'utf-8')).toBe(renderPosterSvg(OWN_POSTERS[index] as OwnPoster));
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('the posters page', () => {
  it('has the title in title case with only the first word accented', () => {
    const root = render();
    expect(POSTERS_PAGE_TITLE).toBe("Murphy's Law Posters");
    expect(root.querySelector('h1')?.innerHTML).toBe('<span class="accent-text">Murphy\'s</span> Law Posters');
  });

  it('shows each free poster with a text alternative, fixed size and a download link', () => {
    const root = render();
    const items = root.querySelectorAll('[data-poster]');
    expect(items).toHaveLength(OWN_POSTERS.length);
    for (const poster of OWN_POSTERS) {
      const item = root.querySelector(`[data-poster="${poster.slug}"]`) as Element;
      const image = item.querySelector('img') as HTMLImageElement;
      expect(image.getAttribute('src')).toBe(posterPath(poster));
      expect(image.getAttribute('alt')).toBe(`Poster: ${poster.text}`);
      expect(image.getAttribute('width')).toBe(String(POSTER_WIDTH / 2));
      expect(image.getAttribute('height')).toBe(String(POSTER_HEIGHT / 2));
      expect(image.getAttribute('loading')).toBe('lazy');
      const link = item.querySelector('a') as HTMLAnchorElement;
      expect(link.getAttribute('href')).toBe(posterPath(poster));
      expect(link.hasAttribute('download')).toBe(true);
      expect(link.querySelector('.visually-hidden')?.textContent).toContain(poster.text);
    }
  });

  it('has no Amazon section, disclosure or outbound link while the Amazon list is empty', () => {
    const root = render();
    expect(root.querySelector('.poster-amazon')).toBeNull();
    expect(root.querySelector('[data-affiliate-disclosure]')).toBeNull();
    expect(root.querySelector('a[href^="http"]')).toBeNull();
  });

  it('shows Amazon posters under the disclosure, with the tag and sponsored links', () => {
    const root = render(OWN_POSTERS, [{ asin: '0843104287', title: 'A "poster" & more', seller: 'Some Seller' }, { asin: 'B00MWD7XSK', title: 'Another' }]);
    const disclosure = root.querySelector('[data-affiliate-disclosure]');
    expect(disclosure?.textContent).toContain(AMAZON_ASSOCIATE_DISCLOSURE);
    const first = root.querySelector('[data-amazon-poster]') as Element;
    expect(disclosure!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = [...root.querySelectorAll<HTMLAnchorElement>('a[href^="https://www.amazon.com/"]')];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('rel')).toBe('sponsored noopener');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(new URL(link.href).searchParams.get('tag')).toBe('murphyslawssi-20');
    }
    expect(root.querySelectorAll('.book-meta')).toHaveLength(1);
    expect(root.textContent).toContain('A "poster" & more');
    expect(root.textContent).not.toMatch(/[$€£]\s?\d/);
  });
});
