import { describe, it, expect, afterEach } from 'vitest';
import {
  AMAZON_ASSOCIATE_DISCLOSURE,
  AMAZON_ASSOCIATE_TAG,
  BOOKS,
  BOOKS_PAGE_DESCRIPTION,
  BOOKS_PAGE_TITLE,
  buildBookUrl,
  buildCoverUrl,
  hideMissingCovers,
  renderBooksPage,
  type Book
} from '../src/utils/books.ts';

function render(books?: readonly Book[]): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = renderBooksPage(books);
  document.body.appendChild(root);
  return root;
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the books list', () => {
  it('shows the page title in title case with only the first word accented', () => {
    const root = render();
    expect(BOOKS_PAGE_TITLE).toBe("Murphy's Law Books");
    expect(root.querySelector('h1')?.innerHTML).toBe('<span class="accent-text">Murphy\'s</span> Law Books');
  });

  // The issue asks for a short list of 3 to 6 titles; a longer one needs a different page layout
  it('has 3 to 6 titles, each with a distinct ASIN of 10 characters', () => {
    expect(BOOKS.length).toBeGreaterThanOrEqual(3);
    expect(BOOKS.length).toBeLessThanOrEqual(6);
    const asins = BOOKS.map((book) => book.asin);
    expect(new Set(asins).size).toBe(asins.length);
    for (const asin of asins) expect(asin).toMatch(/^(?:B[0-9A-Z]{9}|\d{9}[\dX])$/);
  });

  it('builds the product link from the ASIN and the tag, with no shortener and no tracking parameter', () => {
    expect(buildBookUrl('B00MWD7XSK')).toBe('https://www.amazon.com/dp/B00MWD7XSK?tag=murphyslawssi-20');
    expect(AMAZON_ASSOCIATE_TAG).toBe('murphyslawssi-20');
  });

  it('builds a cover link from the ISBN that answers 404 when Open Library has none', () => {
    expect(buildCoverUrl('0399529306')).toBe('https://covers.openlibrary.org/b/isbn/0399529306-M.jpg?default=false');
  });

  it('shows the author only for a book that has one verified', () => {
    const html = renderBooksPage([{ asin: '0000000000', title: 'No Author Book' }]);
    expect(html).toContain('No Author Book');
    expect(html).not.toContain('book-meta');
  });

  it('shows no cover and no cover layout for a book without a cover ISBN', () => {
    const root = render([{ asin: '0000000000', title: 'No Cover Book' }]);
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector('.book-cover-frame')).toBeNull();
    expect(root.querySelector('.book-item--cover')).toBeNull();
    expect(root.querySelector('a.book-link')).not.toBeNull();
  });

  it('encodes an unsafe ASIN or ISBN so it cannot change the link or add parameters', () => {
    expect(buildBookUrl('A&tag=x"')).toBe('https://www.amazon.com/dp/A%26tag%3Dx%22?tag=murphyslawssi-20');
    expect(buildCoverUrl('1/../2?x=y')).toBe('https://covers.openlibrary.org/b/isbn/1%2F..%2F2%3Fx%3Dy-M.jpg?default=false');
  });

  it('escapes the author, publisher, format and ASIN of a book', () => {
    const root = render([{ asin: '0000000000', title: 'T', author: '"A" & <i>B</i>', publisher: '<u>P</u>', year: 2001, format: '<s>F</s>' }]);
    expect(root.querySelector('i, u, s')).toBeNull();
    expect(root.querySelector('.book-meta')?.textContent).toContain('"A" & <i>B</i> \u00b7 <u>P</u>, 2001');
    expect(root.querySelector('.book-format')?.textContent).toBe('<s>F</s>');
  });
});

describe('the book reviews', () => {
  // The two editions read from the Amazon links only (title unverified, no author, year or cover) carry no review, so
  // an opinion that reads as firsthand does not sit above a sponsored link for a book nobody has checked
  it('gives every verified book a very short review, shown under its details, and the unverified editions none', () => {
    for (const book of BOOKS) {
      if (book.author) {
        expect(book.review, book.asin).toBeTruthy();
        expect(book.review!.length, book.asin).toBeLessThanOrEqual(200);
      } else {
        expect(book.review, book.asin).toBeUndefined();
      }
    }
    const root = render();
    expect(root.querySelectorAll('.book-details .book-review')).toHaveLength(BOOKS.filter((book) => book.review).length);
  });

  it('shows no review paragraph for a book without one, and escapes one that has one', () => {
    expect(renderBooksPage([{ asin: '0000000000', title: 'T' }])).not.toContain('book-review');
    const root = render([{ asin: '0000000000', title: 'T', review: '<b>Fun</b> & quick' }]);
    expect(root.querySelector('.book-review b')).toBeNull();
    expect(root.querySelector('.book-review')?.textContent).toBe('<b>Fun</b> & quick');
  });
});

describe('the books page', () => {
  it('opens with the Amazon Associates disclosure, before the first book', () => {
    const root = render();
    const disclosure = root.querySelector('[data-affiliate-disclosure]');
    expect(disclosure?.textContent).toContain(AMAZON_ASSOCIATE_DISCLOSURE);
    expect(AMAZON_ASSOCIATE_DISCLOSURE).toBe('As an Amazon Associate we earn from qualifying purchases.');
    const first = root.querySelector('[data-book]') as Element;
    expect(disclosure!.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has one card per book and one outbound link per card', () => {
    const root = render();
    expect(root.querySelectorAll('[data-book]')).toHaveLength(BOOKS.length);
    const links = [...root.querySelectorAll<HTMLAnchorElement>('a[href]')];
    expect(links).toHaveLength(BOOKS.length);
  });

  it('gives every outbound link the tag, sponsored and noopener, and no tracking parameter', () => {
    const root = render();
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const url = new URL(link.href);
      expect(url.origin).toBe('https://www.amazon.com');
      expect(url.pathname).toMatch(/^\/dp\/[0-9A-Z]{10}$/);
      expect([...url.searchParams.keys()]).toEqual(['tag']);
      expect(url.searchParams.get('tag')).toBe('murphyslawssi-20');
      expect(link.getAttribute('rel')).toBe('sponsored noopener');
    }
  });

  it('shows no price or rating, which Amazon forbids without its API', () => {
    const text = render().textContent as string;
    expect(text).not.toMatch(/[$€£]\s?\d/);
    expect(text).not.toMatch(/stars?\b|rating|reviews?/i);
  });

  it('gives each cover a text alternative and fixed dimensions, and loads it lazily', () => {
    const root = render();
    const covers = [...root.querySelectorAll<HTMLImageElement>('img.book-cover')];
    expect(covers.length).toBeGreaterThan(0);
    for (const cover of covers) {
      expect(cover.alt).toMatch(/^Cover of /);
      expect(cover.getAttribute('width')).toBe('120');
      expect(cover.getAttribute('height')).toBe('180');
      expect(cover.getAttribute('loading')).toBe('lazy');
      expect(cover.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(cover.src.startsWith('https://covers.openlibrary.org/b/isbn/')).toBe(true);
    }
  });

  it('escapes a title so it cannot add markup', () => {
    const root = render([{ asin: '0000000000', coverIsbn: '0000000000', title: '<b onmouseover="x">Bad</b> "quoted"' }]);
    expect(root.querySelector('b')).toBeNull();
    expect(root.querySelector('.book-title')?.textContent).toBe('<b onmouseover="x">Bad</b> "quoted"');
    expect(root.querySelector('img')?.getAttribute('alt')).toBe('Cover of <b onmouseover="x">Bad</b> "quoted"');
  });

  it('shows publisher and year only together, and the format as its own label', () => {
    const html = renderBooksPage([
      { asin: '0000000001', title: 'Both', author: 'A. Writer', publisher: 'Pub Co', year: 1999 },
      { asin: '0000000002', title: 'Year only', year: 1999 },
      { asin: '0000000003', title: 'Format', format: 'Kindle edition' }
    ]);
    expect(html).toContain('<span>A. Writer \u00b7 Pub Co, 1999</span>');
    expect(html.match(/1999/g)).toHaveLength(1);
    expect(html).toContain(' <span class="book-format">Kindle edition</span>');
  });

  it('puts the verified books first, oldest first, and the unchecked titles last', () => {
    const verified = BOOKS.filter((book) => book.year !== undefined);
    expect(verified.map((book) => book.year)).toEqual([...verified.map((book) => book.year)].sort((a, b) => (a ?? 0) - (b ?? 0)));
    const firstUnchecked = BOOKS.findIndex((book) => book.author === undefined);
    expect(BOOKS.slice(firstUnchecked).every((book) => book.author === undefined)).toBe(true);
  });

  it('titles each book with an h2 under the page h1, in a list', () => {
    const root = render();
    expect(root.querySelectorAll('h1')).toHaveLength(1);
    expect(root.querySelector('h3')).toBeNull();
    expect(root.querySelectorAll('ul.book-list > li.book-item h2.book-title')).toHaveLength(BOOKS.length);
  });

  it('names the book and the new tab in each link, after the visible label', () => {
    const root = render();
    for (const link of root.querySelectorAll<HTMLAnchorElement>('a.book-link')) {
      const hidden = link.querySelector('.visually-hidden') as HTMLElement;
      expect(link.textContent?.trim().startsWith('View on Amazon')).toBe(true);
      expect(hidden.textContent).toContain('(opens in a new tab)');
      expect(link.getAttribute('target')).toBe('_blank');
    }
    const kindle = root.querySelector('[data-book="B00MWD7XSK"] .visually-hidden');
    expect(kindle?.textContent).toBe(": Murphy's Law: 26th Anniversary Edition (opens in a new tab)");
    const labels = [...root.querySelectorAll('a.book-link')].map((link) => link.firstElementChild?.firstChild?.textContent);
    expect(new Set(labels).size).toBeGreaterThan(1);
    expect(root.querySelector('[data-book="B00MWD7XSK"] a.book-link')?.textContent).toContain('View on Amazon (Kindle edition)');
    expect(root.querySelector('[data-book="0399529306"] a.book-link')?.textContent).toContain('View on Amazon (Print edition)');
  });

  it('has a description that names the author and stays within 160 characters', () => {
    expect(BOOKS_PAGE_DESCRIPTION).toContain('Arthur Bloch');
    expect(BOOKS_PAGE_DESCRIPTION.length).toBeLessThanOrEqual(160);
  });
});

describe('hideMissingCovers', () => {
  it('removes a cover that failed to load and leaves the card and its link', () => {
    const root = render();
    const cover = root.querySelector('img.book-cover') as HTMLImageElement;
    const card = cover.closest('[data-book]') as HTMLElement;
    hideMissingCovers(root);
    cover.dispatchEvent(new Event('error'));
    expect(card.querySelector('img')).toBeNull();
    expect(card.querySelector('.book-cover-frame')).toBeNull();
    expect(card.querySelector('a[href]')).not.toBeNull();
  });

  it('removes a lone cover that has no frame, and drops the tile\'s cover layout with the frame', () => {
    const root = render();
    const tile = root.querySelector('.book-item--cover') as HTMLElement;
    hideMissingCovers(root);
    tile.querySelector('img')!.dispatchEvent(new Event('error'));
    expect(tile.classList.contains('book-item--cover')).toBe(false);
    const lone = document.createElement('img');
    lone.className = 'book-cover';
    root.appendChild(lone);
    lone.dispatchEvent(new Event('error'));
    expect(root.contains(lone)).toBe(false);
  });

  it('ignores an error from anything that is not a cover', () => {
    const root = render();
    const stray = document.createElement('img');
    root.appendChild(stray);
    hideMissingCovers(root);
    stray.dispatchEvent(new Event('error'));
    expect(root.contains(stray)).toBe(true);
    root.dispatchEvent(new Event('error'));
    expect(root.querySelectorAll('img.book-cover').length).toBeGreaterThan(0);
  });

  it('stops listening once the returned function is called', () => {
    const root = render();
    const stop = hideMissingCovers(root);
    stop();
    const cover = root.querySelector('img.book-cover') as HTMLImageElement;
    cover.dispatchEvent(new Event('error'));
    expect(root.contains(cover)).toBe(true);
  });
});
