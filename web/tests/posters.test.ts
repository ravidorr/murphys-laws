import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { AMAZON_ASSOCIATE_DISCLOSURE } from '../src/utils/books.ts';
import {
  AMAZON_POSTERS,
  EAGER_PREVIEWS,
  POSTERS,
  POSTERS_PAGE_DESCRIPTION,
  POSTERS_PAGE_TITLE,
  PREVIEW_HEIGHT,
  PREVIEW_WIDTH,
  formatSize,
  previewPath,
  printPath,
  renderPostersPage,
  type AmazonPoster,
  type Poster
} from '../src/utils/posters.ts';
import { buildCatalog, lawFromSvg, nameFromTitle, writePreviews } from '../scripts/generate-poster-catalog.ts';
import { copyPrintPosters } from '../scripts/copy-print-posters.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const lawsDirectory = path.resolve(root, 'shared', 'data', 'murphys-laws');
const normalise = (text: string): string => text.toLowerCase().replace(/[‘’`´]/g, "'").replace(/\\/g, '').replace(/[“”]/g, '"').replace(/\s*[—–-]+\s*/g, ' - ').replace(/\s+/g, ' ');
const printDirectory = path.resolve(root, 'posters-output', 'png');
const previewDirectory = path.resolve(here, '..', 'public', 'posters', 'preview');

function render(posters?: readonly Poster[], amazon?: readonly AmazonPoster[]): HTMLElement {
  const container = document.createElement('div');
  container.innerHTML = renderPostersPage(posters, amazon);
  document.body.appendChild(container);
  return container;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the poster catalog', () => {
  const singles = POSTERS.filter((poster) => poster.kind === 'single');
  const collections = POSTERS.filter((poster) => poster.kind === 'collection');

  it('lists 39 single-law and 34 collection posters with distinct slugs', () => {
    expect(singles).toHaveLength(39);
    expect(collections).toHaveLength(34);
    expect(new Set(POSTERS.map((poster) => poster.slug)).size).toBe(POSTERS.length);
  });

  it('gives a single-law poster one law and a collection poster eight', () => {
    for (const poster of singles) expect(poster.law, poster.slug).toBeTruthy();
    for (const poster of collections) expect(poster.laws, poster.slug).toHaveLength(8);
  });

  it('has a print file and a preview for every poster, and nothing else', () => {
    for (const poster of POSTERS) {
      expect(fs.statSync(path.join(printDirectory, `${poster.slug}.png`)).size, poster.slug).toBe(poster.bytes);
      expect(fs.existsSync(path.join(previewDirectory, `${poster.slug}.webp`)), `run npm run posters in web/ (${poster.slug})`).toBe(true);
    }
    expect(fs.readdirSync(previewDirectory).sort()).toEqual(POSTERS.map((poster) => `${poster.slug}.webp`).sort());
  });

  it('matches what the generator builds from posters-output', () => {
    expect(buildCatalog()).toEqual(POSTERS);
  });

  it('uses laws that are in the archive, apart from the final full stop', () => {
    const archive = normalise(fs.readdirSync(lawsDirectory).filter((file) => file.endsWith('.md')).map((file) => fs.readFileSync(path.join(lawsDirectory, file), 'utf-8')).join('\n'));
    const text = [...singles.map((poster) => poster.law as string), ...collections.flatMap((poster) => poster.laws as string[])];
    const missing = text.filter((law) => !archive.includes(normalise(law).replace(/[.!?]$/, '')));
    // The posters carry proofread wording (spelling and punctuation) of these; any other difference is a mistake
    expect(missing).toEqual([
      'The customer can be thrown off the bus at any time, without any explanation.',
      'Hot rods are never seen, but often heard.',
      'Any helicopter pilot story that starts "There I was..." will be either true or false.',
      'Whichever side of the pump you park your car on, the tank lid will be on the other side.',
      'Tenants swear under oath that the window was broken when they moved in.'
    ]);
  });

  it('starts with the original laws and then lists the categories A to Z, a single-law poster before its collection', () => {
    expect(POSTERS.slice(0, 2).map((poster) => poster.slug)).toEqual(['laws-print', 'laws-collection-print']);
    const names = POSTERS.slice(2).filter((poster) => poster.kind === 'single').map((poster) => poster.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(POSTERS[2]?.kind).toBe('single');
    expect(POSTERS[3]?.name).toBe(POSTERS[2]?.name);
  });

  it('links every poster to a category that exists in the archive', () => {
    for (const poster of POSTERS) expect(fs.existsSync(path.join(lawsDirectory, `${poster.category}.md`)), poster.category).toBe(true);
  });

  it('has no Amazon poster until one is checked', () => {
    expect(AMAZON_POSTERS).toEqual([]);
  });
});

describe('the generator helpers', () => {
  it('turns a poster title into a category name', () => {
    expect(nameFromTitle("MURPHY'S 4X4 CAR LAWS poster (print)")).toBe('4x4 Car');
    expect(nameFromTitle("MURPHY'S LAWS collection poster (print)")).toBe('Original');
    expect(nameFromTitle("MURPHY'S LAWS poster (print)", 'Miscellaneous')).toBe('Miscellaneous');
    expect(nameFromTitle("MURPHY'S BUSHFIRE BRIGADE LAWS poster (print)")).toBe('Bushfire Brigade');
    expect(nameFromTitle("MURPHY'S LAWS OF THE ROAD LAWS poster (print)")).toBe('Laws of the Road');
  });

  it('reads the law from the SVG and decodes it', () => {
    expect(lawFromSvg('<text id="law" x="1"><tspan x="1">If you&apos;re early,</tspan><tspan x="1">the &amp; bus.</tspan></text>')).toBe("If you're early, the & bus.");
    expect(() => lawFromSvg('<svg/>')).toThrow('no law element');
  });

  it('names a poster without a title from its file name', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
    try {
      fs.mkdirSync(path.join(directory, 'svg'));
      fs.mkdirSync(path.join(directory, 'png'));
      fs.writeFileSync(path.join(directory, 'collection-laws-used.json'), '{}');
      fs.writeFileSync(path.join(directory, 'svg', 'old-clocks-laws-print.svg'), '<text id="law"><tspan x="1">Tick.</tspan></text>');
      fs.writeFileSync(path.join(directory, 'png', 'old-clocks-laws-print.png'), '');
      expect(buildCatalog(directory)).toEqual([{ slug: 'old-clocks-laws-print', kind: 'single', category: 'murphys-old-clocks-laws', name: 'Old Clocks', law: 'Tick.', bytes: 0 }]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails on a collection without laws', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
    try {
      fs.mkdirSync(path.join(directory, 'svg'));
      fs.mkdirSync(path.join(directory, 'png'));
      fs.writeFileSync(path.join(directory, 'collection-laws-used.json'), '{}');
      fs.writeFileSync(path.join(directory, 'svg', 'x-laws-collection-print.svg'), '<title>MURPHY\'S X LAWS collection poster (print)</title>');
      fs.writeFileSync(path.join(directory, 'png', 'x-laws-collection-print.png'), '');
      expect(() => buildCatalog(directory)).toThrow('no laws listed for x-laws-collection-print');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('writes a 600 px wide preview', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'previews-'));
    try {
      const source = path.join(directory, 'source');
      fs.mkdirSync(path.join(source, 'png'), { recursive: true });
      await sharp({ create: { width: 1200, height: 1800, channels: 3, background: '#ffffff' } }).png().toFile(path.join(source, 'png', 'a-print.png'));
      await writePreviews([{ slug: 'a-print', kind: 'single', category: 'murphys-a', name: 'A', law: 'x', bytes: 1 }], source, path.join(directory, 'nested'));
      const preview = await sharp(path.join(directory, 'nested', 'a-print.webp')).metadata();
      expect([preview.width, preview.height]).toEqual([PREVIEW_WIDTH, 900]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('copies the print files into dist/posters/print', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'print-src-'));
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'print-dist-'));
    try {
      fs.writeFileSync(path.join(source, 'a-print.png'), 'a');
      fs.writeFileSync(path.join(source, 'notes.txt'), 'x');
      expect(copyPrintPosters(source, dist)).toEqual(['a-print.png']);
      expect(fs.readFileSync(path.join(dist, 'posters', 'print', 'a-print.png'), 'utf-8')).toBe('a');
      expect(fs.existsSync(path.join(dist, 'posters', 'print', 'notes.txt'))).toBe(false);
    } finally {
      fs.rmSync(source, { recursive: true, force: true });
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe('formatting', () => {
  it('writes sizes in megabytes and builds the file paths', () => {
    expect(formatSize(1_640_000)).toBe('1.6 MB');
    expect(printPath({ slug: 'a' } as Poster)).toBe('/posters/print/a.png');
    expect(previewPath({ slug: 'a' } as Poster)).toBe('/posters/preview/a.webp');
  });
});

describe('the posters page', () => {
  it('has the title in title case with only the first word accented', () => {
    const page = render();
    expect(POSTERS_PAGE_TITLE).toBe("Murphy's Law Posters");
    expect(page.querySelector('h1')?.innerHTML).toBe('<span class="accent-text">Murphy\'s</span> Law Posters');
    expect(POSTERS_PAGE_DESCRIPTION).toContain('73 free printable posters');
  });

  it('explains how to print and how the posters may be used', () => {
    const page = render();
    expect(page.querySelector('#poster-print-heading')?.textContent).toBe('How to print');
    expect(page.querySelectorAll('.poster-help-list li').length).toBeGreaterThanOrEqual(4);
    expect(page.querySelector('.poster-help-note')?.textContent).toContain('Free for personal use');
    expect(page.querySelector('.lead')?.textContent).toContain('73 posters');
  });

  it('has two sections with a jump link each, singles first, with counts', () => {
    const page = render();
    expect(page.querySelectorAll('[data-kind="single"]')).toHaveLength(39);
    expect(page.querySelectorAll('[data-kind="collection"]')).toHaveLength(34);
    const links = [...page.querySelectorAll<HTMLAnchorElement>('.poster-jump-link')];
    expect(links.map((link) => link.textContent)).toEqual(['Single-law posters (39)', 'Collections (34)', 'How to print']);
    for (const link of links) expect(page.querySelector(link.getAttribute('href') as string), link.href).not.toBeNull();
    const headings = [...page.querySelectorAll('h2')].map((heading) => heading.textContent);
    expect(headings).toEqual(['Single-law posters', 'Collection posters', 'How to print']);
  });

  it('shows each poster with a preview, a text alternative, a download and a category link', () => {
    const page = render();
    for (const poster of POSTERS) {
      const item = page.querySelector(`[data-poster="${poster.slug}"]`) as Element;
      const image = item.querySelector('img') as HTMLImageElement;
      expect(image.getAttribute('src')).toBe(previewPath(poster));
      expect(image.getAttribute('alt')).toMatch(/^Poster/);
      expect(image.getAttribute('width')).toBe(String(PREVIEW_WIDTH));
      expect(image.getAttribute('height')).toBe(String(PREVIEW_HEIGHT));
      const download = item.querySelector('a[download]') as HTMLAnchorElement;
      expect(download.getAttribute('href')).toBe(printPath(poster));
      expect(download.getAttribute('type')).toBe('image/png');
      expect(download.querySelector('.visually-hidden')?.textContent).toContain(formatSize(poster.bytes));
      expect(item.querySelector(`a[href="/category/${poster.category}"]`), poster.slug).not.toBeNull();
      expect(item.querySelector('.poster-law') !== null).toBe(poster.kind === 'single');
    }
  });

  it('loads the first previews at once and the rest lazily, with the first at high priority', () => {
    const images = [...render().querySelectorAll('img')];
    expect(images).toHaveLength(73);
    images.forEach((image, index) => {
      expect(image.getAttribute('loading'), String(index)).toBe(index < EAGER_PREVIEWS ? 'eager' : 'lazy');
      expect(image.hasAttribute('fetchpriority')).toBe(index === 0);
    });
  });

  it('names the original category and the others by their category', () => {
    const page = render();
    expect(page.querySelector('[data-poster="laws-print"] .poster-title')?.textContent).toBe("Murphy's original laws");
    expect(page.querySelector('[data-poster="bus-laws-print"] .poster-title')?.textContent).toBe('Bus laws');
    expect(page.querySelector('[data-poster="bus-laws-collection-print"] img')?.getAttribute('alt')).toBe('Poster with 8 laws: Bus laws.');
  });

  it('escapes the text and has no inline style', () => {
    const page = render([{ slug: 'x', kind: 'single', category: 'murphys-x', name: 'A&B', law: '<script>"x"</script>', bytes: 1000 }]);
    expect(page.querySelector('script')).toBeNull();
    expect(page.innerHTML).toContain('&lt;script&gt;');
    expect(page.innerHTML).not.toContain('style=');
  });

  it('shows a message and no sections when there are no posters', () => {
    const page = render([]);
    expect(page.querySelector('.poster-empty')?.textContent).toContain('No posters');
    expect(page.querySelector('.poster-list')).toBeNull();
    expect(page.querySelector('.poster-jump')).toBeNull();
  });

  it('has no Amazon section, disclosure or outbound link while the Amazon list is empty', () => {
    const page = render();
    expect(page.querySelector('.poster-amazon')).toBeNull();
    expect(page.querySelector('[data-affiliate-disclosure]')).toBeNull();
    expect(page.querySelector('a[href^="http"]')).toBeNull();
  });

  it('shows Amazon posters under the disclosure, with the tag and sponsored links', () => {
    const page = render(POSTERS, [{ asin: '0843104287', title: 'A "poster" & more', seller: 'Some Seller' }, { asin: 'B00MWD7XSK', title: 'Another' }]);
    const disclosure = page.querySelector('[data-affiliate-disclosure]');
    expect(disclosure?.textContent).toContain(AMAZON_ASSOCIATE_DISCLOSURE);
    const first = page.querySelector('[data-amazon-poster]') as Element;
    expect(disclosure!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const links = [...page.querySelectorAll<HTMLAnchorElement>('a[href^="https://www.amazon.com/"]')];
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('rel')).toBe('sponsored noopener');
      expect(link.getAttribute('target')).toBe('_blank');
      expect(new URL(link.href).searchParams.get('tag')).toBe('murphyslawssi-20');
    }
    expect(page.querySelectorAll('.book-meta')).toHaveLength(1);
    expect(page.textContent).not.toMatch(/[$€£]\s?\d/);
  });
});
