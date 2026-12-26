import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { ConsentCountController } from '../../src/controllers/consent-counts.controller.ts';

let ipCounter = 100;
function request(body: string, ip = `198.51.100.${++ipCounter}`): IncomingMessage {
  const req = Readable.from([Buffer.from(body)]) as unknown as IncomingMessage;
  req.headers = { 'x-real-ip': ip };
  return req;
}

describe('ConsentCountController', () => {
  const counts = { record: vi.fn() };
  let controller: ConsentCountController;
  let res: ServerResponse;
  const status = () => (res.writeHead as ReturnType<typeof vi.fn>).mock.calls[0][0] as number;
  const json = () => JSON.parse((res.end as ReturnType<typeof vi.fn>).mock.calls[0][0] as string) as Record<string, unknown>;
  const fresh = () => { res = { writeHead: vi.fn(), end: vi.fn() } as unknown as ServerResponse; };

  beforeEach(() => {
    vi.clearAllMocks();
    controller = new ConsentCountController(counts as never);
    fresh();
  });

  it('counts an accepted or rejected choice', async () => {
    await controller.record(request(JSON.stringify({ choice: 'accepted' })), res);
    expect(status()).toBe(200);
    expect(json()).toEqual({ status: 'counted' });
    fresh();
    await controller.record(request(JSON.stringify({ choice: 'rejected' })), res);
    expect(status()).toBe(200);
    expect(counts.record.mock.calls).toEqual([['accepted'], ['rejected']]);
  });

  it('answers 400 for an unknown choice, a missing body, bad JSON and an oversized body', async () => {
    await controller.record(request(JSON.stringify({ choice: 'maybe' })), res);
    expect(status()).toBe(400);
    expect(json().error).toBe('choice must be one of: shown, both, analytics, advertising, none, accepted, rejected');
    fresh();
    await controller.record(request('null'), res);
    expect(status()).toBe(400);
    fresh();
    await controller.record(request('{nope'), res);
    expect(json().error).toBe('Invalid JSON body');
    fresh();
    await controller.record(request(JSON.stringify({ choice: 'accepted', pad: 'a'.repeat(500) })), res);
    expect(status()).toBe(400);
    expect(counts.record).not.toHaveBeenCalled();
  });

  it('counts a showing of the bar, except for a crawler', async () => {
    await controller.record(request(JSON.stringify({ choice: 'shown' })), res);
    expect(json()).toEqual({ status: 'counted' });
    fresh();
    const crawler = request(JSON.stringify({ choice: 'shown' }));
    crawler.headers['user-agent'] = 'Mozilla/5.0 (compatible; Googlebot/2.1)';
    await controller.record(crawler, res);
    expect(json()).toEqual({ status: 'ignored' });
    expect(counts.record.mock.calls).toEqual([['shown']]);
  });

  it('limits showings apart from answers', async () => {
    const ip = '198.51.100.251';
    for (let i = 0; i < 30; i += 1) {
      fresh();
      await controller.record(request(JSON.stringify({ choice: 'shown' }), ip), res);
    }
    fresh();
    await controller.record(request(JSON.stringify({ choice: 'shown' }), ip), res);
    expect(status()).toBe(429);
    fresh();
    await controller.record(request(JSON.stringify({ choice: 'both' }), ip), res);
    expect(status()).toBe(200);
  });

  it('rate limits one client', async () => {
    const ip = '198.51.100.250';
    for (let i = 0; i < 10; i += 1) {
      fresh();
      await controller.record(request(JSON.stringify({ choice: 'accepted' }), ip), res);
      expect(status()).toBe(200);
    }
    fresh();
    await controller.record(request(JSON.stringify({ choice: 'accepted' }), ip), res);
    expect(status()).toBe(429);
    expect(counts.record).toHaveBeenCalledTimes(10);
  });
});
