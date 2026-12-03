/**
 * Law page SEO metadata (title, description, schema headline).
 *
 * Shared by the web static site generator, the web client router and the backend fallback that
 * serves laws published after the last static build, so all three produce the same metadata.
 * Keep this module free of imports so every package can load it.
 */

/**
 * Truncate title to fit within 60 character limit for SEO
 * Accounts for the " - Murphy's Law Archive" suffix (23 chars)
 */
export function truncateTitle(title: string, suffix = " - Murphy's Law Archive"): string {
  const maxLength = 60;
  const maxTitleLength = maxLength - suffix.length;

  if (title.length <= maxTitleLength) {
    return title;
  }

  // Truncate and add ellipsis, ensuring we don't cut mid-word
  let truncated = title.substring(0, maxTitleLength - 3);
  const lastSpace = truncated.lastIndexOf(' ');
  if (lastSpace > 0 && lastSpace > maxTitleLength / 2) {
    truncated = truncated.substring(0, lastSpace);
  }
  return truncated + '...';
}

const SITE_TITLE_SUFFIX = " - Murphy's Law Archive";
/** What a phone result shows of a description. */
const MAX_DESCRIPTION_LENGTH = 120;
/** What a phone result shows of a title (a title past this is cut or rewritten by the search engine). */
const MAX_TITLE_LENGTH = 55;
/** A title may end on the last whole sentence that fills at least two fifths of the room; a description needs three fifths. */
const TITLE_SENTENCE_SHARE = 0.4;
const MAX_HEADLINE_LENGTH = 110;
const GENERIC_LAW_TITLES = new Set([
  "murphy's law",
  'murphys law',
  "murphy's laws",
  'corollary',
  'law',
  'untitled'
]);

export interface LawSeoInput {
  id: number | string;
  title?: string | null;
  text?: string | null;
  category_name?: string | null;
}

export interface LawSeo {
  /**
   * Full `<title>`, at most 55 characters: the law's name (plus " #id" when `disambiguateTitle` is set) and the site
   * name when all fit; otherwise the name alone, cut at a sentence or a word when it is too long, so the site name
   * never takes room from the law.
   */
  title: string;
  /** Meta description: the law text, ended at a sentence or a word to at most 120 characters (what a phone result shows). */
  description: string;
  /** Schema.org headline and breadcrumb name (at most 110 characters). */
  headline: string;
}

export interface LawSeoOptions {
  /** Append the law id to the title so it stays unique among laws with identical text. */
  disambiguateTitle?: boolean;
  /** Append the law id to the description so it stays unique among laws with identical text. */
  disambiguateDescription?: boolean;
}

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/**
 * Shorten text to at most `max` characters, cutting at a word boundary and appending an ellipsis.
 */
export function cutAtWord(value: string, max: number, ellipsis = true): string {
  const text = collapseWhitespace(value);
  if (text.length <= max) return text;
  const room = ellipsis ? max - 3 : max;
  let cut = text.substring(0, room);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > room / 2) cut = cut.substring(0, lastSpace);
  return `${cut.replace(/[\s.,;:!?-]+$/, '')}${ellipsis ? '...' : ''}`;
}

// Words a cut must not end on: "walking into..." says nothing, so the cut steps back past them.
const DANGLING_WORDS = new Set([
  'a', 'an', 'the', 'of', 'to', 'and', 'or', 'but', 'nor', 'in', 'on', 'at', 'for', 'with', 'by', 'from', 'into',
  'onto', 'over', 'as', 'than', 'that', 'which', 'who', 'whose', 'if', 'when', 'while', 'because', 'so', 'is',
  'are', 'was', 'were', 'be', 'been', 'am', 'will', 'would', 'can', 'could', 'should', 'may', 'might', 'do',
  'does', 'did', 'any', 'each', 'every', 'some', 'has', 'have', 'had', 'its', 'your', 'their', 'his', 'my', 'our', 'this', 'these', 'those'
]);
// Short forms whose full stop does not end a sentence
const NON_SENTENCE_ENDS = new Set(['e.g', 'i.e', 'vs', 'etc', 'mr', 'mrs', 'ms', 'dr', 'st', 'no', 'inc', 'jr', 'sr']);
const TRAILING_PUNCTUATION = /[\s.,;:!?\-\u2013\u2014([{"'\u201C\u2018]+$/;

/** The end of the last whole sentence that fits in `max`, or -1 when none ends past `minimum`. */
function lastSentenceEnd(text: string, max: number, minimum: number): number {
  let end = -1;
  const sentenceEnd = /[.!?]["')\]\u201D\u2019]?(?=\s|$)/g;
  for (let match = sentenceEnd.exec(text); match; match = sentenceEnd.exec(text)) {
    const stop = match.index + match[0].length;
    if (stop > max) break;
    const word = (text.slice(0, match.index + 1).split(/\s+/).pop() as string).replace(/^[("'\u201C]+/, '').toLowerCase();
    const bare = word.replace(/\.$/, '');
    if (stop >= minimum && !NON_SENTENCE_ENDS.has(bare) && bare.length > 1) end = stop;
  }
  return end;
}

/**
 * Shorten law text for a title or a description: the whole text when it fits; otherwise up to the last full sentence
 * that fits, when that keeps at least `sentenceShare` of the room (no ellipsis needed); otherwise up to the last word that fits. A word cut
 * never ends on punctuation ("well,...") or on a word that needs the next one ("walking into..."), and never leaves an
 * opened parenthesis or double quote unclosed (one that opens in the first nine characters is left, so the cut keeps something). `ellipsis` is false where something else follows the cut, such as a law id.
 */
export function cutForSnippet(value: string, max: number, ellipsis = true, sentenceShare = 0.6): string {
  const text = collapseWhitespace(value);
  if (text.length <= max) return text;

  const sentence = lastSentenceEnd(text, max, Math.ceil(max * sentenceShare));
  if (sentence > 0) return text.slice(0, sentence);

  const room = ellipsis ? max - 3 : max;
  let cut = text.slice(0, room);
  if (text.charAt(room) !== ' ') {
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > room / 2) cut = cut.slice(0, lastSpace);
    else if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  }
  for (;;) {
    cut = cut.replace(TRAILING_PUNCTUATION, '');
    // Stepping back may leave a bracket or quotation mark open (the punctuation above can be the closing one)
    const unclosed = cut.lastIndexOf('(');
    if (unclosed > 8 && unclosed > cut.lastIndexOf(')')) cut = cut.slice(0, unclosed);
    const quote = cut.lastIndexOf('"');
    if (quote > 8 && (cut.split('"').length - 1) % 2 === 1) cut = cut.slice(0, quote);
    cut = cut.replace(TRAILING_PUNCTUATION, '');
    const lastWord = cut.slice(cut.lastIndexOf(' ') + 1).toLowerCase();
    if (!cut.includes(' ') || !DANGLING_WORDS.has(lastWord)) break;
    cut = cut.slice(0, cut.lastIndexOf(' '));
  }
  return `${cut}${ellipsis ? '...' : ''}`;
}

/**
 * Laws titled "Murphy's Law" or "Corollary" carry no information of their own.
 */
export function isGenericLawTitle(title?: string | null): boolean {
  const normalized = collapseWhitespace(title || '').toLowerCase();
  return normalized === '' || GENERIC_LAW_TITLES.has(normalized);
}

function lawBaseName(law: LawSeoInput): string {
  const text = collapseWhitespace(law.text || '').replace(/[.!?:;,]+$/, '');
  if (!isGenericLawTitle(law.title)) return collapseWhitespace(law.title as string);
  return text || `Murphy's Law #${law.id}`;
}

/**
 * A short name for listing a law where the page title would be too long, such as a corollary card or the banner on a
 * corollary's page. Laws with a generic title ("Corollary", "Murphy's Law") are named from their text, the same way
 * their head title is, so a list of corollaries does not read "Corollary, Corollary, Corollary".
 */
export function lawDisplayTitle(law: LawSeoInput, max = 90): string {
  return cutAtWord(lawBaseName(law), max);
}

/**
 * The `<title>`: the law's name and the site name when both fit in 55 characters. The site name would leave about 32
 * characters for the law, so when it does not fit it is left out (the search engine shows the site name beside the
 * result from the site's WebSite data) and the law gets the whole width, cut at a sentence or a word only when it is longer still.
 */
function fitTitle(base: string, tag: string): string {
  const withSuffix = `${base}${tag}${SITE_TITLE_SUFFIX}`;
  if (withSuffix.length <= MAX_TITLE_LENGTH) return withSuffix;
  const alone = `${base}${tag}`;
  if (alone.length <= MAX_TITLE_LENGTH) return alone;
  // A title that ends on a whole sentence needs no full stop, and a short one may have room for the site name again
  const shortened = cutForSnippet(base, MAX_TITLE_LENGTH - tag.length, !tag, TITLE_SENTENCE_SHARE);
  // No lookbehind: this module is bundled for Safari versions that cannot parse one at run time
  const cut = `${/[^.]\.$/.test(shortened) ? shortened.slice(0, -1) : shortened}${tag}`;
  return `${cut}${SITE_TITLE_SUFFIX}`.length <= MAX_TITLE_LENGTH ? `${cut}${SITE_TITLE_SUFFIX}` : cut;
}

function buildLawDescription(law: LawSeoInput, disambiguate: boolean): string {
  // A law that is only a heading ("Gene Van Speed Law:") must not read as cut off
  let description = collapseWhitespace(law.text || '').replace(/[:;,]+$/, '');
  if (!description) {
    description = "A Murphy's Law from the Murphy's Law Archive.";
  } else {
    description = cutForSnippet(description, MAX_DESCRIPTION_LENGTH);
  }

  if (disambiguate) {
    const tag = ` (Law #${law.id})`;
    description = `${cutForSnippet(description, MAX_DESCRIPTION_LENGTH - tag.length, false)}${tag}`;
  }
  return description;
}

/**
 * Build the SEO title, description and schema headline for a law page.
 * Shared by the static site generator and the client router so both agree.
 */
export function buildLawSeo(law: LawSeoInput, options: LawSeoOptions = {}): LawSeo {
  const base = lawBaseName(law);
  // A disambiguated title ends in the id, so cut the text cleanly instead of adding an ellipsis before it
  const tag = options.disambiguateTitle ? ` #${law.id}` : '';
  return {
    // A named law may carry its own full stop ("Grey's law."), which has no place before " - Murphy's Law Archive"
    title: fitTitle(base.replace(/[.:;,]+$/, ''), tag),
    description: buildLawDescription(law, Boolean(options.disambiguateDescription)),
    headline: cutAtWord(base, MAX_HEADLINE_LENGTH)
  };
}

/**
 * Build SEO metadata for every law and disambiguate the ones whose title or description
 * would otherwise collide with another law.
 */
export function buildUniqueLawSeo(laws: LawSeoInput[]): Map<string, LawSeo> {
  const first = laws.map((law) => buildLawSeo(law));
  const titleCounts: Record<string, number> = {};
  const descriptionCounts: Record<string, number> = {};
  for (const seo of first) {
    titleCounts[seo.title] = (titleCounts[seo.title] || 0) + 1;
    descriptionCounts[seo.description] = (descriptionCounts[seo.description] || 0) + 1;
  }

  const result = new Map<string, LawSeo>();
  laws.forEach((law, index) => {
    const seo = first[index] as LawSeo;
    const disambiguateTitle = (titleCounts[seo.title] as number) > 1;
    const disambiguateDescription = (descriptionCounts[seo.description] as number) > 1;
    result.set(
      String(law.id),
      disambiguateTitle || disambiguateDescription
        ? buildLawSeo(law, { disambiguateTitle, disambiguateDescription })
        : seo
    );
  });
  return result;
}
