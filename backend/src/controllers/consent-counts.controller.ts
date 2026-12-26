import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkRateLimit } from '../middleware/rate-limit.ts';
import { CONSENT_COUNT_VALUES, isConsentChoiceAnswer, type ConsentCountService } from '../services/consent-counts.service.ts';
import { BOT_AGENT } from '../utils/bot-agent.ts';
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
   * POST /api/v1/consent-choices with { choice }. Adds one to the day's anonymous count; the client address is used
   * only in memory for the rate limit and is never stored. 'shown' has its own limit, so page loads cannot use up
   * the answers', and is not counted for crawlers, which never answer.
   */
  async record(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let body: unknown;
    let unreadable = false;
    try {
      body = await readBody(req, MAX_BODY_BYTES);
    } catch {
      unreadable = true;
    }
    const choice = (body as { choice?: unknown } | null | undefined)?.choice;
    const rateLimit = checkRateLimit(getVoterIdentifier(req), choice === 'shown' ? 'consent-shown' : 'consent');
    if (!rateLimit.allowed) {
      return rateLimitExceeded(res, rateLimit, req);
    }
    if (unreadable) {
      return badRequest(res, 'Invalid JSON body', req);
    }
    if (!isConsentChoiceAnswer(choice)) {
      return badRequest(res, `choice must be one of: ${CONSENT_COUNT_VALUES.join(', ')}`, req);
    }
    if (choice === 'shown' && BOT_AGENT.test(req.headers['user-agent'] ?? '')) {
      return sendJson(res, 200, { status: 'ignored' }, req, rateLimit);
    }
    this.counts.record(choice);
    return sendJson(res, 200, { status: 'counted' }, req, rateLimit);
  }
}
