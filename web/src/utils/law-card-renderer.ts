// Shared law card rendering utility
// Eliminates ~90 lines of duplicate HTML generation across multiple files

import { firstAttributionLine } from './attribution.ts';
import { escapeHtml, highlightSearchTerm } from './sanitize.ts';
import { getUserVote } from './voting.ts';
import { isFavorite } from './favorites.ts';
import { isFavoritesEnabled } from './feature-flags.ts';
import { renderShareButtonsHTML } from '../components/social-share.ts';
import { renderButtonHTML } from './button.ts';
import { lawPath } from '@shared/modules/law-path.ts';
import type { Law } from '../types/app.d.ts';

/**
 * Renders a law card with consistent HTML structure
 * @param {Object} law - Law object
 * @param {number} law.id - Law ID
 * @param {string} law.text - Law text
 * @param {string} law.title - Law title (optional)
 * @param {number} law.upvotes - Number of upvotes
 * @param {number} law.downvotes - Number of downvotes
 * @param {Object} options - Rendering options
 * @param {number} options.index - Index in list (for ranking)
 * @param {number} options.rankOffset - Offset for rank number (e.g., 1 for #1, #2, #3)
 * @param {string} options.searchQuery - Search query to highlight
 * @param {boolean} options.showLawPageCue - Show a link naming what the law page adds beyond the card
 * @returns {string} HTML string for law card
 */
interface LawCardOptions {
  index?: number;
  rankOffset?: number | null;
  searchQuery?: string;
  showLawPageCue?: boolean;
}

export function renderLawCard(law: Law, options: LawCardOptions = {}) {
  const {
    index = 0,
    rankOffset = null,
    searchQuery = '',
    showLawPageCue = false
  } = options;

  // Safely get vote counts
  const up = Number.isFinite(law.upvotes) ? law.upvotes : 0;
  const down = Number.isFinite(law.downvotes) ? law.downvotes : 0;

  // Get attribution
  const attribution = firstAttributionLine(law);

  // Get user's current vote
  const userVote = getUserVote(law.id);

  // Escape and optionally highlight text
  const safeId = escapeHtml(String(law.id));
  let safeTitle = law.title ? escapeHtml(law.title) : '';
  let safeText = escapeHtml(law.text || '');

  // Apply search highlighting if query provided
  if (searchQuery && searchQuery.trim()) {
    safeTitle = law.title ? highlightSearchTerm(law.title, searchQuery) : '';
    safeText = highlightSearchTerm(law.text, searchQuery);
  }

  const lawHref = escapeHtml(lawPath(law));
  const lawParam = lawHref.slice('/law/'.length);
  const lawLinkAttrs = `href="${lawHref}" class="law-card-link" data-nav="law" data-param="${lawParam}"`;
  const titleText = safeTitle ? `<strong>${safeTitle}:</strong> ${safeText}` : safeText;
  const titleContent = `<a ${lawLinkAttrs}>${titleText}</a>`;

  const rankMarkup = typeof rankOffset === 'number'
    ? `<span class="rank">#${index + rankOffset}</span>`
    : '';

  const plainTitle = law.title ? escapeHtml(law.title) : '';
  const plainText = escapeHtml(law.text || '');
  const ariaLabel = plainTitle ? `${plainTitle}: ${plainText}` : plainText;

  // Generate share buttons HTML
  const shareButtonsHtml = renderShareButtonsHTML({
    lawId: safeId,
    lawText: law.text || '',
    url: `${window.location.origin}${lawHref}`
  });

  // Generate favorite button HTML (only if feature enabled)
  const isFav = isFavoritesEnabled() && isFavorite(law.id);
  const favoriteTooltip = isFav ? 'Remove from favorites' : 'Add to favorites';
  const favoriteButtonHtml = isFavoritesEnabled()
    ? renderButtonHTML({
      variant: 'vote',
      direction: 'up', // Required for vote variant
      icon: 'bookmarkFilled',
      count: 0, // No count for favorites
      lawId: safeId,
      action: 'favorite',
      className: isFav ? 'favorited' : null,
      ariaLabel: favoriteTooltip,
      tooltip: favoriteTooltip,
    })
    : '';

  const categoryChip = law.category_slug && law.category_name
    ? `<a href="/category/${escapeHtml(law.category_slug)}" class="law-card-category" data-nav="category" data-param="${escapeHtml(law.category_slug)}">${escapeHtml(law.category_name)}</a>`
    : '';

  // The card already shows the whole law, so name what opening it adds: a corollary's page leads to the law it
  // belongs to, a law the list flags with has_editorial has an editorial note with its source, and every other law
  // page has the "In context" and "Source status" sections. Related laws are not promised because a law page can
  // have none yet, and origin is not promised because not every editorial note has an "Origin and history" section.
  const lawPageCueText = law.corollary_of_id
    ? 'See the law this corollary belongs to'
    : law.has_editorial
      ? 'Read the editorial note and its source'
      : 'See this law\'s context and source status';
  const lawPageCue = showLawPageCue
    ? `<p class="law-card-more"><a href="${lawHref}" class="law-card-more-link" data-nav="law" data-param="${lawParam}">${lawPageCueText}</a></p>`
    : '';

  // Return HTML string with keyboard accessibility (WCAG 2.1.1)
  return `
    <article class="law-card-mini" data-law-id="${safeId}" tabindex="0" role="article" aria-label="${ariaLabel}">
      <p class="law-card-text">
        ${rankMarkup}
        ${titleContent}
      </p>
      ${attribution ? `<p class="law-card-attrib">${attribution}</p>` : ''}
      ${categoryChip ? `<div class="law-card-categories">${categoryChip}</div>` : ''}
      ${lawPageCue}
      <div class="law-card-footer">
        <div class="law-card-footer-left">
          <div class="vote-group" role="group" aria-label="Vote. Votes are anonymous; no login required." data-tooltip="Upvote or downvote. Votes are anonymous; no login required.">
            ${renderButtonHTML({
    variant: 'vote',
    direction: 'up',
    icon: 'thumbUp',
    count: up,
    vote: 'up',
    lawId: safeId,
    className: userVote === 'up' ? 'voted' : null,
    ariaLabel: 'Upvote this law',
  })}
            ${renderButtonHTML({
    variant: 'vote',
    direction: 'down',
    icon: 'thumbDown',
    count: down,
    vote: 'down',
    lawId: safeId,
    className: userVote === 'down' ? 'voted' : null,
    ariaLabel: 'Downvote this law',
  })}
          </div>
          ${favoriteButtonHtml ? `<div class="vote-group" role="group" aria-label="Add to favorites">${favoriteButtonHtml}</div>` : ''}
        </div>
        ${shareButtonsHtml}
      </div>
    </article>
  `;
}

/**
 * Renders multiple law cards
 * @param {Array} laws - Array of law objects
 * @param {Object} options - Rendering options (same as renderLawCard)
 * @returns {string} HTML string for all law cards concatenated
 */
export function renderLawCards(laws: Law[], options: LawCardOptions = {}) {
  if (!Array.isArray(laws) || laws.length === 0) {
    return '';
  }

  return laws.map((law, index) => renderLawCard(law, { ...options, index })).join('');
}
