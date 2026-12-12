// The build renders this page in Node, where there is no DOM, and a title also goes into an attribute (the cover's alt
// text), so the text is escaped here, quotes included, rather than with the DOM-based helper in sanitize.ts.
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Murphy's Laws' Amazon Associates tracking ID: every outbound book link carries it. */
export const AMAZON_ASSOCIATE_TAG = 'murphyslawssi-20';

/** The Associates disclosure shown on every page that carries affiliate links. Amazon's own wording is "I earn"; whether "we earn" is acceptable is still to be checked (see TODO.md). */
export const AMAZON_ASSOCIATE_DISCLOSURE = 'As an Amazon Associate we earn from qualifying purchases.';

export const BOOKS_PAGE_TITLE = "Murphy's Law Books";
export const BOOKS_PAGE_DESCRIPTION = "Arthur Bloch's Murphy's Law books, from the 1977 original to the 26th Anniversary Edition, with links to each on Amazon.";

export interface Book {
  /** The Amazon ASIN (for a printed book, its ISBN-10). The link is built from it, never stored. */
  asin: string;
  title: string;
  /** Only once verified against the book itself or a reliable bibliography. */
  author?: string;
  /** Shown with the year, and only when both are verified. */
  publisher?: string;
  year?: number;
  /** Only when known, for example "Kindle edition". */
  format?: string;
  /** The ISBN whose Open Library cover is shown. A Kindle edition has none, so it names the print edition it matches. */
  coverIsbn?: string;
  /** A very short personal review, one or two sentences. */
  review?: string;
}

// The titles, publishers and years of the first three entries come from the Wikipedia bibliography of Arthur Bloch
// (the ASIN is the ISBN-10 of the ISBN-13 listed there). The Kindle edition (`B00MWD7XSK`) is not in that bibliography:
// its title, author and cover are taken from the 2003 Perigee edition it appears to be, which is still to be confirmed
// (see TODO.md), so it carries no publisher or year. The last two titles are read from the Amazon links and not yet
// checked: `009944545X` is a UK imprint and `8183071112` an Indian edition, so they carry no author, publisher or
// year, and no cover (Open Library had none for either when last tried, 2026-12-10). Entries with a bibliography
// source come first, oldest first.
export const BOOKS: readonly Book[] = [
  { asin: '0843104287', coverIsbn: '0843104287', title: "Murphy's Law, and Other Reasons Why Things Go WRONG!", author: 'Arthur Bloch', publisher: 'Price Stern Sloan', year: 1977, review: 'The original, and still the sharpest: short, dry, and best in small doses. It starts to repeat if you read it straight through, but it is a fun, nostalgic read.' },
  { asin: '0843129689', coverIsbn: '0843129689', title: "The Complete Murphy's Law: A Definitive Collection", author: 'Arthur Bloch', publisher: 'Price Stern Sloan', year: 1990, review: 'All the early books in one place, with plenty to quote at the next committee meeting. It is a gag book, so dip in rather than read it cover to cover.' },
  { asin: '0399529306', coverIsbn: '0399529306', title: "Murphy's Law: 26th Anniversary Edition", author: 'Arthur Bloch', publisher: 'Perigee Books', year: 2003, format: 'Print edition', review: 'The one to get if you want the newer, tech-era rules next to the classics. Still a book for dipping into, not for reading in one sitting.' },
  { asin: 'B00MWD7XSK', coverIsbn: '0399529306', title: "Murphy's Law: 26th Anniversary Edition", author: 'Arthur Bloch', format: 'Kindle edition', review: 'The same book as the 26th Anniversary print edition, for the phone or e-reader. It suits short bursts well.' },
  { asin: '009944545X', title: "Murphy's Law: The Complete Collection", review: 'The UK paperback of the Complete collection. The same cynical one-liners, and the same advice: read a few pages at a time.' },
  { asin: '8183071112', title: "Murphy's Complete", review: 'Another Complete edition, with the same one-liners as the others. A good pick for a quick laugh, not for a long read.' }
];

/**
 * A cover from Open Library, found by ISBN. `default=false` makes a missing cover answer 404 instead of a blank
 * picture, so `hideMissingCovers` can drop it.
 */
export function buildCoverUrl(isbn: string): string {
  return `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-M.jpg?default=false`;
}

/** The product page of a book with the affiliate tag: no shortener and no click-tracking parameter. */
export function buildBookUrl(asin: string): string {
  return `https://www.amazon.com/dp/${encodeURIComponent(asin)}?tag=${AMAZON_ASSOCIATE_TAG}`;
}

function renderBook(book: Book): string {
  const published = book.publisher && book.year ? `${book.publisher}, ${book.year}` : '';
  const facts = [book.author, published].filter((part): part is string => Boolean(part));
  const factsText = facts.length > 0 ? `<span>${escapeHtml(facts.join(' \u00b7 '))}</span>` : '';
  const meta = factsText || book.format
    ? `<p class="book-meta">${factsText}${book.format ? ` <span class="book-format">${escapeHtml(book.format)}</span>` : ''}</p>`
    : '';
  const review = book.review ? `<p class="book-review">${escapeHtml(book.review)}</p>` : '';
  const cover = book.coverIsbn
    ? `<div class="book-cover-frame"><img src="${buildCoverUrl(book.coverIsbn)}" alt="Cover of ${escapeHtml(book.title)}" class="book-cover" width="120" height="180" loading="lazy" decoding="async" referrerpolicy="no-referrer"></div>`
    : '';
  // The format is part of the visible label, so two editions with one title can be told apart without a screen reader
  const label = book.format ? `View on Amazon (${escapeHtml(book.format)})` : 'View on Amazon';
  return `
            <li class="book-item${cover ? ' book-item--cover' : ''}" data-book="${escapeHtml(book.asin)}">
              ${cover}
              <div class="book-details">
                <h2 class="book-title">${escapeHtml(book.title)}</h2>
                ${meta}
                ${review}
                <a href="${buildBookUrl(book.asin)}" class="btn book-link" target="_blank" rel="sponsored noopener">
                  <span class="btn-text">${label}<span class="visually-hidden">: ${escapeHtml(book.title)} (opens in a new tab)</span></span>
                </a>
              </div>
            </li>`;
}

/**
 * The inside of the /books page. The build writes it into the prerendered page and the app renders the same
 * markup, so both show the disclosure and the links.
 */
export function renderBooksPage(books: readonly Book[] = BOOKS): string {
  return `
    <div class="container page">
      <h1 class="page-title mb-4" data-page-title="${escapeHtml(BOOKS_PAGE_TITLE)}"><span class="accent-text">Murphy's</span> Law Books</h1>
      <article class="card card--content content-card">
        <header class="card-header content-header">
          <p class="book-disclosure" data-affiliate-disclosure><strong>${escapeHtml(AMAZON_ASSOCIATE_DISCLOSURE)}</strong> These are affiliate links: they cost you nothing extra and help keep the archive running.</p>
          <p class="lead">Arthur Bloch put Murphy's Law and its corollaries into print, starting in 1977. These are the editions you can get on Amazon.</p>
        </header>
        <div class="card-body">
          <p class="small text-muted-fg book-note">The 26th Anniversary Edition appears twice because it is sold in print and as a Kindle edition.</p>
          <ul class="book-list" aria-label="Murphy's Law books">${books.map(renderBook).join('')}
          </ul>
        </div>
      </article>
    </div>`;
}

/**
 * Removes a cover that Open Library cannot supply, with its frame, so the tile shows no broken picture or gap. An
 * image error does not bubble, so the listener captures it; it returns a function that removes the listener.
 */
export function hideMissingCovers(root: HTMLElement): () => void {
  const onError = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLImageElement && target.classList.contains('book-cover')) {
      target.closest('.book-item')?.classList.remove('book-item--cover');
      (target.closest('.book-cover-frame') ?? target).remove();
    }
  };
  root.addEventListener('error', onError, true);
  return () => root.removeEventListener('error', onError, true);
}
