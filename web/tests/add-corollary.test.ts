import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AddCorollary } from '../src/components/add-corollary.ts';
import * as metricsModule from '../src/utils/metrics.ts';
import * as requestModule from '../src/utils/request.ts';
import * as pendoModule from '../src/utils/pendo.ts';

const LONG_TEXT = 'The restart always feels twice as long with a horn behind you.';

function mount(existingTexts: string[] = ['The light stays green just long enough to miss it.']) {
  const el = AddCorollary({ parentId: 5, existingTexts });
  document.body.appendChild(el);
  const $ = <T extends HTMLElement>(selector: string) => el.querySelector(selector) as T;
  const type = (selector: string, value: string) => {
    const field = $<HTMLInputElement | HTMLTextAreaElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const check = (selector: string, checked = true) => {
    const box = $<HTMLInputElement>(selector);
    box.checked = checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const submit = () => $<HTMLFormElement>('[data-add-corollary-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return { el, $, type, check, submit };
}

function mockPost(response: { ok: boolean; status?: number; body?: unknown } | Error) {
  globalThis.fetch = vi.fn().mockImplementation(async () => {
    if (response instanceof Error) throw response;
    return { ok: response.ok, status: response.status ?? (response.ok ? 201 : 400), json: async () => response.body ?? {} };
  });
}

function postedBody(): Record<string, unknown> {
  const call = vi.mocked(globalThis.fetch).mock.calls[0];
  return JSON.parse((call?.[1] as RequestInit).body as string);
}

describe('AddCorollary', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(metricsModule, 'trackProductEvent').mockImplementation(() => undefined);
    vi.spyOn(pendoModule, 'trackPendoEvent').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('starts collapsed, with only the prompt showing', () => {
    const { $ } = mount();
    expect($('[data-add-corollary-panel]').hidden).toBe(true);
    expect($('[data-add-corollary-prompt]').hidden).toBe(false);
    expect($('[data-action="open-add-corollary"]').getAttribute('aria-expanded')).toBe('false');
  });

  it('opens on the prompt button, focuses the text and records the click', () => {
    const { $ } = mount();
    $<HTMLButtonElement>('[data-action="open-add-corollary"]').click();
    expect($('[data-add-corollary-panel]').hidden).toBe(false);
    expect($('[data-add-corollary-prompt]').hidden).toBe(true);
    expect(document.activeElement?.id).toBe('add-corollary-text');
    expect(metricsModule.trackProductEvent).toHaveBeenCalledWith('law.corollary_add_click', { surface: 'law_detail' });
  });

  it('closes on Cancel, clears the fields and returns focus to the prompt button', () => {
    const { $, type } = mount();
    $<HTMLButtonElement>('[data-action="open-add-corollary"]').click();
    type('#add-corollary-text', LONG_TEXT);
    $<HTMLButtonElement>('[data-action="cancel-add-corollary"]').click();
    expect($('[data-add-corollary-panel]').hidden).toBe(true);
    expect($<HTMLTextAreaElement>('#add-corollary-text').value).toBe('');
    expect(document.activeElement).toBe($('[data-action="open-add-corollary"]'));
    expect($('[data-action="open-add-corollary"]').getAttribute('aria-expanded')).toBe('false');
  });

  it('lists only what is still needed, then says it is ready', () => {
    const { $, type, check } = mount();
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(true);
    expect($('[data-requirement="text"]').hidden).toBe(false);
    expect($('[data-requirement="terms"]').hidden).toBe(false);
    expect($('[data-add-corollary-requirements-label]').textContent).toBe('Still needed:');

    type('#add-corollary-text', LONG_TEXT);
    expect($('[data-requirement="text"]').hidden).toBe(true);
    expect($('[data-requirement="terms"]').hidden).toBe(false);
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(true);

    check('#add-corollary-terms');
    expect($('[data-requirement="terms"]').hidden).toBe(true);
    expect($('[data-add-corollary-requirements-label]').textContent).toBe('Ready to submit.');
    expect($('[data-add-corollary-requirements]').classList.contains('all-requirements-met')).toBe(true);
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(false);

    check('#add-corollary-terms', false);
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(true);
  });

  it('counts characters and flags a text that is too short', () => {
    const { $, type } = mount();
    type('#add-corollary-text', 'short');
    expect($('[data-add-corollary-counter]').textContent).toBe('5 / 1000');
    expect($('[data-add-corollary-counter]').classList.contains('submit-char-counter-error')).toBe(true);
    type('#add-corollary-text', LONG_TEXT);
    expect($('[data-add-corollary-counter]').classList.contains('submit-char-counter-error')).toBe(false);
  });

  it('hints, without blocking, when the text may already be listed', () => {
    const { $, type, check } = mount(['The light stays green just long enough to miss it.']);
    type('#add-corollary-text', 'The light stays green just long enough to miss it.');
    expect($('[data-add-corollary-duplicate]').hidden).toBe(false);
    expect($('[data-add-corollary-duplicate]').textContent).toContain('may already be listed');
    check('#add-corollary-terms');
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(false);
    type('#add-corollary-text', LONG_TEXT);
    expect($('[data-add-corollary-duplicate]').hidden).toBe(true);
  });

  it('sends the corollary, shows the thank-you and keeps it out of the list', async () => {
    mockPost({ ok: true, body: { id: 99 } });
    const { $, type, check, submit } = mount();
    $<HTMLButtonElement>('[data-action="open-add-corollary"]').click();
    type('#add-corollary-text', `  ${LONG_TEXT}  `);
    type('#add-corollary-title-input', ' A name ');
    type('#add-corollary-author', 'Pat');
    type('#add-corollary-email', 'pat@example.com');
    check('#add-corollary-terms');
    submit();

    await vi.waitFor(() => expect($('[data-add-corollary-done]').hidden).toBe(false));
    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toBe('/api/v1/laws');
    expect(postedBody()).toEqual({ parent_id: 5, text: LONG_TEXT, title: 'A name', author: 'Pat', email: 'pat@example.com' });
    expect($('[data-add-corollary-form]').hidden).toBe(true);
    expect(document.activeElement).toBe($('[data-add-corollary-done]'));
    expect($('[data-add-corollary-done]').textContent).toContain('after a person approves it');
    expect(pendoModule.trackPendoEvent).toHaveBeenCalledWith('law_corollary_submitted', expect.objectContaining({ parent_law_id: '5', is_anonymous: false, has_email: true }));
    // Nothing personal goes into analytics
    const properties = JSON.stringify(vi.mocked(pendoModule.trackPendoEvent).mock.calls);
    expect(properties).not.toContain('pat@example.com');
    expect(properties).not.toContain(LONG_TEXT);
  });

  it('leaves out the name and email when the visitor stays anonymous', async () => {
    mockPost({ ok: true });
    const { type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    type('#add-corollary-author', 'Pat');
    type('#add-corollary-email', 'pat@example.com');
    check('#add-corollary-anonymous');
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(postedBody()).toEqual({ parent_id: 5, text: LONG_TEXT });
  });

  it('offers another corollary after the thank-you, and a repeat of the last one gets the hint', async () => {
    mockPost({ ok: true });
    const { $, type, check, submit } = mount([]);
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect($('[data-add-corollary-done]').hidden).toBe(false));

    $<HTMLButtonElement>('[data-action="add-another-corollary"]').click();
    expect($('[data-add-corollary-form]').hidden).toBe(false);
    expect($('[data-add-corollary-done]').hidden).toBe(true);
    expect($<HTMLTextAreaElement>('#add-corollary-text').value).toBe('');
    expect(document.activeElement?.id).toBe('add-corollary-text');
    type('#add-corollary-text', LONG_TEXT);
    expect($('[data-add-corollary-duplicate]').hidden).toBe(false);
  });

  it('closes from the thank-you and is ready to open again', async () => {
    mockPost({ ok: true });
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect($('[data-add-corollary-done]').hidden).toBe(false));
    $<HTMLButtonElement>('[data-action="close-add-corollary"]').click();
    expect($('[data-add-corollary-panel]').hidden).toBe(true);
    expect($('[data-add-corollary-form]').hidden).toBe(false);
    expect($('[data-add-corollary-done]').hidden).toBe(true);
  });

  it('shows the server message and keeps what was typed when the server refuses', async () => {
    mockPost({ ok: false, status: 400, body: { error: 'This corollary repeats the law or one already listed for it.' } });
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect($('[data-add-corollary-message]').hidden).toBe(false));
    expect($('[data-add-corollary-message]').textContent).toBe('This corollary repeats the law or one already listed for it.');
    expect($<HTMLTextAreaElement>('#add-corollary-text').value).toBe(LONG_TEXT);
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(false);
    expect($('[data-add-corollary-submit]').getAttribute('aria-busy')).toBe('false');
    expect(pendoModule.trackPendoEvent).toHaveBeenCalledWith('law_corollary_submission_failed', expect.objectContaining({ failure_reason: expect.any(String) }));
  });

  it('shows a plain message when the request throws something that is not an Error', async () => {
    vi.spyOn(requestModule, 'apiPost').mockRejectedValue('offline');
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect($('[data-add-corollary-message]').hidden).toBe(false));
    expect($('[data-add-corollary-message]').textContent).toBe("We couldn't submit your corollary. Try again.");
  });

  it('clears the message as soon as the visitor edits', async () => {
    mockPost({ ok: false, status: 400, body: { error: 'Nope.' } });
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect($('[data-add-corollary-message]').hidden).toBe(false));
    type('#add-corollary-text', `${LONG_TEXT} More.`);
    expect($('[data-add-corollary-message]').hidden).toBe(true);
    check('#add-corollary-terms', false);
    check('#add-corollary-terms');
  });

  it('rejects a filled honeypot without sending anything', () => {
    mockPost({ ok: true });
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    $<HTMLInputElement>('#add-corollary-website').value = 'https://spam.example';
    submit();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect($('[data-add-corollary-message]').textContent).toBe("We couldn't submit your corollary. Try again later.");
  });

  it('does not send when the form is submitted before it is complete', () => {
    mockPost({ ok: true });
    const { $, type, check, submit } = mount();
    submit();
    expect($('[data-add-corollary-message]').textContent).toBe('Write at least 10 characters.');
    type('#add-corollary-text', LONG_TEXT);
    submit();
    expect($('[data-add-corollary-message]').textContent).toBe('Accept the terms to submit.');
    check('#add-corollary-terms');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('records the start of a corollary once per submission', () => {
    const { type } = mount();
    type('#add-corollary-text', 'a');
    type('#add-corollary-text', 'ab');
    type('#add-corollary-author', 'x');
    const starts = vi.mocked(metricsModule.trackProductEvent).mock.calls.filter(([name]) => name === 'submit.start');
    expect(starts).toHaveLength(1);
  });

  it('keeps Submit off and ignores a second submit while the first is still being answered', async () => {
    let finish: (value: unknown) => void = () => undefined;
    vi.spyOn(requestModule, 'apiPost').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    // Editing a field or the terms meanwhile must not turn the button back on
    type('#add-corollary-text', `${LONG_TEXT} Again.`);
    check('#add-corollary-terms');
    expect($<HTMLButtonElement>('[data-add-corollary-submit]').disabled).toBe(true);
    submit();
    expect(requestModule.apiPost).toHaveBeenCalledTimes(1);
    finish({});
    await vi.waitFor(() => expect($('[data-add-corollary-done]').hidden).toBe(false));
  });

  it('sends nothing blank: spaces-only name, email and title are left out', async () => {
    mockPost({ ok: true });
    const { type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    type('#add-corollary-title-input', '   ');
    type('#add-corollary-author', '  ');
    type('#add-corollary-email', ' ');
    check('#add-corollary-terms');
    submit();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(postedBody()).toEqual({ parent_id: 5, text: LONG_TEXT });
  });

  it('does not report a failed submission when something after a saved corollary throws', async () => {
    mockPost({ ok: true });
    vi.mocked(metricsModule.trackProductEvent).mockImplementation((name) => {
      if (name === 'submit.complete') throw new Error('analytics down');
    });
    const { $, type, check, submit } = mount();
    type('#add-corollary-text', LONG_TEXT);
    check('#add-corollary-terms');
    submit();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await vi.waitFor(() => expect($('[data-add-corollary-done]').hidden).toBe(false));
    expect(pendoModule.trackPendoEvent).not.toHaveBeenCalledWith('law_corollary_submission_failed', expect.anything());
    expect($('[data-add-corollary-message]').hidden).toBe(true);
    expect(log).toHaveBeenCalled();
  });
});
