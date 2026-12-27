import * as Sentry from '@sentry/browser';
import templateHtml from '@views/templates/law-detail.html?raw';
import { fetchLaw, fetchLaws, fetchRelatedLaws as fetchRelatedLawsAPI } from '../utils/api.ts';
import { renderAttributionsList, submittedByLabel } from '../utils/attribution.ts';
import { escapeHtml } from '../utils/sanitize.ts';
import { toggleVote, getUserVote } from '../utils/voting.ts';
import { getRandomLoadingMessage, SITE_URL } from '../utils/constants.ts';
import { SocialShare, initSharePopovers } from '../components/social-share.ts';
import { setRobotsMeta, updatePageMetadata } from '../utils/dom.ts';
import { buildLawSeo } from '../utils/seo.ts';
import { lawPath } from '@shared/modules/law-path.ts';
// Note: law-detail uses template-based loading with getRandomLoadingMessage()
// for text replacement, which is compatible with the unified loading approach
import { hydrateIcons, createIcon } from '@utils/icons.ts';
import { triggerAdSense } from '../utils/ads.ts';
import { AD_ANCHOR_SHOWN_EVENT } from '../components/footer.ts';
import { copyToClipboard } from '../utils/clipboard.ts';
import { renderLawCards } from '../utils/law-card-renderer.ts';
import { addVotingListeners } from '../utils/voting.ts';
import { isFavoritesEnabled } from '../utils/feature-flags.ts';
import { isFavorite, toggleFavorite } from '../utils/favorites.ts';
import { setExportContent, clearExportContent, ContentType } from '../utils/export-context.ts';
import { Breadcrumb } from '../components/breadcrumb.ts';
import { getDefaultLawContext } from '../utils/law-context-copy.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import { trackPendoEvent, getPagePath } from '@utils/pendo.ts';
import { getPreviousPagePath } from '../router.ts';
import { AddCorollary } from '@components/add-corollary.ts';
import { SuggestSource } from '@components/suggest-source.ts';
import { renderCorollarySection, renderParentBanner, corollaryDisplayTitle } from '@utils/corollaries.ts';
import { getLawDetailInternalLinks, renderInternalLinkList } from '@utils/internal-links.ts';
import { hasLawOriginSection, lawContactPath, renderEditorialNoteFooter, renderLawEnrichmentSections } from '@utils/law-enrichment.ts';
import type { NotFoundExtras } from './law-not-found-extras.ts';
import type { CleanableElement, Law, SearchFilters, SearchSurface } from '../types/app.ts';

interface LawDetailProps {
  lawId: string;
  onNavigate: (page: string, param?: string) => void;
  /** Runs a search from the Law Not Found state's search box. */
  onSearch?: (filters: SearchFilters, surface?: SearchSurface) => void;
  onStructuredData?: (law: Law) => void;
  /** The static page's main element on a direct visit, which may already hold this law. */
  prerendered?: HTMLElement | null;
}

interface LawLoadFailure {
  failure_reason: string;
  http_status?: number;
}

// Failure reasons that mean the law is missing (the API answered 404, or the ID can't name a law)
const MISSING_LAW_REASONS: ReadonlySet<string> = new Set(['not_found', 'missing_id', 'invalid_id']);

/** Map a fetchLaw() rejection to a reason and, when the API answered, its HTTP status. Exported for testing. */
export function describeLawLoadFailure(error: unknown): LawLoadFailure {
  const message = error instanceof Error ? error.message : '';
  const status = /^Failed to fetch law: (\d{3})$/.exec(message)?.[1];
  if (status) {
    const httpStatus = Number(status);
    const failureReason = httpStatus === 404 ? 'not_found' : httpStatus >= 500 ? 'server_error' : 'http_error';
    return { failure_reason: failureReason, http_status: httpStatus };
  }
  if (message === 'Invalid law ID') return { failure_reason: 'invalid_id' };
  if (message === 'API returned non-JSON response') return { failure_reason: 'invalid_response' };
  // AbortSignal.timeout() rejects with a DOMException, which isn't an Error in every runtime
  const errorName = typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
  if (errorName === 'TimeoutError' || errorName === 'AbortError') return { failure_reason: 'timeout' };
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(message)) return { failure_reason: 'network' };
  return { failure_reason: 'unknown' };
}

/**
 * External host that linked here, 'direct' without a referrer, or 'internal' for in-app navigation.
 * Exported for testing.
 */
export function getReferrerDomain(): string {
  // The router pushes history state for in-app navigation; a landing page view has none
  if (history.state != null) return 'internal';
  try {
    return document.referrer ? new URL(document.referrer).hostname : 'direct';
  } catch {
    return 'unknown';
  }
}

/**
 * Path of the page that linked here: the page the app showed before this one for in-app navigation,
 * or the referrer's path for a landing page view. Undefined when it can't be told. The query string
 * is left out, since it can hold search text. Exported for testing.
 */
export function getReferrerPath(): string | undefined {
  if (history.state != null) return getPreviousPagePath() ?? undefined;
  try {
    return document.referrer ? new URL(document.referrer).pathname : undefined;
  } catch {
    return undefined;
  }
}

// The law card's save button shows "Save" or "Saved" beside its icon. Its accessible name starts with
// the same word (WCAG 2.5.3, Label in Name), so voice control can say what the button shows.
function setFavoriteButtonState(button: HTMLElement, isFavorite: boolean): void {
  const name = isFavorite ? 'Saved, remove from favorites' : 'Save to favorites';
  button.classList.toggle('favorited', isFavorite);
  button.setAttribute('aria-label', name);
  button.setAttribute('data-tooltip', name);
  const label = button.querySelector('.btn-text');
  if (label) label.textContent = isFavorite ? 'Saved' : 'Save';
}

export function LawDetail({ lawId, onNavigate, onSearch, onStructuredData, prerendered }: LawDetailProps): HTMLDivElement {
  // Read before the layout wrapper points the canonical at the current address: only a head the server sent for
  // this law already names it here
  const canonicalAtMount = document.querySelector('link[rel="canonical"]')?.getAttribute('href');
  const el = document.createElement('div');
  el.className = 'container page law-detail pt-0';
  // Read when the view is created: a slow failure can arrive after the visitor has moved on to another page
  const referrerDomain = getReferrerDomain();
  const referrerPath = getReferrerPath();

  el.innerHTML = templateHtml;

  const loadingState = el.querySelector('[data-loading]');
  const lawContent = el.querySelector('[data-law-content]');
  const lawCardContainer = el.querySelector('[data-law-card-container]');
  const parentBannerContainer = el.querySelector('[data-parent-banner]');
  const corollariesContainer = el.querySelector('[data-corollaries-container]');
  const notFoundState = el.querySelector('[data-not-found]');
  const loadErrorTemplate = el.querySelector('[data-load-error-template]');
  const lawCardTemplate = el.querySelector('[data-law-card-template]');
  const prerenderedState = el.querySelector('[data-prerendered-law]');
  const loadFailedNoticeTemplate = el.querySelector('[data-load-failed-notice-template]');

  // A direct visit arrives with the law already prerendered. Only a page that holds a law card counts,
  // not the generic loading shell served for a law that was published after the last static build.
  let prerenderedLaw = prerendered?.querySelector('.law-detail-card')?.closest('.law-detail') ?? null;

  // Replace static loading message with random one
  /* v8 ignore start -- loadingState/loadingText are always provided by the component template */
  if (loadingState) {
    const loadingText = loadingState.querySelector('p');
    if (loadingText) {
      loadingText.textContent = getRandomLoadingMessage();
    }
  }
  /* v8 ignore stop */

  function showLoading() {
    loadingState?.removeAttribute('hidden');
    lawContent?.setAttribute('hidden', '');
    notFoundState?.setAttribute('hidden', '');
    prerenderedState?.setAttribute('hidden', '');
  }

  // Only a law the API reports missing, or an ID that can't name one, gets the "Law Not Found" copy.
  // A forbidden, server, network or timeout failure says nothing about whether the law exists.
  // After a retry the button the visitor pressed is gone, so focus goes to the state's first action
  // (Try Again after a load failure, Browse All Laws for a missing law, which has no Try Again)
  // instead of dropping to the page body. The first load never moves focus.
  function showNotFound(failure: LawLoadFailure, isRetry = false) {
    lawContent?.setAttribute('hidden', '');
    prerenderedState?.setAttribute('hidden', '');
    /* v8 ignore start -- notFoundState is always provided by the component template */
    if (!notFoundState) return;
    /* v8 ignore stop */
    notFoundState.removeAttribute('hidden');
    loadedExtras?.cleanup();
    if (!MISSING_LAW_REASONS.has(failure.failure_reason)) {
      loadingState?.setAttribute('hidden', '');
      showLoadError(isRetry);
      return;
    }
    // The Law Not Found state, with its search box and suggested laws, is a rare page: its markup and code are
    // a chunk of their own, loaded when it first shows, and kept out of the initial bundle. If the chunk can't
    // load (a tab left open across a deploy, or no connection), the load failure state, with its Try Again
    // button, takes its place. The loading message stays up until one of them is ready.
    const request = ++notFoundRequest;
    notFoundState.replaceChildren();
    notFoundExtras ??= import('./law-not-found-extras.ts').then(({ createNotFoundExtras }) => loadedExtras = createNotFoundExtras({
      el,
      lawId,
      onNavigate,
      onSearch,
      isShown: () => !unmounted && !notFoundState.hasAttribute('hidden'),
      isUnmounted: () => unmounted,
    }));
    notFoundExtras.then((extras) => {
      // A retry, or a newer failure, may have replaced this state while the chunk loaded
      if (request !== notFoundRequest || unmounted || notFoundState.hasAttribute('hidden')) return;
      loadingState?.setAttribute('hidden', '');
      extras.show();
      hydrateIcons(notFoundState);
      if (isRetry) notFoundState.querySelector<HTMLElement>('.not-found-actions .btn')?.focus();
    }).catch((error) => {
      // The chunk could not load, or the state could not be drawn. Not an offline-only case: a chunk renamed
      // by a deploy, or a broken build, looks the same to the visitor
      console.error('Law Not Found state failed to load', error);
      Sentry.captureException(error);
      notFoundExtras = null;
      if (request === notFoundRequest && !unmounted) {
        loadingState?.setAttribute('hidden', '');
        showLoadError(isRetry);
      }
    });
  }

  let notFoundExtras: Promise<NotFoundExtras> | null = null;
  let loadedExtras: NotFoundExtras | null = null;
  // The numeric id of the loaded law: lawId is the route parameter, which is usually a slug
  let loadedLawId: string | undefined;
  let notFoundRequest = 0;

  function showLoadError(isRetry: boolean) {
    notFoundRequest += 1;
    /* v8 ignore start -- notFoundState and the template are always provided by the component template */
    if (!notFoundState || !(loadErrorTemplate instanceof HTMLTemplateElement)) return;
    /* v8 ignore stop */
    notFoundState.replaceChildren(loadErrorTemplate.content.cloneNode(true));
    hydrateIcons(notFoundState);
    if (isRetry) notFoundState.querySelector<HTMLElement>('[data-action="retry-law"]')?.focus();
  }

  // Once the API has answered with the law, or said it is gone, the prerendered copy is no longer needed
  function dropPrerenderedLaw() {
    prerenderedLaw = null;
    prerenderedState?.replaceChildren();
  }

  // A direct visit already holds the law, so it goes on screen at once instead of behind a spinner.
  // Returns the element holding it, or null when there is no prerendered law to show.
  function revealPrerenderedLaw(): Element | null {
    if (!prerenderedLaw) return null;
    /* v8 ignore start -- @preserve; prerenderedState is always provided by the component template */
    if (!prerenderedState) return null;
    /* v8 ignore stop */
    if (!prerenderedState.hasChildNodes()) {
      prerenderedState.append(...Array.from(prerenderedLaw.childNodes));
      // The build writes the card's buttons disabled, since nothing answers them before the app runs; from here this view does
      prerenderedState.querySelectorAll<HTMLButtonElement>('button[disabled]').forEach((button) => { button.disabled = false; });
      // The build writes the save button for every law; it follows the favorites flag and this browser's saved laws like the app's card.
      // A page built before the button existed, still served from a cache, has none.
      const favoriteBtn = prerenderedState.querySelector<HTMLElement>('[data-favorite-btn]');
      if (favoriteBtn) {
        if (!isFavoritesEnabled()) {
          favoriteBtn.hidden = true;
        } else if (isFavorite(favoriteBtn.dataset.id ?? '')) {
          setFavoriteButtonState(favoriteBtn, true);
        }
      }
      hydrateIcons(prerenderedState);
    }
    loadingState?.setAttribute('hidden', '');
    lawContent?.setAttribute('hidden', '');
    notFoundState?.setAttribute('hidden', '');
    prerenderedState.removeAttribute('hidden');
    return prerenderedState;
  }

  // A failed request says nothing about the law unless the API reported it missing, so keep the
  // prerendered law on screen with a notice and a retry instead of telling the visitor it doesn't exist.
  // Returns false when there is no prerendered law to show.
  function showPrerenderedLaw(failure: LawLoadFailure, isRetry: boolean): boolean {
    if (MISSING_LAW_REASONS.has(failure.failure_reason)) dropPrerenderedLaw();
    const state = revealPrerenderedLaw();
    if (!state) return false;
    if (!state.querySelector('[data-action="retry-law"]')) {
      /* v8 ignore start -- @preserve; loadFailedNoticeTemplate is always provided by the component template */
      if (loadFailedNoticeTemplate instanceof HTMLTemplateElement) {
        state.prepend(loadFailedNoticeTemplate.content.cloneNode(true));
        hydrateIcons(state);
      }
      /* v8 ignore stop */
    }
    // A retry disables the button while its request runs, and the button the visitor pressed stays
    // in place, so a second failure re-enables it and hands focus back to it
    const retryButton = state.querySelector<HTMLButtonElement>('[data-action="retry-law"]');
    /* v8 ignore start -- @preserve; the notice template always holds the retry button */
    if (retryButton) retryButton.disabled = false;
    /* v8 ignore stop */
    if (isRetry) retryButton?.focus();
    return true;
  }

  // A prerendered page for a law the API no longer has would otherwise stay indexable and be reported
  // as a soft 404. Only a real 404 counts: a timeout or a 5xx while Googlebot renders must not
  // de-index a law that exists. The robots tag belongs to the page on screen, so a view the user has
  // already left must not touch it when its request settles late.
  let markedNoindex = false;
  let unmounted = false;

  function showLaw() {
    loadingState?.setAttribute('hidden', '');
    notFoundState?.setAttribute('hidden', '');
    dropPrerenderedLaw();
    prerenderedState?.setAttribute('hidden', '');
    lawContent?.removeAttribute('hidden');
    // A retry that finds the law again makes the page indexable again
    if (markedNoindex && !unmounted) {
      setRobotsMeta('index, follow');
    }
    markedNoindex = false;
  }

  function markMissingLaw(failure: LawLoadFailure) {
    if (failure.failure_reason !== 'not_found' || unmounted) return;
    setRobotsMeta('noindex, follow');
    markedNoindex = true;
  }

  // A page view of /law/:id can't tell a broken inbound link from a successful view.
  // Only a missing law is a law_not_found. Any other failure (a refused request, a server error, a timeout,
  // a network failure, a non-JSON answer) says nothing about whether the law exists, so it goes to
  // law_load_failed instead and the missing-law count stays a count of broken links.
  function trackLawLoadOutcome(failure: LawLoadFailure, isRetry: boolean, showedPrerenderedLaw = false) {
    const eventName = MISSING_LAW_REASONS.has(failure.failure_reason) ? 'law_not_found' : 'law_load_failed';
    trackPendoEvent(eventName, {
      law_id: lawId || undefined,
      ...failure,
      // Set only when the visitor still sees the law that came with the page, so a load failure that
      // left them with the law can be told apart from one that left them on an error screen
      ...(showedPrerenderedLaw ? { showed_prerendered_law: true } : {}),
      is_retry: isRetry,
      referrer_domain: referrerDomain,
      referrer_path: referrerPath,
    });
  }

  // Copy buttons sit in the main card's Share popover or on a related law card
  function trackLawCopied(button: Element, shareMethod: 'copy_text' | 'copy_link') {
    trackPendoEvent('law_shared', {
      law_id: button.getAttribute('data-law-id') ?? lawId,
      share_method: shareMethod,
      surface: button.closest('.law-card-mini') ? 'law_card' : 'law_detail',
      page_path: getPagePath(),
    });
  }

  // Report a law opened from the related laws list, with its 1-based place in that list
  function trackRelatedLawOpened(lawCard: HTMLElement, openMethod: 'card_click' | 'title_link') {
    // The metric keeps its old meaning: a click on the card, not on its title link
    if (openMethod === 'card_click') trackProductEvent('law.related_click', { surface: 'law_detail' });
    const relatedList = lawCard.closest('[data-related-laws-list]');
    trackPendoEvent('related_law_opened', {
      law_id: lawCard.dataset.lawId,
      source_law_id: loadedLawId,
      position: relatedList ? Array.from(relatedList.querySelectorAll('.law-card-mini')).indexOf(lawCard) + 1 : undefined,
      open_method: openMethod,
      page_path: getPagePath(),
    });
  }

  function renderLawCard(law: Law, keptQuote: Element | null = null) {
    /* v8 ignore start -- lawCardTemplate is always provided by the component template */
    if (!lawCardTemplate || !(lawCardTemplate instanceof HTMLTemplateElement)) {
      return null;
    }
    /* v8 ignore stop */

    const clone = lawCardTemplate.content.cloneNode(true) as DocumentFragment;
    const root = clone.querySelector('[data-law-card-root]');
    const titleEl = clone.querySelector('[data-law-title]');
    const textEl = clone.querySelector('[data-law-text]');
    const attributionEl = clone.querySelector('[data-law-attribution]');
    const submittedEl = clone.querySelector('[data-law-submitted]');
    const upVoteBtn = clone.querySelector('[data-vote="up"]');
    const downVoteBtn = clone.querySelector('[data-vote="down"]');
    const upVoteCount = clone.querySelector('[data-upvote-count]');
    const downVoteCount = clone.querySelector('[data-downvote-count]');

    /* v8 ignore start -- titleEl is always present in the law card template clone */
    if (titleEl) {
    /* v8 ignore stop */
      const title = law.title ? String(law.title) : "Murphy's Law";
      // Split title to accent the first word
      const words = title.split(' ');
      if (words.length > 1) {
        const firstWord = escapeHtml(words[0]);
        const restOfTitle = escapeHtml(words.slice(1).join(' '));
        titleEl.innerHTML = `<span class="accent-text">${firstWord}</span> ${restOfTitle}`;
      } else {
        titleEl.textContent = title;
      }
    }

    /* v8 ignore else -- @preserve; textEl is always present in the law card template clone */
    if (textEl) {
      if (keptQuote) {
        // The quote the page arrived with stays: a new element, however identical, is painted again as a later
        // largest contentful paint, which is what a slow connection reports for this page.
        keptQuote.setAttribute('data-law-text', '');
        textEl.replaceWith(keptQuote);
      } else {
        textEl.textContent = law.text || '';
      }
    }

    const attsHtml = renderAttributionsList(law.attributions);
    const author = law.author ? String(law.author) : '';
    if (attsHtml) {
      /* v8 ignore start -- attributionEl is always present in the law card template clone */
      if (attributionEl) {
        attributionEl.innerHTML = attsHtml;
        attributionEl.removeAttribute('hidden');
      }
      /* v8 ignore stop */
    } else if (author) {
      /* v8 ignore start -- attributionEl is always present in the law card template clone */
      if (attributionEl) {
        attributionEl.textContent = `- ${author}`;
        attributionEl.removeAttribute('hidden');
      }
      /* v8 ignore stop */
    }

    const upvotes = Number.isFinite(law.upvotes) ? law.upvotes : 0;
    const downvotes = Number.isFinite(law.downvotes) ? law.downvotes : 0;

    /* v8 ignore start -- upVoteCount is always present in the law card template clone */
    if (upVoteCount) upVoteCount.textContent = String(upvotes);
    /* v8 ignore stop */
    /* v8 ignore start -- downVoteCount is always present in the law card template clone */
    if (downVoteCount) downVoteCount.textContent = String(downvotes);
    /* v8 ignore stop */

    // Show "Submitted by" only when we did not already show attribution (avoid "Sent by X" + "Submitted by X" duplication)
    const showedAttribution = !!(attsHtml || author);
    const submittedBy = submittedByLabel(law.attributions);
    const hasAttributions = Array.isArray(law.attributions) && law.attributions.length > 0;
    /* v8 ignore start -- submittedEl is always present in the law card template clone */
    if (submittedEl) {
    /* v8 ignore stop */
      if (!showedAttribution && submittedBy && (submittedBy !== 'Anonymous' || hasAttributions)) {
        submittedEl.textContent = `Submitted by ${submittedBy}`;
        submittedEl.removeAttribute('hidden');
      } else {
        submittedEl.setAttribute('hidden', '');
      }
    }

    /* v8 ignore start -- law.id is always defined in the API response */
    const safeId = escapeHtml(String(law.id ?? ''));
    /* v8 ignore stop */
    const userVote = getUserVote(law.id);
    /* v8 ignore start -- upVoteBtn is always an HTMLElement in the template clone */
    if (upVoteBtn instanceof HTMLElement) {
    /* v8 ignore stop */
      upVoteBtn.setAttribute('data-id', safeId);
      if (userVote === 'up') {
        upVoteBtn.classList.add('voted');
      }
    }
    /* v8 ignore start -- downVoteBtn is always an HTMLElement in the template clone */
    if (downVoteBtn instanceof HTMLElement) {
    /* v8 ignore stop */
      downVoteBtn.setAttribute('data-id', safeId);
      if (userVote === 'down') {
        downVoteBtn.classList.add('voted');
      }
    }

    // Initialize favorite button if feature is enabled
    const favoriteBtn = clone.querySelector('[data-favorite-btn]');
    /* v8 ignore start -- favoriteBtn is always an HTMLElement when found by querySelector */
    if (favoriteBtn instanceof HTMLElement && isFavoritesEnabled()) {
    /* v8 ignore stop */
      favoriteBtn.removeAttribute('hidden');
      favoriteBtn.setAttribute('data-id', safeId);
      
      const isFav = isFavorite(law.id);
      if (isFav) {
        setFavoriteButtonState(favoriteBtn, true);
        // Use filled bookmark icon (same for add/remove)
        const iconEl = favoriteBtn.querySelector('[data-icon]');
        /* v8 ignore start -- iconEl is always present inside the favoriteBtn template clone */
        if (iconEl) {
          iconEl.setAttribute('data-icon', 'bookmarkFilled');
        }
        /* v8 ignore stop */
      }
      
      // Store law data for toggling
      favoriteBtn.dataset.lawText = law.text || '';
      favoriteBtn.dataset.lawTitle = law.title || '';
    }

    return root;
  }

  function renderLaw(law: Law) {
    loadedLawId = String(law.id);

    if (typeof onStructuredData === 'function') {
      onStructuredData(law);
    }

    // Update meta tags for social sharing
    // The law's own address: /law/<slug> (or /law/<id> for a law with no slug yet), however the visitor arrived
    const path = lawPath(law);
    const lawUrl = `${window.location.origin}${path}`;
    const lawTitle = law.title || 'Murphy\'s Law';
    const lawText = law.text || '';
    const ogImageUrl = `${window.location.origin}/api/v1/og/law/${law.id}.png`;

    // A prerendered page already carries this law's head, including titles the static build made
    // unique across laws with identical text. Rewriting it here would undo that, so only update the
    // head when arriving through client-side navigation.
    // A response that arrives after the visitor left must not rename the page they are on now
    const prerenderedHead = canonicalAtMount === `${SITE_URL}${path}`;
    if (!prerenderedHead && !unmounted) {
      const lawSeo = buildLawSeo(law);
      updatePageMetadata({
        title: lawSeo.title,
        description: lawSeo.description,
        path,
        image: ogImageUrl,
        type: 'article'
      });
    }

    // Reached by the id (a link saved before slugs, a favorite) or with a different spelling: show the one address
    // the law has, without adding a history entry. The server redirects the same way for a fresh load.
    // Only while the address is still this view's own: a slow response must not drag the address back from a page the
    // reader has since opened.
    const here = location.pathname.replace(/\/$/, '');
    if (!unmounted && here !== path && here.toLowerCase() === `/law/${lawId}`.toLowerCase()) {
      try {
        history.replaceState(history.state, '', `${path}${location.search}${location.hash}`);
      } catch {
        // A sandboxed frame may refuse to change the address; the page is complete without it
      }
    }

    // Register export content for this law
    setExportContent({
      type: ContentType.SINGLE_LAW,
      title: lawTitle,
      data: law
    });

    // Render breadcrumb navigation (include category when present)
    const breadcrumbContainer = el.querySelector('#law-breadcrumb');
    /* v8 ignore start -- breadcrumbContainer is always provided by the component template */
    if (breadcrumbContainer) {
    /* v8 ignore stop */
      const items: { label: string; nav?: string; param?: string; href?: string }[] = [
        { label: 'Browse', nav: 'browse', href: '/browse' }
      ];
      if (law.category_slug && law.category_name) {
        items.push({ label: law.category_name, nav: 'category', param: law.category_slug, href: `/category/${law.category_slug}` });
      }
      if (law.corollary_of) {
        items.push({ label: corollaryDisplayTitle(law.corollary_of), nav: 'law', param: lawPath(law.corollary_of).slice('/law/'.length), href: lawPath(law.corollary_of) });
        items.push({ label: corollaryDisplayTitle(law) });
      } else {
        items.push({ label: lawTitle });
      }
      const breadcrumb = Breadcrumb({
        items,
        onNavigate
      });
      /* v8 ignore start -- Breadcrumb always returns a non-null element */
      if (breadcrumb) breadcrumbContainer.replaceChildren(breadcrumb);
      /* v8 ignore stop */
    }

    // The prerendered quote, when it holds this law's text, carries over into the new card; showLaw() empties its holder
    const prerenderedQuote = prerenderedState?.querySelector('blockquote.lod-quote-large');
    const keptQuote = prerenderedQuote?.textContent === law.text ? prerenderedQuote : null;

    showLaw();

    lawCardContainer?.replaceChildren();

    // Corollary pieces come with the law, so they need no request of their own
    /* v8 ignore start -- both containers are always provided by the component template */
    if (parentBannerContainer && corollariesContainer) {
    /* v8 ignore stop */
      parentBannerContainer.innerHTML = law.corollary_of ? renderParentBanner(law.corollary_of) : '';
      // A corollary cannot have corollaries, so only a law that is not one gets the "Add a corollary" form
      const corollaries = law.corollaries ?? [];
      corollariesContainer.innerHTML = renderCorollarySection(corollaries, {
        interactive: true,
        parentId: law.corollary_of ? undefined : law.id
      });
      hydrateIcons(corollariesContainer as HTMLElement);
      corollariesContainer.querySelector('[data-add-corollary]')?.replaceWith(
        AddCorollary({ parentId: law.id, existingTexts: [law.text, ...corollaries.map((corollary) => corollary.text)] })
      );
    }

    /* v8 ignore start -- lawCardContainer is always provided by the component template */
    if (lawCardContainer) {
    /* v8 ignore stop */
      const lawCard = renderLawCard(law, keptQuote);
      /* v8 ignore start -- renderLawCard always returns non-null when template is present */
      if (lawCard) {
      /* v8 ignore stop */
        lawCardContainer.appendChild(lawCard);
        hydrateIcons(lawCardContainer);

        // Add social share buttons to the footer
        const footer = lawCard.querySelector('.section-footer .right');
        /* v8 ignore start -- footer is always present in the law card template */
        if (footer) {
        /* v8 ignore stop */
          // Create engaging Twitter text with the actual law
          const twitterText = `I'm on Murphy's Law Site and I've seen this law: "${lawText}". See it for yourself:`;

          const socialShare = SocialShare({
            url: lawUrl,
            title: twitterText,
            description: lawText,
            lawText,
            lawId: String(law.id),
            surface: 'law_detail'
          });

          footer.appendChild(socialShare);
          hydrateIcons(footer);
        }
      }
    }

    // Add "In context" editorial copy from primary category (DB) or default (AdSense / thin-content)
    const contextSection = el.querySelector('[data-law-context]');
    const contextTextEl = el.querySelector('[data-law-context-text]');
    /* v8 ignore start -- contextSection and contextTextEl are always in the component template */
    if (contextSection && contextTextEl) {
    /* v8 ignore stop */
      const contextText = (law.category_context !== undefined && law.category_context !== null && law.category_context !== '')
        ? law.category_context
        : getDefaultLawContext();
      contextTextEl.textContent = contextText;
    }

    const editorialSection = el.querySelector('[data-law-editorial]');
    if (editorialSection && law.editorial) {
      const editorial = law.editorial;
      const explanation = el.querySelector('[data-law-editorial-explanation]');
      const example = el.querySelector('[data-law-editorial-example]');
      const footer = el.querySelector('[data-law-editorial-footer]');
      /* v8 ignore start -- editorial fields are required by the law-detail template */
      if (explanation) explanation.textContent = editorial.explanation;
      if (example) example.textContent = editorial.practical_example;
      // The same code the prerender uses, so the label ("Reviewed" or "Written ... by an assistant") cannot differ.
      if (footer) footer.innerHTML = renderEditorialNoteFooter(editorial);
      /* v8 ignore stop */
      editorialSection.removeAttribute('hidden');
    }

    // Origin and sources, from the same code the prerender uses, so the app shows what the prerendered page showed.
    // The prerendered page links "Send us a source" to this law's Contact page address (lawContactPath); the app swaps
    // that link's paragraph for the "Suggest a source" form below.
    const contactPath = lawContactPath(law);
    const enrichmentHtml = renderLawEnrichmentSections(law.editorial, contactPath);
    const enrichmentEl = el.querySelector('[data-law-enrichment]');
    /* v8 ignore else -- @preserve; enrichmentEl is required by the law-detail template */
    if (enrichmentEl) enrichmentEl.innerHTML = enrichmentHtml;
    // A law with an origin section shows its status in the badge and always links to "Send us a source" there, so
    // the "Source status" card would only repeat it. A law with only sources keeps the card.
    const hasOrigin = hasLawOriginSection(law.editorial);
    const provenanceEl = el.querySelector('[data-law-provenance]');
    /* v8 ignore else -- @preserve; provenanceEl is required by the law-detail template */
    if (provenanceEl) provenanceEl.toggleAttribute('hidden', hasOrigin);

    // The section on screen gets the "Suggest a source" form in place of its Contact page link, so a visitor can send
    // a source from this law with the law already named. Only one form, so its element IDs stay unique.
    const suggestSlot = (hasOrigin ? enrichmentEl : provenanceEl)?.querySelector('[data-suggest-source-slot]');
    suggestSlot?.replaceWith(SuggestSource({ lawId: law.id, section: hasOrigin ? 'origin' : 'source_status', contactPath }));

    const sourceStatusEl = el.querySelector('[data-law-source-status]');
    /* v8 ignore else -- @preserve; sourceStatusEl is required by the law-detail template */
    if (sourceStatusEl) {
      const attributionName = law.attributions?.[0]?.name || law.author || law.attribution || '';
      sourceStatusEl.textContent = attributionName
        ? `Attributed to ${attributionName}`
        : 'Source not yet verified by the archive.';
    }

    const internalLinksEl = el.querySelector('[data-law-internal-links]');
    /* v8 ignore else -- @preserve; internalLinksEl is required by the law-detail template */
    if (internalLinksEl) {
      internalLinksEl.innerHTML = renderInternalLinkList(getLawDetailInternalLinks({
        categorySlug: law.category_slug,
        categoryName: law.category_name,
        lawTitle: law.title,
        lawText: law.text,
      }));
    }

    // Fetch and render related laws
    loadRelatedLaws(law.id);

    // Signal content is ready. The whole page is judged, as the footer judges it before reserving the ad's room
    // under the law: judged on the law card alone, a short law would keep that room and never load the ad script.
    triggerAdSense(el);

    // The law is on screen: the ad that sits under it can be placed now
    document.dispatchEvent(new CustomEvent(AD_ANCHOR_SHOWN_EVENT));
  }

  // Fetch related laws from the same category using the dedicated API endpoint
  async function loadRelatedLaws(currentLawId: number | string) {
    const relatedSection = el.querySelector('[data-related-laws]');
    const relatedList = el.querySelector('[data-related-laws-list]');
    
    /* v8 ignore start -- relatedSection and relatedList are always in the component template */
    if (!relatedSection || !relatedList) return;
    /* v8 ignore stop */

    try {
      const data = await fetchRelatedLawsAPI(currentLawId, { limit: 3 });

      if (data && Array.isArray(data.data) && data.data.length > 0) {
        relatedList.innerHTML = renderLawCards(data.data);
        hydrateIcons(relatedList);
        initSharePopovers(relatedList as HTMLElement);
        addVotingListeners(relatedList as HTMLElement);
        relatedSection.removeAttribute('hidden');
      } else {
        relatedList.innerHTML = `
          <div class="empty-state">
            <p class="empty-state-title">No direct related laws yet</p>
            <p class="empty-state-text">Keep exploring nearby archive entries instead.</p>
            <div class="not-found-actions">
              <a href="/browse" class="btn outline" data-nav="browse">Browse all laws</a>
              <a href="/categories" class="btn outline" data-nav="categories">Browse categories</a>
            </div>
          </div>
        `;
        relatedSection.removeAttribute('hidden');
      }
    } catch {
      // Silently fail - related laws are not critical
    }
  }

  // One listener for the life of the view: the list inside is replaced on every render
  /* v8 ignore else -- @preserve; corollariesContainer is required by the law-detail template */
  if (corollariesContainer instanceof HTMLElement) addVotingListeners(corollariesContainer);

  showLoading();
  el.setAttribute('aria-busy', 'true');

  if (!lawId) {
    const failure = { failure_reason: 'missing_id' };
    showNotFound(failure);
    clearExportContent();
    trackLawLoadOutcome(failure, false);
  } else {
    revealPrerenderedLaw();
    fetchLaw(lawId)
      .then(data => {
        el.setAttribute('aria-busy', 'false');
        renderLaw(data);
      })
      .catch((error: unknown) => {
        el.setAttribute('aria-busy', 'false');
        const failure = describeLawLoadFailure(error);
        const showedPrerenderedLaw = showPrerenderedLaw(failure, false);
        if (!showedPrerenderedLaw) showNotFound(failure);
        clearExportContent();
        markMissingLaw(failure);
        trackLawLoadOutcome(failure, false, showedPrerenderedLaw);
      });
  }

  el.addEventListener('click', async (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;

    const retryButton = t.closest('[data-action="retry-law"]');
    if (retryButton) {
      /* v8 ignore start -- lawId is always set when the retry action is triggered */
      if (!lawId) return;
      /* v8 ignore stop */
      // The prerendered law stays on screen while the request runs, so only the button is held back
      if (retryButton instanceof HTMLButtonElement && retryButton.closest('[data-prerendered-law]')) {
        retryButton.disabled = true;
      } else {
        showLoading();
      }
      el.setAttribute('aria-busy', 'true');
      fetchLaw(lawId)
        .then((data) => {
          el.setAttribute('aria-busy', 'false');
          renderLaw(data);
        })
        .catch((error: unknown) => {
          el.setAttribute('aria-busy', 'false');
          const failure = describeLawLoadFailure(error);
          const showedPrerenderedLaw = showPrerenderedLaw(failure, true);
          if (!showedPrerenderedLaw) showNotFound(failure, true);
          clearExportContent();
          markMissingLaw(failure);
          trackLawLoadOutcome(failure, true, showedPrerenderedLaw);
        });
      return;
    }

    if (t.closest('[data-action="random-law"]')) {
      e.preventDefault();
      fetchLaws({ limit: 1, offset: 0, exclude_corollaries: true })
        .then((res) => {
          /* v8 ignore start -- res always has a total field from the fetchLaws API */
          const total = res?.total ?? 0;
          /* v8 ignore stop */
          if (total <= 0) {
            onNavigate('browse');
            return;
          }
          const offset = Math.min(Math.floor(Math.random() * total), Math.max(0, total - 1));
          return fetchLaws({ limit: 1, offset, exclude_corollaries: true });
        })
        .then((res) => {
          const law = res?.data?.[0];
          if (law?.id) {
            onNavigate('law', String(law.id));
          } else {
            onNavigate('browse');
          }
        })
        .catch(() => {
          onNavigate('browse');
        });
      return;
    }

    // Handle copy text action (both old and new button formats)
    const copyTextBtn = t.closest('[data-action="copy-text"]');
    if (copyTextBtn) {
      e.stopPropagation();
      // Try data-copy-value first (new button), fall back to law-text element (legacy)
      let textToCopy = copyTextBtn.getAttribute('data-copy-value');
      if (!textToCopy) {
        const lawTextEl = el.querySelector('[data-law-text]');
        textToCopy = lawTextEl?.textContent || '';
      }
      if (textToCopy) {
        await copyToClipboard(textToCopy, 'Law text copied to clipboard!');
        trackLawCopied(copyTextBtn, 'copy_text');
      }
      return;
    }

    // Handle copy link action (new circular button)
    const copyLinkBtn = t.closest('[data-action="copy-link"]');
    if (copyLinkBtn) {
      e.stopPropagation();
      const linkToCopy = copyLinkBtn.getAttribute('data-copy-value') || window.location.href;
      await copyToClipboard(linkToCopy, 'Link copied to clipboard!');
      trackLawCopied(copyLinkBtn, 'copy_link');
      return;
    }

    // Handle favorite button click (main law card uses data-favorite-btn)
    const favoriteBtn = t.closest('[data-favorite-btn]') as HTMLElement | null;
    if (favoriteBtn && favoriteBtn.dataset.id) {
      e.stopPropagation();
      const lawId = favoriteBtn.dataset.id;
      /* v8 ignore start -- dataset.lawText/lawTitle are always set when the law card is rendered */
      const lawText = favoriteBtn.dataset.lawText || '';
      const lawTitle = favoriteBtn.dataset.lawTitle || '';
      /* v8 ignore stop */

      const isNowFavorite = toggleFavorite({
        id: lawId,
        text: lawText,
        title: lawTitle,
      }, 'law_detail');
      trackProductEvent('law.favorite', { surface: 'law_detail', action: isNowFavorite ? 'add' : 'remove' });

      // Update button visual state
      /* v8 ignore start -- both tooltip states tested; icon always present in hydrated button */
      setFavoriteButtonState(favoriteBtn, isNowFavorite);

      // Update icon (always use filled bookmark for add/remove)
      const iconEl = favoriteBtn.querySelector('svg[data-icon-name]');
      /* v8 ignore else -- @preserve; hydrateIcons always replaces the button icon span with an SVG */
      if (iconEl) {
        const newIcon = createIcon('bookmarkFilled');
        if (newIcon) {
          iconEl.replaceWith(newIcon);
        }
      }
      /* v8 ignore stop */
      return;
    }

    // Handle favorite button click on related law cards (uses data-action="favorite")
    const relatedFavoriteBtn = t.closest('[data-action="favorite"]');
    if (relatedFavoriteBtn) {
      e.stopPropagation();
      const lawId = relatedFavoriteBtn.getAttribute('data-law-id');
      if (!lawId) return;

      // Get law content from the card (link contains "Title: text" or "text")
      const lawCard = relatedFavoriteBtn.closest('.law-card-mini');
      const link = lawCard?.querySelector('.law-card-text a');
      const fullContent = link?.textContent?.trim() || '';
      const colonIdx = fullContent.indexOf(': ');
      /* v8 ignore start -- content format depends on whether law has a title; both branches valid */
      const lawTitle = colonIdx > 0 ? fullContent.slice(0, colonIdx).trim() : '';
      const lawText = colonIdx > 0 ? fullContent.slice(colonIdx + 2).trim() : fullContent;
      /* v8 ignore stop */

      const isNowFavorite = toggleFavorite({
        id: lawId,
        text: lawText,
        title: lawTitle,
      }, 'law_card');
      trackProductEvent('law.favorite', { surface: 'related_laws', action: isNowFavorite ? 'add' : 'remove' });

      // Update button visual state
      /* v8 ignore start -- both tooltip states tested; icon always present in hydrated button */
      const newTooltip = isNowFavorite ? 'Remove from favorites' : 'Add to favorites';
      relatedFavoriteBtn.classList.toggle('favorited', isNowFavorite);
      relatedFavoriteBtn.setAttribute('aria-label', newTooltip);
      relatedFavoriteBtn.setAttribute('data-tooltip', newTooltip);

      // Update icon (always use filled bookmark for add/remove)
      const iconEl = relatedFavoriteBtn.querySelector('svg[data-icon-name]');
      /* v8 ignore else -- @preserve; related law cards are hydrated before their favorite controls are interactive */
      if (iconEl) {
        const newIcon = createIcon('bookmarkFilled');
        if (newIcon) {
          iconEl.replaceWith(newIcon);
        }
      }
      /* v8 ignore stop */
      return;
    }

    // Corollary cards and the parent banner link to law pages; open them in the app unless the user asked for a new tab
    const corollaryLink = t.closest('a[data-corollary-link], a[data-parent-link]');
    if (corollaryLink) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      if (corollaryLink.hasAttribute('data-corollary-link')) {
        trackProductEvent('law.corollary_click', { surface: 'law_detail' });
      }
      onNavigate('law', corollaryLink.getAttribute('data-law-id')!);
      return;
    }

    // Handle related law card clicks
    const lawCard = t.closest('.law-card-mini') as HTMLElement | null;
    if (lawCard && lawCard.dataset.lawId) {
      // The card's law link opens the law in the app unless the user asked for a new tab
      const lawLink = t.closest('a[data-nav="law"]');
      if (lawLink) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        trackRelatedLawOpened(lawCard, 'title_link');
        onNavigate('law', lawLink.getAttribute('data-param') || lawCard.dataset.lawId);
        return;
      }
      // Don't navigate if clicking on other interactive elements (buttons for voting, favorites, share; the category link)
      if (t.closest('button, a')) return;
      trackRelatedLawOpened(lawCard, 'card_click');
      onNavigate('law', lawCard.dataset.lawId);
      return;
    }

    const navBtn = t.closest('[data-nav]');
    // The breadcrumb navigates with its own handler (and the link's param); handling it here too would navigate twice
    if (navBtn?.closest('.breadcrumb')) return;
    if (navBtn) {
      const navTarget = navBtn.getAttribute('data-nav');
      /* v8 ignore start -- nav elements always have a data-nav attribute set in the template */
      if (navTarget) {
      /* v8 ignore stop */
        onNavigate(navTarget);
        return;
      }
    }

    // Handle voting (use closest so clicks on button inner icon/count still work)
    const voteBtn = t.closest('button[data-vote]') as HTMLElement | null;
    if (voteBtn && voteBtn.dataset.id) {
      e.stopPropagation();
      const lawId = voteBtn.dataset.id;
      const voteType = voteBtn.getAttribute('data-vote') as import('../types/app.d.ts').VoteType | null;

      if (!voteType) return;

      try {
        const result = await toggleVote(lawId, voteType, 'law_detail');
        trackProductEvent('law.vote', { surface: 'law_detail', action: voteType });

        // Update vote counts in UI
        const upVoteCount = el.querySelector('[data-upvote-count]');
        const downVoteCount = el.querySelector('[data-downvote-count]');
        const upVoteBtn = el.querySelector('[data-vote="up"]');
        const downVoteBtn = el.querySelector('[data-vote="down"]');

        /* v8 ignore start -- vote count elements are always present in the rendered law card */
        if (upVoteCount) upVoteCount.textContent = String(result.upvotes);
        if (downVoteCount) downVoteCount.textContent = String(result.downvotes);
        /* v8 ignore stop */

        // Update active state
        const newUserVote = getUserVote(lawId);
        upVoteBtn?.classList.toggle('voted', newUserVote === 'up');
        downVoteBtn?.classList.toggle('voted', newUserVote === 'down');
      } catch {
        // Silently handle errors
      }
    }
  });

  // Cleanup function to clear export content on unmount
  (el as CleanableElement).cleanup = () => {
    unmounted = true;
    loadedExtras?.cleanup();
    clearExportContent();
  };

  return el;
}
