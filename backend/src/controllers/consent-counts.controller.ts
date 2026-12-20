import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkRateLimit } from '../middleware/rate-limit.ts';
import { isConsentChoiceAnswer, type ConsentCountService } from '../services/consent-counts.service.ts';
import {
  badRequest,
  getVoterIdentifier,
  rateLimitExceeded,
  readBody,
  sendJson,
} from '../utils/http-helpers.ts';

const MAX_BODY_BYTES = 256;

export class ConsentCountController {
  private counts: ConsentCountService;

  constructor(counts: ConsentCountService) {
    this.counts = counts;
  }

  /**
   * POST /api/v1/consent-choices with { choice: 'accepted' | 'rejected' }. Adds one to the day's anonymous count;
   * the client address is used only in memory for the rate limit and is never stored.
   */
  async record(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const rateLimit = checkRateLimit(getVoterIdentifier(req), 'consent');
    if (!rateLimit.allowed) {
      return rateLimitExceeded(res, rateLimit, req);
    }
    let body: unknown;
    try {
      body = await readBody(req, MAX_BODY_BYTES);
    } catch {
      return badRequest(res, 'Invalid JSON body', req);
    }
    const choice = (body as { choice?: unknown } | null)?.choice;
    if (!isConsentChoiceAnswer(choice)) {
      return badRequest(res, 'choice must be "accepted" or "rejected"', req);
    }
    this.counts.record(choice);
    return sendJson(res, 200, { status: 'counted' }, req, rateLimit);
  }
}
