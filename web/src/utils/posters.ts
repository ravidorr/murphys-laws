import { AMAZON_ASSOCIATE_DISCLOSURE, buildBookUrl, escapeHtml } from './books.ts';

export const POSTERS_PAGE_TITLE = "Murphy's Law Posters";
export const POSTERS_PAGE_DESCRIPTION = "Free printable Murphy's Law posters from the archive, as vector files that print sharply at any size.";

/** A poster the site draws itself: free to download, print and share. */
export interface OwnPoster {
  /** The file name, without extension: `/posters/<slug>.svg`. nginx and the service worker cache these files for a year, so a poster whose design changes gets a new slug. */
  slug: string;
  /** The law, as it reads in the archive. */
  text: string;
  /** Shown under the law and used as the poster's name. */
  name: string;
}

/** A poster sold on Amazon. The link is built from the ASIN, never stored. */
export interface AmazonPoster {
  asin: string;
  title: string;
  /** Only once verified against the Amazon page. */
  seller?: string;
}

// The four laws are copied from shared/data/murphys-laws/murphys-laws.md, the archive's own text.
export const OWN_POSTERS: readonly OwnPoster[] = [
  { slug: 'if-anything-can-go-wrong', name: "Murphy's Law", text: 'If anything can go wrong, it will.' },
  { slug: 'nature-sides-with-the-hidden-flaw', name: "Murphy's Law", text: 'Nature always sides with the hidden flaw.' },
  { slug: 'if-everything-seems-to-be-going-well', name: "Murphy's Law", text: 'If everything seems to be going well, you have overlooked something.' },
  { slug: 'things-go-from-bad-to-worse', name: "Murphy's Law", text: 'Left to themselves, things tend to go from bad to worse.' }
];

// Poster titles and ASINs go here once each has been checked on its Amazon page; the section is not rendered while empty.
export const AMAZON_POSTERS: readonly AmazonPoster[] = [];

/** Poster proportions: the ISO A-series ratio (1:√2), so one file fits A4, A3 or A2 without cropping (on Letter or Tabloid it gets margins). */
export const POSTER_WIDTH = 840;
export const POSTER_HEIGHT = 1188;

const POSTER_FONT = "'Work Sans', 'Helvetica Neue', Helvetica, Arial, sans-serif";
// MAX_LINE_CHARS x FONT_SIZE x ~0.6em must stay inside the frame (POSTER_WIDTH - 80); posters.test.ts checks it.
const MAX_LINE_CHARS = 14;
const FONT_SIZE = 84;
const LINE_HEIGHT = 104;

/** Breaks the text into lines of at most `max` characters; a word longer than `max` gets a line of its own. */
export function wrapText(text: string, max: number = MAX_LINE_CHARS): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && `${line} ${word}`.length > max) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export type PosterVariant = 'dark' | 'print';

export const POSTER_VARIANTS: readonly PosterVariant[] = ['dark', 'print'];

// The print variant is white with dark type: home and office printers cannot print to the edge and a full dark page
// uses a lot of ink. Contrast: #030213 on white and #4338ca on white both pass WCAG AA.
const PALETTES: Record<PosterVariant, { ground: string; frame: string; name: string; text: string; site: string }> = {
  dark: { ground: '#030213', frame: '#a5b4fc', name: '#a5b4fc', text: '#ffffff', site: '#c7d2fe' },
  print: { ground: '#ffffff', frame: '#030213', name: '#4338ca', text: '#030213', site: '#4b5563' }
};

/** The poster as a standalone SVG: the law in large type, the archive's name and address below. Dark ground, or white with dark type for `print`. */
export function renderPosterSvg(poster: OwnPoster, variant: PosterVariant = 'dark'): string {
  const colors = PALETTES[variant];
  const lines = wrapText(poster.text);
  const blockHeight = (lines.length - 1) * LINE_HEIGHT;
  const firstBaseline = Math.round(POSTER_HEIGHT / 2 - blockHeight / 2);
  const tspans = lines
    .map((line, index) => `<tspan x="${POSTER_WIDTH / 2}" y="${firstBaseline + index * LINE_HEIGHT}">${escapeHtml(line)}</tspan>`)
    .join('');
  const label = `${poster.name}: ${poster.text}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${POSTER_WIDTH} ${POSTER_HEIGHT}" role="img" aria-label="${escapeHtml(label)}">
<title>${escapeHtml(label)}</title>
<rect width="${POSTER_WIDTH}" height="${POSTER_HEIGHT}" fill="${colors.ground}"/>
<rect x="40" y="40" width="${POSTER_WIDTH - 80}" height="${POSTER_HEIGHT - 80}" fill="none" stroke="${colors.frame}" stroke-width="4"/>
<text x="${POSTER_WIDTH / 2}" y="190" fill="${colors.name}" font-family="${POSTER_FONT}" font-size="40" font-weight="600" letter-spacing="6" text-anchor="middle">${escapeHtml(poster.name.toUpperCase())}</text>
<text fill="${colors.text}" font-family="${POSTER_FONT}" font-size="${FONT_SIZE}" font-weight="700" text-anchor="middle">${tspans}</text>
<text x="${POSTER_WIDTH / 2}" y="${POSTER_HEIGHT - 120}" fill="${colors.site}" font-family="${POSTER_FONT}" font-size="32" text-anchor="middle">murphys-laws.com</text>
</svg>
`;
}

/** The dark poster is `<slug>.svg`, the print-friendly one `<slug>-print.svg`. */
export function posterPath(poster: OwnPoster, variant: PosterVariant = 'dark'): string {
  return `/posters/${poster.slug}${variant === 'print' ? '-print' : ''}.svg`;
}

function renderOwnPoster(poster: OwnPoster): string {
  const path = posterPath(poster);
  return `
            <li class="poster-item" data-poster="${escapeHtml(poster.slug)}">
              <img src="${path}" alt="Poster: ${escapeHtml(poster.text)}" class="poster-image" width="${POSTER_WIDTH / 2}" height="${POSTER_HEIGHT / 2}" loading="lazy" decoding="async">
              <a href="${posterPath(poster, 'print')}" class="btn poster-link" download>
                <span class="btn-text">Download, print-friendly<span class="visually-hidden"> (white background): ${escapeHtml(poster.text)} (SVG file)</span></span>
              </a>
              <a href="${path}" class="btn poster-link poster-link--secondary" download>
                <span class="btn-text">Download, dark<span class="visually-hidden"> (dark background): ${escapeHtml(poster.text)} (SVG file)</span></span>
              </a>
            </li>`;
}

function renderAmazonPoster(poster: AmazonPoster): string {
  const seller = poster.seller ? `<p class="book-meta">${escapeHtml(poster.seller)}</p>` : '';
  return `
            <li class="book-item" data-amazon-poster="${escapeHtml(poster.asin)}">
              <div class="book-details">
                <h3 class="book-title">${escapeHtml(poster.title)}</h3>
                ${seller}
                <a href="${buildBookUrl(poster.asin)}" class="btn book-link" target="_blank" rel="sponsored noopener">
                  <span class="btn-text">View on Amazon<span class="visually-hidden">: ${escapeHtml(poster.title)} (opens in a new tab)</span></span>
                </a>
              </div>
            </li>`;
}

function renderAmazonSection(posters: readonly AmazonPoster[]): string {
  if (posters.length === 0) return '';
  return `
          <section class="poster-amazon" aria-labelledby="amazon-posters-heading">
            <h2 id="amazon-posters-heading" class="poster-section-title">Posters on Amazon</h2>
            <p class="book-disclosure" data-affiliate-disclosure><strong>${escapeHtml(AMAZON_ASSOCIATE_DISCLOSURE)}</strong> These are affiliate links: they cost you nothing extra and help keep the archive running.</p>
            <ul class="book-list" aria-label="Murphy's Law posters on Amazon">${posters.map(renderAmazonPoster).join('')}
            </ul>
          </section>`;
}

/** The inside of the /posters page: the build prerenders it and the app renders the same markup. */
export function renderPostersPage(own: readonly OwnPoster[] = OWN_POSTERS, amazon: readonly AmazonPoster[] = AMAZON_POSTERS): string {
  return `
    <div class="container page">
      <h1 class="page-title mb-4" data-page-title="${escapeHtml(POSTERS_PAGE_TITLE)}"><span class="accent-text">Murphy's</span> Law Posters</h1>
      <article class="card card--content content-card">
        <header class="card-header content-header">
          <p class="lead">Free posters of the archive's laws. Each is a vector file (SVG), so it prints sharply at any size, from A4 to A2. Each comes with a white print-friendly version that saves ink and a dark one that suits a screen or a print shop. To print an SVG, open it in a web browser and choose Print.</p>
        </header>
        <div class="card-body">
          <h2 class="poster-section-title">Free to download</h2>
          <ul class="poster-list" aria-label="Free Murphy's Law posters">${own.map(renderOwnPoster).join('')}
          </ul>${renderAmazonSection(amazon)}
        </div>
      </article>
    </div>`;
}
