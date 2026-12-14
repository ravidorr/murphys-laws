import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AMAZON_ASSOCIATE_DISCLOSURE } from '../src/utils/books.ts';
import {
  AMAZON_POSTERS,
  OWN_POSTERS,
  POSTERS_PAGE_DESCRIPTION,
  POSTERS_PAGE_TITLE,
  POSTER_HEIGHT,
  POSTER_VARIANTS,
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

  it('has only well-formed Amazon posters', () => {
    const asins = AMAZON_POSTERS.map((poster) => poster.asin);
    expect(new Set(asins).size).toBe(asins.length);
    for (const poster of AMAZON_POSTERS) {
      expect(poster.asin).toMatch(/^(?:B[0-9A-Z]{9}|\d{9}[\dX])$/);
      expect(poster.title.trim()).not.toBe('');
      if (poster.seller !== undefined) expect(poster.seller.trim()).not.toBe('');
    }
  });

  it('has a page description that fits a search result and promises no Amazon section while there is none', () => {
    expect(POSTERS_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(160);
    if (AMAZON_POSTERS.length === 0) expect(POSTERS_PAGE_DESCRIPTION).not.toMatch(/amazon/i);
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
      // No fixed size, so a poster opened on its own scales to the printed page
      expect(svg.split('\n')[0]).not.toMatch(/\swidth=|\sheight=/);
      expect(svg).toContain('<title>');
      expect(svg).toContain('murphys-laws.com');
      // An estimate, not a measurement: 84px bold type is about 0.6em per character, and the frame leaves 760 units
      for (const line of wrapText(poster.text)) {
        expect(line.length, line).toBeLessThanOrEqual(14);
        expect(line.length * 84 * 0.6, line).toBeLessThan(POSTER_WIDTH - 80);
      }
    }
  });

  it('has a print variant with a white ground and dark type, and no fixed size', () => {
    const svg = renderPosterSvg(OWN_POSTERS[0] as OwnPoster, 'print');
    expect(svg).toContain('<rect width="840" height="1188" fill="#ffffff"/>');
    expect(svg).toContain('fill="#030213"');
    expect(svg.split('\n')[0]).not.toMatch(/\swidth=|\sheight=/);
    expect(posterPath(OWN_POSTERS[0] as OwnPoster, 'print')).toBe('/posters/if-anything-can-go-wrong-print.svg');
  });

  it('escapes the text', () => {
    const svg = renderPosterSvg({ slug: 'x', name: 'A&B', text: '<script>"x"</script>' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain('>A&amp;B<');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).toContain('aria-label="A&amp;B: &lt;script&gt;&quot;x&quot;&lt;/script&gt;"');
  });

  it('matches the files in public/posters, one per poster and nothing else', () => {
    const expected: string[] = [];
    for (const poster of OWN_POSTERS) {
      for (const variant of POSTER_VARIANTS) {
        const file = path.basename(posterPath(poster, variant));
        expected.push(file);
        expect(fs.readFileSync(path.join(publicPosters, file), 'utf-8'), `run npm run posters in web/ (${file})`).toBe(renderPosterSvg(poster, variant));
      }
    }
    expect(fs.readdirSync(publicPosters).sort()).toEqual(expected.sort());
  });

  it('is written by the generator', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'posters-'));
    try {
      const files = generatePosters(path.join(directory, 'nested'));
      expect(files).toHaveLength(OWN_POSTERS.length * POSTER_VARIANTS.length);
      expect(files.map((file) => path.basename(file))).toEqual(OWN_POSTERS.flatMap((poster) => POSTER_VARIANTS.map((variant) => path.basename(posterPath(poster, variant)))));
      for (const file of files) expect(fs.readFileSync(file, 'utf-8')).toContain('<svg');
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
      const links = [...item.querySelectorAll<HTMLAnchorElement>('a')];
      expect(links.map((link) => link.getAttribute('href'))).toEqual([posterPath(poster, 'print'), posterPath(poster, 'dark')]);
      for (const link of links) {
        expect(link.hasAttribute('download')).toBe(true);
        expect(link.querySelector('.visually-hidden')?.textContent).toContain(poster.text);
      }
      // The visible name tells the two files apart, so the accessible name starts with the visible one (WCAG 2.5.3)
      expect(links[0]?.textContent?.trim()).toMatch(/^Download, print-friendly/);
      expect(links[1]?.textContent?.trim()).toMatch(/^Download, dark/);
    }
  });

  it('has no Amazon section, disclosure or outbound link while the Amazon list is empty', () => {
    const root = render(OWN_POSTERS, []);
    expect(root.querySelector('.poster-amazon')).toBeNull();
    expect(root.querySelector('[data-affiliate-disclosure]')).toBeNull();
    expect(root.querySelector('a[href^="http"]')).toBeNull();
  });

  it('never skips a heading level', () => {
    for (const amazon of [[], [{ asin: '0843104287', title: 'A poster' }]]) {
      const levels = [...render(OWN_POSTERS, amazon).querySelectorAll('h1, h2, h3')].map((heading) => Number(heading.tagName.slice(1)));
      expect(levels[0]).toBe(1);
      levels.forEach((level, index) => { if (index > 0) expect(level - (levels[index - 1] as number)).toBeLessThanOrEqual(1); });
      document.body.innerHTML = '';
    }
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
