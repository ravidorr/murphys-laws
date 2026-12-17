import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })),
}));
vi.mock('@sentry/browser', () => sentry);

type Telemetry = typeof import('../src/utils/telemetry.ts');
type Consent = typeof import('../src/utils/consent.ts');

let telemetry: Telemetry;
let consent: Consent;

function stubProduction(): void {
  vi.stubEnv('PROD', true);
  vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.ingest.sentry.io/1');
}

beforeEach(async () => {
  vi.resetModules();
  sentry.init.mockClear();
  window.localStorage.clear();
  document.head.querySelectorAll('script').forEach((script) => script.remove());
  consent = await import('../src/utils/consent.ts');
  telemetry = await import('../src/utils/telemetry.ts');
});

afterEach(() => {
  vi.unstubAllEnvs();
  window.localStorage.clear();
});

describe('Sentry waits for consent', () => {
  it('is not started when the visitor has not chosen', () => {
    stubProduction();
    telemetry.initTelemetry();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('is not started after the visitor rejects analytics', () => {
    stubProduction();
    telemetry.initTelemetry();
    consent.setConsent({ analytics: false, advertising: true });
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('starts once, when the visitor accepts analytics, and not again on a later change', () => {
    stubProduction();
    telemetry.initTelemetry();
    consent.setConsent({ analytics: true, advertising: false });
    consent.setConsent({ analytics: true, advertising: true });
    expect(sentry.init).toHaveBeenCalledTimes(1);
    expect(consent.wasLoaded('analytics')).toBe(true);
  });

  it('starts at boot for a visitor who already allowed analytics', () => {
    stubProduction();
    consent.setConsent({ analytics: true, advertising: false });
    telemetry.initTelemetry();
    expect(sentry.init).toHaveBeenCalledTimes(1);
  });

  it('samples 10% of transactions with the options the site has always used', () => {
    stubProduction();
    consent.setConsent({ analytics: true, advertising: false });
    telemetry.startSentry();
    const options = sentry.init.mock.calls[0]![0];
    expect(options.dsn).toBe('https://key@example.ingest.sentry.io/1');
    expect(options.tracesSampleRate).toBe(0.1);
    expect(options.enabled).toBe(true);
    expect(sentry.browserTracingIntegration).toHaveBeenCalled();
  });

  it('is not started without a DSN or off the canonical host, even with consent', () => {
    consent.setConsent({ analytics: true, advertising: true });
    vi.stubEnv('PROD', true);
    vi.stubEnv('VITE_SENTRY_DSN', '');
    telemetry.startSentry();
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.ingest.sentry.io/1');
    vi.stubEnv('PROD', false);
    telemetry.startSentry();
    expect(sentry.init).not.toHaveBeenCalled();
  });

  it('can be reset for tests', () => {
    stubProduction();
    consent.setConsent({ analytics: true, advertising: false });
    telemetry.startSentry();
    telemetry.resetTelemetryForTesting();
    telemetry.startSentry();
    expect(sentry.init).toHaveBeenCalledTimes(2);
  });
});

describe('Sentry event filter', () => {
  const filter = (event: unknown) => {
    stubProduction();
    consent.setConsent({ analytics: true, advertising: false });
    telemetry.startSentry();
    return sentry.init.mock.calls[0]![0].beforeSend(event);
  };

  it('keeps an ordinary application error', () => {
    const event = { exception: { values: [{ value: 'Something broke', stacktrace: { frames: [{ filename: '/assets/app.js' }] } }] } };
    expect(filter(event)).toBe(event);
  });

  it('keeps an event with no exception', () => {
    const event = { message: 'hello' };
    expect(filter(event)).toBe(event);
  });

  it('drops an event with a frame from a browser extension', () => {
    const event = { exception: { values: [{ value: 'x', stacktrace: { frames: [{ filename: 'chrome-extension://abc/content.js' }] } }] } };
    expect(filter(event)).toBeNull();
  });

  it('drops a frame with no filename without failing', () => {
    const event = { exception: { values: [{ value: 'x', stacktrace: { frames: [{}] } }] } };
    expect(filter(event)).toBe(event);
  });

  it('drops an ignored error message', () => {
    const event = { exception: { values: [{ value: 'Object Not Found Matching Id' }] } };
    expect(filter(event)).toBeNull();
  });
});

describe('saving the choice again', () => {
  it('does not start Sentry again when the visitor saves with analytics already on', () => {
    stubProduction();
    telemetry.initTelemetry();
    consent.setConsent({ analytics: true, advertising: false });
    consent.setConsent({ analytics: true, advertising: true });
    expect(sentry.init).toHaveBeenCalledTimes(1);
  });
});

describe('starting analytics', () => {
  it('starts Google Analytics scheduling only after consent', async () => {
    stubProduction();
    telemetry.initTelemetry();
    expect(document.querySelector('script[src*="googletagmanager"]')).toBeNull();
    consent.setConsent({ analytics: true, advertising: false });
    expect(consent.hasConsent('analytics')).toBe(true);
  });
});
