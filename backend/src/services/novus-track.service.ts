/** Novus by Pendo endpoint for server-side Track Events (the agent script loads from Pendo's US host too). */
export const NOVUS_TRACK_URL = 'https://app.pendo.io/data/track';

const REQUEST_TIMEOUT_MS = 5000;

/**
 * Track Event names sent from the server. Novus matches these exactly (case-sensitive), so never rename one
 * without updating Novus too.
 */
export type NovusServerEventName = 'email_subscription_confirmed';

type FetchLike = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status'>>;

/**
 * Sends Track Events to Novus by Pendo from the server, for steps that happen on a page with no analytics script
 * (the daily email confirmation page). Off until NOVUS_TRACK_EVENT_SECRET is set, and an event is only sent for a
 * visitor id the browser shared after the visitor allowed analytics. It never throws: analytics must not break
 * the page.
 */
export class NovusTrackService {
  private secret: string;
  private fetchImpl: FetchLike;

  constructor(secret: string | undefined, fetchImpl: FetchLike = fetch) {
    this.secret = secret?.trim() ?? '';
    this.fetchImpl = fetchImpl;
  }

  isConfigured(): boolean {
    return this.secret !== '';
  }

  /** True when Novus accepted the event; false when tracking is off or the request failed. */
  async track(event: NovusServerEventName, visitorId: string, now: number = Date.now()): Promise<boolean> {
    if (!this.isConfigured()) {
      return false;
    }
    try {
      const response = await this.fetchImpl(NOVUS_TRACK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pendo-integration-key': this.secret },
        body: JSON.stringify({ type: 'track', event, visitorId, timestamp: now }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) {
        console.warn(`[novus] ${event} not recorded: HTTP ${response.status}`);
      }
      return response.ok;
    } catch (error) {
      console.warn(`[novus] ${event} not recorded: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
}
