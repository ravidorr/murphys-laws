import * as Sentry from '@sentry/browser';
import { isSentryErrorIgnored, isInjectedScriptStackOverflow, SENTRY_DENIED_URLS } from './sentry-ignore-patterns.ts';
import { startNovusAgent, isCanonicalRuntime } from './novus-agent.ts';
import { hasConsent, markLoaded, onConsentChange } from './consent.ts';
import { initAnalyticsBootstrap } from './third-party.ts';

// Initialize Sentry for production error tracking. Metrics are automatically
// enabled (SDK 10.25+); use the metrics API for count/gauge/distribution.
let sentryStarted = false;

// Sentry sends the visitor's IP address, page address and error and timing reports, so it starts only once the
// visitor has allowed analytics and diagnostics (see utils/consent.ts). Errors before that are not reported.
export function startSentry(): void {
  if (sentryStarted || !import.meta.env.VITE_SENTRY_DSN || !isCanonicalRuntime() || !hasConsent('analytics')) {
    return;
  }
  sentryStarted = true;
  markLoaded('analytics');
  Sentry.init({
    dsn: import.meta.env.VITE_SENTRY_DSN,
    environment: import.meta.env.MODE,
    release: import.meta.env.VITE_APP_VERSION,
    integrations: [
      Sentry.browserTracingIntegration(),
    ],
    // Performance monitoring - temporarily sample every transaction (normally 10%) so the performance
    // reports of 2026-11-15 and 2026-11-19 have enough real-user data. Lower it again after 2026-11-19;
    // 100% is only acceptable at the current low traffic.
    tracesSampleRate: 1.0,
    // Don't send errors in development
    enabled: import.meta.env.PROD,
    // Drop errors originating entirely in third-party scripts (ads, proxies)
    denyUrls: SENTRY_DENIED_URLS,
    // Filter out errors that aren't application bugs
    beforeSend(event) {
      const errorMessage = event.exception?.values?.[0]?.value || '';
      const stackTrace = event.exception?.values?.[0]?.stacktrace?.frames || [];

      if (
        isSentryErrorIgnored(errorMessage) ||
        isInjectedScriptStackOverflow(errorMessage, stackTrace, [window.location.pathname, window.location.href])
      ) {
        return null;
      }

      // Check if stack trace contains browser extension URLs
      for (const frame of stackTrace) {
        const filename = frame.filename || '';
        if (/^(chrome|moz|safari)-extension:\/\//i.test(filename)) {
          return null; // Drop events from browser extensions
        }
      }
      
      return event;
    },
  });
}

// Novus by Pendo: loaded and initialized only on the canonical production host, after consent (see utils/novus-agent.ts).
export function startAnalytics(): void {
  startSentry();
  startNovusAgent();
  initAnalyticsBootstrap();
}

/** Starts what the visitor has already allowed, and starts the analytics group when they allow it later. */
export function initTelemetry(): void {
  startAnalytics();
  onConsentChange((choice, previous) => {
    // Saving again with analytics already on must not start (or re-initialize) anything a second time.
    if (choice.analytics && previous?.analytics !== true) startAnalytics();
  });
}

/** For tests. */
export function resetTelemetryForTesting(): void {
  sentryStarted = false;
}

