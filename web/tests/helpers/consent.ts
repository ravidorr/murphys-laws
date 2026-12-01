import { CONSENT_STORAGE_KEY, CONSENT_VERSION, resetConsentForTesting, type ConsentChoice } from '../../src/utils/consent.ts';

/** Stores a visitor choice the way the site does, so code that loads services only after consent can run. */
export function grantConsent(choice: ConsentChoice = { analytics: true, advertising: true }): void {
  window.localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify({ v: CONSENT_VERSION, ...choice, ts: Date.now() }));
}

export function forgetConsent(): void {
  window.localStorage.removeItem(CONSENT_STORAGE_KEY);
  resetConsentForTesting();
}
