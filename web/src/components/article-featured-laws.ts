// Article archive block: a button row into the archive under an article's title,
// plus an optional next step, three vote-able laws from the article's featured
// category and a Submit button after the article.

import { fetchLaws } from '../utils/api.ts';
import { createLawListSection } from './law-list-section.ts';
import { WIDGET_CARD_COUNT } from '../utils/constants.ts';
import { addCopyActionListeners } from '../utils/copy-actions.ts';
import {
  getArticleArchiveLinks,
  renderArticleEndLink,
  renderArticleFeaturedLawsActions,
  renderArticleNextSteps,
  renderArticleSubmitAction,
  type ArticleArchiveLinks
} from '@utils/internal-links.ts';
import { trackPendoEvent } from '@utils/pendo.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import type { ContentPage } from '@utils/markdown-content.ts';
import type { OnNavigate } from '../types/app.d.ts';

/**
 * Creates the featured-laws card shown after an article. Voting, sharing and
 * favorites work like every other law list; the card hides itself when the
 * category has no laws or the request fails.
 */
export function ArticleFeaturedLaws({ featuredCategory }: ArticleArchiveLinks): HTMLDivElement {
  const { el, renderLaws } = createLawListSection({
    accentText: 'Laws',
    remainderText: ' behind this story',
  });
  el.classList.add('article-featured-laws', 'mt-8');
  el.dataset.ctaPosition = 'featured_laws';

  const footer = document.createElement('div');
  footer.className = 'card-footer';
  footer.innerHTML = renderArticleFeaturedLawsActions(featuredCategory);
  el.appendChild(footer);
  addCopyActionListeners(el);

  fetchLaws({ category_slug: featuredCategory.slug, limit: WIDGET_CARD_COUNT, sort: 'score', order: 'desc' })
    .then(data => {
      const laws = data && Array.isArray(data.data) ? data.data.slice(0, WIDGET_CARD_COUNT) : [];
      el.toggleAttribute('hidden', laws.length === 0);
      renderLaws(laws, { limit: WIDGET_CARD_COUNT });
    })
    .catch(() => {
      el.toggleAttribute('hidden', true);
    });

  return el;
}

type ArticleCtaPosition = 'next_steps' | 'end_of_article' | 'featured_laws' | 'article_text';

// Report a click on an archive button, the end-of-article next step, a featured law, its category chip, or a link in the article text
function trackArticleCtaClick(page: ContentPage, target: string, position: ArticleCtaPosition): void {
  trackPendoEvent('article_cta_clicked', { article: page, target, position });

  const category = /^\/category\/([^/?#]+)/.exec(target)?.[1];
  if (category) trackProductEvent('category.click', { surface: 'article', category });
}

/**
 * Adds the archive block to a rendered article view: the button row right after
 * `h1.page-title` (outside the article card, so in-prose link counts are unchanged),
 * then the optional end-of-article next step, the featured-laws card and the
 * Submit button after `article.content-card`.
 * Submit sits outside the featured-laws card so it stays visible when that card
 * hides itself. Links in the article text (site and external) report as
 * `article_text`. Pages without an archive mapping are left unchanged. Navigation
 * for `[data-nav]` links stays with the view's own click handler.
 */
export function addArticleArchiveBlock(el: HTMLElement, page: ContentPage, onNavigate?: OnNavigate): void {
  const archive = getArticleArchiveLinks(page);
  if (!archive) return;

  el.querySelector('h1.page-title')?.insertAdjacentHTML('afterend', renderArticleNextSteps(archive));
  const article = el.querySelector('article.content-card');
  article?.insertAdjacentHTML('afterend', renderArticleSubmitAction());
  article?.after(ArticleFeaturedLaws(archive));
  article?.insertAdjacentHTML('afterend', renderArticleEndLink(archive));

  el.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;

    const link = t.closest('a[href][data-nav]');
    const position = link?.closest<HTMLElement>('[data-cta-position]')?.dataset.ctaPosition;
    if (link && position) {
      // Only links that carry an href match
      trackArticleCtaClick(page, link.getAttribute('href')!, position as ArticleCtaPosition);
      return;
    }

    const proseLink = t.closest('article.content-card a[href]');
    // A link to a place on the same page is not a way out of the article
    if (proseLink && !proseLink.getAttribute('href')!.startsWith('#')) {
      trackArticleCtaClick(page, proseLink.getAttribute('href')!, 'article_text');
      return;
    }

    // As in other law lists, clicking a featured card outside its links and buttons opens the law
    const lawId = t.closest<HTMLElement>('.article-featured-laws .law-card-mini')?.dataset.lawId;
    if (!lawId || !onNavigate || t.closest('a, button, .share-wrapper')) return;
    // The card's own link carries the law's address (its slug)
    const param = t.closest('.law-card-mini')?.querySelector('a.law-card-link')?.getAttribute('data-param') ?? lawId;
    trackArticleCtaClick(page, `/law/${param}`, 'featured_laws');
    onNavigate('law', param);
  });
}
