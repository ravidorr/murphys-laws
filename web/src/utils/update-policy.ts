/**
 * When the "Update Available" toast may show.
 *
 * Most visitors never need it: a new version is picked up on their next visit. The toast is for the visitor who
 * stays on an old version for a long time, so it shows only when the tab has been open for a week, or when the
 * new version has been waiting for a week. The build does not publish its date, so "waiting" is counted from the
 * first time this browser noticed the new version (kept in localStorage until the update is applied).
 */
export const UPDATE_TOAST_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
export const UPDATE_FIRST_SEEN_KEY = 'pwa_update_first_seen';

/** Milliseconds until the toast may show: 0 means now. `firstSeen` is a timestamp in ms, or null when not seen before. */
export function updateToastDelay({ now, pageAgeMs, firstSeen }: { now: number; pageAgeMs: number; firstSeen: number | null }): number {
  const byTab = UPDATE_TOAST_AFTER_MS - pageAgeMs;
  const byVersion = firstSeen === null ? UPDATE_TOAST_AFTER_MS : UPDATE_TOAST_AFTER_MS - (now - firstSeen);
  return Math.max(0, Math.min(byTab, byVersion));
}

function readFirstSeen(storage: Pick<Storage, 'getItem'> | null, now: number): number | null {
  try {
    const raw = storage?.getItem(UPDATE_FIRST_SEEN_KEY);
    const value = raw ? Number(raw) : NaN;
    // A time in the future (clock change) is not a usable start
    return Number.isFinite(value) && value <= now ? value : null;
  } catch {
    return null;
  }
}

export interface UpdatePolicyEnvironment {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  now: () => number;
  /** How long this page has been open, in ms. */
  pageAgeMs: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
}

/**
 * Called when the service worker reports a new version. Shows the toast now or later, per the rule above.
 * @returns the delay chosen, in ms (0 when `show` was called at once)
 */
export function scheduleUpdateToast(show: () => void, env: UpdatePolicyEnvironment): number {
  const now = env.now();
  let firstSeen = readFirstSeen(env.storage, now);
  if (firstSeen === null) {
    firstSeen = now;
    try {
      env.storage?.setItem(UPDATE_FIRST_SEEN_KEY, String(now));
    } catch {
      // Not remembered: the week then counts from this page view only
    }
  }
  const delay = updateToastDelay({ now, pageAgeMs: env.pageAgeMs(), firstSeen });
  if (delay === 0) show();
  else env.setTimeout(show, delay);
  return delay;
}

/** Forget when the new version was first seen: it was applied, or there is no new version waiting. */
export function clearUpdateFirstSeen(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(UPDATE_FIRST_SEEN_KEY);
  } catch {
    // Nothing to forget
  }
}

/**
 * The service worker reported a new version: the toast shows per the rule above, and its Refresh button forgets the
 * first-seen date before it asks the service worker to switch over.
 */
export function handleNeedRefresh(
  env: UpdatePolicyEnvironment,
  showToast: (updateSW: (reloadPage?: boolean) => unknown) => void,
  updateSW: (reloadPage?: boolean) => unknown,
): void {
  scheduleUpdateToast(() => {
    showToast((reloadPage) => {
      clearUpdateFirstSeen(env.storage);
      return updateSW(reloadPage);
    });
  }, env);
}

/** The service worker is registered: with no new version waiting, a first-seen date left from an earlier one no longer applies. */
export function handleRegistered(registration: Pick<ServiceWorkerRegistration, 'waiting'>, storage: Pick<Storage, 'removeItem'> | null): void {
  if (!registration.waiting) clearUpdateFirstSeen(storage);
}
