import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const apiPost = vi.fn();
const apiGet = vi.fn();
const trackProductEvent = vi.fn();
vi.mock('../src/utils/request.ts', () => ({
  apiPost: (...args: unknown[]) => apiPost(...args),
  apiGet: (...args: unknown[]) => apiGet(...args),
}));
const push = {
  isPushSupported: vi.fn(),
  getPushSubscription: vi.fn(),
  enablePush: vi.fn(),
  disablePush: vi.fn(),
};
vi.mock('../src/utils/push-notifications.ts', () => ({
  isPushSupported: () => push.isPushSupported(),
  getPushSubscription: () => push.getPushSubscription(),
  enablePush: () => push.enablePush(),
  disablePush: () => push.disablePush(),
}));
vi.mock('../src/utils/metrics.ts', () => ({ trackProductEvent: (...args: unknown[]) => trackProductEvent(...args) }));
const loadScript = vi.fn();
vi.mock('../src/utils/third-party.ts', () => ({ loadScript: (...args: unknown[]) => loadScript(...args) }));
const getConsentedVisitorId = vi.fn();
vi.mock('../src/utils/novus-agent.ts', () => ({ getConsentedVisitorId: () => getConsentedVisitorId() }));

import { DailyEmailSignup } from '../src/components/daily-email-signup.ts';

describe('DailyEmailSignup', () => {
  let section: HTMLElement;
  let input: HTMLInputElement;
  let status: HTMLElement;
  const submit = async () => {
    section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  };

  beforeEach(() => {
    vi.clearAllMocks();
    apiGet.mockResolvedValue({ token: 'tok-1', turnstile_site_key: null });
    loadScript.mockResolvedValue(undefined);
    getConsentedVisitorId.mockReturnValue('');
    push.isPushSupported.mockReturnValue(false);
    section = DailyEmailSignup();
    document.body.replaceChildren(section);
    input = section.querySelector('input')!;
    status = section.querySelector('[data-daily-email-status]')!;
  });

  it('renders a labelled form', () => {
    expect(section.getAttribute('data-home-zone')).toBe('daily-email');
    expect(section.querySelector('form')!.getAttribute('aria-label')).toBe('Subscribe to the daily law email');
    expect(input.type).toBe('email');
  });

  it('posts the trimmed address and tells the visitor to confirm', async () => {
    apiPost.mockResolvedValue({ status: 'check_your_email' });
    input.value = '  ann@example.com ';
    await submit();
    expect(apiGet).toHaveBeenCalledWith('/api/v1/subscriptions/token');
    expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', { email: 'ann@example.com', token: 'tok-1', website: '' });
    expect(status.textContent).toContain('confirm your address');
    expect(status.textContent).toContain('Check your spam folder');
    expect(input.value).toBe('');
    expect(trackProductEvent).toHaveBeenCalledWith('subscribe.email', { surface: 'home', result: 'requested' });
    expect(section.querySelector('button')!.disabled).toBe(false);
  });

  it('sends the visitor id when the visitor allowed analytics, so the server can record the confirmation', async () => {
    apiPost.mockResolvedValue({ status: 'check_your_email' });
    getConsentedVisitorId.mockReturnValue('murphy-12345678-1234-4123-8123-123456789abc');
    input.value = 'ann@example.com';
    await submit();
    expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', {
      email: 'ann@example.com',
      token: 'tok-1',
      website: '',
      visitor_id: 'murphy-12345678-1234-4123-8123-123456789abc',
    });
  });

  it('shows an error and keeps the address when the request fails', async () => {
    apiPost.mockRejectedValue(new Error('boom'));
    input.value = 'ann@example.com';
    await submit();
    expect(status.textContent).toContain('could not be started');
    expect(input.value).toBe('ann@example.com');
    expect(trackProductEvent).toHaveBeenCalledWith('subscribe.email', { surface: 'home', result: 'error' });
    expect(section.querySelector('button')!.disabled).toBe(false);
  });

  describe('Pendo tracking', () => {
    type PendoTrack = (eventName: string, properties?: Record<string, unknown>) => void;
    let track: ReturnType<typeof vi.fn<PendoTrack>>;

    beforeEach(() => {
      track = vi.fn<PendoTrack>();
      window.pendo = { track };
    });

    afterEach(() => {
      delete window.pendo;
    });

    it('sends email_signup_requested when the server accepts the address', async () => {
      apiPost.mockResolvedValue({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      await submit();
      expect(track).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith('email_signup_requested', { surface: 'home' });
    });

    it('sends email_signup_failed with the error type when the request fails', async () => {
      apiPost.mockRejectedValue(new Error('Request timed out'));
      input.value = 'ann@example.com';
      await submit();
      expect(track).toHaveBeenCalledTimes(1);
      expect(track).toHaveBeenCalledWith('email_signup_failed', { surface: 'home', error_type: 'timeout' });
    });
  });

  it('has a trap field that people and screen readers never reach', () => {
    const trap = section.querySelector<HTMLInputElement>('[data-daily-email-trap]')!;
    expect(trap.name).toBe('website');
    expect(trap.tabIndex).toBe(-1);
    expect(trap.autocomplete).toBe('off');
    const wrapper = trap.parentElement!;
    expect(wrapper.classList.contains('hidden')).toBe(true);
    expect(wrapper.getAttribute('aria-hidden')).toBe('true');
    expect(wrapper.getAttribute('style')).toBeNull();
  });

  it('sends whatever is in the trap field, so the server can tell a bot', async () => {
    apiPost.mockResolvedValue({ status: 'check_your_email' });
    section.querySelector<HTMLInputElement>('[data-daily-email-trap]')!.value = 'http://spam.example';
    input.value = 'ann@example.com';
    await submit();
    expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', { email: 'ann@example.com', token: 'tok-1', website: 'http://spam.example' });
  });

  it('fetches a fresh token after a signup so the next one has its own', async () => {
    apiPost.mockResolvedValue({ status: 'check_your_email' });
    apiGet.mockResolvedValueOnce({ token: 'tok-1' }).mockResolvedValueOnce({ token: 'tok-2' });
    section = DailyEmailSignup();
    document.body.replaceChildren(section);
    input = section.querySelector('input')!;
    input.value = 'ann@example.com';
    await submit();
    input.value = 'bob@example.com';
    await submit();
    expect(apiPost).toHaveBeenNthCalledWith(1, '/api/v1/subscriptions', expect.objectContaining({ token: 'tok-1' }));
    expect(apiPost).toHaveBeenNthCalledWith(2, '/api/v1/subscriptions', expect.objectContaining({ token: 'tok-2' }));
  });

  it('sends a null token when none could be fetched, and still reports the server answer', async () => {
    apiGet.mockRejectedValue(new Error('offline'));
    section = DailyEmailSignup();
    document.body.replaceChildren(section);
    input = section.querySelector('input')!;
    status = section.querySelector('[data-daily-email-status]')!;
    apiPost.mockRejectedValue(new Error('Invalid request. Please check your input.'));
    input.value = 'ann@example.com';
    await submit();
    expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', { email: 'ann@example.com', token: null, website: '' });
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(status.textContent).toContain('could not be started');
  });

  it('treats a response without a token as no token', async () => {
    apiGet.mockResolvedValue({ token: 5 });
    section = DailyEmailSignup();
    document.body.replaceChildren(section);
    input = section.querySelector('input')!;
    apiPost.mockResolvedValue({});
    input.value = 'ann@example.com';
    await submit();
    expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', expect.objectContaining({ token: null }));
  });

  describe('Turnstile', () => {
    const SITE_KEY = '1x00000000000000000000AA';
    type Options = {
      sitekey: string;
      action: string;
      appearance: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': (code?: unknown) => void;
    };
    const turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    const options = () => turnstile.render.mock.calls[0]?.[1] as Options;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    const open = async () => {
      apiGet.mockResolvedValue({ token: 'tok-1', turnstile_site_key: SITE_KEY });
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      input = section.querySelector('input')!;
      status = section.querySelector('[data-daily-email-status]')!;
      await settle();
    };

    beforeEach(() => {
      turnstile.render.mockReturnValue('widget-1');
      (window as unknown as { turnstile?: unknown }).turnstile = turnstile;
    });
    afterEach(() => {
      delete (window as unknown as { turnstile?: unknown }).turnstile;
    });

    it('draws no widget, loads no script and sends no Turnstile token while the server hands out no site key', async () => {
      apiPost.mockResolvedValue({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      await submit();
      expect(loadScript).not.toHaveBeenCalled();
      expect(turnstile.render).not.toHaveBeenCalled();
      expect((apiPost.mock.calls[0]?.[1] as Record<string, unknown>).turnstile_token).toBeUndefined();
      expect(section.querySelector('[data-daily-email-turnstile]')!.children).toHaveLength(0);
    });

    it('loads Cloudflare\'s script for explicit rendering and draws a widget that shows itself only when it doubts the visitor', async () => {
      await open();
      expect(loadScript).toHaveBeenCalledWith('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit');
      expect(turnstile.render).toHaveBeenCalledWith(
        section.querySelector('[data-daily-email-turnstile]'),
        expect.objectContaining({ sitekey: SITE_KEY, action: 'subscribe', appearance: 'interaction-only' }),
      );
    });

    it('sends the widget\'s token with the address and asks the widget for a new one afterwards', async () => {
      await open();
      options().callback('cf-token');
      apiPost.mockResolvedValue({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      await submit();
      expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', expect.objectContaining({ email: 'ann@example.com', token: 'tok-1', turnstile_token: 'cf-token' }));
      expect(turnstile.reset).toHaveBeenCalledWith('widget-1');

      // The token was used up: the next try waits for the widget's new one
      input.value = 'bob@example.com';
      await submit();
      expect(apiPost).toHaveBeenCalledTimes(1);
    });

    it('asks the widget for a new token after a failed try as well', async () => {
      await open();
      options().callback('cf-token');
      apiPost.mockRejectedValue(new Error('boom'));
      input.value = 'ann@example.com';
      await submit();
      expect(turnstile.reset).toHaveBeenCalledWith('widget-1');
      expect(status.textContent).toContain('could not be started');
    });

    describe('when Subscribe is pressed before the check has finished', () => {
      beforeEach(() => vi.useFakeTimers());
      afterEach(() => vi.useRealTimers());

      const openAndPress = async () => {
        apiGet.mockResolvedValue({ token: 'tok-1', turnstile_site_key: SITE_KEY });
        section = DailyEmailSignup();
        document.body.replaceChildren(section);
        input = section.querySelector('input')!;
        status = section.querySelector('[data-daily-email-status]')!;
        await vi.advanceTimersByTimeAsync(0);
        input.value = 'ann@example.com';
        section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        await vi.advanceTimersByTimeAsync(0);
      };

      it('holds the press, says so, and sends by itself with the token once the check returns', async () => {
        apiPost.mockResolvedValue({ status: 'check_your_email' });
        await openAndPress();
        expect(apiPost).not.toHaveBeenCalled();
        expect(status.textContent).toBe('Checking that you are a person...');
        expect(section.querySelector('button')!.disabled).toBe(true);

        options().callback('cf-token');
        await vi.advanceTimersByTimeAsync(0);
        expect(apiPost).toHaveBeenCalledTimes(1);
        expect(apiPost).toHaveBeenCalledWith('/api/v1/subscriptions', expect.objectContaining({ turnstile_token: 'cf-token' }));
        expect(status.textContent).toContain('Check your inbox');
      });

      it('stops waiting after a while, spends no form token, unlocks the form and keeps the address', async () => {
        await openAndPress();
        await vi.advanceTimersByTimeAsync(20000);
        expect(apiPost).not.toHaveBeenCalled();
        expect(status.textContent).toContain('taking longer than expected');
        expect(section.querySelector('button')!.disabled).toBe(false);
        expect(input.value).toBe('ann@example.com');
      });

      it('stops waiting at once and says the check cannot run when the widget reports an error', async () => {
        await openAndPress();
        options()['error-callback']();
        await vi.advanceTimersByTimeAsync(0);
        expect(apiPost).not.toHaveBeenCalled();
        expect(status.textContent).toContain('could not run');
        expect(section.querySelector('button')!.disabled).toBe(false);
      });
    });

    it('forgets a token that expired or errored, so it is never sent', async () => {
      await open();
      for (const callback of [options()['expired-callback'], () => options()['error-callback']()]) {
        options().callback('cf-token');
        callback();
        input.value = 'ann@example.com';
        await submit();
        expect(apiPost).not.toHaveBeenCalled();
      }
    });

    it('tells the visitor to reload when the script cannot load, and never posts without the check', async () => {
      loadScript.mockRejectedValue(new Error('Failed to load script'));
      await open();
      input.value = 'ann@example.com';
      await submit();
      expect(apiPost).not.toHaveBeenCalled();
      expect(status.textContent).toContain('could not run');
    });

    it('treats a script that loaded without starting Turnstile as a failed load', async () => {
      delete (window as unknown as { turnstile?: unknown }).turnstile;
      await open();
      input.value = 'ann@example.com';
      await submit();
      expect(status.textContent).toContain('could not run');
    });

    it('reuses the widget\'s token for the retry after a refused form token, since Turnstile was not asked yet', async () => {
      vi.useFakeTimers();
      try {
        apiGet.mockResolvedValue({ token: 'tok-1', turnstile_site_key: SITE_KEY });
        section = DailyEmailSignup();
        document.body.replaceChildren(section);
        input = section.querySelector('input')!;
        await vi.advanceTimersByTimeAsync(0);
        options().callback('cf-token');
        apiPost.mockRejectedValueOnce(new Error('The sign-up form expired. Please try again.')).mockResolvedValueOnce({ status: 'check_your_email' });
        input.value = 'ann@example.com';
        section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        await vi.advanceTimersByTimeAsync(4000);
        expect(apiPost).toHaveBeenCalledTimes(2);
        expect(apiPost).toHaveBeenNthCalledWith(1, '/api/v1/subscriptions', expect.objectContaining({ turnstile_token: 'cf-token' }));
        expect(apiPost).toHaveBeenNthCalledWith(2, '/api/v1/subscriptions', expect.objectContaining({ turnstile_token: 'cf-token' }));
        expect(turnstile.reset).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      'Signups are busy right now. Please try again later.',
      'The check that you are a person could not be completed. Please try again.',
      'The check that you are a person is not available right now. Please try again in a minute.',
    ])('shows the server\'s own text when the check is refused: %s', async (message) => {
      await open();
      options().callback('cf-token');
      apiPost.mockRejectedValue(new Error(message));
      input.value = 'ann@example.com';
      await submit();
      expect(status.textContent).toBe(message);
    });

    it('tells the visitor the check cannot run when the widget reports an error, and clears that once it produces a token', async () => {
      await open();
      options()['error-callback']();
      input.value = 'ann@example.com';
      await submit();
      expect(apiPost).not.toHaveBeenCalled();
      expect(status.textContent).toContain('could not run');
      expect(status.textContent).toContain('challenges.cloudflare.com');

      options().callback('cf-token');
      apiPost.mockResolvedValue({ status: 'check_your_email' });
      await submit();
      expect(apiPost).toHaveBeenCalledTimes(1);
    });

    it('does not leave the button stuck when the widget cannot be reset after a try', async () => {
      await open();
      options().callback('cf-token');
      turnstile.reset.mockImplementation(() => { throw new Error('widget removed'); });
      apiPost.mockResolvedValue({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      await submit();
      expect(section.querySelector('button')!.disabled).toBe(false);
      input.value = 'bob@example.com';
      await submit();
      expect(status.textContent).toContain('could not run');
      expect(apiPost).toHaveBeenCalledTimes(1);
    });

    it('ignores a second press while the first is still being handled', async () => {
      await open();
      options().callback('cf-token');
      let finish: (value: unknown) => void = () => {};
      apiPost.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      input.value = 'ann@example.com';
      const form = section.querySelector('form')!;
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await settle();
      expect(apiPost).toHaveBeenCalledTimes(1);
      finish({ status: 'check_your_email' });
      await settle();
    });

    it('draws the widget from a later token fetch when the first one failed', async () => {
      apiGet.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ token: 'tok-2', turnstile_site_key: SITE_KEY });
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      input = section.querySelector('input')!;
      status = section.querySelector('[data-daily-email-status]')!;
      await settle();
      expect(turnstile.render).not.toHaveBeenCalled();

      // The first try goes out without a Turnstile token and is refused; the fetch after it brings the site key
      apiPost.mockRejectedValue(new Error('The check that you are a person could not be completed. Please try again.'));
      input.value = 'ann@example.com';
      await submit();
      await settle();
      expect(turnstile.render).toHaveBeenCalledTimes(1);
      expect(loadScript).toHaveBeenCalledTimes(1);
    });

    it('draws the widget only once however many token fetches bring the site key', async () => {
      await open();
      options().callback('cf-token');
      apiPost.mockResolvedValue({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      await submit();
      await settle();
      expect(turnstile.render).toHaveBeenCalledTimes(1);
    });

    it('removes the widget when the form goes away, and copes with Cloudflare\'s script being gone', async () => {
      await open();
      (section as unknown as { cleanup: () => void }).cleanup();
      expect(turnstile.remove).toHaveBeenCalledWith('widget-1');

      delete (window as unknown as { turnstile?: unknown }).turnstile;
      expect(() => (section as unknown as { cleanup: () => void }).cleanup()).not.toThrow();
    });

    it('has nothing to remove when no widget was drawn', () => {
      (section as unknown as { cleanup: () => void }).cleanup();
      expect(turnstile.remove).not.toHaveBeenCalled();
    });

    it('treats an empty or non-string site key as Turnstile being off', async () => {
      for (const key of ['', 5]) {
        apiGet.mockResolvedValue({ token: 'tok-1', turnstile_site_key: key });
        section = DailyEmailSignup();
        document.body.replaceChildren(section);
        await settle();
      }
      expect(loadScript).not.toHaveBeenCalled();
    });
  });

  describe('when the server says the form expired', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('fetches another token, waits, and tries once more', async () => {
      apiGet.mockResolvedValueOnce({ token: 'old' }).mockResolvedValueOnce({ token: 'new' }).mockResolvedValue({ token: 'next' });
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      input = section.querySelector('input')!;
      status = section.querySelector('[data-daily-email-status]')!;
      apiPost.mockRejectedValueOnce(new Error('The sign-up form expired. Please try again.')).mockResolvedValueOnce({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
      expect(apiPost).toHaveBeenCalledTimes(1);
      // The server refuses a token younger than 3 seconds, so the retry must not go out earlier
      await vi.advanceTimersByTimeAsync(2999);
      expect(apiPost).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await vi.advanceTimersByTimeAsync(500);
      expect(apiPost).toHaveBeenCalledTimes(2);
      expect(apiPost).toHaveBeenNthCalledWith(1, '/api/v1/subscriptions', expect.objectContaining({ token: 'old' }));
      expect(apiPost).toHaveBeenNthCalledWith(2, '/api/v1/subscriptions', expect.objectContaining({ token: 'new' }));
      expect(status.textContent).toContain('confirm your address');
    });

    it('counts the retry delay from when the replacement token arrives, not from when it was asked for', async () => {
      let issue: (value: { token: string }) => void = () => {};
      apiGet.mockResolvedValueOnce({ token: 'old' }).mockReturnValueOnce(new Promise((resolve) => { issue = resolve; })).mockResolvedValue({ token: 'next' });
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      input = section.querySelector('input')!;
      apiPost.mockRejectedValueOnce(new Error('The sign-up form expired. Please try again.')).mockResolvedValueOnce({ status: 'check_your_email' });
      input.value = 'ann@example.com';
      section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.advanceTimersByTimeAsync(5000);
      expect(apiPost).toHaveBeenCalledTimes(1);
      issue({ token: 'new' });
      await vi.advanceTimersByTimeAsync(3499);
      expect(apiPost).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(apiPost).toHaveBeenCalledTimes(2);
      expect(apiPost).toHaveBeenNthCalledWith(2, '/api/v1/subscriptions', expect.objectContaining({ token: 'new' }));
    });

    it('gives up after one retry', async () => {
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      input = section.querySelector('input')!;
      status = section.querySelector('[data-daily-email-status]')!;
      apiPost.mockRejectedValue(new Error('The sign-up form expired. Please try again.'));
      input.value = 'ann@example.com';
      section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.advanceTimersByTimeAsync(4000);
      expect(apiPost).toHaveBeenCalledTimes(2);
      expect(status.textContent).toContain('could not be started');
      expect(input.value).toBe('ann@example.com');
    });

    it('does not retry other errors, or errors that are not Errors', async () => {
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      input = section.querySelector('input')!;
      apiPost.mockRejectedValue('boom');
      input.value = 'ann@example.com';
      section.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
      await vi.advanceTimersByTimeAsync(4000);
      expect(apiPost).toHaveBeenCalledTimes(1);
    });
  });

  it('retries on the exact text the backend sends for a refused token', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../backend/src/controllers/subscriptions.controller.ts'), 'utf8');
    expect(source).toContain("export const FORM_EXPIRED_MESSAGE = 'The sign-up form expired. Please try again.';");
  });

  it('shows the exact texts the backend sends for a refused or unavailable Turnstile check', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../backend/src/controllers/subscriptions.controller.ts'), 'utf8');
    expect(source).toContain("export const TURNSTILE_FAILED_MESSAGE = 'The check that you are a person could not be completed. Please try again.';");
    expect(source).toContain("export const TURNSTILE_UNAVAILABLE_MESSAGE = 'The check that you are a person is not available right now. Please try again in a minute.';");
    expect(source).toContain("export const DAILY_CAP_MESSAGE = 'Signups are busy right now. Please try again later.';");
  });

  it('uses a new token for the next try after any failure, since the server spent the old one', async () => {
    apiGet.mockResolvedValueOnce({ token: 'tok-1' }).mockResolvedValueOnce({ token: 'tok-2' });
    section = DailyEmailSignup();
    document.body.replaceChildren(section);
    input = section.querySelector('input')!;
    apiPost.mockRejectedValueOnce(new Error('A valid email address is required')).mockResolvedValueOnce({ status: 'check_your_email' });
    input.value = 'typo@example';
    await submit();
    input.value = 'ann@example.com';
    await submit();
    expect(apiPost).toHaveBeenCalledTimes(2);
    expect(apiPost).toHaveBeenNthCalledWith(1, '/api/v1/subscriptions', expect.objectContaining({ token: 'tok-1' }));
    expect(apiPost).toHaveBeenNthCalledWith(2, '/api/v1/subscriptions', expect.objectContaining({ token: 'tok-2' }));
  });

  it('ignores a blank submission', async () => {
    input.value = '   ';
    await submit();
    expect(apiPost).not.toHaveBeenCalled();
  });

  describe('browser notifications', () => {
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    const toggle = () => section.querySelector<HTMLButtonElement>('[data-daily-push-toggle]')!;
    const pushStatus = () => section.querySelector<HTMLElement>('[data-daily-push-status]')!;

    async function mount(subscribed: boolean | 'error') {
      push.isPushSupported.mockReturnValue(true);
      if (subscribed === 'error') push.getPushSubscription.mockRejectedValue(new Error('x'));
      else push.getPushSubscription.mockResolvedValue(subscribed ? { endpoint: 'e' } : null);
      section = DailyEmailSignup();
      document.body.replaceChildren(section);
      await flush();
    }

    it('stays hidden where web push is not supported', () => {
      // The hidden attribute, not the .hidden class: .btn sets display later in the cascade and showed an empty button
      expect(toggle().hidden).toBe(true);
      expect(push.getPushSubscription).not.toHaveBeenCalled();
    });

    it('offers to subscribe when this browser is not subscribed', async () => {
      await mount(false);
      expect(toggle().hidden).toBe(false);
      expect(toggle().textContent).toBe('Notify me in this browser');
    });

    it('offers to stop when already subscribed, and shows the on label if the check fails', async () => {
      await mount(true);
      expect(toggle().textContent).toBe('Stop browser notifications');
      await mount('error');
      expect(toggle().textContent).toBe('Notify me in this browser');
    });

    it('subscribes and flips the label', async () => {
      await mount(false);
      push.enablePush.mockResolvedValue('subscribed');
      toggle().click();
      await flush();
      expect(pushStatus().textContent).toContain('Law of the Day as a notification');
      expect(toggle().textContent).toBe('Stop browser notifications');
      expect(trackProductEvent).toHaveBeenCalledWith('subscribe.push', { surface: 'home', result: 'requested' });
      expect(toggle().disabled).toBe(false);
    });

    it('explains a blocked permission and an unavailable browser', async () => {
      await mount(false);
      push.enablePush.mockResolvedValueOnce('denied');
      toggle().click();
      await flush();
      expect(pushStatus().textContent).toContain('blocked');
      push.enablePush.mockResolvedValueOnce('unavailable');
      toggle().click();
      await flush();
      expect(pushStatus().textContent).toContain('not available');
      expect(toggle().textContent).toBe('Notify me in this browser');
    });

    it('unsubscribes and flips the label back', async () => {
      await mount(true);
      push.disablePush.mockResolvedValue(undefined);
      toggle().click();
      await flush();
      expect(push.disablePush).toHaveBeenCalled();
      expect(pushStatus().textContent).toContain('off');
      expect(toggle().textContent).toBe('Notify me in this browser');
    });

    it('shows an error when the change fails', async () => {
      await mount(false);
      push.enablePush.mockRejectedValue(new Error('boom'));
      toggle().click();
      await flush();
      expect(pushStatus().textContent).toContain('could not be changed');
      expect(trackProductEvent).toHaveBeenCalledWith('subscribe.push', { surface: 'home', result: 'error' });
      expect(toggle().disabled).toBe(false);
    });
  });
});
