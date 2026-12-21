import type { LawEditorial } from '../types/app.d.ts';
// The DOM-free escape: the static site generator runs this module in Node, where sanitize.ts (which needs a
// `document`) cannot be used, and it also escapes quotes, which the href attributes below need.
import { escapeHtml } from '@shared/modules/html-escape.ts';
import { lawPath } from '@shared/modules/law-path.ts';
import type { LawPathInput } from '@shared/modules/law-path.ts';

/**
 * The origin and sources sections of a law page. The app (law-detail.ts) and the prerender (scripts/ssg.ts) both
 * build them here, and both leave out the "Source status" line of a law that has an origin section (the badge says
 * it), so the page looks the same before and after the app takes over. Each section is empty when the law has
 * nothing to put in it: a law without origin research keeps the page it has today.
 */

type OriginStatus = NonNullable<LawEditorial['origin_status']>;

/** The label of the origin badge. A law with no recorded status shows no badge. Typed so a new status needs a label. */
export const ORIGIN_STATUS_LABELS: Record<OriginStatus, string> = {
  documented: 'Origin documented',
  disputed: 'Origin disputed',
  unknown: 'Origin unknown'
};

type LawOrigin = Pick<LawEditorial, 'origin_status' | 'origin_summary' | 'origin_caveat' | 'earliest_known' | 'sources' | 'origin_assistant_written_at'>;

type LawEditorialNote = Pick<LawEditorial, 'reviewed_at' | 'source_label' | 'source_url' | 'editorial_assistant_written_at'>;

/**
 * The Contact page for one law: `/contact?law=<slug>` (or `?law=<id>` for a law with no slug yet), so the email link
 * there can name the law. The law page's "Send us a source" and "Report an issue" links both point here.
 */
export function lawContactPath(law: LawPathInput): string {
  return `/contact?law=${lawPath(law).slice('/law/'.length)}`;
}

/**
 * "Written <date> by an assistant; not yet checked by a person", or '' when the day is blank. The one wording for
 * both sections. An unchecked text must never read as reviewed, so this never says "Reviewed".
 */
function renderAssistantWrittenLine(writtenAt: string | undefined): string {
  const day = trimmedText(writtenAt);
  if (!day) return '';
  return `Written <time datetime="${escapeHtml(day)}">${escapeHtml(day)}</time> by an assistant; not yet checked by a person`;
}

/**
 * The line under the editorial note: who checked it, then its source. "Reviewed <date>" only when a person reviewed
 * the note (no editorial_assistant_written_at); otherwise the assistant-written line, and reviewed_at is not printed
 * because it is the day the text was written, not a review. The app and the prerender both build it here.
 */
export function renderEditorialNoteFooter(editorial: LawEditorialNote): string {
  const unchecked = renderAssistantWrittenLine(editorial.editorial_assistant_written_at);
  const status = unchecked || `Reviewed <time datetime="${escapeHtml(editorial.reviewed_at)}">${escapeHtml(editorial.reviewed_at)}</time>`;
  const label = escapeHtml(editorial.source_label);
  const source = /^https:\/\//.test(editorial.source_url)
    ? `<a href="${escapeHtml(editorial.source_url)}" rel="noopener noreferrer">${label}</a>`
    : label;
  return `${status} · ${source}`;
}

function originStatus(origin: LawOrigin): OriginStatus | null {
  const status = origin.origin_status;
  // Not Object.hasOwn: the modern bundle also runs on browsers that predate it (Safari before 15.4, Chrome before 93).
  return status !== undefined && Object.prototype.hasOwnProperty.call(ORIGIN_STATUS_LABELS, status) ? status : null;
}

/** The value trimmed, or '' when it is not a string: the API's data is not trusted to match its type. */
function trimmedText(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The "Origin and history" section, or an empty string when the law has no origin text. contactPath is where its
 * "Send us a source" link goes: the law's own Contact page address (lawContactPath) on a law page. The app swaps the
 * link's paragraph for the "Suggest a source" form; the prerendered page keeps the link.
 */
export function renderLawOriginSection(editorial: LawOrigin | undefined | null, contactPath = '/contact'): string {
  if (!editorial) return '';
  const status = originStatus(editorial);
  const summary = trimmedText(editorial.origin_summary);
  const earliest = trimmedText(editorial.earliest_known);
  const caveat = trimmedText(editorial.origin_caveat);
  if (status === null && !summary && !earliest && !caveat) return '';
  const unchecked = renderAssistantWrittenLine(editorial.origin_assistant_written_at);

  return `<section class="section card card--section section-card mb-12" data-law-origin aria-labelledby="law-origin-heading">
        <div class="section-header"><h2 id="law-origin-heading" class="section-title"><span class="accent-text">Origin</span> and history</h2></div>
        <div class="section-body">
          ${status ? `<p><span class="origin-status origin-status--${status}">${ORIGIN_STATUS_LABELS[status]}</span></p>` : ''}
          ${unchecked ? `<p class="small" data-law-origin-unchecked>${unchecked}.</p>` : ''}
          ${summary ? `<p>${escapeHtml(summary)}</p>` : ''}
          ${earliest ? `<p><strong>Earliest source we found:</strong> ${escapeHtml(earliest)}</p>` : ''}
          ${caveat ? `<p class="small">${escapeHtml(caveat)}</p>` : ''}
          <p class="small" data-suggest-source-slot><a href="${escapeHtml(contactPath)}" data-suggest-source-link>Send us a source</a>.</p>
        </div>
      </section>`;
}

/**
 * True when the law has an origin section. Its badge and "Send us a source" link replace the "Source status" line.
 * The link's paragraph is the slot the app swaps for the "Suggest a source" form; the prerendered page keeps the link.
 */
export function hasLawOriginSection(editorial: LawOrigin | undefined | null): boolean {
  return renderLawOriginSection(editorial) !== '';
}

/** The "Sources" section, or an empty string when the law lists none. */
export function renderLawSourcesSection(editorial: LawOrigin | undefined | null): string {
  if (!editorial) return '';
  // A source is shown only with a non-blank label, and as a link only when its address is https.
  const sources = (editorial.sources ?? []).filter((source) => trimmedText(source.label) !== '');
  if (sources.length === 0) return '';

  const items = sources.map((source) => {
    const label = escapeHtml(trimmedText(source.label));
    const name = /^https:\/\//.test(source.url)
      ? `<a href="${escapeHtml(source.url)}" rel="noopener noreferrer">${label}</a>`
      : label;
    const supports = trimmedText(source.supports);
    return `<li>${name}${supports ? ` <span class="small">${escapeHtml(supports)}</span>` : ''}</li>`;
  }).join('');

  return `<section class="section card card--section section-card mb-12" data-law-sources aria-labelledby="law-sources-heading">
        <div class="section-header"><h2 id="law-sources-heading" class="section-title"><span class="accent-text">Sources</span></h2></div>
        <div class="section-body"><ol class="law-sources">${items}</ol></div>
      </section>`;
}

/** Both sections, origin first. */
export function renderLawEnrichmentSections(editorial: LawOrigin | undefined | null, contactPath = '/contact'): string {
  return `${renderLawOriginSection(editorial, contactPath)}${renderLawSourcesSection(editorial)}`;
}
