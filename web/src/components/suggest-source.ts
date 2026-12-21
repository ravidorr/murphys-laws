// "Suggest a source" on a law page: a prompt in the Source status or Origin and history section that opens a short
// form in place, so a visitor who knows a better source, attribution or duplicate can send it from the law they are
// reading, with the law already named, instead of going to the Contact page. The note is emailed to the moderators;
// nothing on the page changes after a successful send.

import templateHtml from '@views/templates/suggest-source.html?raw';
import { apiPost } from '../utils/request.ts';
import { hydrateIcons } from '@utils/icons.ts';
import { trackProductEvent } from '@utils/metrics.ts';
import { trackPendoEvent, getRequestErrorType } from '@utils/pendo.ts';

/** The section the form sits in: the "Origin and history" section, or the "Source status" one of a law without it. */
export type SuggestSourceSection = 'origin' | 'source_status';

export interface SuggestSourceOptions {
  /** The published law the note is about. */
  lawId: number;
  section: SuggestSourceSection;
  /** Where the Contact page link offered after a failed send goes: this law's Contact page address. */
  contactPath?: string;
}

export const SOURCE_NOTE_MIN_LENGTH = 10;
export const SOURCE_NOTE_MAX_LENGTH = 2000;
const SUBMIT_LABEL = 'Send source';

export function SuggestSource({ lawId, section, contactPath = '/contact' }: SuggestSourceOptions): HTMLElement {
  const el = document.createElement('div');
  el.className = 'suggest-source';
  el.setAttribute('data-suggest-source', section);
  el.innerHTML = templateHtml;
  hydrateIcons(el);

  const $ = <T extends HTMLElement>(selector: string) => el.querySelector(selector) as T;

  const prompt = $('[data-suggest-source-prompt]');
  const openButton = $<HTMLButtonElement>('[data-action="open-suggest-source"]');
  const panel = $('[data-suggest-source-panel]');
  const form = $<HTMLFormElement>('[data-suggest-source-form]');
  const done = $('[data-suggest-source-done]');
  const noteArea = $<HTMLTextAreaElement>('#suggest-source-note');
  const urlInput = $<HTMLInputElement>('#suggest-source-url');
  const emailInput = $<HTMLInputElement>('#suggest-source-email');
  const honeypot = $<HTMLInputElement>('#suggest-source-website');
  const counter = $('[data-suggest-source-counter]');
  const message = $('[data-suggest-source-message]');
  const contactNote = $('[data-suggest-source-contact]');
  const submitButton = $<HTMLButtonElement>('[data-suggest-source-submit]');
  const submitText = $('[data-suggest-source-submit] .btn-text');

  $('[data-suggest-source-contact-link]').setAttribute('href', contactPath);

  // A sent request is still waiting for its answer: the Send button stays off and a second submit is ignored
  let sending = false;
  // Counts the sends; closing the form moves it on, so the answer to a send the visitor walked away from is ignored
  let attempt = 0;

  /** The Contact page link goes with a failed send, whose message may point there and the form has no other way out. */
  function showMessage(text: string, offerContact = false) {
    message.textContent = text;
    message.className = 'submit-message error';
    message.hidden = false;
    contactNote.hidden = !offerContact;
  }

  function clearMessage() {
    message.textContent = '';
    message.hidden = true;
    contactNote.hidden = true;
  }

  /** Keeps the counter and the Send button in step with the note. */
  function refresh() {
    const length = noteArea.value.length;
    const tooShort = noteArea.value.trim().length < SOURCE_NOTE_MIN_LENGTH;
    counter.textContent = `${length} / ${SOURCE_NOTE_MAX_LENGTH}`;
    counter.classList.toggle('submit-char-counter-error', length > 0 && tooShort);
    submitButton.disabled = tooShort || sending;
  }

  function setLoading(isLoading: boolean) {
    sending = isLoading;
    submitButton.setAttribute('aria-busy', String(isLoading));
    submitText.textContent = isLoading ? 'Sending...' : SUBMIT_LABEL;
    refresh();
  }

  function reset() {
    noteArea.value = '';
    urlInput.value = '';
    clearMessage();
    refresh();
  }

  function open() {
    panel.hidden = false;
    prompt.hidden = true;
    openButton.setAttribute('aria-expanded', 'true');
    trackProductEvent('law.source_suggest_click', { surface: section === 'origin' ? 'law_origin' : 'law_source_status' });
    noteArea.focus();
  }

  function close() {
    attempt += 1;
    setLoading(false);
    panel.hidden = true;
    prompt.hidden = false;
    openButton.setAttribute('aria-expanded', 'false');
    form.hidden = false;
    done.hidden = true;
    reset();
    openButton.focus();
  }

  openButton.addEventListener('click', open);
  $('[data-action="cancel-suggest-source"]').addEventListener('click', close);
  $('[data-action="close-suggest-source"]').addEventListener('click', close);

  for (const field of [noteArea, urlInput, emailInput]) {
    field.addEventListener('input', () => {
      clearMessage();
      refresh();
    });
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (sending) return;
    const note = noteArea.value.trim();
    const sourceUrl = urlInput.value.trim();
    const email = emailInput.value.trim();
    // Only non-personal details are reported: never the note, link or address themselves
    const context = {
      law_id: String(lawId),
      section,
      note_length: note.length,
      has_source_url: Boolean(sourceUrl),
      has_email: Boolean(email)
    };

    if (honeypot.value.trim()) {
      trackPendoEvent('law_source_suggestion_failed', { ...context, failure_reason: 'spam_trap' });
      showMessage("We couldn't send your note. Try again later.");
      return;
    }
    if (note.length < SOURCE_NOTE_MIN_LENGTH) {
      showMessage(`Write at least ${SOURCE_NOTE_MIN_LENGTH} characters.`);
      return;
    }

    const thisAttempt = ++attempt;
    setLoading(true);
    clearMessage();
    try {
      await apiPost(`/api/v1/laws/${lawId}/source-suggestions`, {
        note,
        source_url: sourceUrl || undefined,
        email: email || undefined
      });
    } catch (error) {
      if (thisAttempt !== attempt) return;
      setLoading(false);
      trackPendoEvent('law_source_suggestion_failed', { ...context, failure_reason: getRequestErrorType(error) });
      showMessage(error instanceof Error ? error.message : "We couldn't send your note. Try again.", true);
      return;
    }

    // The visitor closed the form while this was sending; what is on screen now is a new draft, not this note
    if (thisAttempt !== attempt) return;
    setLoading(false);
    form.hidden = true;
    done.hidden = false;
    done.focus();
    trackPendoEvent('law_source_suggested', context);
  });

  refresh();
  return el;
}
