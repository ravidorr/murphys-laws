import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { SubscriptionController } from '../../src/controllers/subscriptions.controller.ts';
import { confirmUrl, unsubscribeUrl } from '../../src/utils/subscription-links.ts';
import { DAILY_CAP_MESSAGE, FORM_EXPIRED_MESSAGE, TURNSTILE_FAILED_MESSAGE, TURNSTILE_UNAVAILABLE_MESSAGE } from '../../src/controllers/subscriptions.controller.ts';
import { TurnstileService } from '../../src/services/turnstile.service.ts';
import { FormTokenService } from '../../src/utils/subscription-form-token.ts';
import { DAILY_CONFIRMATION_CAP, DAILY_CONFIRMATION_WINDOW_MS, SubscriptionService } from '../../src/services/subscriptions.service.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const TOKEN = 'c'.repeat(48);
const VISITOR = 'murphy-12345678-1234-4123-8123-123456789abc';

function request(body: string, ip = '203.0.113.1'): IncomingMessage {
  const req = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage;
  req.headers = { 'x-real-ip': ip };
  return req;
}

describe('SubscriptionController', () => {
  const subscriptions = {
    subscribe: vi.fn(),
    recordConfirmationSend: vi.fn(),
    releaseCooldown: vi.fn(),
    confirm: vi.fn(),
    unsubscribe: vi.fn(),
    setVisitorId: vi.fn(),
    takeVisitorId: vi.fn(),
    dailyCapReached: vi.fn(),
  };
  const formTokens = { issue: vi.fn(), verify: vi.fn() };
  const novus = { track: vi.fn() };
  const turnstile = { isEnabled: vi.fn(), isHalfConfigured: vi.fn(), siteKey: vi.fn(), verify: vi.fn() };
  const emailService = { isConfigured: vi.fn(), sendSubscriptionConfirmationEmail: vi.fn() };
  let controller: SubscriptionController;
  let res: ServerResponse;
  let ipCounter = 0;
  const nextIp = () => `198.51.100.${++ipCounter}`;

  const writeHead = () => (res.writeHead as ReturnType<typeof vi.fn>);
  const status = () => writeHead().mock.calls[0][0] as number;
  const json = () => JSON.parse((res.end as ReturnType<typeof vi.fn>).mock.calls[0][0] as string) as Record<string, unknown>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    emailService.isConfigured.mockReturnValue(true);
    emailService.sendSubscriptionConfirmationEmail.mockResolvedValue(true);
    subscriptions.subscribe.mockReturnValue({ status: 'confirmation_needed', token: TOKEN, email: 'ann@example.com' });
    formTokens.issue.mockReturnValue('1.a.b');
    formTokens.verify.mockReturnValue('ok');
    subscriptions.takeVisitorId.mockReturnValue(null);
    novus.track.mockResolvedValue(true);
    subscriptions.dailyCapReached.mockReturnValue(false);
    turnstile.isEnabled.mockReturnValue(false);
    turnstile.isHalfConfigured.mockReturnValue(false);
    turnstile.siteKey.mockReturnValue(null);
    controller = new SubscriptionController(subscriptions as never, emailService as never, formTokens as never, novus as never, turnstile as never);
    res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
  });

  it('builds the links the emails carry', () => {
    expect(confirmUrl(TOKEN)).toBe(`https://murphys-laws.com/subscription/confirm?token=${TOKEN}`);
    expect(unsubscribeUrl(TOKEN)).toBe(`https://murphys-laws.com/subscription/unsubscribe?token=${TOKEN}`);
  });

  describe('subscribe', () => {
    it('sends a confirmation and answers 202', async () => {
      await controller.subscribe(request(JSON.stringify({ email: ' Ann@Example.com ' }), nextIp()), res);
      expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledWith('ann@example.com', confirmUrl(TOKEN));
      expect(subscriptions.recordConfirmationSend).toHaveBeenCalledWith(true);
      expect(status()).toBe(202);
      expect(json()).toEqual({ status: 'check_your_email' });
    });

    it('keeps the visitor id sent with the address for the confirmation', async () => {
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', visitor_id: VISITOR }), nextIp()), res);
      expect(subscriptions.setVisitorId).toHaveBeenCalledWith(TOKEN, VISITOR);
      expect(status()).toBe(202);
    });

    it('still sends the confirmation email when keeping the visitor id fails', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      subscriptions.setVisitorId.mockImplementationOnce(() => { throw new Error('database is locked'); });
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', visitor_id: VISITOR }), nextIp()), res);
      expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledWith('ann@example.com', confirmUrl(TOKEN));
      expect(status()).toBe(202);
      expect(warn).toHaveBeenCalledWith('[subscribe] could not keep the visitor id:', expect.any(Error));
      warn.mockRestore();
    });

    it('answers the same 202 for a known address without sending anything', async () => {
      subscriptions.subscribe.mockReturnValue({ status: 'already_confirmed' });
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', visitor_id: VISITOR }), nextIp()), res);
      expect(status()).toBe(202);
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
      expect(subscriptions.setVisitorId).not.toHaveBeenCalled();
    });

    it('answers the same 202 for a limited or suppressed address without sending anything', async () => {
      for (const outcome of ['cooldown', 'suppressed']) {
        res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
        subscriptions.subscribe.mockReturnValue({ status: outcome });
        await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com' }), nextIp()), res);
        expect(status()).toBe(202);
        expect(json()).toEqual({ status: 'check_your_email' });
      }
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
      expect(subscriptions.recordConfirmationSend).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledWith('[subscribe] no email sent: cooldown');
      expect(console.warn).toHaveBeenCalledWith('[subscribe] no email sent: suppressed');
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).not.toContain('ann@example.com');
    });

    it('checks the form token and rejects a missing, spent or too fresh one before touching the database', async () => {
      formTokens.verify.mockReturnValue('too_fast');
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 'x' }), nextIp()), res);
      expect(formTokens.verify).toHaveBeenCalledWith('x');
      expect(status()).toBe(400);
      expect(json().error).toBe(FORM_EXPIRED_MESSAGE);
      expect(subscriptions.subscribe).not.toHaveBeenCalled();
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
    });

    describe('daily limit', () => {
      it('answers 429 with a retry time, sends nothing and leaves the address alone once the site-wide limit is reached', async () => {
        subscriptions.dailyCapReached.mockReturnValue(true);
        await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't' }), nextIp()), res);
        expect(status()).toBe(429);
        // One hour, from the time of the request
        expect(Number((writeHead().mock.calls[0][1] as Record<string, unknown>)['Retry-After'])).toBeGreaterThan(3590);
        expect(Number((writeHead().mock.calls[0][1] as Record<string, unknown>)['Retry-After'])).toBeLessThanOrEqual(3600);
        expect(subscriptions.subscribe).not.toHaveBeenCalled();
        expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
        expect(turnstile.verify).not.toHaveBeenCalled();
        expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('daily limit');
      });

      it('tells the visitor it is busy and to come back later, not to retry in a minute', async () => {
        subscriptions.dailyCapReached.mockReturnValue(true);
        await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't' }), nextIp()), res);
        expect(json().error).toBe(DAILY_CAP_MESSAGE);
        expect(DAILY_CAP_MESSAGE).not.toMatch(/minute/);
      });

      it('counts signups that are still being mailed, so overlapping requests cannot all pass on the same count', async () => {
        // The cap is full as soon as one signup is in flight
        subscriptions.dailyCapReached.mockImplementation((_now?: number, pending?: number) => (pending ?? 0) >= 1);
        let finishSend: (sent: boolean) => void = () => undefined;
        emailService.sendSubscriptionConfirmationEmail.mockReturnValueOnce(new Promise<boolean>((resolve) => { finishSend = resolve; }));
        const first = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
        const second = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;

        const firstDone = controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't' }), nextIp()), first);
        await vi.waitFor(() => expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledTimes(1));
        await controller.subscribe(request(JSON.stringify({ email: 'bob@example.com', token: 't' }), nextIp()), second);
        expect(vi.mocked(second.writeHead).mock.calls[0][0]).toBe(429);
        expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledTimes(1);

        finishSend(true);
        await firstDone;
        expect(vi.mocked(first.writeHead).mock.calls[0][0]).toBe(202);
        // The first request is over, so nothing is held any more
        expect(subscriptions.dailyCapReached).toHaveBeenLastCalledWith(expect.any(Number), 1);
        subscriptions.dailyCapReached.mockClear();
        await controller.subscribe(request(JSON.stringify({ email: 'cy@example.com', token: 't' }), nextIp()), res);
        expect(subscriptions.dailyCapReached).toHaveBeenCalledWith(expect.any(Number), 0);
      });

      it('does not hold a place while Turnstile is still being asked, so refused traffic cannot fill the limit', async () => {
        subscriptions.dailyCapReached.mockImplementation((_now?: number, pending?: number) => (pending ?? 0) >= 1);
        turnstile.isEnabled.mockReturnValue(true);
        let answer: (value: string) => void = () => undefined;
        turnstile.verify.mockResolvedValue('ok').mockReturnValueOnce(new Promise<string>((resolve) => { answer = resolve; }));
        const first = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;

        const firstDone = controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't', turnstile_token: 'x' }), nextIp()), first);
        await vi.waitFor(() => expect(turnstile.verify).toHaveBeenCalledTimes(1));
        // A second request arrives while the first waits for Cloudflare: it is not turned away
        await controller.subscribe(request(JSON.stringify({ email: 'bob@example.com', token: 't', turnstile_token: 'y' }), nextIp()), res);
        expect(status()).toBe(202);

        answer('failed');
        await firstDone;
        expect(vi.mocked(first.writeHead).mock.calls[0][0]).toBe(400);
        expect(subscriptions.dailyCapReached.mock.calls.every(([, pending]) => pending === 0)).toBe(true);
      });

      it('checks the limit again once Turnstile has accepted the request, since others may have filled it meanwhile', async () => {
        turnstile.isEnabled.mockReturnValue(true);
        turnstile.verify.mockResolvedValue('ok');
        subscriptions.dailyCapReached.mockReturnValueOnce(false).mockReturnValueOnce(true);
        await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't', turnstile_token: 'x' }), nextIp()), res);
        expect(turnstile.verify).toHaveBeenCalledTimes(1);
        expect(subscriptions.dailyCapReached).toHaveBeenCalledTimes(2);
        expect(status()).toBe(429);
        expect(json().error).toBe(DAILY_CAP_MESSAGE);
        expect(subscriptions.subscribe).not.toHaveBeenCalled();
      });

      it('releases its place when the mail server fails, too', async () => {
        emailService.sendSubscriptionConfirmationEmail.mockRejectedValueOnce(new Error('smtp down'));
        await expect(controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't' }), nextIp()), res)).rejects.toThrow('smtp down');
        subscriptions.dailyCapReached.mockClear();
        await controller.subscribe(request(JSON.stringify({ email: 'bob@example.com', token: 't' }), nextIp()), res);
        expect(subscriptions.dailyCapReached).toHaveBeenCalledWith(expect.any(Number), 0);
      });

      it('is checked after the form token, so a spent token is not left to a request that was refused anyway', async () => {
        subscriptions.dailyCapReached.mockReturnValue(true);
        formTokens.verify.mockReturnValue('reused');
        await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't' }), nextIp()), res);
        expect(status()).toBe(400);
        expect(subscriptions.dailyCapReached).not.toHaveBeenCalled();
      });
    });

    describe('Turnstile', () => {
      beforeEach(() => turnstile.isEnabled.mockReturnValue(true));
      const send = (body: Record<string, unknown>) => controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't', ...body }), nextIp()), res);

      it('sends the token it was given to Cloudflare and goes on when it is accepted', async () => {
        turnstile.verify.mockResolvedValue('ok');
        await send({ turnstile_token: 'cf-token' });
        expect(turnstile.verify).toHaveBeenCalledWith('cf-token');
        expect(subscriptions.subscribe).toHaveBeenCalled();
        expect(status()).toBe(202);
      });

      it.each(['missing', 'failed'] as const)('answers 400 and touches nothing when the check says %s', async (outcome) => {
        turnstile.verify.mockResolvedValue(outcome);
        await send({});
        expect(status()).toBe(400);
        expect(json().error).toBe(TURNSTILE_FAILED_MESSAGE);
        expect(subscriptions.subscribe).not.toHaveBeenCalled();
        expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
        expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain(`turnstile ${outcome}`);
      });

      it.each(['unavailable', 'misconfigured'] as const)('answers 503, and sends nothing, when the check is %s (Cloudflare cannot be asked, or our secret is wrong)', async (outcome) => {
        turnstile.verify.mockResolvedValue(outcome);
        await send({ turnstile_token: 'cf-token' });
        expect(status()).toBe(503);
        expect(json().error).toBe(TURNSTILE_UNAVAILABLE_MESSAGE);
        expect(subscriptions.subscribe).not.toHaveBeenCalled();
      });

      it('is not asked for while Turnstile is off', async () => {
        turnstile.isEnabled.mockReturnValue(false);
        await send({});
        expect(turnstile.verify).not.toHaveBeenCalled();
        expect(status()).toBe(202);
      });

      it('does not spend the Turnstile token when the form token or the trap already refused the request', async () => {
        formTokens.verify.mockReturnValue('too_fast');
        await send({ turnstile_token: 'cf-token' });
        expect(turnstile.verify).not.toHaveBeenCalled();
        res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
        await send({ turnstile_token: 'cf-token', website: 'http://spam.example' });
        expect(turnstile.verify).not.toHaveBeenCalled();
      });
    });

    it('answers 503 before it looks at the token when email is not configured', async () => {
      emailService.isConfigured.mockReturnValue(false);
      await controller.subscribe(request(JSON.stringify({ email: 'a@example.com', token: 'bad' }), nextIp()), res);
      expect(status()).toBe(503);
      expect(formTokens.verify).not.toHaveBeenCalled();
    });

    it('answers a filled trap field with the usual 202 and does nothing', async () => {
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', token: 't', website: 'http://spam.example' }), nextIp()), res);
      expect(status()).toBe(202);
      expect(json()).toEqual({ status: 'check_your_email' });
      expect(formTokens.verify).not.toHaveBeenCalled();
      expect(subscriptions.subscribe).not.toHaveBeenCalled();
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledWith('[subscribe] ignored: the hidden trap field was filled');
    });

    it('treats an empty or non-string trap field as not filled', async () => {
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', website: '' }), nextIp()), res);
      expect(status()).toBe(202);
      expect(subscriptions.subscribe).toHaveBeenCalledTimes(1);
      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      await controller.subscribe(request(JSON.stringify({ email: 'ann@example.com', website: 5 }), nextIp()), res);
      expect(subscriptions.subscribe).toHaveBeenCalledTimes(2);
    });

    it('answers 400 for an invalid address', async () => {
      subscriptions.subscribe.mockReturnValue({ status: 'invalid' });
      await controller.subscribe(request(JSON.stringify({ email: 'x' }), nextIp()), res);
      expect(status()).toBe(400);
    });

    it('answers 400 for invalid JSON and for an oversized body', async () => {
      await controller.subscribe(request('{nope', nextIp()), res);
      expect(status()).toBe(400);
      expect(json().error).toBe('Invalid JSON body');

      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      await controller.subscribe(request(JSON.stringify({ email: 'a'.repeat(5000) }), nextIp()), res);
      expect(status()).toBe(400);
      expect(json().error).toBe('Request body too large');
    });

    it('accepts a body that carries the longest Turnstile token the service accepts', async () => {
      turnstile.isEnabled.mockReturnValue(true);
      turnstile.verify.mockResolvedValue('ok');
      const longToken = 'x'.repeat(2048);
      const body = JSON.stringify({ email: 'ann@example.com', token: 'a'.repeat(48), turnstile_token: longToken, visitor_id: 'v'.repeat(64) });
      expect(Buffer.byteLength(body)).toBeGreaterThan(2048);
      await controller.subscribe(request(body, nextIp()), res);
      expect(status()).toBe(202);
      expect(turnstile.verify).toHaveBeenCalledWith(longToken);
    });

    it('answers 503 when email is not configured', async () => {
      emailService.isConfigured.mockReturnValue(false);
      await controller.subscribe(request(JSON.stringify({ email: 'a@example.com' }), nextIp()), res);
      expect(status()).toBe(503);
      expect(subscriptions.subscribe).not.toHaveBeenCalled();
    });

    it('releases the cooldown and answers 502 when the email cannot be sent', async () => {
      emailService.sendSubscriptionConfirmationEmail.mockResolvedValue(false);
      await controller.subscribe(request(JSON.stringify({ email: 'a@example.com' }), nextIp()), res);
      expect(subscriptions.releaseCooldown).toHaveBeenCalledWith(TOKEN);
      expect(subscriptions.recordConfirmationSend).toHaveBeenCalledWith(false);
      expect(status()).toBe(502);
    });

    it('rate limits one client', async () => {
      const ip = nextIp();
      for (let i = 0; i < 5; i += 1) {
        res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
        await controller.subscribe(request(JSON.stringify({ email: 'a@example.com' }), ip), res);
        expect(status()).toBe(202);
      }
      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      await controller.subscribe(request(JSON.stringify({ email: 'a@example.com' }), ip), res);
      expect(status()).toBe(429);
    });
  });

  describe('with the real token and subscription services', () => {
    const T0 = Date.parse('2026-11-25T10:00:00Z');
    let real: SubscriptionController;
    let db: ReturnType<typeof createMigratedDb>;

    const post = async (body: Record<string, unknown>): Promise<{ code: number; body: Record<string, unknown> }> => {
      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      await real.subscribe(request(JSON.stringify(body), nextIp()), res);
      return { code: status(), body: json() };
    };
    const issue = (): string => {
      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      real.issueToken(request('', nextIp()), res);
      return json().token as string;
    };

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(T0);
      db = createMigratedDb();
      real = new SubscriptionController(new SubscriptionService(db), emailService as never, new FormTokenService('test-secret'));
    });
    afterEach(() => vi.useRealTimers());

    it('refuses a fresh token without spending it or writing anything, then accepts it once, then refuses it again', async () => {
      const token = issue();
      const tooSoon = await post({ email: 'ann@example.com', token });
      expect(tooSoon).toEqual({ code: 400, body: { error: FORM_EXPIRED_MESSAGE } });
      expect(db.prepare('SELECT COUNT(*) AS n FROM email_subscriptions').get()).toEqual({ n: 0 });

      vi.setSystemTime(T0 + 3000);
      expect((await post({ email: 'ann@example.com', token })).code).toBe(202);
      expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledTimes(1);
      expect(db.prepare('SELECT sent_at, ok FROM confirmation_sends').all()).toEqual([{ sent_at: '2026-11-25 10:00:03', ok: 1 }]);

      vi.setSystemTime(T0 + 4000);
      expect((await post({ email: 'bob@example.com', token })).code).toBe(400);
      expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledTimes(1);
    });

    it('refuses a missing, forged and expired token', async () => {
      const token = issue();
      vi.setSystemTime(T0 + 3 * 60 * 60 * 1000);
      for (const sent of [undefined, 'abc', token]) {
        expect((await post({ email: 'ann@example.com', token: sent })).code, String(sent)).toBe(400);
      }
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
    });

    it('stops mailing at the daily limit without using up the address, and mails it once the window has moved on', async () => {
      const subs = new SubscriptionService(db);
      for (let i = 0; i < DAILY_CONFIRMATION_CAP; i += 1) subs.recordConfirmationSend(true, T0);
      const token = issue();
      vi.setSystemTime(T0 + 3000);
      const refused = await post({ email: 'ann@example.com', token });
      expect(refused.code).toBe(429);
      expect(db.prepare('SELECT COUNT(*) AS n FROM email_subscriptions').get()).toEqual({ n: 0 });
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();

      vi.setSystemTime(T0 + DAILY_CONFIRMATION_WINDOW_MS + 4000);
      const later = issue();
      vi.setSystemTime(T0 + DAILY_CONFIRMATION_WINDOW_MS + 8000);
      expect((await post({ email: 'ann@example.com', token: later })).code).toBe(202);
      expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledTimes(1);
    });

    it('with Turnstile on, mails only after Cloudflare accepts the token, and refuses a rejected one before writing anything', async () => {
      const verdicts = [false, true];
      const fetchImpl = vi.fn().mockImplementation(() => Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ success: verdicts.shift() }),
      })) as unknown as typeof fetch;
      real = new SubscriptionController(
        new SubscriptionService(db),
        emailService as never,
        new FormTokenService('test-secret'),
        novus as never,
        new TurnstileService({ siteKey: '1x00000000000000000000AA', secretKey: '1x0000000000000000000000000000000AA', fetchImpl }),
      );
      const first = issue();
      const second = issue();
      vi.setSystemTime(T0 + 3000);
      expect(await post({ email: 'ann@example.com', token: first, turnstile_token: 'rejected' })).toEqual({ code: 400, body: { error: TURNSTILE_FAILED_MESSAGE } });
      expect(db.prepare('SELECT COUNT(*) AS n FROM email_subscriptions').get()).toEqual({ n: 0 });
      expect(await post({ email: 'ann@example.com', token: second, turnstile_token: 'accepted' })).toEqual({ code: 202, body: { status: 'check_your_email' } });
      expect(emailService.sendSubscriptionConfirmationEmail).toHaveBeenCalledTimes(1);
      // The Turnstile token goes to Cloudflare, not the form token
      const sentToCloudflare = vi.mocked(fetchImpl).mock.calls.map(([, init]) => (JSON.parse((init as RequestInit).body as string) as { response: string }).response);
      expect(sentToCloudflare).toEqual(['rejected', 'accepted']);
    });

    it('records a failed send, which the daily limit does not count', async () => {
      emailService.sendSubscriptionConfirmationEmail.mockResolvedValue(false);
      const token = issue();
      vi.setSystemTime(T0 + 3000);
      expect((await post({ email: 'ann@example.com', token })).code).toBe(502);
      expect(db.prepare('SELECT ok FROM confirmation_sends').all()).toEqual([{ ok: 0 }]);
      expect(new SubscriptionService(db).dailyCapReached()).toBe(false);
    });

    it('does not send to a suppressed address and does not reveal it', async () => {
      new SubscriptionService(db).suppress('ann@example.com', 'spam report');
      const token = issue();
      vi.setSystemTime(T0 + 3000);
      expect(await post({ email: 'ann@example.com', token })).toEqual({ code: 202, body: { status: 'check_your_email' } });
      expect(emailService.sendSubscriptionConfirmationEmail).not.toHaveBeenCalled();
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  describe('issueToken', () => {
    it('hands out an uncached token', () => {
      controller.issueToken(request('', nextIp()), res);
      expect(status()).toBe(200);
      expect(json()).toEqual({ token: '1.a.b', turnstile_site_key: null });
      expect(writeHead().mock.calls[0][1]).toMatchObject({ 'Cache-Control': 'no-store' });
    });

    it('hands out the Turnstile site key while Turnstile is on, and null while it is off', () => {
      turnstile.siteKey.mockReturnValue('1x00000000000000000000AA');
      controller.issueToken(request('', nextIp()), res);
      expect(json().turnstile_site_key).toBe('1x00000000000000000000AA');
    });

    it('rate limits one client', () => {
      const ip = nextIp();
      for (let i = 0; i < 20; i += 1) {
        res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
        controller.issueToken(request('', ip), res);
        expect(status()).toBe(200);
      }
      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      controller.issueToken(request('', ip), res);
      expect(status()).toBe(429);
    });

    it('builds its own token service and Turnstile service when none is given', () => {
      const plain = new SubscriptionController(subscriptions as never, emailService as never);
      plain.issueToken(request('', nextIp()), res);
      expect(json().token).toMatch(/^\d+\.[a-f0-9]{16}\.[a-f0-9]{64}$/);
      expect(json().turnstile_site_key).toBeNull();
    });

    it('reads both Turnstile keys from the environment, and warns when only one is set', () => {
      vi.stubEnv('TURNSTILE_SITE_KEY', '1x00000000000000000000AA');
      vi.stubEnv('TURNSTILE_SECRET_KEY', '');
      new SubscriptionController(subscriptions as never, emailService as never);
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('Turnstile is off');

      vi.stubEnv('TURNSTILE_SECRET_KEY', '1x0000000000000000000000000000000AA');
      res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse;
      new SubscriptionController(subscriptions as never, emailService as never).issueToken(request('', nextIp()), res);
      expect(json().turnstile_site_key).toBe('1x00000000000000000000AA');
    });

    it('warns at startup when Turnstile is half set, and not otherwise', () => {
      vi.mocked(console.warn).mockClear();
      new SubscriptionController(subscriptions as never, emailService as never, formTokens as never, novus as never, turnstile as never);
      expect(console.warn).not.toHaveBeenCalled();
      turnstile.isHalfConfigured.mockReturnValue(true);
      new SubscriptionController(subscriptions as never, emailService as never, formTokens as never, novus as never, turnstile as never);
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('TURNSTILE_SITE_KEY');
    });
  });

  describe('confirmForm', () => {
    it('shows a POST button and does not confirm', () => {
      controller.confirmForm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(status()).toBe(200);
      const html = (res.end as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
      expect(html).toContain(`<form class="subscription-page__form" method="post" action="/subscription/confirm?token=${TOKEN}">`);
      expect(subscriptions.confirm).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing or malformed token', () => {
      controller.confirmForm({} as IncomingMessage, res, { query: { token: 'abc' } });
      expect(status()).toBe(404);
    });
  });

  describe('confirm', () => {
    it('confirms a valid token', () => {
      subscriptions.confirm.mockReturnValue(true);
      controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(subscriptions.confirm).toHaveBeenCalledWith(TOKEN);
      expect(status()).toBe(200);
      expect(writeHead().mock.calls[0][1]).toMatchObject({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
      expect((res.end as ReturnType<typeof vi.fn>).mock.calls[0][0]).toContain('You are subscribed');
    });

    it('records the confirmed subscription in Novus for the visitor who signed up', () => {
      subscriptions.confirm.mockReturnValue(true);
      subscriptions.takeVisitorId.mockReturnValue(VISITOR);
      controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(subscriptions.takeVisitorId).toHaveBeenCalledWith(TOKEN);
      expect(novus.track).toHaveBeenCalledWith('email_subscription_confirmed', VISITOR);
      expect(status()).toBe(200);
    });

    it('sends nothing to Novus when the signup carried no visitor id', () => {
      subscriptions.confirm.mockReturnValue(true);
      controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(subscriptions.takeVisitorId).toHaveBeenCalledWith(TOKEN);
      expect(novus.track).not.toHaveBeenCalled();
      expect(status()).toBe(200);
    });

    it('still shows the success page when recording the confirmation fails', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      subscriptions.confirm.mockReturnValue(true);
      subscriptions.takeVisitorId.mockImplementationOnce(() => { throw new Error('database is locked'); });
      controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(status()).toBe(200);
      expect(novus.track).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledWith('[subscribe] could not record the confirmation:', expect.any(Error));
      warn.mockRestore();
    });

    it('answers 404 for an unknown token', () => {
      subscriptions.confirm.mockReturnValue(false);
      controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(status()).toBe(404);
      expect(subscriptions.takeVisitorId).not.toHaveBeenCalled();
      expect(novus.track).not.toHaveBeenCalled();
    });

    it('answers 404 without touching the database for a missing or malformed token', () => {
      controller.confirm({} as IncomingMessage, res, { query: { token: 'abc' } });
      controller.confirm({} as IncomingMessage, res, {});
      expect(subscriptions.confirm).not.toHaveBeenCalled();
      expect(status()).toBe(404);
    });

    it('uses the first of repeated token parameters', () => {
      subscriptions.confirm.mockReturnValue(true);
      controller.confirm({} as IncomingMessage, res, { query: { token: [TOKEN, 'x'] } });
      expect(subscriptions.confirm).toHaveBeenCalledWith(TOKEN);
    });
  });

  describe('unsubscribeForm', () => {
    it('shows a POST button and does not unsubscribe', () => {
      controller.unsubscribeForm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(status()).toBe(200);
      expect((res.end as ReturnType<typeof vi.fn>).mock.calls[0][0]).toContain(`<form class="subscription-page__form" method="post" action="/subscription/unsubscribe?token=${TOKEN}">`);
      expect(subscriptions.unsubscribe).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing or malformed token', () => {
      controller.unsubscribeForm({} as IncomingMessage, res, {});
      expect(status()).toBe(404);
    });
  });

  describe('unsubscribe', () => {
    it('unsubscribes a valid token', () => {
      subscriptions.unsubscribe.mockReturnValue(true);
      controller.unsubscribe({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(subscriptions.unsubscribe).toHaveBeenCalledWith(TOKEN);
      expect((res.end as ReturnType<typeof vi.fn>).mock.calls[0][0]).toContain('You are unsubscribed');
    });

    it('answers 404 for an unknown or malformed token', () => {
      subscriptions.unsubscribe.mockReturnValue(false);
      controller.unsubscribe({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(status()).toBe(404);
      controller.unsubscribe({} as IncomingMessage, res, { query: {} });
      expect(subscriptions.unsubscribe).toHaveBeenCalledTimes(1);
    });
  });

  describe('page styling', () => {
    const html = () => (res.end as ReturnType<typeof vi.fn>).mock.calls[0][0] as string;
    const freshResponse = () => ({ writeHead: vi.fn(), end: vi.fn() }) as unknown as ServerResponse;

    it('links stylesheets that the web build serves', () => {
      controller.confirmForm({} as IncomingMessage, res, { query: { token: TOKEN } });
      const hrefs = [...html().matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
      expect(hrefs).toHaveLength(2);
      const web = resolve(import.meta.dirname, '../../../web');
      for (const href of hrefs) {
        // variables.css is copied from styles/ into the build; the rest ships from public/
        const source = href === '/styles/partials/variables.css' ? `styles/partials/variables.css` : `public${href}`;
        expect(existsSync(resolve(web, source)), href).toBe(true);
      }
    });

    it('gives every state the site header, stylesheets, footer and a noindex marker, with no inline styles', () => {
      subscriptions.confirm.mockReturnValue(true);
      subscriptions.unsubscribe.mockReturnValue(true);
      const renders: Array<() => void> = [
        () => controller.confirmForm({} as IncomingMessage, res, { query: { token: TOKEN } }),
        () => controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } }),
        () => controller.confirm({} as IncomingMessage, res, {}),
        () => controller.unsubscribeForm({} as IncomingMessage, res, { query: { token: TOKEN } }),
        () => controller.unsubscribe({} as IncomingMessage, res, { query: { token: TOKEN } }),
        () => controller.unsubscribe({} as IncomingMessage, res, {}),
      ];
      for (const render of renders) {
        res = freshResponse();
        render();
        expect(html()).toContain('<link rel="stylesheet" href="/styles/partials/variables.css">');
        expect(html()).toContain('<link rel="stylesheet" href="/styles/subscription-pages.css">');
        expect(html()).toContain('<meta name="robots" content="noindex">');
        expect(html()).toContain('class="subscription-page__brand"');
        // The brand link is named by its visible text (the name and the tagline, like the web header): an aria-label
        // that is not that text fails axe's label-content-name-mismatch.
        const brand = /<a class="subscription-page__brand"[^>]*>/.exec(html())?.[0] ?? '';
        expect(brand).not.toContain('aria-label');
        expect(html()).toContain('<span class="subscription-page__brand-name">');
        expect(html()).toContain('<span class="subscription-page__badge" aria-hidden="true">M</span>');
        expect(html()).toContain('href="https://murphys-laws.com/privacy"');
        expect(html()).not.toContain('style=');
        expect(writeHead().mock.calls[0][1]).toMatchObject({ 'Cache-Control': 'no-store' });
      }
    });

    it('marks success and error states', () => {
      subscriptions.confirm.mockReturnValue(true);
      controller.confirm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(html()).toContain('subscription-page__status--success');
      res = freshResponse();
      controller.confirm({} as IncomingMessage, res, {});
      expect(html()).toContain('subscription-page__status--error');
      res = freshResponse();
      controller.confirmForm({} as IncomingMessage, res, { query: { token: TOKEN } });
      expect(html()).not.toContain('subscription-page__status');
    });
  });
});
