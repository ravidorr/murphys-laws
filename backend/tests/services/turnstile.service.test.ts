import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  TURNSTILE_MAX_TOKEN_LENGTH,
  TURNSTILE_VERIFY_URL,
  TurnstileService,
} from '../../src/services/turnstile.service.ts';

// Cloudflare's published dummy pair: the secret below accepts the dummy token and nothing else
const SITE_KEY = '1x00000000000000000000AA';
const SECRET_KEY = '1x0000000000000000000000000000000AA';

function answer(body: unknown, init: { ok?: boolean; status?: number } = {}): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    json: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe('TurnstileService', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  describe('configuration', () => {
    it('is on only when both keys are set', () => {
      const on = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY });
      expect(on.isEnabled()).toBe(true);
      expect(on.siteKey()).toBe(SITE_KEY);
      expect(on.isHalfConfigured()).toBe(false);
    });

    it('is off, and serves no site key, with neither key', () => {
      const off = new TurnstileService();
      expect(off.isEnabled()).toBe(false);
      expect(off.siteKey()).toBeNull();
      expect(off.isHalfConfigured()).toBe(false);
    });

    it.each([
      { siteKey: SITE_KEY },
      { secretKey: SECRET_KEY },
      { siteKey: SITE_KEY, secretKey: '   ' },
    ])('stays off, and is reported as half set, with only one key: %j', (options) => {
      const half = new TurnstileService(options);
      expect(half.isEnabled()).toBe(false);
      expect(half.siteKey()).toBeNull();
      expect(half.isHalfConfigured()).toBe(true);
    });

    it('trims the keys', () => {
      expect(new TurnstileService({ siteKey: ` ${SITE_KEY}\n`, secretKey: ` ${SECRET_KEY} ` }).siteKey()).toBe(SITE_KEY);
    });
  });

  describe('verify', () => {
    it.each([undefined, null, 42, '', 'x'.repeat(TURNSTILE_MAX_TOKEN_LENGTH + 1)])('says missing for %s without calling Cloudflare', async (token) => {
      const fetchImpl = answer({ success: true });
      const service = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl });
      expect(await service.verify(token)).toBe('missing');
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('sends the secret and the token as JSON, with no address, and says ok when Cloudflare accepts it', async () => {
      const fetchImpl = answer({ success: true, hostname: 'murphys-laws.com' });
      const service = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl });
      expect(await service.verify('XXXX.DUMMY.TOKEN.XXXX')).toBe('ok');
      const [url, init] = vi.mocked(fetchImpl).mock.calls[0] as [string, RequestInit];
      expect(url).toBe(TURNSTILE_VERIFY_URL);
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
      expect(JSON.parse(init.body as string)).toEqual({ secret: SECRET_KEY, response: 'XXXX.DUMMY.TOKEN.XXXX' });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('says failed, and logs the codes but not the token, when Cloudflare rejects it', async () => {
      const service = new TurnstileService({
        siteKey: SITE_KEY,
        secretKey: SECRET_KEY,
        fetchImpl: answer({ success: false, 'error-codes': ['timeout-or-duplicate', 'invalid-input-response'] }),
      });
      expect(await service.verify('secret-token')).toBe('failed');
      const logged = vi.mocked(console.warn).mock.calls.flat().join(' ');
      expect(logged).toContain('timeout-or-duplicate,invalid-input-response');
      expect(logged).not.toContain('secret-token');
    });

    it('says failed when the answer carries no error codes or a success that is not true', async () => {
      const service = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl: answer({ success: 'yes' }) });
      expect(await service.verify('t')).toBe('failed');
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('(none)');
    });

    it.each(['invalid-input-secret', 'missing-input-secret'])('says misconfigured, and logs an error that names the key, when Cloudflare reports %s', async (code) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const service = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl: answer({ success: false, 'error-codes': [code] }) });
      expect(await service.verify('t')).toBe('misconfigured');
      expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('TURNSTILE_SECRET_KEY');
    });

    it('accepts a token whose action is the form\'s, or one that reports no action (the test keys), and refuses another action', async () => {
      const verdict = async (body: unknown) => new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl: answer(body) }).verify('t');
      expect(await verdict({ success: true, action: 'subscribe' })).toBe('ok');
      expect(await verdict({ success: true })).toBe('ok');
      expect(await verdict({ success: true, action: 'login' })).toBe('failed');
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('another action');
    });

    it('says unavailable when Cloudflare answers with an error status', async () => {
      const service = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl: answer({}, { ok: false, status: 502 }) });
      expect(await service.verify('t')).toBe('unavailable');
      expect(vi.mocked(console.warn).mock.calls.flat().join(' ')).toContain('502');
    });

    it('says unavailable when the answer is not JSON', async () => {
      const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('bad json')) }) as unknown as typeof fetch;
      expect(await new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl }).verify('t')).toBe('unavailable');
    });

    it('says unavailable when Cloudflare cannot be reached', async () => {
      const fetchImpl = vi.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
      expect(await new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl }).verify('t')).toBe('unavailable');
    });

    it('gives up after the timeout', async () => {
      const fetchImpl = vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      })) as unknown as typeof fetch;
      const service = new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY, fetchImpl, timeoutMs: 10 });
      expect(await service.verify('t')).toBe('unavailable');
    });

    it('uses the global fetch when none is given', async () => {
      const globalFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ success: true })));
      expect(await new TurnstileService({ siteKey: SITE_KEY, secretKey: SECRET_KEY }).verify('t')).toBe('ok');
      expect(globalFetch).toHaveBeenCalledTimes(1);
      globalFetch.mockRestore();
    });
  });
});
