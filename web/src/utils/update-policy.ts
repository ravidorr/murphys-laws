/**
 * When the "Update Available" toast may show.
 *
 * Most visitors never need it: a new version is picked up on their next visit. The toast is for the visitor who
 * stays on an old version for a long time, so it shows only when the tab has been open for a week, or when the
 * new version has been waiting for a week. The build does not publish its date, so "waiting" is counted from the
 * first time this browser noticed the new version (kept in localStorage until the update is applied).
 *
 * The date and the toast belong to one version: the build this page runs (the waiting service worker does not say
 * which version it is). The toast shows once for that build, whatever the visitor answers, so a newer release found by
 * the hourly update check, or another visit on the same build, does not show it again. A page on another build starts over.
 */
export const UPDATE_TOAST_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
export const UPDATE_FIRST_SEEN_KEY = 'pwa_update_first_seen';

/** Milliseconds until the toast may show: 0 means now. `firstSeen` is a timestamp in ms, or null when not seen before. */
export function updateToastDelay({ now, pageAgeMs, firstSeen }: { now: number; pageAgeMs: number; firstSeen: number | null }): number {
  const byTab = UPDATE_TOAST_AFTER_MS - pageAgeMs;
  const byVersion = firstSeen === null ? UPDATE_TOAST_AFTER_MS : UPDATE_TOAST_AFTER_MS - (now - firstSeen);
  return Math.max(0, Math.min(byTab, byVersion));
}

/** What this browser keeps for the build it runs: when it first noticed a new version, and whether the toast showed. */
interface UpdateNoticeRecord {
  version: string;
  firstSeen: number;
  asked: boolean;
}

function readRecord(storage: Pick<Storage, 'getItem'> | null, version: string, now: number): UpdateNoticeRecord | null {
  try {
    const raw = storage?.getItem(UPDATE_FIRST_SEEN_KEY);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (typeof value !== 'object' || value === null) return null;
    const record = value as Partial<UpdateNoticeRecord>;
    // A record kept for another build does not apply, and a time in the future (clock change) is not a usable start
    if (record.version !== version || typeof record.firstSeen !== 'number' || !Number.isFinite(record.firstSeen) || record.firstSeen > now) {
      return null;
    }
    return { version, firstSeen: record.firstSeen, asked: record.asked === true };
  } catch {
    return null;
  }
}

function writeRecord(storage: Pick<Storage, 'setItem'> | null, record: UpdateNoticeRecord): void {
  try {
    storage?.setItem(UPDATE_FIRST_SEEN_KEY, JSON.stringify(record));
  } catch {
    // Not remembered: the week then counts from this page view only, and the toast may show again on the next one
  }
}

export interface UpdatePolicyEnvironment {
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** The build this page runs: the first-seen date and the toast belong to it. */
  version: string;
  now: () => number;
  /** How long this page has been open, in ms. */
  pageAgeMs: () => number;
  setTimeout: (callback: () => void, ms: number) => unknown;
}

/**
 * Called when the service worker reports a new version. Shows the toast now or later, per the rule above, and only once
 * for the build this page runs.
 * @returns the delay chosen, in ms (0 when `show` was called at once), or null when the toast already showed for this build
 */
export function scheduleUpdateToast(show: () => void, env: UpdatePolicyEnvironment): number | null {
  const now = env.now();
  let record = readRecord(env.storage, env.version, now);
  if (record?.asked) return null;
  if (record === null) {
    record = { version: env.version, firstSeen: now, asked: false };
    writeRecord(env.storage, record);
  }
  const { firstSeen } = record;
  const ask = () => {
    // Another tab, or an earlier report in this one, may have shown the toast for this build while this one waited
    const current = readRecord(env.storage, env.version, env.now());
    if (current?.asked) return;
    writeRecord(env.storage, { version: env.version, firstSeen: current?.firstSeen ?? firstSeen, asked: true });
    show();
  };
  const delay = updateToastDelay({ now, pageAgeMs: env.pageAgeMs(), firstSeen });
  if (delay === 0) ask();
  else env.setTimeout(ask, delay);
  return delay;
}

/** Forget the first-seen record: the update was applied, or there is no new version waiting. */
export function clearUpdateFirstSeen(storage: Pick<Storage, 'removeItem'> | null): void {
  try {
    storage?.removeItem(UPDATE_FIRST_SEEN_KEY);
  } catch {
    // Nothing to forget
  }
}

/**
 * The service worker reported a new version: the toast shows per the rule above. Its Refresh button asks the service
 * worker to switch over and keeps the record, so a switch that does not happen does not bring the toast back for this
 * build. The page that loads after a switch runs another build, and handleRegistered forgets the record once no new
 * version is waiting.
 */
export function handleNeedRefresh(
  env: UpdatePolicyEnvironment,
  showToast: (updateSW: (reloadPage?: boolean) => unknown) => void,
  updateSW: (reloadPage?: boolean) => unknown,
): void {
  scheduleUpdateToast(() => {
    showToast(updateSW);
  }, env);
}

/** The service worker is registered: with no new version waiting, a first-seen date left from an earlier one no longer applies. */
export function handleRegistered(registration: Pick<ServiceWorkerRegistration, 'waiting'>, storage: Pick<Storage, 'removeItem'> | null): void {
  if (!registration.waiting) clearUpdateFirstSeen(storage);
}
