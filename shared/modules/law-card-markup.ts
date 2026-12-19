/**
 * The law page's above-the-fold markup: the breadcrumb and the law card. The static site build (web/scripts/ssg.ts)
 * and the backend's injected law page (a law added after the last build) both render it from here, so the two cannot
 * drift in markup. It matches the card the app renders after its API request (the law-detail template and the breadcrumb
 * component); a different card would be a later, larger largest contentful paint. Keep this module free of imports
 * except the shared escaper, law path and display-title helpers.
 */
import { escapeHtml } from './html-escape.ts';
import { lawPath } from './law-path.ts';
import { lawDisplayTitle } from './law-seo.ts';

export interface LawBreadcrumbItem {
  label: string;
  href?: string;
}

export interface LawCardInput {
  id: number | string;
  title?: string | null;
  text?: string | null;
  attributionName?: string | null;
  upvotes?: number;
  downvotes?: number;
}

export interface LawTrailLaw {
  id: number;
  slug?: string | null;
  title?: string | null;
  text?: string | null;
}

/**
 * The breadcrumb items after "Browse": the category (only when the law has both a category slug and a name, as in the
 * app; without a name there is no category crumb), the law a corollary belongs to, and the page itself. The app
 * (views/law-detail.ts) builds the same trail, so a corollary's trail is as wide before the app takes over as after.
 */
export function lawBreadcrumbTrail(law: LawTrailLaw, category: { slug?: string | null; name?: string | null }, parent: LawTrailLaw | null): LawBreadcrumbItem[] {
  const named = (item: LawTrailLaw) => ({ ...item, text: item.text ?? '' });
  return [
    ...(category.slug && category.name ? [{ label: category.name, href: `/category/${category.slug}` }] : []),
    ...(parent ? [{ label: lawDisplayTitle(named(parent)), href: lawPath(parent) }] : []),
    { label: parent ? lawDisplayTitle(named(law)) : law.title || "Murphy's Law" },
  ];
}

/** Wrap the first word of an already escaped heading in the accent span; a one-word heading is left as it is. */
export function accentFirstWord(escapedTitle: string): string {
  const words = escapedTitle.split(' ');
  if (words.length < 2) return escapedTitle;
  return `<span class="accent-text">${words[0]}</span> ${words.slice(1).join(' ')}`;
}

/** The breadcrumb the app renders on a law page. The last item is the page itself. */
export function renderLawBreadcrumb(trail: LawBreadcrumbItem[]): string {
  const separator = '<span class="breadcrumb-separator" aria-hidden="true"> › </span>';
  const items = [{ label: 'Browse', href: '/browse' }, ...trail].map((item, index, all) => {
    const content = index === all.length - 1
      ? `<span class="breadcrumb-current" aria-current="page">${escapeHtml(item.label)}</span>`
      : `<a class="breadcrumb-link" href="${escapeHtml(item.href ?? '')}">${escapeHtml(item.label)}</a>`;
    return `<li class="breadcrumb-item">${separator}${content}</li>`;
  });
  return `<nav class="breadcrumb" aria-label="Breadcrumb navigation">
        <ol class="breadcrumb-list">
          <li class="breadcrumb-item"><a href="/" class="breadcrumb-link"><span class="icon breadcrumb-icon" data-icon="home" aria-hidden="true"></span><span>Home</span></a></li>
          ${items.join('\n          ')}
        </ol>
      </nav>`;
}

/** The law card: title, law text, attribution and the (disabled until the app runs) vote, save and navigation buttons. */
export function renderLawCard(law: LawCardInput): string {
  const title = law.title || "Murphy's Law";
  const id = escapeHtml(String(law.id));
  const upvotes = Number.isFinite(law.upvotes) ? law.upvotes : 0;
  const downvotes = Number.isFinite(law.downvotes) ? law.downvotes : 0;
  return `<article class="card card--section law-detail-card section-card mb-12">
        <header class="card-header section-header">
          <h1 class="card-title section-title">${accentFirstWord(escapeHtml(title))}</h1>
        </header>
        <div class="card-body section-body">
          <blockquote class="law-text lod-quote-large">${escapeHtml(law.text || '')}</blockquote>
          ${law.attributionName ? `<p class="attribution lod-attrib">- ${escapeHtml(law.attributionName)}</p>` : ''}
        </div>
        <footer class="card-footer section-footer">
          <div class="left">
            <div class="vote-group" role="group" aria-label="Vote. Votes are anonymous; no login required.">
              <button type="button" class="vote-btn count-up" data-vote="up" disabled data-id="${id}" aria-label="Upvote this law">
                <span class="icon" data-icon="thumbUp" aria-hidden="true"></span>
                <span class="count-num" data-upvote-count>${upvotes}</span>
              </button>
              <button type="button" class="vote-btn count-down" data-vote="down" disabled data-id="${id}" aria-label="Downvote this law">
                <span class="icon" data-icon="thumbDown" aria-hidden="true"></span>
                <span class="count-num" data-downvote-count>${downvotes}</span>
              </button>
            </div>
            <div class="vote-group" role="group" aria-label="Favorites">
              <button type="button" class="vote-btn count-up" data-action="favorite" disabled data-id="${id}" data-favorite-btn data-law-text="${escapeHtml(law.text || '')}" data-law-title="${escapeHtml(law.title || '')}" aria-label="Save to favorites" data-tooltip="Save to favorites">
                <span class="icon" data-icon="bookmarkFilled" aria-hidden="true"></span>
                <span class="btn-text">Save</span>
                <span class="count-num"></span>
              </button>
            </div>
          </div>
          <div class="right">
            <button type="button" class="btn outline" data-action="random-law" disabled aria-label="Open a random law">
              <span class="icon" data-icon="refresh" aria-hidden="true"></span>
              <span class="btn-text">Random law</span>
            </button>
            <a href="/browse" class="btn">
              <span class="icon" data-icon="list" aria-hidden="true"></span>
              <span class="btn-text">Browse All Laws</span>
            </a>
          </div>
        </footer>
      </article>`;
}
