import { describe, it, expect, beforeEach, vi } from 'vitest';
import { LawController } from '../../src/controllers/laws.controller.ts';
import { LawRelationError } from '../../src/services/law-relations.service.ts';
import * as httpHelpers from '../../src/utils/http-helpers.ts';

vi.mock('../../src/middleware/rate-limit.ts', () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, limit: 3, remaining: 10, resetTime: 0 })),
}));

vi.mock('../../src/utils/http-helpers.ts', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return { ...actual, readBody: vi.fn(), getVoterIdentifier: vi.fn(() => '127.0.0.1') };
});

const TEXT = 'The engine restarts slowly when someone behind you is honking.';

describe('LawController.submit with parent_id (a corollary for a published law)', () => {
  let lawService: { submitCorollary: ReturnType<typeof vi.fn>; submitLaw: ReturnType<typeof vi.fn> };
  let emailService: { sendNewLawEmail: ReturnType<typeof vi.fn> };
  let controller: LawController;
  let res: { writeHead: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.1' } };

  const send = async (body: Record<string, unknown>) => {
    vi.mocked(httpHelpers.readBody).mockResolvedValue({ parent_id: 7, text: TEXT, ...body });
    await controller.submit(req, res);
  };
  const status = () => res.writeHead.mock.calls[0][0];
  const payload = () => JSON.parse(res.end.mock.calls[0][0]);

  beforeEach(() => {
    vi.clearAllMocks();
    lawService = { submitCorollary: vi.fn(), submitLaw: vi.fn() };
    emailService = { sendNewLawEmail: vi.fn().mockResolvedValue(undefined) };
    controller = new LawController(lawService, emailService);
    res = { writeHead: vi.fn(), end: vi.fn() };
  });

  it('saves the corollary, answers 201 and tells the moderator which law it belongs to', async () => {
    lawService.submitCorollary.mockReturnValue({ id: 55, parentText: 'Parent text of the law.' });

    await send({ title: ' Ignition ', text: `  ${TEXT}  `, author: ' Ann ', email: ' ann@example.com ' });

    expect(lawService.submitCorollary).toHaveBeenCalledWith({ parentId: 7, title: 'Ignition', text: TEXT, author: 'Ann', email: 'ann@example.com' });
    expect(lawService.submitLaw).not.toHaveBeenCalled();
    expect(status()).toBe(201);
    expect(payload()).toEqual({
      id: 55,
      parent_id: 7,
      title: 'Ignition',
      text: TEXT,
      status: 'in_review',
      corollaries: [],
      message: 'Corollary submitted successfully and is pending review',
    });
    expect(emailService.sendNewLawEmail).toHaveBeenCalledWith({
      id: 55,
      title: 'Ignition',
      text: TEXT,
      author: 'Ann',
      email: 'ann@example.com',
      corollaryOf: { id: 7, text: 'Parent text of the law.' },
    });
  });

  it('treats blank optional fields as absent', async () => {
    lawService.submitCorollary.mockReturnValue({ id: 56, parentText: 'Parent.' });
    await send({ title: '  ', author: '  ', email: '  ' });
    expect(lawService.submitCorollary).toHaveBeenCalledWith({ parentId: 7, title: null, text: TEXT, author: null, email: null });
  });

  it('still answers 201 when the notification email fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    lawService.submitCorollary.mockReturnValue({ id: 57, parentText: 'Parent.' });
    emailService.sendNewLawEmail.mockRejectedValue(new Error('smtp down'));

    await send({});
    await new Promise((resolve) => setImmediate(resolve));

    expect(status()).toBe(201);
    expect(log).toHaveBeenCalledWith('Email notification failed:', expect.any(Error));
    log.mockRestore();
  });

  it.each([
    ['a string', '7'],
    ['zero', 0],
    ['a negative number', -3],
    ['a fraction', 1.5],
    ['an object', {}],
  ])('rejects a parent_id that is %s', async (_label, parentId) => {
    await send({ parent_id: parentId });
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: 'Invalid parent law ID' });
    expect(lawService.submitCorollary).not.toHaveBeenCalled();
  });

  it.each([
    ['a category', { category_id: 3 }],
    ['corollaries of its own', { corollaries: [] }],
  ])('rejects a corollary that comes with %s', async (_label, extra) => {
    await send(extra);
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: 'A corollary cannot have a category or corollaries of its own' });
    expect(lawService.submitCorollary).not.toHaveBeenCalled();
  });

  it.each([
    ['text is missing', { text: undefined }, 'Corollary text is required'],
    ['text is too short', { text: 'Too short' }, 'Corollary must be between 10 and 1000 characters'],
    ['text is too long', { text: 'x'.repeat(1001) }, 'Corollary must be between 10 and 1000 characters'],
    ['the name is not a string', { title: 5 }, 'Corollary name must be a string'],
    ['the name is too long', { title: 'n'.repeat(201) }, 'Corollary name must be at most 200 characters'],
    ['the credit name is not text', { author: 5 }, 'Your name must be text'],
    ['the email is not text', { email: ['a@b.co'] }, 'Email must be text'],
    ['the credit name is too long', { author: 'n'.repeat(101) }, 'Your name must be at most 100 characters'],
    ['the email is not an address', { email: 'not-an-email' }, 'Enter a valid email address'],
    ['the email is too long', { email: `${'a'.repeat(250)}@b.co` }, 'Enter a valid email address'],
  ])('answers 400 when %s', async (_label, over, message) => {
    await send(over);
    expect(status()).toBe(400);
    expect(payload()).toEqual({ error: message });
    expect(lawService.submitCorollary).not.toHaveBeenCalled();
  });

  it.each([
    ['PARENT_NOT_FOUND', "We couldn't find this law.", 404, "We couldn't find this law."],
    ['DUPLICATE_COROLLARY', 'This corollary repeats the law or one already listed for it.', 400, 'This corollary repeats the law or one already listed for it.'],
    ['TOO_MANY_COROLLARIES', 'A law can have at most 5 corollaries', 400, 'This law has 5 corollaries, the most a law can have.'],
    ['PARENT_IS_COROLLARY', 'A corollary cannot have corollaries of its own', 400, 'A corollary cannot have corollaries of its own'],
  ] as const)('maps %s to HTTP %i and a message a visitor can act on', async (code, message, expected, shown) => {
    lawService.submitCorollary.mockImplementation(() => {
      throw new LawRelationError(code, message);
    });
    await send({});
    expect(status()).toBe(expected);
    expect(payload()).toEqual({ error: shown });
    expect(emailService.sendNewLawEmail).not.toHaveBeenCalled();
  });

  it('answers 500 without leaking details when something else fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    lawService.submitCorollary.mockImplementation(() => {
      throw new Error('SQLITE_BUSY: database is locked');
    });
    await send({});
    expect(status()).toBe(500);
    expect(payload()).toEqual({ error: "We couldn't save your corollary. Try again." });
    log.mockRestore();
  });

  it('uses the same rate limit as a law submission', async () => {
    const { checkRateLimit } = await import('../../src/middleware/rate-limit.ts');
    vi.mocked(checkRateLimit).mockReturnValueOnce({ allowed: false, limit: 3, remaining: 0, resetTime: Date.now() + 1000 });
    await controller.submit(req, res);
    expect(checkRateLimit).toHaveBeenCalledWith('127.0.0.1', 'submit');
    expect(status()).toBe(429);
  });

  it('does not swallow a failure that is not a validation error', async () => {
    vi.mocked(httpHelpers.readBody).mockResolvedValue({ parent_id: 7, get text(): string { throw new Error('unexpected'); } });
    await expect(controller.submit(req, res)).rejects.toThrow('unexpected');
    expect(lawService.submitCorollary).not.toHaveBeenCalled();
  });

  it('ignores a null parent_id and treats the body as a new law', async () => {
    lawService.submitLaw.mockResolvedValue({ id: 1, corollaries: [] });
    vi.mocked(httpHelpers.readBody).mockResolvedValue({ parent_id: null, text: TEXT });
    await controller.submit(req, res);
    expect(lawService.submitLaw).toHaveBeenCalled();
    expect(lawService.submitCorollary).not.toHaveBeenCalled();
  });
});
