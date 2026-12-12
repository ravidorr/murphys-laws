/** Cloudflare's server-side check for a Turnstile token (https://developers.cloudflare.com/turnstile/get-started/server-side-validation/). */
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
/** Cloudflare accepts tokens up to this long; anything longer cannot be real. */
export const TURNSTILE_MAX_TOKEN_LENGTH = 2048;
/** The signup waits this long for Cloudflare before it gives up and asks the visitor to try again. */
export const TURNSTILE_TIMEOUT_MS = 5000;

/**
 * ok: Cloudflare accepts the token.
 * missing: the request carried no usable token.
 * failed: Cloudflare rejected the token (a bot, an expired or already used token, or the wrong action).
 * unavailable: Cloudflare could not be reached or answered something unreadable; nothing is known about the visitor.
 * misconfigured: Cloudflare says the secret key is missing or wrong for this widget, so every visitor would be refused;
 *   the server's fault, not the visitor's, and logged as an error.
 */
export type TurnstileCheck = 'ok' | 'missing' | 'failed' | 'unavailable' | 'misconfigured';

/** The action the form gives its widget; a token minted for another action is refused when Cloudflare reports one. */
export const TURNSTILE_ACTION = 'subscribe';
const MISCONFIGURED_CODES = new Set(['invalid-input-secret', 'missing-input-secret']);

export interface TurnstileOptions {
  siteKey?: string;
  secretKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Checks the Turnstile token the signup form sends with an address. It is on only when both the site key (served to
 * the browser) and the secret key (kept here) are set; with either missing the signup works as before, so the keys
 * can be added to the server after this code is deployed. The visitor's address is not sent to Cloudflare: its
 * `remoteip` field is optional.
 */
export class TurnstileService {
  private siteKeyValue: string;
  private secretKey: string;
  private fetchImpl: typeof fetch;
  private timeoutMs: number;

  constructor(options: TurnstileOptions = {}) {
    this.siteKeyValue = options.siteKey?.trim() ?? '';
    this.secretKey = options.secretKey?.trim() ?? '';
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? TURNSTILE_TIMEOUT_MS;
  }

  isEnabled(): boolean {
    return this.siteKeyValue !== '' && this.secretKey !== '';
  }

  /** The public key the form needs to draw the widget; null while Turnstile is off. */
  siteKey(): string | null {
    return this.isEnabled() ? this.siteKeyValue : null;
  }

  /** True when only one of the two keys is set, which leaves Turnstile off; worth a warning at startup. */
  isHalfConfigured(): boolean {
    return (this.siteKeyValue !== '') !== (this.secretKey !== '');
  }

  async verify(token: unknown): Promise<TurnstileCheck> {
    if (typeof token !== 'string' || token === '' || token.length > TURNSTILE_MAX_TOKEN_LENGTH) {
      return 'missing';
    }

    try {
      const response = await this.fetchImpl(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret: this.secretKey, response: token }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) {
        console.warn(`[subscribe] turnstile: siteverify answered ${response.status}`);
        return 'unavailable';
      }
      const result = (await response.json()) as { success?: unknown; action?: unknown; 'error-codes'?: unknown };
      if (result.success === true) {
        // The test keys report no action; a real widget always does
        if (typeof result.action === 'string' && result.action !== TURNSTILE_ACTION) {
          console.warn('[subscribe] turnstile: token was minted for another action');
          return 'failed';
        }
        return 'ok';
      }
      const codes = Array.isArray(result['error-codes']) ? result['error-codes'].map(String) : [];
      if (codes.some((code) => MISCONFIGURED_CODES.has(code))) {
        console.error(`[subscribe] turnstile: the secret key is wrong or missing, every signup is refused until TURNSTILE_SECRET_KEY matches the widget (${codes.join(',')})`);
        return 'misconfigured';
      }
      console.warn(`[subscribe] turnstile: token rejected (${codes.join(',') || 'none'})`);
      return 'failed';
    } catch (error) {
      console.warn('[subscribe] turnstile: siteverify could not be reached:', error);
      return 'unavailable';
    }
  }
}
