import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SuggestSource } from '../src/components/suggest-source.ts';
import * as metricsModule from '../src/utils/metrics.ts';
import * as requestModule from '../src/utils/request.ts';
import * as pendoModule from '../src/utils/pendo.ts';

const NOTE = 'First printed in a 1952 engineering newsletter, page 4.';

function mount(section: 'origin' | 'source_status' = 'source_status', contactPath?: string) {
  const el = SuggestSource({ lawId: 7, section, contactPath });
  document.body.appendChild(el);
  const $ = <T extends HTMLElement>(selector: string) => el.querySelector(selector) as T;
  const type = (selector: string, value: string) => {
    const field = $<HTMLInputElement | HTMLTextAreaElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const submit = () => $<HTMLFormElement>('[data-suggest-source-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  return { el, $, type, submit };
}

function mockPost(response: { ok: boolean; status?: number; body?: unknown }) {
  globalThis.fetch = vi.fn().mockImplementation(async () => ({
    ok: response.ok,
    status: response.status ?? (response.ok ? 202 : 400),
    json: async () => response.body ?? {}
  }));
}

function postedBody(): Record<string, unknown> {
  const call = vi.mocked(globalThis.fetch).mock.calls[0];
  return JSON.parse((call?.[1] as RequestInit).body as string);
}

describe('SuggestSource', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(metricsModule, 'trackProductEvent').mockImplementation(() => undefined);
    vi.spyOn(pendoModule, 'trackPendoEvent').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('starts collapsed, with only the prompt showing, and names its section', () => {
    const { el, $ } = mount('origin');
    expect(el.getAttribute('data-suggest-source')).toBe('origin');
    expect($('[data-suggest-source-panel]').hidden).toBe(true);
    expect($('[data-suggest-source-prompt]').hidden).toBe(false);
    expect($('[data-action="open-suggest-source"]').getAttribute('aria-expanded')).toBe('false');
  });

  it.each([
    ['origin', 'law_origin'],
    ['source_status', 'law_source_status'],
  ] as const)('opens from the %s section, focuses the note and records the click', (section, surface) => {
    const { $ } = mount(section);
    $<HTMLButtonElement>('[data-action="open-suggest-source"]').click();
    expect($('[data-suggest-source-panel]').hidden).toBe(false);
    expect($('[data-suggest-source-prompt]').hidden).toBe(true);
    expect($('[data-action="open-suggest-source"]').getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.id).toBe('suggest-source-note');
    expect(metricsModule.trackProductEvent).toHaveBeenCalledWith('law.source_suggest_click', { surface });
  });

  it('closes on Cancel, clears the fields and returns focus to the prompt button', () => {
    const { $, type } = mount();
    $<HTMLButtonElement>('[data-action="open-suggest-source"]').click();
    type('#suggest-source-note', NOTE);
    type('#suggest-source-url', 'https://example.com');
    $<HTMLButtonElement>('[data-action="cancel-suggest-source"]').click();
    expect($('[data-suggest-source-panel]').hidden).toBe(true);
    expect($<HTMLTextAreaElement>('#suggest-source-note').value).toBe('');
    expect($<HTMLInputElement>('#suggest-source-url').value).toBe('');
    expect(document.activeElement).toBe($('[data-action="open-suggest-source"]'));
  });

  it('keeps Send off until the note is long enough, and counts characters', () => {
    const { $, type } = mount();
    expect($<HTMLButtonElement>('[data-suggest-source-submit]').disabled).toBe(true);
    type('#suggest-source-note', 'short');
    expect($('[data-suggest-source-counter]').textContent).toBe('5 / 2000');
    expect($('[data-suggest-source-counter]').classList.contains('submit-char-counter-error')).toBe(true);
    expect($<HTMLButtonElement>('[data-suggest-source-submit]').disabled).toBe(true);
    type('#suggest-source-note', NOTE);
    expect($('[data-suggest-source-counter]').classList.contains('submit-char-counter-error')).toBe(false);
    expect($<HTMLButtonElement>('[data-suggest-source-submit]').disabled).toBe(false);
  });

  it('sends the note for this law, shows the thank-you and records it without personal details', async () => {
    mockPost({ ok: true, body: { law_id: 7, message: 'Source suggestion sent' } });
    const { $, type, submit } = mount('origin');
    $<HTMLButtonElement>('[data-action="open-suggest-source"]').click();
    type('#suggest-source-note', `  ${NOTE}  `);
    type('#suggest-source-url', ' https://example.com/newsletter ');
    type('#suggest-source-email', 'ann@example.com');
    submit();

    await vi.waitFor(() => expect($('[data-suggest-source-done]').hidden).toBe(false));
    expect(vi.mocked(globalThis.fetch).mock.calls[0]?.[0]).toBe('/api/v1/laws/7/source-suggestions');
    expect(postedBody()).toEqual({ note: NOTE, source_url: 'https://example.com/newsletter', email: 'ann@example.com' });
    expect($('[data-suggest-source-form]').hidden).toBe(true);
    expect(document.activeElement).toBe($('[data-suggest-source-done]'));
    expect(pendoModule.trackPendoEvent).toHaveBeenCalledWith('law_source_suggested', {
      law_id: '7', section: 'origin', note_length: NOTE.length, has_source_url: true, has_email: true
    });
    const properties = JSON.stringify(vi.mocked(pendoModule.trackPendoEvent).mock.calls);
    expect(properties).not.toContain('ann@example.com');
    expect(properties).not.toContain(NOTE);
    expect(properties).not.toContain('example.com/newsletter');
  });

  it('leaves out a blank link and email', async () => {
    mockPost({ ok: true });
    const { type, submit } = mount();
    type('#suggest-source-note', NOTE);
    type('#suggest-source-url', '  ');
    type('#suggest-source-email', ' ');
    submit();
    await vi.waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    expect(postedBody()).toEqual({ note: NOTE });
  });

  it('closes from the thank-you and is ready to open again', async () => {
    mockPost({ ok: true });
    const { $, type, submit } = mount();
    type('#suggest-source-note', NOTE);
    submit();
    await vi.waitFor(() => expect($('[data-suggest-source-done]').hidden).toBe(false));
    $<HTMLButtonElement>('[data-action="close-suggest-source"]').click();
    expect($('[data-suggest-source-panel]').hidden).toBe(true);
    expect($('[data-suggest-source-form]').hidden).toBe(false);
    expect($('[data-suggest-source-done]').hidden).toBe(true);
    expect($<HTMLTextAreaElement>('#suggest-source-note').value).toBe('');
  });

  it('shows the server message, keeps what was typed and records the failure', async () => {
    mockPost({ ok: false, status: 503, body: { error: "We can't take notes here right now. Use the Contact page instead." } });
    const { $, type, submit } = mount();
    type('#suggest-source-note', NOTE);
    submit();
    await vi.waitFor(() => expect($('[data-suggest-source-message]').hidden).toBe(false));
    expect($('[data-suggest-source-message]').textContent).toBe("We can't take notes here right now. Use the Contact page instead.");
    expect($<HTMLTextAreaElement>('#suggest-source-note').value).toBe(NOTE);
    expect($<HTMLButtonElement>('[data-suggest-source-submit]').disabled).toBe(false);
    expect($('[data-suggest-source-submit]').getAttribute('aria-busy')).toBe('false');
    expect(pendoModule.trackPendoEvent).toHaveBeenCalledWith('law_source_suggestion_failed', expect.objectContaining({ law_id: '7', failure_reason: expect.any(String) }));
  });

  it('shows a plain message when the request throws something that is not an Error', async () => {
    vi.spyOn(requestModule, 'apiPost').mockRejectedValue('offline');
    const { $, type, submit } = mount();
    type('#suggest-source-note', NOTE);
    submit();
    await vi.waitFor(() => expect($('[data-suggest-source-message]').hidden).toBe(false));
    expect($('[data-suggest-source-message]').textContent).toBe("We couldn't send your note. Try again.");
  });

  it('offers the Contact page for this law after a failed send, and takes the offer away on the next edit', async () => {
    mockPost({ ok: false, status: 503, body: { error: "We can't take notes here right now. Use the Contact page instead." } });
    const { $, type, submit } = mount('source_status', '/contact?law=a-law');
    expect($('[data-suggest-source-contact]').hidden).toBe(true);
    expect($('[data-suggest-source-contact-link]').getAttribute('href')).toBe('/contact?law=a-law');
    type('#suggest-source-note', NOTE);
    submit();
    await vi.waitFor(() => expect($('[data-suggest-source-message]').hidden).toBe(false));
    expect($('[data-suggest-source-contact]').hidden).toBe(false);
    type('#suggest-source-note', `${NOTE} More.`);
    expect($('[data-suggest-source-contact]').hidden).toBe(true);
  });

  it('points the Contact page link at the plain Contact page when no address is given, and keeps it off a note that was too short', () => {
    const { $, type, submit } = mount();
    expect($('[data-suggest-source-contact-link]').getAttribute('href')).toBe('/contact');
    type('#suggest-source-note', 'short');
    submit();
    expect($('[data-suggest-source-message]').hidden).toBe(false);
    expect($('[data-suggest-source-contact]').hidden).toBe(true);
  });

  it('ignores the answer to a send the visitor cancelled, so a reopened draft is not marked as sent', async () => {
    let finish: () => void = () => undefined;
    vi.spyOn(requestModule, 'apiPost').mockImplementation(() => new Promise((resolve) => { finish = () => resolve({}); }));
    const { $, type, submit } = mount();
    $<HTMLButtonElement>('[data-action="open-suggest-source"]').click();
    type('#suggest-source-note', NOTE);
    submit();
    expect($('[data-suggest-source-submit]').getAttribute('aria-busy')).toBe('true');

    $<HTMLButtonElement>('[data-action="cancel-suggest-source"]').click();
    expect($('[data-suggest-source-submit]').getAttribute('aria-busy')).toBe('false');
    $<HTMLButtonElement>('[data-action="open-suggest-source"]').click();
    type('#suggest-source-note', 'A second, different note about the same law.');
    finish();
    await Promise.resolve();
    await Promise.resolve();

    expect($('[data-suggest-source-done]').hidden).toBe(true);
    expect($('[data-suggest-source-form]').hidden).toBe(false);
    expect($<HTMLTextAreaElement>('#suggest-source-note').value).toBe('A second, different note about the same law.');
    expect(pendoModule.trackPendoEvent).not.toHaveBeenCalledWith('law_source_suggested', expect.anything());
  });

  it('ignores the failure of a send the visitor cancelled', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    vi.spyOn(requestModule, 'apiPost').mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    const { $, type, submit } = mount();
    $<HTMLButtonElement>('[data-action="open-suggest-source"]').click();
    type('#suggest-source-note', NOTE);
    submit();
    $<HTMLButtonElement>('[data-action="cancel-suggest-source"]').click();
    fail(new Error('Late failure.'));
    await Promise.resolve();
    await Promise.resolve();

    expect($('[data-suggest-source-message]').hidden).toBe(true);
    expect(pendoModule.trackPendoEvent).not.toHaveBeenCalledWith('law_source_suggestion_failed', expect.anything());
  });

  it('clears the message as soon as the visitor edits', async () => {
    mockPost({ ok: false, status: 400, body: { error: 'Nope.' } });
    const { $, type, submit } = mount();
    type('#suggest-source-note', NOTE);
    submit();
    await vi.waitFor(() => expect($('[data-suggest-source-message]').hidden).toBe(false));
    type('#suggest-source-email', 'a');
    expect($('[data-suggest-source-message]').hidden).toBe(true);
  });

  it('rejects a filled honeypot without sending anything', () => {
    mockPost({ ok: true });
    const { $, type, submit } = mount();
    type('#suggest-source-note', NOTE);
    $<HTMLInputElement>('#suggest-source-website').value = 'https://spam.example';
    submit();
    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect($('[data-suggest-source-message]').textContent).toBe("We couldn't send your note. Try again later.");
    expect(pendoModule.trackPendoEvent).toHaveBeenCalledWith('law_source_suggestion_failed', expect.objectContaining({ failure_reason: 'spam_trap' }));
  });

  it('does not send a note that is too short', () => {
    mockPost({ ok: true });
    const { $, submit } = mount();
    submit();
    expect($('[data-suggest-source-message]').textContent).toBe('Write at least 10 characters.');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('keeps Send off and ignores a second submit while the first is still being answered', async () => {
    let finish: (value: unknown) => void = () => undefined;
    vi.spyOn(requestModule, 'apiPost').mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const { $, type, submit } = mount();
    type('#suggest-source-note', NOTE);
    submit();
    expect($('[data-suggest-source-submit] .btn-text').textContent).toBe('Sending...');
    type('#suggest-source-note', `${NOTE} Again.`);
    expect($<HTMLButtonElement>('[data-suggest-source-submit]').disabled).toBe(true);
    submit();
    expect(requestModule.apiPost).toHaveBeenCalledTimes(1);
    finish({});
    await vi.waitFor(() => expect($('[data-suggest-source-done]').hidden).toBe(false));
    expect($('[data-suggest-source-submit] .btn-text').textContent).toBe('Send source');
  });
});
