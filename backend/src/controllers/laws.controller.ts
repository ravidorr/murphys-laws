import { checkRateLimit } from '../middleware/rate-limit.ts';
import { getVoterIdentifier, readBody, sendJson, badRequest, rateLimitExceeded, notFound, PayloadTooLargeError } from '../utils/http-helpers.ts';
import { lawRefValue, parseLawRef } from '../utils/law-slug.ts';
import { BodyError, parseCorollaryList, parseText, parseTitle } from '../utils/corollary-input.ts';
import { LAW_RELATION_ERROR_STATUS, LawRelationError } from '../services/law-relations.service.ts';
import { MAX_COROLLARIES_PER_PARENT } from '../../../shared/modules/corollary-parser.ts';

// Room for the law, up to five corollaries with titles, and the contact fields, as UTF-8 text. A client that escapes
// every non-ASCII character as \\uXXXX can send the same content in about three times the bytes and gets a 413.
const MAX_SUBMIT_BODY_BYTES = 32 * 1024;

function parseBoundedInt(value: unknown, { min, max, fallback }: { min: number; max: number; fallback: number }) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

// Longest a browser or shared cache may reuse the Law of the Day response. It carries live vote counts, so keep it short.
const LAW_OF_DAY_MAX_AGE_SECONDS = 60;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Cache-Control for a successful Law of the Day response: reusable for up to a minute, but never past the end of the
 * UTC day the law was featured on (the next day's law is chosen at 00:00 UTC), so a cache cannot serve yesterday's law
 * after midnight. The seconds left are rounded down, so in the last second of the day the value is `max-age=0`.
 * There is deliberately no `stale-while-revalidate`: it would let a cache answer with yesterday's law right after
 * midnight while it refetches.
 */
export function lawOfDayCacheControl(featuredDate: string, nowMs: number = Date.now()): string {
  const dayEndMs = Date.parse(`${featuredDate}T00:00:00Z`) + MS_PER_DAY;
  const secondsLeft = Math.floor((dayEndMs - nowMs) / 1000);
  // A featured_date that does not parse (NaN) or is already over gets max-age=0: still cacheable, always revalidated.
  const maxAge = Number.isFinite(secondsLeft) ? Math.max(0, Math.min(LAW_OF_DAY_MAX_AGE_SECONDS, secondsLeft)) : 0;
  return `public, max-age=${maxAge}`;
}

/** Longest credit name and email a corollary submission may carry. */
const COROLLARY_AUTHOR_MAX = 100;
const COROLLARY_EMAIL_MAX = 254;

/** Limits of a source suggestion from a law page: the note, the optional link to the source, and the whole body. */
const SOURCE_NOTE_MIN_LENGTH = 10;
const SOURCE_NOTE_MAX_LENGTH = 2000;
const SOURCE_URL_MAX_LENGTH = 2000;
const MAX_SOURCE_SUGGESTION_BODY_BYTES = 16 * 1024;

export class LawController {
  lawService: any;
  emailService: any;

  constructor(lawService: any, emailService: any) {
    this.lawService = lawService;
    this.emailService = emailService;
  }

  async list(req: any, res: any, parsed: any) {
    const query = parsed.query;
    const limit = parseBoundedInt(query.limit, { min: 1, max: 25, fallback: 25 });
    const offset = parseBoundedInt(query.offset, { min: 0, max: Number.MAX_SAFE_INTEGER, fallback: 0 });
    const q = (query.q || '').toString().trim();
    const categorySlug = query.category_slug ? query.category_slug.toString().trim() : null;
    const attribution = (query.attribution || '').toString().trim();

    const parsedCategoryId = Number(query.category_id);
    const categoryId = Number.isFinite(parsedCategoryId) && parsedCategoryId > 0
      ? Math.trunc(parsedCategoryId)
      : null;

    // Sorting parameters with validation
    const allowedSortFields = ['relevance', 'score', 'upvotes', 'created_at', 'last_voted_at'];
    const sortCandidate = typeof query.sort === 'string' ? query.sort : '';
    const sort = allowedSortFields.includes(sortCandidate) ? sortCandidate : (q ? 'relevance' : 'score');
    const order = query.order === 'asc' ? 'asc' : 'desc';

    const excludeCorollaries = query.exclude_corollaries === '1' || query.exclude_corollaries === 'true';

    const result = await this.lawService.listLaws({ limit, offset, q, categoryId, categorySlug, attribution, sort, order, excludeCorollaries });
    
    return sendJson(res, 200, { 
      data: result.data, 
      limit, 
      offset, 
      total: result.total, 
      q, 
      category_id: categoryId,
      category_slug: categorySlug,
      attribution,
      sort,
      order
    }, req);
  }

  async get(req: any, res: any, id: number | string) {
    const ref = parseLawRef(id);
    if (!ref) {
      return badRequest(res, 'Invalid law ID', req);
    }

    const law = await this.lawService.getLaw(lawRefValue(ref));
    if (!law) {
      return notFound(res, req);
    }

    return sendJson(res, 200, law, req);
  }

  async getRelated(req: any, res: any, id: number | string) {
    const ref = parseLawRef(id);
    if (!ref) {
      return badRequest(res, 'Invalid law ID', req);
    }

    // Verify the law exists before fetching related laws; a slug is resolved to the law's id here
    const law = await this.lawService.getLaw(lawRefValue(ref));
    if (!law) {
      return notFound(res, req);
    }
    const lawId = law.id;

    // Parse query parameters from URL
    const url = new URL(req.url, `http://${req.headers.host}`);
    const limitParam = url.searchParams.get('limit');
    const limitNum = limitParam ? Number(limitParam) : 5;
    if (!Number.isInteger(limitNum)) {
      return badRequest(res, 'Limit must be an integer', req);
    }
    const limit = Math.max(1, Math.min(10, limitNum));

    const relatedLaws = await this.lawService.getRelatedLaws(lawId, { limit });

    return sendJson(res, 200, { data: relatedLaws, law_id: lawId }, req);
  }

  async getRandom(req: any, res: any) {
    const law = await this.lawService.getRandomLaw();
    if (!law) {
      return sendJson(res, 404, { error: 'No published laws available' }, req);
    }
    return sendJson(res, 200, law, req);
  }

  async getLawOfTheDay(req: any, res: any) {
    const result = await this.lawService.getLawOfTheDay();
    if (!result) {
      return sendJson(res, 404, { error: 'No published laws available' }, req);
    }
    // Only the 200 carries Cache-Control: a 404 (no published laws yet) and errors must not be reused.
    // Vary: Origin because the CORS origin echoed back depends on the request's Origin when ALLOWED_ORIGINS is a list.
    return sendJson(res, 200, result, req, null, {
      'Cache-Control': lawOfDayCacheControl(result.featured_date),
      'Vary': 'Origin',
    });
  }

  async suggestions(req: any, res: any, parsed: any) {
    const q = (parsed.query.q || '').toString().trim();
    
    // Validate query parameter
    if (!q || q.length < 2) {
      return badRequest(res, 'Query parameter "q" is required and must be at least 2 characters', req);
    }

    // Validate and limit limit parameter
    const limit = parseBoundedInt(parsed.query.limit, { min: 1, max: 20, fallback: 10 });

    const result = await this.lawService.suggestions({ q, limit });
    
    return sendJson(res, 200, result, req);
  }

  async duplicates(req: any, res: any, parsed: any) {
    const text = (parsed.query.text || '').toString().trim();
    const limit = parseBoundedInt(parsed.query.limit, { min: 1, max: 10, fallback: 5 });

    if (!text || text.length < 10) {
      return badRequest(res, 'Query parameter "text" is required and must be at least 10 characters', req);
    }

    const result = await this.lawService.findDuplicateCandidates({ text, limit });
    return sendJson(res, 200, { data: result, text, limit }, req);
  }

  async submit(req: any, res: any) {
    const identifier = getVoterIdentifier(req);
    const rateLimit = checkRateLimit(identifier, 'submit');

    if (!rateLimit.allowed) {
      return rateLimitExceeded(res, rateLimit, req);
    }

    let body: any;
    try {
      body = await readBody(req, MAX_SUBMIT_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return sendJson(res, 413, { error: 'Your submission is too large. Shorten the law or its corollaries and try again.' }, req);
      }
      return badRequest(res, 'Invalid JSON body', req);
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return badRequest(res, 'Body must be a JSON object', req);
    }

    if (body.parent_id !== undefined && body.parent_id !== null) {
      return this.submitCorollary(req, res, body, rateLimit);
    }

    // Validate required fields
    if (!body.text || typeof body.text !== 'string' || !body.text.trim()) {
      return badRequest(res, 'Law text is required', req);
    }

    const text = body.text.trim();
    const title = body.title && typeof body.title === 'string' ? body.title.trim() : null;
    const author = body.author && typeof body.author === 'string' ? body.author.trim() : null;
    const email = body.email && typeof body.email === 'string' ? body.email.trim() : null;
    
    let categoryId = null;
    if (body.category_id) {
      categoryId = parseInt(body.category_id, 10);
      if (Number.isNaN(categoryId) || categoryId <= 0) {
        return badRequest(res, 'Invalid category ID', req);
      }
    }

    // Validate text length
    if (text.length < 10) {
      return badRequest(res, 'Law text must be at least 10 characters', req);
    }

    if (text.length > 1000) {
      return badRequest(res, 'Law text must be less than 1000 characters', req);
    }

    let corollaries: { title: string | null; text: string }[] = [];
    if (body.corollaries !== undefined && body.corollaries !== null) {
      try {
        corollaries = parseCorollaryList(body.corollaries, text, 0);
      } catch (error) {
        if (error instanceof BodyError) {
          return badRequest(res, error.message, req);
        }
        throw error;
      }
    }

    try {
      const submitted = await this.lawService.submitLaw({ title, text, author, email, categoryId, corollaries });

      // Send email notification (async, don't wait for it)
      this.emailService.sendNewLawEmail({
        id: submitted.id,
        title,
        text,
        author,
        email,
        corollaries: submitted.corollaries
      }).catch((err: any) => console.error('Email notification failed:', err));

      return sendJson(res, 201, {
        id: submitted.id,
        title,
        text,
        status: 'in_review',
        corollaries: submitted.corollaries,
        message: 'Law submitted successfully and is pending review'
      }, req, rateLimit);
    } catch (error: any) {
      console.error('Submission error:', error);
      return badRequest(res, error.message, req);
    }
  }

  /**
   * A source or correction for one published law, sent from the law page. Nothing is stored: the note reaches the
   * moderator by email with the law named, so it answers 503 when email is not set up and 500 when sending fails,
   * rather than accepting a note nobody will read.
   */
  async suggestSource(req: any, res: any, id: string) {
    const identifier = getVoterIdentifier(req);
    const rateLimit = checkRateLimit(identifier, 'submit');
    if (!rateLimit.allowed) {
      return rateLimitExceeded(res, rateLimit, req);
    }

    const lawId = Number(id);
    if (!/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(lawId)) {
      return badRequest(res, 'Invalid law ID', req);
    }

    let body: any;
    try {
      body = await readBody(req, MAX_SOURCE_SUGGESTION_BODY_BYTES);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        return sendJson(res, 413, { error: 'Your note is too large. Shorten it and try again.' }, req);
      }
      return badRequest(res, 'Invalid JSON body', req);
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
      return badRequest(res, 'Body must be a JSON object', req);
    }

    for (const [field, label] of [['note', 'Note'], ['source_url', 'Source link'], ['email', 'Email']] as const) {
      const value = body[field];
      if (value !== undefined && value !== null && typeof value !== 'string') {
        return badRequest(res, `${label} must be text`, req);
      }
    }
    const note = typeof body.note === 'string' ? body.note.trim() : '';
    if (note.length < SOURCE_NOTE_MIN_LENGTH || note.length > SOURCE_NOTE_MAX_LENGTH) {
      return badRequest(res, `Note must be between ${SOURCE_NOTE_MIN_LENGTH} and ${SOURCE_NOTE_MAX_LENGTH} characters`, req);
    }
    const sourceUrl = typeof body.source_url === 'string' && body.source_url.trim() ? body.source_url.trim() : null;
    if (sourceUrl !== null && (sourceUrl.length > SOURCE_URL_MAX_LENGTH || !/^https?:\/\/[^\s]+$/i.test(sourceUrl))) {
      return badRequest(res, 'Source link must be a web address that starts with http:// or https://', req);
    }
    const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null;
    if (email !== null && (email.length > COROLLARY_EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return badRequest(res, 'Enter a valid email address', req);
    }

    const law = await this.lawService.getLaw(lawId);
    if (!law) {
      return sendJson(res, 404, { error: "We couldn't find this law." }, req);
    }
    if (!this.emailService.isConfigured()) {
      return sendJson(res, 503, { error: "We can't take notes here right now. Use the Contact page instead." }, req);
    }

    const sent = await this.emailService.sendSourceSuggestionEmail({
      lawId: law.id,
      lawTitle: law.title ?? null,
      lawText: law.text,
      note,
      sourceUrl,
      email,
    });
    if (!sent) {
      return sendJson(res, 500, { error: "We couldn't send your note. Try again." }, req);
    }

    return sendJson(res, 202, { law_id: law.id, message: 'Source suggestion sent' }, req, rateLimit);
  }

  /**
   * The same endpoint with `parent_id`: one corollary for a law that is already published. It carries only the
   * corollary (`text`, optional `title`, `author` and `email`); a category or a list of corollaries is refused,
   * because the corollary takes the law's categories and cannot have corollaries of its own.
   */
  private submitCorollary(req: any, res: any, body: any, rateLimit: any) {
    const parentId = typeof body.parent_id === 'number' && Number.isSafeInteger(body.parent_id) && body.parent_id > 0 ? body.parent_id : null;
    if (parentId === null) {
      return badRequest(res, 'Invalid parent law ID', req);
    }
    if (body.category_id || (body.corollaries !== undefined && body.corollaries !== null)) {
      return badRequest(res, 'A corollary cannot have a category or corollaries of its own', req);
    }

    let text: string;
    let title: string | null;
    try {
      text = parseText(body.text, 'Corollary', 'Corollary text is required');
      title = parseTitle(body.title ?? null, 'Corollary name', 'Corollary name must be a string');
    } catch (error) {
      if (error instanceof BodyError) {
        return badRequest(res, error.message, req);
      }
      throw error;
    }
    // A name or address that is present but not text, or not an address, is refused rather than dropped without a word
    for (const [field, label] of [['author', 'Your name'], ['email', 'Email']] as const) {
      const value = body[field];
      if (value !== undefined && value !== null && typeof value !== 'string') {
        return badRequest(res, `${label} must be text`, req);
      }
    }
    const author = typeof body.author === 'string' && body.author.trim() ? body.author.trim() : null;
    const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim() : null;
    if (author !== null && author.length > COROLLARY_AUTHOR_MAX) {
      return badRequest(res, `Your name must be at most ${COROLLARY_AUTHOR_MAX} characters`, req);
    }
    if (email !== null && (email.length > COROLLARY_EMAIL_MAX || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return badRequest(res, 'Enter a valid email address', req);
    }

    try {
      const submitted = this.lawService.submitCorollary({ parentId, title, text, author, email });

      // Send email notification (async, don't wait for it)
      this.emailService.sendNewLawEmail({
        id: submitted.id,
        title,
        text,
        author,
        email,
        corollaryOf: { id: parentId, text: submitted.parentText }
      }).catch((err: any) => console.error('Email notification failed:', err));

      return sendJson(res, 201, {
        id: submitted.id,
        parent_id: parentId,
        title,
        text,
        status: 'in_review',
        corollaries: [],
        message: 'Corollary submitted successfully and is pending review'
      }, req, rateLimit);
    } catch (error: any) {
      if (error instanceof LawRelationError) {
        const status = LAW_RELATION_ERROR_STATUS[error.code];
        // The cap message the moderator sees says "A law"; a visitor is told about this law
        const message = error.code === 'TOO_MANY_COROLLARIES' ? `This law has ${MAX_COROLLARIES_PER_PARENT} corollaries, the most a law can have.` : error.message;
        return sendJson(res, status, { error: message }, req);
      }
      console.error('Corollary submission error:', { parentId, error });
      return sendJson(res, 500, { error: "We couldn't save your corollary. Try again." }, req);
    }
  }
}
