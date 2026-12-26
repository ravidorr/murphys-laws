import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockCount = vi.fn();
const mockGauge = vi.fn();
const mockDistribution = vi.fn();

vi.mock('@sentry/browser', () => ({
  metrics: {
    count: (...args: unknown[]) => mockCount(...args),
    gauge: (...args: unknown[]) => mockGauge(...args),
    distribution: (...args: unknown[]) => mockDistribution(...args)
  }
}));

describe('metrics', () => {
  const localThis: {
    originalDsn: string | undefined;
    originalProd: boolean;
  } = {
    originalDsn: undefined,
    originalProd: false
  };

  beforeEach(() => {
    localThis.originalDsn = import.meta.env.VITE_SENTRY_DSN;
    localThis.originalProd = import.meta.env.PROD;
    vi.clearAllMocks();
  });

  afterEach(() => {
    import.meta.env.VITE_SENTRY_DSN = localThis.originalDsn;
    import.meta.env.PROD = localThis.originalProd;
    vi.resetModules();
  });

  it('count does not throw when metrics are disabled', async () => {
    const { count } = await import('../src/utils/metrics.ts');
    expect(() => count('test_event', 1)).not.toThrow();
    expect(mockCount).not.toHaveBeenCalled();
  });

  it('gauge does not throw when metrics are disabled', async () => {
    const { gauge } = await import('../src/utils/metrics.ts');
    expect(() => gauge('test_gauge', 42)).not.toThrow();
    expect(mockGauge).not.toHaveBeenCalled();
  });

  it('distribution does not throw when metrics are disabled', async () => {
    const { distribution } = await import('../src/utils/metrics.ts');
    expect(() => distribution('test_dist', 100)).not.toThrow();
    expect(mockDistribution).not.toHaveBeenCalled();
  });

  it('calls Sentry.metrics when DSN and PROD are set', async () => {
    import.meta.env.VITE_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
    import.meta.env.PROD = true;
    vi.resetModules();

    const { count, gauge, distribution } = await import('../src/utils/metrics.ts');

    count('button_click', 1);
    expect(mockCount).toHaveBeenCalledWith('button_click', 1);

    gauge('page_load_time', 150);
    expect(mockGauge).toHaveBeenCalledWith('page_load_time', 150, undefined);

    distribution('response_time', 200, { unit: 'millisecond' });
    expect(mockDistribution).toHaveBeenCalledWith('response_time', 200, { unit: 'millisecond' });
  });

  it('count defaults to 1 when value omitted', async () => {
    import.meta.env.VITE_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
    import.meta.env.PROD = true;
    vi.resetModules();

    const { count } = await import('../src/utils/metrics.ts');
    count('event');
    expect(mockCount).toHaveBeenCalledWith('event', 1);
  });

  it('tracks typed product events with privacy-safe tags', async () => {
    import.meta.env.VITE_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
    import.meta.env.PROD = true;
    vi.resetModules();

    const { trackProductEvent } = await import('../src/utils/metrics.ts');
    trackProductEvent('archive.search', { surface: 'home', result: 'submitted' });

    expect(mockCount).toHaveBeenCalledWith('product.archive.search', 1, {
      tags: { surface: 'home', result: 'submitted' }
    });
  });

  it('forwards product events to gtag only on the canonical production host', async () => {
    import.meta.env.VITE_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
    import.meta.env.PROD = true;
    const originalLocation = window.location;
    const gtag = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { hostname: 'murphys-laws.com', pathname: '/browse' },
      writable: true
    });
    window.gtag = gtag;
    vi.resetModules();
    const { grantConsent, forgetConsent } = await import('./helpers/consent.ts');
    grantConsent();

    const entry = await import('../src/utils/entry-context.ts');
    entry.captureEntryContext();
    const { trackProductEvent } = await import('../src/utils/metrics.ts');
    trackProductEvent('archive.result_open', { surface: 'browse' });

    expect(gtag).toHaveBeenCalledWith('event', 'archive_result_open', { surface: 'browse', entry_source: 'direct', landing_path: '/browse' });
    forgetConsent();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'location', { value: originalLocation, writable: true });
    window.gtag = undefined;
  });

  it('enables Sentry metrics for a canonical production runtime', async () => {
    const localThis: { originalLocation: Location } = { originalLocation: window.location };
    import.meta.env.VITE_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
    import.meta.env.PROD = true;
    vi.stubEnv('MODE', 'production');
    Object.defineProperty(window, 'location', {
      value: { hostname: 'murphys-laws.com' },
      writable: true,
    });
    vi.resetModules();

    try {
      const { count } = await import('../src/utils/metrics.ts');
      count('canonical_event');

      expect(mockCount).toHaveBeenCalledWith('canonical_event', 1);
    } finally {
      Object.defineProperty(window, 'location', { value: localThis.originalLocation, writable: true });
      vi.unstubAllEnvs();
    }
  });

  it('does not enable metrics when no browser window exists', async () => {
    const localThis: { originalWindow: Window | undefined } = { originalWindow: globalThis.window };
    import.meta.env.VITE_SENTRY_DSN = 'https://key@o1.ingest.sentry.io/1';
    import.meta.env.PROD = true;
    vi.stubEnv('MODE', 'production');
    vi.stubGlobal('window', undefined);
    vi.resetModules();

    try {
      const { count } = await import('../src/utils/metrics.ts');
      count('server_event');

      expect(mockCount).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      (globalThis as unknown as { window: Window | undefined }).window = localThis.originalWindow;
      vi.unstubAllEnvs();
    }
  });
});
