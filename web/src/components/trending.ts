// Trending component - fetches 3 most recently voted laws
// Refactored to use shared law card renderer

import { fetchTrending } from '../utils/api.ts';
import { createErrorState } from '../utils/dom.ts';
import { createLoading } from './loading.ts';
import { addVotingListeners } from '../utils/voting.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { renderLawCards } from '../utils/law-card-renderer.ts';
import { initSharePopovers } from './social-share.ts';
import { WIDGET_CARD_COUNT } from '../utils/constants.ts';
import type { Law } from '../types/app.d.ts';

interface DiscoveryWidgetOptions {
  seenIds?: Set<number>;
}

/**
 * Creates a Trending component that displays the 3 most recently voted laws
 * @returns {HTMLDivElement} Component element with trending laws
 */
export function Trending({ seenIds }: DiscoveryWidgetOptions = {}) {
  const el = document.createElement('div');
  el.className = 'card card--law-list law-list-card law-list-card--reserved';

  el.innerHTML = `
    <header class="card-header">
      <h2 class="card-title"><span class="accent-text">Trending</span> Now</h2>
    </header>
    <div class="card-body card-body--flush"></div>
  `;

  // Template always provides .card-body
  const bodyDiv = el.querySelector('.card-body')!;
  const loading = createLoading();
  bodyDiv.appendChild(loading);

  fetchTrending(WIDGET_CARD_COUNT)
    .then(data => {
      const laws = data && Array.isArray(data.data) ? data.data : [];
      // Ensure we only show exactly the configured number of laws
      const trending = laws.filter((law: Law) => !seenIds?.has(law.id)).slice(0, WIDGET_CARD_COUNT);
      trending.forEach((law: Law) => seenIds?.add(law.id));
      el.toggleAttribute('hidden', trending.length === 0);

      const body = el.querySelector('.card-body')!; // same element, always present
      // Each card shows the whole law, so the "Read the full law" cue gives a reason and a target to open its page.
      body.innerHTML = `
          <div class="card-text">
            ${renderLawCards(trending, { showLawPageCue: true })}
          </div>
        `;
      hydrateIcons(body);
      initSharePopovers(body as HTMLElement);

      // Add voting event listeners only if there are laws
      if (trending.length > 0) {
        addVotingListeners(el);
      }
    })
    .catch(() => {
      const body = el.querySelector('.card-body')!; // template always has .card-body
      body.innerHTML = '';
      const errorEl = createErrorState('Failed to load trending laws.');
      body.appendChild(errorEl);
      hydrateIcons(body);
    });

  return el;
}
