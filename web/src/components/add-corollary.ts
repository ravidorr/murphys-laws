// "Add a corollary" on a law page: a prompt that opens a form in place, so a visitor can add a consequence to a
// published law without leaving it. The corollary goes to the same review queue as every submission and shows up
// under the law only once a person approves it, so nothing is added to the list here after a successful send.

import templateHtml from '@views/templates/add-corollary.html?raw';
import { apiPost } from '../utils/request.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import { trackPendoEvent, getRequestErrorType } from '@utils/pendo.ts';
import { isUsefulDuplicateMatch, scoreDuplicateSimilarity } from '@shared/modules/duplicate-similarity.ts';
import { COROLLARY_TEXT_MAX_LENGTH, COROLLARY_TEXT_MIN_LENGTH } from '@shared/modules/corollary-parser.ts';

export interface AddCorollaryOptions {
  /** The published law the corollary is for. */
  parentId: number;
  /** The law's text and the texts of the corollaries already listed, for the "may already be listed" hint. */
  existingTexts: readonly string[];
}

const SUBMIT_LABEL = 'Submit corollary';

export function AddCorollary({ parentId, existingTexts }: AddCorollaryOptions): HTMLElement {
  const el = document.createElement('div');
  el.className = 'add-corollary corollary-list-footer';
  el.innerHTML = templateHtml;
  hydrateIcons(el);

  const known = [...existingTexts];
  const $ = <T extends HTMLElement>(selector: string) => el.querySelector(selector) as T;

  const prompt = $('[data-add-corollary-prompt]');
  const openButton = $<HTMLButtonElement>('[data-action="open-add-corollary"]');
  const panel = $('[data-add-corollary-panel]');
  const form = $<HTMLFormElement>('[data-add-corollary-form]');
  const done = $('[data-add-corollary-done]');
  const textArea = $<HTMLTextAreaElement>('#add-corollary-text');
  const titleInput = $<HTMLInputElement>('#add-corollary-title-input');
  const authorInput = $<HTMLInputElement>('#add-corollary-author');
  const emailInput = $<HTMLInputElement>('#add-corollary-email');
  const honeypot = $<HTMLInputElement>('#add-corollary-website');
  const anonymous = $<HTMLInputElement>('#add-corollary-anonymous');
  const terms = $<HTMLInputElement>('#add-corollary-terms');
  const counter = $('[data-add-corollary-counter]');
  const duplicate = $('[data-add-corollary-duplicate]');
  const message = $('[data-add-corollary-message]');
  const requirements = $('[data-add-corollary-requirements]');
  const requirementsLabel = $('[data-add-corollary-requirements-label]');
  const textRequirement = $('[data-requirement="text"]');
  const termsRequirement = $('[data-requirement="terms"]');
  const submitButton = $<HTMLButtonElement>('[data-add-corollary-submit]');
  const submitText = $('[data-add-corollary-submit] .btn-text');

  let startedTracked = false;
  // A sent request is still waiting for its answer: the Submit button stays off and a second submit is ignored
  let sending = false;

  function showMessage(text: string) {
    message.textContent = text;
    message.className = 'submit-message error';
    message.hidden = false;
  }

  function clearMessage() {
    message.textContent = '';
    message.hidden = true;
  }

  /** Keeps the counter, the "still needed" line, the duplicate hint and the Submit button in step with the fields. */
  function refresh() {
    const length = textArea.value.length;
    const trimmed = textArea.value.trim().length;
    counter.textContent = `${length} / ${COROLLARY_TEXT_MAX_LENGTH}`;
    counter.classList.toggle('submit-char-counter-error', length > 0 && trimmed < COROLLARY_TEXT_MIN_LENGTH);

    const textMissing = trimmed < COROLLARY_TEXT_MIN_LENGTH;
    const termsMissing = !terms.checked;
    // Only what is still missing is listed; once nothing is, the line says so
    textRequirement.hidden = !textMissing;
    termsRequirement.hidden = !termsMissing;
    const ready = !textMissing && !termsMissing;
    requirements.classList.toggle('all-requirements-met', ready);
    requirementsLabel.textContent = ready ? 'Ready to submit.' : 'Still needed:';
    submitButton.disabled = !ready || sending;

    const text = textArea.value.trim();
    const listed = trimmed >= COROLLARY_TEXT_MIN_LENGTH && known.some((candidate) => isUsefulDuplicateMatch(scoreDuplicateSimilarity(text, candidate)));
    duplicate.hidden = !listed;
    duplicate.textContent = listed ? 'This may already be listed. Check the corollaries on this page before you submit.' : '';
  }

  function setLoading(isLoading: boolean) {
    sending = isLoading;
    submitButton.setAttribute('aria-busy', String(isLoading));
    submitText.textContent = isLoading ? 'Submitting...' : SUBMIT_LABEL;
    refresh();
  }

  function reset() {
    textArea.value = '';
    titleInput.value = '';
    clearMessage();
    refresh();
  }

  function open() {
    panel.hidden = false;
    prompt.hidden = true;
    openButton.setAttribute('aria-expanded', 'true');
    trackProductEvent('law.corollary_add_click', { surface: 'law_detail' });
    textArea.focus();
  }

  function close() {
    panel.hidden = true;
    prompt.hidden = false;
    openButton.setAttribute('aria-expanded', 'false');
    form.hidden = false;
    done.hidden = true;
    reset();
    openButton.focus();
  }

  openButton.addEventListener('click', open);
  $('[data-action="cancel-add-corollary"]').addEventListener('click', close);
  $('[data-action="close-add-corollary"]').addEventListener('click', close);
  $('[data-action="add-another-corollary"]').addEventListener('click', () => {
    done.hidden = true;
    form.hidden = false;
    reset();
    textArea.focus();
  });

  for (const field of [textArea, titleInput, authorInput, emailInput]) {
    field.addEventListener('input', () => {
      if (!startedTracked && field === textArea) {
        startedTracked = true;
        trackProductEvent('submit.start', { surface: 'corollary_form' });
      }
      clearMessage();
      refresh();
    });
  }
  terms.addEventListener('change', () => {
    clearMessage();
    refresh();
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    const text = textArea.value.trim();
    // Only non-personal details are reported: never the text, name or address themselves
    const failureContext = { text_length: text.length, is_anonymous: anonymous.checked };

    if (honeypot.value.trim()) {
      trackPendoEvent('law_corollary_submission_failed', { ...failureContext, failure_reason: 'spam_trap' });
      showMessage("We couldn't submit your corollary. Try again later.");
      return;
    }
    if (text.length < COROLLARY_TEXT_MIN_LENGTH || !terms.checked) {
      showMessage(text.length < COROLLARY_TEXT_MIN_LENGTH ? `Write at least ${COROLLARY_TEXT_MIN_LENGTH} characters.` : 'Accept the terms to submit.');
      return;
    }

    const title = titleInput.value.trim();
    const author = authorInput.value.trim();
    const email = emailInput.value.trim();
    setLoading(true);
    clearMessage();
    try {
      await apiPost('/api/v1/laws', {
        parent_id: parentId,
        text,
        title: title || undefined,
        author: anonymous.checked ? undefined : author || undefined,
        email: anonymous.checked ? undefined : email || undefined
      });
    } catch (error) {
      setLoading(false);
      trackPendoEvent('law_corollary_submission_failed', { ...failureContext, failure_reason: getRequestErrorType(error) });
      showMessage(error instanceof Error ? error.message : "We couldn't submit your corollary. Try again.");
      return;
    }

    // The corollary is saved: show that first, and keep an analytics failure from reaching the visitor or the listener
    setLoading(false);
    // A second corollary that repeats this one gets the "may already be listed" hint
    known.push(text);
    startedTracked = false;
    form.hidden = true;
    done.hidden = false;
    done.focus();
    try {
      trackProductEvent('submit.complete', { surface: 'corollary_form', result: 'success' });
      trackPendoEvent('law_corollary_submitted', {
        parent_law_id: String(parentId),
        text_length: text.length,
        is_anonymous: anonymous.checked,
        has_title: Boolean(title),
        has_author: Boolean(author) && !anonymous.checked,
        has_email: Boolean(email) && !anonymous.checked
      });
    } catch (error) {
      console.error('Corollary analytics failed:', error);
    }
  });

  refresh();
  return el;
}
