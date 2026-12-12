import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkRateLimit } from '../middleware/rate-limit.ts';
import type { EmailService } from '../services/email.service.ts';
import { NovusTrackService } from '../services/novus-track.service.ts';
import type { SubscriptionService } from '../services/subscriptions.service.ts';
import { TurnstileService, TURNSTILE_MAX_TOKEN_LENGTH } from '../services/turnstile.service.ts';
import { SITE_URL } from '../utils/constants.ts';
import { confirmUrl } from '../utils/subscription-links.ts';
import { FormTokenService } from '../utils/subscription-form-token.ts';
import {
  PayloadTooLargeError,
  badRequest,
  getVoterIdentifier,
  rateLimitExceeded,
  readBody,
  sendJson,
} from '../utils/http-helpers.ts';

const TOKEN_PATTERN = /^[a-f0-9]{48}$/;
/** Room for the longest Turnstile token the service accepts, plus the address, form token, visitor id and JSON around them. */
const MAX_BODY_BYTES = TURNSTILE_MAX_TOKEN_LENGTH + 2048;

/** The form shows this as its error; the page matches it to fetch a fresh token and try once more. */
export const FORM_EXPIRED_MESSAGE = 'The sign-up form expired. Please try again.';

/** Shown when Turnstile refuses a signup, and when it cannot be asked; the form shows both as they are. Each text must equal the one in web/src/components/daily-email-signup.ts, which a test in each package pins. */
export const TURNSTILE_FAILED_MESSAGE = 'The check that you are a person could not be completed. Please try again.';
export const TURNSTILE_UNAVAILABLE_MESSAGE = 'The check that you are a person is not available right now. Please try again in a minute.';
/** Shown for the site-wide daily limit; the retry time is an hour, so it must not say a minute. Must equal DAILY_CAP_MESSAGE in the web form. */
export const DAILY_CAP_MESSAGE = 'Signups are busy right now. Please try again later.';
const DAILY_CAP_RETRY_MS = 60 * 60 * 1000;

interface ParsedQuery {
  query?: Record<string, string | string[] | undefined>;
}

type PageTone = 'neutral' | 'success' | 'error';

const STATUS_MARKS: Record<Exclude<PageTone, 'neutral'>, string> = { success: '&#10003;', error: '!' };

const FOOTER_LINKS: ReadonlyArray<[string, string]> = [
  ['/about', 'About'],
  ['/privacy', 'Privacy Policy'],
  ['/terms', 'Terms of Service'],
  ['/contact', 'Contact'],
];

const FOOTER_LINKS_HTML = FOOTER_LINKS.map(([path, label]) => `<li><a href="${SITE_URL}${path}">${label}</a></li>`).join('');

interface PageOptions {
  tone?: PageTone;
  /** Form markup shown under the message; its button is the only way to act without JavaScript. */
  form?: string;
}

/**
 * The page a mail link lands on. The backend renders it, so it links the token file and
 * /styles/subscription-pages.css from the web build instead of using the app bundle. It works with no
 * JavaScript: the confirm and unsubscribe buttons are plain form posts.
 */
function messagePage(heading: string, message: string, { tone = 'neutral', form = '' }: PageOptions = {}): string {
  const statusBadge = tone === 'neutral' ? '' : `<span class="subscription-page__status subscription-page__status--${tone}" aria-hidden="true">${STATUS_MARKS[tone]}</span>\n`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${heading} | Murphy's Law Archive</title>
<link rel="stylesheet" href="/styles/partials/variables.css">
<link rel="stylesheet" href="/styles/subscription-pages.css">
</head>
<body class="subscription-page">
<header class="subscription-page__header">
<div class="subscription-page__header-inner">
<a class="subscription-page__brand" href="${SITE_URL}/" aria-label="Murphy's Law Archive Home">
<span class="subscription-page__badge" aria-hidden="true">M</span>
<span class="subscription-page__brand-text">
<span class="subscription-page__brand-name"><span class="subscription-page__accent">Murphy's</span> Law</span>
<span class="subscription-page__tagline">If it can go wrong, it will.</span>
</span>
</a>
</div>
</header>
<main class="subscription-page__main">
<section class="subscription-page__card">
${statusBadge}<h1 class="subscription-page__title">${heading}</h1>
<p class="subscription-page__message">${message}</p>
${form}<a class="subscription-page__home" href="${SITE_URL}/">Back to Murphy's Law Archive</a>
</section>
</main>
<footer class="subscription-page__footer">
<nav aria-label="Utility">
<ul class="subscription-page__footer-nav">${FOOTER_LINKS_HTML}</ul>
</nav>
</footer>
</body>
</html>`;
}

function actionForm(action: string, token: string, label: string): string {
  return `<form class="subscription-page__form" method="post" action="/subscription/${action}?token=${token}"><button class="subscription-page__button" type="submit">${label}</button></form>\n`;
}

function readToken(parsed: ParsedQuery): string | null {
  const value = parsed.query?.token;
  const token = Array.isArray(value) ? value[0] : value;
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

export class SubscriptionController {
  private subscriptions: SubscriptionService;
  private emailService: EmailService;
  private formTokens: FormTokenService;
  private novus: NovusTrackService;
  private turnstile: TurnstileService;
  /** Signups that passed the person check and are still being recorded and mailed. They count against the daily limit. */
  private pendingSignups = 0;

  constructor(
    subscriptions: SubscriptionService,
    emailService: EmailService,
    formTokens: FormTokenService = new FormTokenService(process.env.SUBSCRIPTION_FORM_SECRET),
    novus: NovusTrackService = new NovusTrackService(process.env.NOVUS_TRACK_EVENT_SECRET),
    turnstile: TurnstileService = new TurnstileService({
      siteKey: process.env.TURNSTILE_SITE_KEY,
      secretKey: process.env.TURNSTILE_SECRET_KEY,
    })
  ) {
    this.subscriptions = subscriptions;
    this.emailService = emailService;
    this.formTokens = formTokens;
    this.novus = novus;
    this.turnstile = turnstile;
    if (turnstile.isHalfConfigured()) {
      console.warn('[subscribe] Turnstile is off: set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY to turn it on');
    }
  }

  /**
   * GET /api/v1/subscriptions/token: the one-time token the signup form sends back with the address, and the
   * Turnstile site key (null while Turnstile is off, so the form draws no widget).
   */
  issueToken(req: IncomingMessage, res: ServerResponse): void {
    const rateLimit = checkRateLimit(getVoterIdentifier(req), 'subscribe-token');
    if (!rateLimit.allowed) {
      return rateLimitExceeded(res, rateLimit, req);
    }
    sendJson(res, 200, { token: this.formTokens.issue(), turnstile_site_key: this.turnstile.siteKey() }, req, rateLimit, { 'Cache-Control': 'no-store' });
  }

  /**
   * POST /api/v1/subscriptions with { email, token, turnstile_token }. Answers the same 202 for new, known, limited and suppressed
   * addresses, and for a filled-in `website` field (a hidden trap field a person never sees), so the status does
   * not tell a caller which of them it hit. Each silent outcome is logged without the address, so the effect of
   * the limits can be seen in the API log. An optional `visitor_id` (the browser's Novus visitor id, sent only after
   * the visitor allowed analytics) is kept until the address confirms, so the confirmation is recorded for them.
   */
  async subscribe(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rateLimit = checkRateLimit(getVoterIdentifier(req), 'subscribe');
    if (!rateLimit.allowed) {
      return rateLimitExceeded(res, rateLimit, req);
    }

    let body: { email?: unknown; token?: unknown; website?: unknown; visitor_id?: unknown; turnstile_token?: unknown };
    try {
      body = await readBody(req, MAX_BODY_BYTES);
    } catch (error) {
      return badRequest(res, error instanceof PayloadTooLargeError ? 'Request body too large' : 'Invalid JSON body', req);
    }

    if (typeof body.website === 'string' && body.website !== '') {
      console.warn('[subscribe] ignored: the hidden trap field was filled');
      return sendJson(res, 202, { status: 'check_your_email' }, req, rateLimit);
    }

    if (!this.emailService.isConfigured()) {
      return sendJson(res, 503, { error: 'Email is not available right now' }, req, rateLimit);
    }

    const tokenCheck = this.formTokens.verify(body.token);
    if (tokenCheck !== 'ok') {
      console.warn(`[subscribe] refused: form token ${tokenCheck}`);
      return badRequest(res, FORM_EXPIRED_MESSAGE, req);
    }

    // Before Turnstile is asked and before the address is touched, so a refused request costs neither
    if (this.dailyLimitReached()) return this.refuseDailyLimit(req, res);
    return this.startSubscription(req, res, body, rateLimit);
  }

  /** True once the day's confirmation emails, and the signups being mailed right now, fill the site-wide limit. */
  private dailyLimitReached(): boolean {
    return this.subscriptions.dailyCapReached(Date.now(), this.pendingSignups);
  }

  private refuseDailyLimit(req: IncomingMessage, res: ServerResponse): void {
    console.warn('[subscribe] refused: the daily limit of confirmation emails is reached');
    return rateLimitExceeded(res, Date.now() + DAILY_CAP_RETRY_MS, req, DAILY_CAP_MESSAGE);
  }

  /** The part of subscribe() that checks Turnstile, then records the address and sends the confirmation email. */
  private async startSubscription(
    req: IncomingMessage,
    res: ServerResponse,
    body: { email?: unknown; visitor_id?: unknown; turnstile_token?: unknown },
    rateLimit: ReturnType<typeof checkRateLimit>
  ): Promise<void> {
    if (this.turnstile.isEnabled()) {
      const challenge = await this.turnstile.verify(body.turnstile_token);
      // A wrong secret is ours to fix, so the visitor is told to come back rather than that the check failed
      if (challenge === 'unavailable' || challenge === 'misconfigured') {
        return sendJson(res, 503, { error: TURNSTILE_UNAVAILABLE_MESSAGE }, req, rateLimit);
      }
      if (challenge !== 'ok') {
        console.warn(`[subscribe] refused: turnstile ${challenge}`);
        return badRequest(res, TURNSTILE_FAILED_MESSAGE, req);
      }
    }

    // Only a signup that passed the person check holds a place, so refused traffic cannot fill the limit.
    // Checked again here because other signups may have been reserved while Turnstile was awaited; nothing is
    // awaited between this check and the reservation. The place is held until the mail server has answered.
    if (this.dailyLimitReached()) return this.refuseDailyLimit(req, res);
    this.pendingSignups += 1;
    try {
      return await this.recordAndMail(req, res, body, rateLimit);
    } finally {
      this.pendingSignups -= 1;
    }
  }

  /** Records the address and sends its confirmation email. */
  private async recordAndMail(
    req: IncomingMessage,
    res: ServerResponse,
    body: { email?: unknown; visitor_id?: unknown },
    rateLimit: ReturnType<typeof checkRateLimit>
  ): Promise<void> {
    const result = this.subscriptions.subscribe(body.email);
    if (result.status === 'invalid') {
      return badRequest(res, 'A valid email address is required', req);
    }

    if (result.status === 'cooldown' || result.status === 'suppressed') {
      console.warn(`[subscribe] no email sent: ${result.status}`);
    }

    if (result.status === 'confirmation_needed') {
      // Analytics is a bonus: a failure here must not stop the confirmation email
      try {
        this.subscriptions.setVisitorId(result.token, body.visitor_id);
      } catch (error) {
        console.warn('[subscribe] could not keep the visitor id:', error);
      }
      const sent = await this.emailService.sendSubscriptionConfirmationEmail(result.email, confirmUrl(result.token));
      this.subscriptions.recordConfirmationSend(sent);
      if (!sent) {
        this.subscriptions.releaseCooldown(result.token);
        return sendJson(res, 502, { error: 'Could not send the confirmation email. Please try again later.' }, req, rateLimit);
      }
    }

    return sendJson(res, 202, { status: 'check_your_email' }, req, rateLimit);
  }

  /**
   * GET /subscription/confirm?token=... only shows a button. Confirming needs a POST, because mail
   * scanners fetch every link in a message and must not be able to opt an address in.
   */
  confirmForm(_req: IncomingMessage, res: ServerResponse, parsed: ParsedQuery): void {
    const token = readToken(parsed);
    if (!token) {
      this.sendPage(res, 404, messagePage('Link not recognized', 'This confirmation link is not valid. Subscribe again from the home page to get a new one.', { tone: 'error' }));
      return;
    }
    this.sendPage(res, 200, messagePage('Confirm your subscription', 'Press the button to start the daily Murphy\'s Law email.', { form: actionForm('confirm', token, 'Confirm subscription') }));
  }

  /** POST /subscription/confirm?token=... */
  confirm(_req: IncomingMessage, res: ServerResponse, parsed: ParsedQuery): void {
    const token = readToken(parsed);
    if (token && this.subscriptions.confirm(token)) {
      this.recordConfirmation(token);
      this.sendPage(res, 200, messagePage('You are subscribed', 'The Law of the Day will arrive in your inbox every morning. Every email has an unsubscribe link.', { tone: 'success' }));
      return;
    }
    this.sendPage(res, 404, messagePage('Link not recognized', 'This confirmation link is not valid. Subscribe again from the home page to get a new one.', { tone: 'error' }));
  }

  /** GET /subscription/unsubscribe?token=... only shows a button; scanners and previews must not unsubscribe anyone. */
  unsubscribeForm(_req: IncomingMessage, res: ServerResponse, parsed: ParsedQuery): void {
    const token = readToken(parsed);
    if (!token) {
      this.sendPage(res, 404, messagePage('Link not recognized', 'This unsubscribe link is not valid.', { tone: 'error' }));
      return;
    }
    this.sendPage(res, 200, messagePage('Unsubscribe', 'Press the button to stop the daily Murphy\'s Law email.', { form: actionForm('unsubscribe', token, 'Unsubscribe') }));
  }

  /** POST /subscription/unsubscribe?token=... (the button above, and the one-click request mail clients send). */
  unsubscribe(_req: IncomingMessage, res: ServerResponse, parsed: ParsedQuery): void {
    const token = readToken(parsed);
    if (token && this.subscriptions.unsubscribe(token)) {
      this.sendPage(res, 200, messagePage('You are unsubscribed', 'The daily email has stopped. You can subscribe again from the home page.', { tone: 'success' }));
      return;
    }
    this.sendPage(res, 404, messagePage('Link not recognized', 'This unsubscribe link is not valid.', { tone: 'error' }));
  }

  /**
   * The confirmation page loads no analytics, so the server records the confirmed subscription in Novus for the
   * visitor who signed up. Nothing is sent when that browser shared no visitor id (no analytics consent).
   */
  private recordConfirmation(token: string): void {
    // Analytics is a bonus: a failure here must not break the confirmation page
    try {
      const visitorId = this.subscriptions.takeVisitorId(token);
      if (visitorId) {
        void this.novus.track('email_subscription_confirmed', visitorId);
      }
    } catch (error) {
      console.warn('[subscribe] could not record the confirmation:', error);
    }
  }

  private sendPage(res: ServerResponse, status: number, html: string): void {
    res.writeHead(status, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    });
    res.end(html);
  }
}
