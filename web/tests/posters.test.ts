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
  printSvgPath,
  renderPostersPage,
  type AmazonPoster,
  type Poster
} from '../src/utils/posters.ts';
import { buildCatalog, lawFromSvg, nameFromTitle, writePreviews, type CatalogPoster } from '../scripts/generate-poster-catalog.ts';
import { copyPrintPosters } from '../scripts/copy-print-posters.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const lawsDirectory = path.resolve(root, 'shared', 'data', 'murphys-laws');
const normalise = (text: string): string => text.toLowerCase().replace(/[‘’`´]/g, "'").replace(/\\/g, '').replace(/[“”]/g, '"').replace(/\s*[—–-]+\s*/g, ' - ').replace(/\s+/g, ' ');
const postersDirectory = path.resolve(root, 'posters-output');
const printDirectory = path.join(postersDirectory, 'png');
const outlinedDirectory = path.join(postersDirectory, 'svg-outlined');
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

const singles = POSTERS.filter((poster) => poster.kind === 'single');
const collections = POSTERS.filter((poster) => poster.kind === 'collection');

describe('the poster catalog', () => {
  it('lists 39 single-law and 34 collection posters with distinct slugs', () => {
    // The one place the numbers are pinned: the page copy and the description say 73
    expect([singles.length, collections.length]).toEqual([39, 34]);
    expect(new Set(POSTERS.map((poster) => poster.slug)).size).toBe(POSTERS.length);
  });

  it('gives a single-law poster one law and a collection poster eight', () => {
    for (const poster of singles) expect(poster.law, poster.slug).toBeTruthy();
    for (const poster of collections) expect(poster.laws, poster.slug).toHaveLength(8);
  });

  it('has a print PNG, an outlined SVG and a preview for every poster, and nothing else', () => {
    for (const poster of POSTERS) {
      expect(fs.statSync(path.join(printDirectory, `${poster.slug}.png`)).size, poster.slug).toBe(poster.bytes);
      expect(fs.statSync(path.join(outlinedDirectory, `${poster.slug}.svg`)).size, poster.slug).toBe(poster.svgBytes);
      expect(fs.existsSync(path.join(previewDirectory, `${poster.slug}.webp`)), `run npm run posters in web/ (${poster.slug})`).toBe(true);
    }
    expect(fs.readdirSync(previewDirectory).sort()).toEqual(POSTERS.map((poster) => `${poster.slug}.webp`).sort());
    expect(fs.readdirSync(outlinedDirectory).sort()).toEqual(POSTERS.map((poster) => `${poster.slug}.svg`).sort());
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
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
    expect(POSTERS[2]?.kind).toBe('single');
    expect(POSTERS[3]?.name).toBe(POSTERS[2]?.name);
  });

  it('links every poster to a category page that exists', () => {
    // llms-full.txt names every category page by its slug; the category files keep old names for five of them
    const pages = fs.readFileSync(path.resolve(here, '..', 'public', 'llms-full.txt'), 'utf-8');
    for (const poster of POSTERS.filter((entry) => entry.category !== 'murphys-laws')) expect(pages, poster.category).toContain(poster.category);
    expect(POSTERS.filter((entry) => entry.category === 'murphys-laws').map((entry) => entry.name)).toEqual(['Original', 'Original']);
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

  it('removes the preview of a poster that is no longer listed, and rejects a file that is not 2:3', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'previews-'));
    try {
      const source = path.join(directory, 'source');
      const out = path.join(directory, 'out');
      fs.mkdirSync(path.join(source, 'png'), { recursive: true });
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, 'gone-print.webp'), 'old');
      await sharp({ create: { width: 200, height: 300, channels: 3, background: '#ffffff' } }).png().toFile(path.join(source, 'png', 'a-print.png'));
      await sharp({ create: { width: 200, height: 200, channels: 3, background: '#ffffff' } }).png().toFile(path.join(source, 'png', 'b-print.png'));
      const entry = (slug: string): CatalogPoster => ({ slug, kind: 'single', category: 'murphys-a', name: 'A', law: 'x', bytes: 1, svgBytes: 1 });
      await writePreviews([entry('a-print')], source, out);
      expect(fs.readdirSync(out)).toEqual(['a-print.webp']);
      await expect(writePreviews([entry('b-print')], source, out)).rejects.toThrow('b-print.png is 200 x 200 px, not 2:3');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('names the file in a poster that has no law, and rejects a collection with the wrong number of laws', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
    try {
      fs.mkdirSync(path.join(directory, 'svg'));
      fs.mkdirSync(path.join(directory, 'png'));
      fs.mkdirSync(path.join(directory, 'svg-outlined'));
      fs.writeFileSync(path.join(directory, 'collection-laws-used.json'), JSON.stringify({ 'x-laws': ['one'] }));
      fs.writeFileSync(path.join(directory, 'svg', 'x-laws-collection-print.svg'), '<title>X</title>');
      fs.writeFileSync(path.join(directory, 'png', 'x-laws-collection-print.png'), '');
      fs.writeFileSync(path.join(directory, 'svg-outlined', 'x-laws-collection-print.svg'), '');
      expect(() => buildCatalog(directory)).toThrow('x-laws-collection-print lists 1 laws, not 8');
      fs.rmSync(path.join(directory, 'svg', 'x-laws-collection-print.svg'));
      fs.writeFileSync(path.join(directory, 'svg', 'y-laws-print.svg'), '<title>Y</title>');
      fs.writeFileSync(path.join(directory, 'png', 'y-laws-print.png'), '');
      fs.writeFileSync(path.join(directory, 'svg-outlined', 'y-laws-print.svg'), '');
      expect(() => buildCatalog(directory)).toThrow('no law element in y-laws-print.svg');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('names a poster without a title from its file name', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
    try {
      fs.mkdirSync(path.join(directory, 'svg'));
      fs.mkdirSync(path.join(directory, 'png'));
      fs.mkdirSync(path.join(directory, 'svg-outlined'));
      fs.writeFileSync(path.join(directory, 'collection-laws-used.json'), '{}');
      fs.writeFileSync(path.join(directory, 'svg', 'old-clocks-laws-print.svg'), '<text id="law"><tspan x="1">Tick.</tspan></text>');
      fs.writeFileSync(path.join(directory, 'png', 'old-clocks-laws-print.png'), '');
      fs.writeFileSync(path.join(directory, 'svg-outlined', 'old-clocks-laws-print.svg'), '123');
      expect(buildCatalog(directory)).toEqual([{ slug: 'old-clocks-laws-print', kind: 'single', category: 'murphys-old-clocks-laws', name: 'Old Clocks', law: 'Tick.', bytes: 0, svgBytes: 3 }]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails on a collection without laws', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-'));
    try {
      fs.mkdirSync(path.join(directory, 'svg'));
      fs.mkdirSync(path.join(directory, 'png'));
      fs.mkdirSync(path.join(directory, 'svg-outlined'));
      fs.writeFileSync(path.join(directory, 'collection-laws-used.json'), '{}');
      fs.writeFileSync(path.join(directory, 'svg', 'x-laws-collection-print.svg'), '<title>MURPHY\'S X LAWS collection poster (print)</title>');
      fs.writeFileSync(path.join(directory, 'png', 'x-laws-collection-print.png'), '');
      fs.writeFileSync(path.join(directory, 'svg-outlined', 'x-laws-collection-print.svg'), '');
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
      await writePreviews([{ slug: 'a-print', kind: 'single', category: 'murphys-a', name: 'A', law: 'x', bytes: 1, svgBytes: 1 }], source, path.join(directory, 'nested'));
      const preview = await sharp(path.join(directory, 'nested', 'a-print.webp')).metadata();
      expect([preview.width, preview.height]).toEqual([PREVIEW_WIDTH, 900]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it('copies the print PNGs and the outlined SVGs into dist/posters/print', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'print-src-'));
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'print-dist-'));
    try {
      fs.mkdirSync(path.join(dist, 'posters', 'preview'), { recursive: true });
      fs.mkdirSync(path.join(source, 'png'));
      fs.mkdirSync(path.join(source, 'svg-outlined'));
      fs.writeFileSync(path.join(dist, 'posters', 'preview', 'a-print.webp'), 'p');
      fs.writeFileSync(path.join(source, 'png', 'a-print.png'), 'a');
      fs.writeFileSync(path.join(source, 'png', 'notes.txt'), 'x');
      fs.writeFileSync(path.join(source, 'svg-outlined', 'a-print.svg'), 's');
      expect(copyPrintPosters(source, dist, ['a-print'])).toEqual(['a-print.png', 'a-print.svg']);
      expect(fs.readFileSync(path.join(dist, 'posters', 'print', 'a-print.png'), 'utf-8')).toBe('a');
      expect(fs.readFileSync(path.join(dist, 'posters', 'print', 'a-print.svg'), 'utf-8')).toBe('s');
      expect(fs.existsSync(path.join(dist, 'posters', 'print', 'notes.txt'))).toBe(false);
    } finally {
      fs.rmSync(source, { recursive: true, force: true });
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });

  it('fails the build when a print PNG, an outlined SVG or a preview is missing, or the source folder is', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'print-src-'));
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'print-dist-'));
    try {
      fs.mkdirSync(path.join(dist, 'posters', 'preview'), { recursive: true });
      fs.mkdirSync(path.join(source, 'png'));
      fs.mkdirSync(path.join(source, 'svg-outlined'));
      fs.writeFileSync(path.join(source, 'png', 'a-print.png'), 'a');
      fs.writeFileSync(path.join(source, 'svg-outlined', 'a-print.svg'), 's');
      expect(() => copyPrintPosters(source, dist, ['a-print', 'b-print'])).toThrow(/Print PNGs.*b-print/);
      expect(() => copyPrintPosters(source, dist, ['a-print', 'b-print'])).toThrow(/Outlined SVGs.*b-print/);
      expect(() => copyPrintPosters(source, dist, ['a-print'])).toThrow(/Previews.*a-print/);
      expect(() => copyPrintPosters(path.join(source, 'nowhere'), dist, ['a-print'])).toThrow('Run npm run posters');
      expect(fs.existsSync(path.join(dist, 'posters', 'print'))).toBe(false);
    } finally {
      fs.rmSync(source, { recursive: true, force: true });
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });

  it('copies exactly the catalog by default', () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'print-dist-'));
    try {
      fs.cpSync(previewDirectory, path.join(dist, 'posters', 'preview'), { recursive: true });
      const expected = POSTERS.flatMap((poster) => [`${poster.slug}.png`, `${poster.slug}.svg`]);
      expect(copyPrintPosters(postersDirectory, dist).sort()).toEqual(expected.sort());
    } finally {
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });

});

describe('formatting', () => {
  it('writes sizes in megabytes and builds the file paths', () => {
    expect(formatSize(1_640_000)).toBe('1.6 MB');
    expect(printPath({ slug: 'a' } as Poster)).toBe('/posters/print/a.png');
    expect(printSvgPath({ slug: 'a' } as Poster)).toBe('/posters/print/a.svg');
    expect(previewPath({ slug: 'a' } as Poster)).toBe('/posters/preview/a.webp');
  });
});

describe('the posters page', () => {
  it('has the title in title case with only the first word accented', () => {
    const page = render();
    expect(POSTERS_PAGE_TITLE).toBe("Murphy's Law Posters");
    expect(page.querySelector('h1')?.innerHTML).toBe('<span class="accent-text">Murphy\'s</span> Law Posters');
    expect(POSTERS_PAGE_DESCRIPTION).toContain(`${POSTERS.length} free printable posters`);
  });

  it('explains how to print and how the posters may be used', () => {
    const page = render();
    expect(page.querySelector('#poster-print-heading')?.textContent).toBe('How to print');
    expect(page.querySelectorAll('.poster-help-list li').length).toBeGreaterThanOrEqual(4);
    expect(page.querySelector('#poster-credit-heading')?.textContent).toBe('Use and credit');
    const credit = page.querySelector('[aria-labelledby="poster-credit-heading"]')?.textContent as string;
    expect(credit).toContain('free for any use, including selling prints, under CC0 1.0');
    expect(credit).not.toMatch(/personal use|do not sell/i);
    expect(credit).toContain('Noto Emoji by Google, licensed under Apache 2.0');
    expect(page.querySelector('.poster-help-note')).toBeNull();
    expect(page.querySelector('.lead')?.textContent).toBe('Free to download and print posters. Each is a 2:3 PNG or SVG on a white background, made for a 24 x 36 inches poster.');
  });

  it('has two sections with a jump link each, singles first, with counts', () => {
    const page = render();
    expect(page.querySelectorAll('[data-kind="single"]')).toHaveLength(singles.length);
    expect(page.querySelectorAll('[data-kind="collection"]')).toHaveLength(collections.length);
    const links = [...page.querySelectorAll<HTMLAnchorElement>('.poster-jump-link')];
    expect(links.map((link) => link.textContent)).toEqual([`Single-law posters (${singles.length})`, `Collections (${collections.length})`, 'How to print']);
    for (const link of links) expect(page.querySelector(link.getAttribute('href') as string), link.href).not.toBeNull();
    const headings = [...page.querySelectorAll('h2')].map((heading) => heading.textContent);
    expect(headings).toEqual(['Single-law posters', 'Collection posters', 'How to print', 'Use and credit']);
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
      const [download, svgDownload] = [...item.querySelectorAll<HTMLAnchorElement>('a[download]')] as [HTMLAnchorElement, HTMLAnchorElement];
      expect(item.querySelectorAll('a[download]')).toHaveLength(2);
      expect(download.getAttribute('href')).toBe(printPath(poster));
      expect(download.getAttribute('type')).toBe('image/png');
      expect(download.querySelector('.visually-hidden')?.textContent).toContain(formatSize(poster.bytes));
      expect(svgDownload.getAttribute('href')).toBe(printSvgPath(poster));
      expect(svgDownload.getAttribute('type')).toBe('image/svg+xml');
      expect(svgDownload.querySelector('.visually-hidden')?.textContent).toContain(formatSize(poster.svgBytes));
      expect(item.querySelector(`a[href="/category/${poster.category}"]`), poster.slug).not.toBeNull();
      expect(item.querySelector('.poster-law')).toBeNull();
      expect(item.querySelector('.poster-kind')).toBeNull();
      expect(item.querySelector('.poster-download-label')?.textContent).toBe(`Download the ${item.querySelector('.poster-title')?.textContent} poster`);
      expect([...item.querySelectorAll('a[download]')].map((link) => (link.firstChild as Text).data)).toEqual(['PNG', 'SVG']);
    }
  });

  it('loads the first previews at once and the rest lazily, with the first at high priority', () => {
    const images = [...render().querySelectorAll('img')];
    expect(images).toHaveLength(POSTERS.length);
    images.forEach((image, index) => {
      expect(image.getAttribute('loading'), String(index)).toBe(index < EAGER_PREVIEWS ? 'eager' : 'lazy');
      expect(image.hasAttribute('fetchpriority')).toBe(index === 0);
    });
  });

  it('names the original category and the others by their category', () => {
    const page = render();
    expect(page.querySelector('[data-poster="laws-print"] .poster-title')?.textContent).toBe("Murphy's original laws");
    expect(page.querySelector('[data-poster="bus-laws-print"] .poster-title')?.textContent).toBe('Bus laws');
    expect(page.querySelector('[data-poster="bus-laws-collection-print"] .poster-title')?.textContent).toBe('Bus laws collection');
    expect(page.querySelector('[data-poster="laws-collection-print"] .poster-title')?.textContent).toBe("Murphy's original laws collection");
    expect(page.querySelector('[data-poster="bus-laws-collection-print"] img')?.getAttribute('alt')).toBe('Poster with 8 laws: Bus laws.');
  });

  it('says which poster a button and a category link belong to, in the text people see', () => {
    const page = render();
    const names = [...page.querySelectorAll('.poster-download-label')].map((text) => text.textContent);
    expect(new Set(names).size).toBe(POSTERS.length);
    for (const name of ['Bus laws', 'Bus laws collection']) expect(names).toContain(`Download the ${name} poster`);
    for (const link of page.querySelectorAll('a[download]')) expect(link.querySelector('.visually-hidden')?.textContent).toMatch(/^, download the .+ poster, about /);
    expect(page.querySelector('[data-poster="bus-laws-print"] .poster-category-link')?.textContent).toBe('See the bus laws');
    expect(page.querySelector('[data-poster="bus-laws-collection-print"] .poster-category-link')?.textContent).toBe('More bus laws');
    expect(page.querySelector('[data-poster="laws-print"] .poster-category-link')?.textContent).toBe('See the original laws');
  });

  it('escapes the text and has no inline style', () => {
    const page = render([{ slug: 'x', kind: 'single', category: 'murphys-x', name: '<script>"x"</script>', law: 'A&B', bytes: 1000, svgBytes: 500 }]);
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
