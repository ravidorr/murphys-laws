import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LawController } from '../../src/controllers/laws.controller.ts';
import * as httpHelpers from '../../src/utils/http-helpers.ts';

vi.mock('../../src/middleware/rate-limit.ts', () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, limit: 3, remaining: 2, resetTime: 0 })),
}));

vi.mock('../../src/utils/http-helpers.ts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, readBody: vi.fn(), getVoterIdentifier: vi.fn(() => '127.0.0.1') };
});

const NOTE = 'First printed in a 1952 engineering newsletter, page 4.';
const LAW = { id: 7, title: "Murphy's Law", text: 'Anything that can go wrong will go wrong.' };

describe('LawController.suggestSource (a source or correction for a published law)', () => {
  let lawService: { getLaw: ReturnType<typeof vi.fn> };
  let emailService: { isConfigured: ReturnType<typeof vi.fn>; sendSourceSuggestionEmail: ReturnType<typeof vi.fn> };
  let controller: LawController;
  let res: { writeHead: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };

  const send = async (body: unknown, id = '7') => {
    vi.mocked(httpHelpers.readBody).mockResolvedValue(body);
    await controller.suggestSource(req, res, id);
  };
  const status = () => res.writeHead.mock.calls[0][0];
  const payload = () => JSON.parse(res.end.mock.calls[0][0]);

  beforeEach(() => {
    vi.clearAllMocks();
    lawService = { getLaw: vi.fn().mockResolvedValue(LAW) };
    emailService = { isConfigured: vi.fn(() => true), sendSourceSuggestionEmail: vi.fn().mockResolvedValue(true) };
    controller = new LawController(lawService, emailService);
    res = { writeHead: vi.fn(), end: vi.fn() };
  });

  it('emails the moderator the note with the law named, and answers 202', async () => {
    await send({ note: `  ${NOTE}  `, source_url: ' https://example.com/newsletter ', email: ' ann@example.com ' });

    expect(lawService.getLaw).toHaveBeenCalledWith(7);
    expect(emailService.sendSourceSuggestionEmail).toHaveBeenCalledWith({
      lawId: 7,
      lawTitle: "Murphy's Law",
      lawText: LAW.text,
      note: NOTE,
      sourceUrl: 'https://example.com/newsletter',
      email: 'ann@example.com',
    });
    expect(status()).toBe(202);
    expect(payload()).toEqual({ law_id: 7, message: 'Source suggestion sent' });
  });

  it('treats blank or null optional fields as absent, and a law without a title as untitled', async () => {
    lawService.getLaw.mockResolvedValue({ id: 7, text: LAW.text });
    await send({ note: NOTE, source_url: '  ', email: null });
    expect(emailService.sendSourceSuggestionEmail).toHaveBeenCalledWith(expect.objectContaining({ lawTitle: null, sourceUrl: null, email: null }));
    expect(status()).toBe(202);
  });

  it.each([
    ['a word', 'abc'],
    ['zero', '0'],
    ['a number too large to be an ID', '99999999999999999999'],
  ])('answers 400 for a law ID that is %s', async (_label, id) => {
    await send({ note: NOTE }, id);
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: 'Invalid law ID' });
    expect(lawService.getLaw).not.toHaveBeenCalled();
  });

  it.each([
    ['the note is missing', {}, 'Note must be between 10 and 2000 characters'],
    ['the note is too short', { note: 'Too short' }, 'Note must be between 10 and 2000 characters'],
    ['the note is too long', { note: 'x'.repeat(2001) }, 'Note must be between 10 and 2000 characters'],
    ['the note is not text', { note: 5 }, 'Note must be text'],
    ['the source link is not text', { note: NOTE, source_url: ['https://example.com'] }, 'Source link must be text'],
    ['the email is not text', { note: NOTE, email: 5 }, 'Email must be text'],
    ['the source link is not a web address', { note: NOTE, source_url: 'javascript:alert(1)' }, 'Source link must be a web address that starts with http:// or https://'],
    ['the source link is too long', { note: NOTE, source_url: `https://example.com/${'a'.repeat(2000)}` }, 'Source link must be a web address that starts with http:// or https://'],
    ['the email is not an address', { note: NOTE, email: 'not-an-email' }, 'Enter a valid email address'],
    ['the email is too long', { note: NOTE, email: `${'a'.repeat(250)}@b.co` }, 'Enter a valid email address'],
  ])('answers 400 when %s', async (_label, body, message) => {
    await send(body);
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: message });
    expect(emailService.sendSourceSuggestionEmail).not.toHaveBeenCalled();
  });

  it.each([
    ['null', null],
    ['a list', []],
    ['text', 'note'],
  ])('answers 400 when the body is %s', async (_label, body) => {
    await send(body);
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: 'Body must be a JSON object' });
  });

  it('answers 400 for a body that is not JSON, and 413 for one that is too large', async () => {
    vi.mocked(httpHelpers.readBody).mockRejectedValueOnce(new Error('Invalid JSON'));
    await controller.suggestSource(req, res, '7');
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: 'Invalid JSON body' });

    res = { writeHead: vi.fn(), end: vi.fn() };
    vi.mocked(httpHelpers.readBody).mockRejectedValueOnce(new httpHelpers.PayloadTooLargeError());
    await controller.suggestSource(req, res, '7');
    expect(status()).toBe(413);
    expect(payload()).toEqual({ error: 'Your note is too large. Shorten it and try again.' });
  });

  it('answers 404 when no published law has the ID', async () => {
    lawService.getLaw.mockResolvedValue(undefined);
    await send({ note: NOTE });
    expect(status()).toBe(404);
    expect(payload()).toEqual({ error: "We couldn't find this law." });
    expect(emailService.sendSourceSuggestionEmail).not.toHaveBeenCalled();
  });

  it('answers 503 and points to the Contact page when email is not set up', async () => {
    emailService.isConfigured.mockReturnValue(false);
    await send({ note: NOTE });
    expect(status()).toBe(503);
    expect(payload()).toEqual({ error: "We can't take notes here right now. Use the Contact page instead." });
    expect(emailService.sendSourceSuggestionEmail).not.toHaveBeenCalled();
  });

  it('answers 500 when the email could not be sent', async () => {
    emailService.sendSourceSuggestionEmail.mockResolvedValue(false);
    await send({ note: NOTE });
    expect(status()).toBe(500);
    expect(payload()).toEqual({ error: "We couldn't send your note. Try again." });
  });

  it('uses the same rate limit as a law submission', async () => {
    const { checkRateLimit } = await import('../../src/middleware/rate-limit.ts');
    vi.mocked(checkRateLimit).mockReturnValueOnce({ allowed: false, limit: 3, remaining: 0, resetTime: Date.now() + 1000 });
    await send({ note: NOTE });
    expect(checkRateLimit).toHaveBeenCalledWith('127.0.0.1', 'submit');
    expect(status()).toBe(429);
    expect(httpHelpers.readBody).not.toHaveBeenCalled();
  });
});
