import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NOVUS_TRACK_URL, NovusTrackService } from '../../src/services/novus-track.service.ts';

const VISITOR = 'murphy-12345678-1234-4123-8123-123456789abc';
const NOW = Date.parse('2026-11-25T10:00:00Z');

describe('NovusTrackService', () => {
  const fetchImpl = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchImpl.mockResolvedValue({ ok: true, status: 200 });
  });

  it('is off without a secret and sends nothing', async () => {
    for (const secret of [undefined, '', '   ']) {
      const service = new NovusTrackService(secret, fetchImpl);
      expect(service.isConfigured()).toBe(false);
      expect(await service.track('email_subscription_confirmed', VISITOR, NOW)).toBe(false);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('posts a Track Event for the visitor with the shared secret in its header', async () => {
    const service = new NovusTrackService(' track-secret ', fetchImpl);
    expect(service.isConfigured()).toBe(true);
    expect(await service.track('email_subscription_confirmed', VISITOR, NOW)).toBe(true);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(NOVUS_TRACK_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'x-pendo-integration-key': 'track-secret' });
    expect(JSON.parse(init.body as string)).toEqual({ type: 'track', event: 'email_subscription_confirmed', visitorId: VISITOR, timestamp: NOW });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('defaults the timestamp to the current time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    try {
      await new NovusTrackService('track-secret', fetchImpl).track('email_subscription_confirmed', VISITOR);
    } finally {
      vi.useRealTimers();
    }
    expect(JSON.parse((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body as string).timestamp).toBe(NOW);
  });

  it('reports a refused event without the secret or the visitor id', async () => {
    fetchImpl.mockResolvedValue({ ok: false, status: 401 });
    expect(await new NovusTrackService('track-secret', fetchImpl).track('email_subscription_confirmed', VISITOR, NOW)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[novus] email_subscription_confirmed not recorded: HTTP 401');
  });

  it('never throws when the request fails', async () => {
    const service = new NovusTrackService('track-secret', fetchImpl);
    fetchImpl.mockRejectedValueOnce(new Error('network down'));
    expect(await service.track('email_subscription_confirmed', VISITOR, NOW)).toBe(false);
    fetchImpl.mockRejectedValueOnce('timeout');
    expect(await service.track('email_subscription_confirmed', VISITOR, NOW)).toBe(false);
    expect(console.warn).toHaveBeenCalledWith('[novus] email_subscription_confirmed not recorded: network down');
    expect(console.warn).toHaveBeenCalledWith('[novus] email_subscription_confirmed not recorded: timeout');
    const logged = vi.mocked(console.warn).mock.calls.flat().join(' ');
    expect(logged).not.toContain('track-secret');
    expect(logged).not.toContain(VISITOR);
  });

  it('uses the global fetch when none is given', () => {
    expect(new NovusTrackService(undefined).isConfigured()).toBe(false);
  });
});
