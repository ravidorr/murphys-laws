import { apiGet, apiPost } from '../utils/request.ts';
import { trackProductEvent } from '../utils/metrics.ts';
import { getRequestErrorType, trackPendoEvent } from '../utils/pendo.ts';
import { getConsentedVisitorId } from '../utils/novus-agent.ts';
import { loadScript } from '../utils/third-party.ts';
import { disablePush, enablePush, getPushSubscription, isPushSupported } from '../utils/push-notifications.ts';
import { registerDailyEmailTool } from '../utils/webmcp-tools.ts';
import type { CleanableElement } from '../types/app.d.ts';

const FORM_HTML = `
  <div class="section-header">
    <h2 id="daily-email-heading" class="section-title"><span class="accent-text">Get</span> the Law of the Day</h2>
  </div>
  <div class="section-subheader">
    <p class="section-subtitle">One law in your inbox each morning. Confirm your address once, unsubscribe from any email.</p>
  </div>
  <div class="section-body">
    <form class="not-found-search-form" data-daily-email-form aria-label="Subscribe to the daily law email">
      <input type="email" name="email" class="form-control" placeholder="you@example.com" aria-label="Email address" autocomplete="email" maxlength="254" required>
      <div class="hidden" aria-hidden="true">
        <input type="text" name="website" tabindex="-1" autocomplete="off" data-daily-email-trap>
      </div>
      <div data-daily-email-turnstile></div>
      <button type="submit" class="btn primary"><span class="btn-text">Subscribe</span></button>
    </form>
    <p class="small" role="status" data-daily-email-status></p>
    <button type="button" class="btn outline" data-daily-push-toggle hidden></button>
    <p class="small" role="status" data-daily-push-status></p>
  </div>
`;

/** The server's texts for a refused or unavailable Turnstile check and for the site-wide daily limit. The form shows them as they are. Must equal TURNSTILE_FAILED_MESSAGE, TURNSTILE_UNAVAILABLE_MESSAGE and DAILY_CAP_MESSAGE in the backend controller; a test in each package pins the text. */
const SHOWN_AS_SENT = new Set([
  'Signups are busy right now. Please try again later.',
  'The check that you are a person could not be completed. Please try again.',
  'The check that you are a person is not available right now. Please try again in a minute.',
]);
/** Shown when the widget cannot run: its script was blocked or failed, it reported an error, or it was removed. */
const TURNSTILE_BROKEN_MESSAGE = 'The check that you are a person could not run. Reload the page and try again, or allow challenges.cloudflare.com if a content blocker is on.';

/** The server's error for any form token it refuses: missing, malformed, forged, reused, too fresh or expired. Must equal FORM_EXPIRED_MESSAGE in the backend controller; a test in each package pins the text. */
const FORM_EXPIRED_MESSAGE = 'The sign-up form expired. Please try again.';
/** The server refuses a token younger than 3 seconds, so a retry waits a little longer than that. */
const TOKEN_RETRY_DELAY_MS = 3500;
/** How long a press of Subscribe waits for the check that you are a person (a visitor it doubts has a challenge to solve). */
const CHALLENGE_WAIT_MS = 20000;

/** Cloudflare's widget script. `render=explicit` keeps it from scanning the page: the form draws the widget itself. */
const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** The part of Cloudflare's `window.turnstile` this form uses. */
interface TurnstileApi {
  render(container: HTMLElement, options: Record<string, unknown>): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

function getTurnstile(): TurnstileApi | undefined {
  return (window as unknown as { turnstile?: TurnstileApi }).turnstile;
}

/** What the server hands out for a signup: its one-time token and, while Turnstile is on, the public site key. */
interface FormSession {
  token: string | null;
  siteKey: string | null;
}

/** One-time token the server wants back with the address (null when it could not be fetched), and the Turnstile site key (null while Turnstile is off). */
async function fetchFormSession(): Promise<FormSession> {
  try {
    const response = (await apiGet('/api/v1/subscriptions/token')) as { token?: unknown; turnstile_site_key?: unknown };
    return {
      token: typeof response.token === 'string' ? response.token : null,
      siteKey: typeof response.turnstile_site_key === 'string' && response.turnstile_site_key !== '' ? response.turnstile_site_key : null,
    };
  } catch {
    return { token: null, siteKey: null };
  }
}

/** Home page signup for the daily Law of the Day email (double opt-in, confirmed from the first email). */
export function DailyEmailSignup(): HTMLElement {
  const section = document.createElement('section');
  section.className = 'section card card--section section-card mb-12';
  section.setAttribute('data-home-zone', 'daily-email');
  section.setAttribute('aria-labelledby', 'daily-email-heading');
  section.innerHTML = FORM_HTML;

  const form = section.querySelector<HTMLFormElement>('[data-daily-email-form]')!;
  const input = form.querySelector<HTMLInputElement>('input[name="email"]')!;
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const trap = form.querySelector<HTMLInputElement>('[data-daily-email-trap]')!;
  const status = section.querySelector<HTMLElement>('[data-daily-email-status]')!;
  const turnstileBox = form.querySelector<HTMLElement>('[data-daily-email-turnstile]')!;

  // Turnstile: on only while the server hands out a site key. The widget works out of sight for most visitors and
  // shows a challenge only when it doubts one. Its token works once, so every attempt gets a fresh one.
  let turnstileRequired = false;
  let turnstileBroken = false;
  let widgetId: string | null = null;
  let challengeToken: string | null = null;
  // Presses of Subscribe that are waiting for the check to finish
  let challengeWaiters: Array<() => void> = [];
  const settleChallenge = () => {
    const waiting = challengeWaiters;
    challengeWaiters = [];
    waiting.forEach((resume) => resume());
  };
  const waitForChallenge = () => new Promise<void>((resolve) => {
    const resume = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(resume, CHALLENGE_WAIT_MS);
    challengeWaiters.push(resume);
  });
  const markBroken = (cause: unknown) => {
    console.warn('[signup] the check that you are a person cannot run:', cause);
    challengeToken = null;
    turnstileBroken = true;
    settleChallenge();
  };
  const resetChallenge = () => {
    challengeToken = null;
    if (widgetId === null) return;
    try {
      getTurnstile()?.reset(widgetId);
    } catch (error) {
      markBroken(error);
    }
  };
  /** Draws the widget once, from whichever token fetch first brings a site key (the first one can fail and a later one succeed). */
  const setUpTurnstile = async (siteKey: string) => {
    if (turnstileRequired) return;
    turnstileRequired = true;
    try {
      await loadScript(TURNSTILE_SRC);
      const api = getTurnstile();
      if (!api) throw new Error('Turnstile did not start');
      widgetId = api.render(turnstileBox, {
        sitekey: siteKey,
        action: 'subscribe',
        appearance: 'interaction-only',
        callback: (value: string) => { challengeToken = value; turnstileBroken = false; settleChallenge(); },
        'expired-callback': () => { challengeToken = null; },
        'error-callback': (code: unknown) => markBroken(`widget error ${String(code)}`),
      });
    } catch (error) {
      markBroken(error);
    }
  };

  // Fetched when the form appears, so it is old enough by the time a person has typed an address
  let token: Promise<string | null>;
  const fetchFormToken = (): Promise<FormSession> => {
    const session = fetchFormSession();
    token = session.then((value) => value.token);
    session.then(({ siteKey }) => (siteKey ? setUpTurnstile(siteKey) : undefined));
    return session;
  };
  const firstSession = fetchFormToken();

  // The visitor id lets the server record the confirmation (on a page with no analytics) for this visitor
  const send = async (email: string) => apiPost('/api/v1/subscriptions', {
    email,
    token: await token,
    website: trap.value,
    visitor_id: getConsentedVisitorId() || undefined,
    turnstile_token: challengeToken || undefined,
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = input.value.trim();
    if (!email) return;

    if (button.disabled) return;
    button.disabled = true;
    // The site key arrives with the token; the widget needs a moment after that to produce its own
    await firstSession;
    if (turnstileRequired && !challengeToken && !turnstileBroken) {
      // Hold the press until the check returns, then send on its own, so the visitor does not have to press again
      status.textContent = 'Checking that you are a person...';
      await waitForChallenge();
    }
    if (turnstileRequired && !challengeToken) {
      status.textContent = turnstileBroken
        ? TURNSTILE_BROKEN_MESSAGE
        : 'The check that you are a person is taking longer than expected. Press Subscribe to try again.';
      button.disabled = false;
      return;
    }

    status.textContent = 'Sending the confirmation email...';
    try {
      try {
        await send(email);
      } catch (error) {
        if (!(error instanceof Error) || error.message !== FORM_EXPIRED_MESSAGE) throw error;
        // The token was spent, too fresh, or from before a server restart: fetch another and try once more
        fetchFormToken();
        // The delay starts once the new token exists, so it is old enough when it is sent back
        await token;
        await new Promise((resolve) => setTimeout(resolve, TOKEN_RETRY_DELAY_MS));
        await send(email);
      }
      fetchFormToken();
      trackProductEvent('subscribe.email', { surface: 'home', result: 'requested' });
      trackPendoEvent('email_signup_requested', { surface: 'home' });
      status.textContent = 'Check your inbox and confirm your address to start the daily email. Not seeing it? Check your spam folder.';
      form.reset();
    } catch (error) {
      // The server spends a token on every try that gets past the form check (a mistyped address too)
      fetchFormToken();
      trackProductEvent('subscribe.email', { surface: 'home', result: 'error' });
      trackPendoEvent('email_signup_failed', { surface: 'home', error_type: getRequestErrorType(error) });
      status.textContent = error instanceof Error && SHOWN_AS_SENT.has(error.message)
        ? error.message
        : 'The subscription could not be started. Check the address and try again in a minute.';
    } finally {
      resetChallenge();
      button.disabled = false;
    }
  });

  const unregisterTool = registerDailyEmailTool(form, input);
  (section as CleanableElement).cleanup = () => {
    unregisterTool();
    if (widgetId !== null) getTurnstile()?.remove(widgetId);
  };

  setUpPushToggle(section);
  return section;
}

const PUSH_ON_LABEL = 'Notify me in this browser';
const PUSH_OFF_LABEL = 'Stop browser notifications';

/** Browser notification option, shown only where web push can work. */
function setUpPushToggle(section: HTMLElement): void {
  if (!isPushSupported()) return;

  const toggle = section.querySelector<HTMLButtonElement>('[data-daily-push-toggle]')!;
  const status = section.querySelector<HTMLElement>('[data-daily-push-status]')!;
  let subscribed = false;

  const render = () => {
    toggle.textContent = subscribed ? PUSH_OFF_LABEL : PUSH_ON_LABEL;
    toggle.hidden = false;
  };

  getPushSubscription()
    .then((subscription) => {
      subscribed = subscription !== null;
      render();
    })
    .catch(() => render());

  toggle.addEventListener('click', async () => {
    toggle.disabled = true;
    try {
      if (subscribed) {
        await disablePush();
        subscribed = false;
        status.textContent = 'Browser notifications are off.';
      } else {
        const result = await enablePush();
        if (result === 'subscribed') {
          subscribed = true;
          trackProductEvent('subscribe.push', { surface: 'home', result: 'requested' });
          status.textContent = 'Done. You will get the Law of the Day as a notification.';
        } else if (result === 'denied') {
          status.textContent = 'Notifications are blocked. Allow them in your browser settings to subscribe.';
        } else {
          status.textContent = 'Notifications are not available in this browser right now.';
        }
      }
    } catch {
      trackProductEvent('subscribe.push', { surface: 'home', result: 'error' });
      status.textContent = 'Browser notifications could not be changed. Try again in a minute.';
    } finally {
      render();
      toggle.disabled = false;
    }
  });
}
