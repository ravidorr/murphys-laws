import { Readable } from 'node:stream';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import * as httpHelpers from '../../src/utils/http-helpers.ts';

interface MockReq {
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string };
  on: ReturnType<typeof vi.fn>;
}

interface MockRes {
  writeHead: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
}

const asReq = (r: MockReq): IncomingMessage => r as unknown as IncomingMessage;
const asRes = (r: MockRes): ServerResponse => r as unknown as ServerResponse;

describe('HTTP Helpers', () => {
  let req: MockReq;
  let res: MockRes;

  beforeEach(() => {
    req = {
      headers: {},
      socket: { remoteAddress: '127.0.0.1' },
      on: vi.fn(),
    };
    res = {
      writeHead: vi.fn(),
      end: vi.fn(),
    };
    delete process.env.ALLOWED_ORIGINS;
  });

  afterEach(() => {
    delete process.env.ALLOWED_ORIGINS;
  });

  describe('readBody', () => {
    it('should read valid JSON body', async () => {
      req.on.mockImplementation((event, cb) => {
        if (event === 'data') cb(Buffer.from(JSON.stringify({ foo: 'bar' })));
        if (event === 'end') cb();
      });

      const body = await httpHelpers.readBody(asReq(req));
      expect(body).toEqual({ foo: 'bar' });
    });

    it('should return empty object for empty body', async () => {
      req.on.mockImplementation((event, cb) => {
        if (event === 'end') cb();
      });

      const body = await httpHelpers.readBody(asReq(req));
      expect(body).toEqual({});
    });

    it('should reject on invalid JSON', async () => {
      req.on.mockImplementation((event, cb) => {
        if (event === 'data') cb(Buffer.from('invalid json'));
        if (event === 'end') cb();
      });

      await expect(httpHelpers.readBody(asReq(req))).rejects.toThrow();
    });

    it('should reject on stream error', async () => {
      req.on.mockImplementation((event, cb) => {
        if (event === 'error') cb(new Error('Stream error'));
      });

      await expect(httpHelpers.readBody(asReq(req))).rejects.toThrow('Stream error');
    });

    it('should handle chunk as string by converting to Buffer', async () => {
      req.on.mockImplementation((event, cb) => {
        if (event === 'data') cb(JSON.stringify({ a: 1 }));
        if (event === 'end') cb();
      });

      const body = await httpHelpers.readBody(asReq(req));
      expect(body).toEqual({ a: 1 });
    });
  });

  describe('getVoterIdentifier', () => {
    it('ignores a caller-controlled x-forwarded-for header', () => {
      req.headers['x-forwarded-for'] = '10.0.0.1, 10.0.0.2';
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('127.0.0.1');
    });

    it('prefers the proxy-overwritten x-real-ip header', () => {
      req.headers['x-forwarded-for'] = '10.0.0.1, 10.0.0.2';
      req.headers['x-real-ip'] = '10.0.0.2';
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('10.0.0.2');
    });

    it('should fallback to socket remoteAddress', () => {
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('127.0.0.1');
    });
    
    it('should return unknown if no IP found', () => {
      req.socket.remoteAddress = undefined;
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('unknown');
    });

    it('ignores x-forwarded-for arrays', () => {
      req.headers['x-forwarded-for'] = ['10.0.0.1, 10.0.0.2'];
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('127.0.0.1');
    });

    it('should use first element when x-real-ip is array', () => {
      req.headers['x-real-ip'] = ['10.0.0.3'];
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('10.0.0.3');
    });

    it('falls back to socket when only x-forwarded-for is present', () => {
      req.headers['x-forwarded-for'] = '  ,  ';
      expect(httpHelpers.getVoterIdentifier(asReq(req))).toBe('127.0.0.1');
    });
  });

  describe('sendJson', () => {
    it('should send JSON response with default CORS', () => {
      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' });
      
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*'
      }));
      expect(res.end).toHaveBeenCalledWith('{"data":"ok"}');
    });

    it('should merge extra headers into the response', () => {
      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' }, null, null, { 'Cache-Control': 'no-store' });

      expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({ 'Cache-Control': 'no-store' }));
    });

    it('should send JSON response with specific CORS and Credentials', () => {
      process.env.ALLOWED_ORIGINS = 'http://example.com';
      req.headers.origin = 'http://example.com';

      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' }, asReq(req));

      expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
        'Access-Control-Allow-Origin': 'http://example.com',
        'Access-Control-Allow-Credentials': 'true'
      }));
    });

    it('should include Link rel=describedby header pointing to openapi.json', () => {
      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' });

      expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
        'Link': '<https://murphys-laws.com/openapi.json>; rel="describedby"',
      }));
    });

    it('emits X-RateLimit headers when rate limit info provided', () => {
      const resetTime = Date.now() + 60000;
      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' }, null, {
        allowed: true,
        limit: 30,
        remaining: 27,
        resetTime,
      });

      expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
        'X-RateLimit-Limit': '30',
        'X-RateLimit-Remaining': '27',
        'X-RateLimit-Reset': new Date(resetTime).toISOString(),
      }));
    });

    it('omits X-RateLimit headers when limit is Infinity', () => {
      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' }, null, {
        allowed: true,
        limit: Infinity,
        remaining: Infinity,
        resetTime: 0,
      });
      const headers = res.writeHead.mock.calls[0][1];
      expect(headers['X-RateLimit-Limit']).toBeUndefined();
      expect(headers['X-RateLimit-Remaining']).toBeUndefined();
    });

    it('clamps negative remaining to 0', () => {
      httpHelpers.sendJson(asRes(res), 200, { data: 'ok' }, null, {
        allowed: true,
        limit: 10,
        remaining: -5,
        resetTime: Date.now() + 1000,
      });
      expect(res.writeHead).toHaveBeenCalledWith(200, expect.objectContaining({
        'X-RateLimit-Remaining': '0',
      }));
    });
  });

  describe('rateLimitExceeded', () => {
    it('should send 429 response with legacy resetTime number', () => {
      const resetTime = Date.now() + 60000;
      httpHelpers.rateLimitExceeded(asRes(res), resetTime);

      expect(res.writeHead).toHaveBeenCalledWith(429, expect.objectContaining({
        'Retry-After': expect.any(Number),
        'X-RateLimit-Reset': new Date(resetTime).toISOString(),
        'X-RateLimit-Remaining': '0',
      }));
    });

    it('uses the message it is given in the body, and a generic one otherwise', () => {
      httpHelpers.rateLimitExceeded(asRes(res), Date.now() + 60000, null, 'Busy.');
      expect(JSON.parse(vi.mocked(res.end).mock.calls[0][0] as string).error).toBe('Busy.');
      vi.mocked(res.end).mockClear();
      httpHelpers.rateLimitExceeded(asRes(res), Date.now() + 60000);
      expect(JSON.parse(vi.mocked(res.end).mock.calls[0][0] as string).error).toBe('Rate limit exceeded. Please try again later.');
    });

    it('includes X-RateLimit-Limit when full rate limit result provided', () => {
      const resetTime = Date.now() + 60000;
      httpHelpers.rateLimitExceeded(asRes(res), {
        allowed: false,
        limit: 3,
        remaining: 0,
        resetTime,
      });

      expect(res.writeHead).toHaveBeenCalledWith(429, expect.objectContaining({
        'X-RateLimit-Limit': '3',
        'X-RateLimit-Remaining': '0',
      }));
    });

    it('should send 429 with Credentials if specific origin', () => {
      process.env.ALLOWED_ORIGINS = 'http://example.com';
      req.headers.origin = 'http://example.com';
      const resetTime = Date.now() + 60000;
      
      httpHelpers.rateLimitExceeded(asRes(res), resetTime, asReq(req));
      
      expect(res.writeHead).toHaveBeenCalledWith(429, expect.objectContaining({
        'Access-Control-Allow-Origin': 'http://example.com',
        'Access-Control-Allow-Credentials': 'true'
      }));
    });
  });

  describe('notFound', () => {
    it('should send 404 with error Not Found without req', () => {
      httpHelpers.notFound(asRes(res));
      expect(res.writeHead).toHaveBeenCalledWith(404, expect.objectContaining({
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': '*',
      }));
      expect(res.end).toHaveBeenCalledWith(JSON.stringify({ error: 'Not Found' }));
    });

    it('should send 404 with CORS when req provided and origin matches', () => {
      process.env.ALLOWED_ORIGINS = 'http://example.com';
      req.headers.origin = 'http://example.com';
      httpHelpers.notFound(asRes(res), asReq(req));
      expect(res.writeHead).toHaveBeenCalledWith(404, expect.objectContaining({
        'Access-Control-Allow-Origin': 'http://example.com',
        'Access-Control-Allow-Credentials': 'true',
      }));
    });
  });

  describe('badRequest', () => {
    it('should send 400 with error Bad Request when msg omitted', () => {
      httpHelpers.badRequest(asRes(res));
      expect(res.writeHead).toHaveBeenCalledWith(400, expect.any(Object));
      expect(res.end).toHaveBeenCalledWith(JSON.stringify({ error: 'Bad Request' }));
    });

    it('should send 400 with custom message', () => {
      httpHelpers.badRequest(asRes(res), 'Custom message');
      expect(res.end).toHaveBeenCalledWith(JSON.stringify({ error: 'Custom message' }));
    });

    it('should send 400 with CORS credentials when req and origin set', () => {
      process.env.ALLOWED_ORIGINS = 'http://example.com';
      req.headers.origin = 'http://example.com';
      httpHelpers.badRequest(asRes(res), 'Invalid input', asReq(req));
      expect(res.writeHead).toHaveBeenCalledWith(400, expect.objectContaining({
        'Access-Control-Allow-Origin': 'http://example.com',
        'Access-Control-Allow-Credentials': 'true',
      }));
    });
  });

  describe('readBody size cap', () => {
    const streamOf = (...chunks: (string | Buffer)[]) => {
      const stream = new Readable({ read() {} });
      chunks.forEach((chunk) => stream.push(chunk));
      stream.push(null);
      return stream as unknown as IncomingMessage;
    };

    it('parses bodies within the cap, including string chunks', async () => {
      await expect(httpHelpers.readBody(streamOf('{"a":', Buffer.from('1}')), 100)).resolves.toEqual({ a: 1 });
    });

    it('rejects bodies over the cap with PayloadTooLargeError, even across chunks', async () => {
      await expect(httpHelpers.readBody(streamOf('{"a":"', 'x'.repeat(30), '"}'), 20)).rejects.toBeInstanceOf(httpHelpers.PayloadTooLargeError);
      await expect(httpHelpers.readBody(streamOf('x'.repeat(50)), 20)).rejects.toThrow('Request body too large');
    });

    it('accepts any size when no cap is given', async () => {
      await expect(httpHelpers.readBody(streamOf(JSON.stringify({ a: 'x'.repeat(5000) })))).resolves.toHaveProperty('a');
    });
  });
});
