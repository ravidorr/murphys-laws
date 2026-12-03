/**
 * One notice on screen at a time.
 *
 * The consent bar, the install prompt, the "Update Available" toast and the language suggestion card ask here before they show. Order of priority: consent, install, update, language.
 *
 * - A notice asks with `requestNotice`. It is granted at once when nothing is showing and (except for consent and
 *   install) the previous notice closed at least QUIET_GAP_MS ago, so one never follows another straight away.
 * - A higher priority takes the screen from a lower one at once (the lower one is told to leave through `preempt`).
 * - When busy, the update toast waits in line and is granted after the notice in front of it closes and the gap has
 *   passed; the language card is dropped, and so is the install prompt when a notice of equal or higher priority or a modal is showing (the caller decides whether that
 *   uses up its one chance).
 * - The language card also needs a page view that has not shown any notice yet, so it never follows another one.
 * - `claimModal` is for the privacy choices dialog, which a footer link can open at any time: it takes the screen
 *   from every notice but the consent bar, and holds the others back until it closes.
 */
export type NoticeKind = 'consent' | 'install' | 'update' | 'language';

export const QUIET_GAP_MS = 5000;

const PRIORITY: Record<NoticeKind, number> = { consent: 4, install: 3, update: 2, language: 1 };
/** Kinds that show without waiting for the quiet gap. */
const IMMEDIATE: ReadonlySet<NoticeKind> = new Set(['consent', 'install']);

export interface NoticeHandlers {
  /** Show the notice. Called when it is granted, at once or later (queued kinds). */
  grant: () => void;
  /** Remove the notice from the screen because a higher priority one needs it. Do not call `releaseNotice` from here. */
  preempt?: () => void;
}

export type NoticeResult = 'granted' | 'queued' | 'dropped';

interface Showing {
  kind: NoticeKind;
  handlers: NoticeHandlers;
}

let showing: Showing | null = null;
let queued: { kind: NoticeKind; handlers: NoticeHandlers } | null = null;
let queueTimer: ReturnType<typeof setTimeout> | null = null;
let modals = 0;
let anyShown = false;
let lastClosedAt = Number.NEGATIVE_INFINITY;

function gapLeft(): number {
  return Math.max(0, lastClosedAt + QUIET_GAP_MS - Date.now());
}

function clearQueueTimer(): void {
  if (queueTimer !== null) {
    clearTimeout(queueTimer);
    queueTimer = null;
  }
}

/** A handler that throws must not leave the coordinator stuck: report it and carry on. */
function report(error: unknown): void {
  console.error('A notice handler failed', error);
}

/** Calls the handler that shows a notice. When it throws, the screen is free again for the next one. */
function grant(kind: NoticeKind, handlers: NoticeHandlers): boolean {
  showing = { kind, handlers };
  anyShown = true;
  try {
    handlers.grant();
    return true;
  } catch (error) {
    report(error);
    // Nothing was shown, so no quiet gap is owed
    showing = null;
    return false;
  }
}

function preemptShowing(current: Showing): void {
  try {
    current.handlers.preempt?.();
  } catch (error) {
    report(error);
  }
}

function pump(): void {
  clearQueueTimer();
  if (!queued || showing || modals > 0) return;
  const wait = gapLeft();
  if (wait > 0) {
    queueTimer = setTimeout(pump, wait);
    return;
  }
  const next = queued;
  queued = null;
  if (!grant(next.kind, next.handlers)) pump();
}

/** Asks to show a notice. See the module comment for the rules. */
export function requestNotice(kind: NoticeKind, handlers: NoticeHandlers): NoticeResult {
  if (showing?.kind === kind) return 'dropped';

  if (kind === 'language') {
    if (!noticeIsQuiet()) return 'dropped';
    return grant(kind, handlers) ? 'granted' : 'dropped';
  }

  if (showing && PRIORITY[kind] > PRIORITY[showing.kind] && modals === 0) {
    const lower = showing;
    showing = null;
    preemptShowing(lower);
    // The update toast keeps its place in line; the language card does not come back
    if (lower.kind === 'update') queued = lower;
    return grant(kind, handlers) ? 'granted' : 'dropped';
  }

  const free = !showing && modals === 0;
  if (free && (IMMEDIATE.has(kind) || gapLeft() === 0)) {
    return grant(kind, handlers) ? 'granted' : 'dropped';
  }

  if (kind === 'update') {
    queued = { kind, handlers };
    pump();
    return 'queued';
  }
  return 'dropped';
}

/** Tells the coordinator a notice it granted is gone. Safe to call twice or for a notice that is not showing. */
export function releaseNotice(kind: NoticeKind): void {
  if (showing?.kind === kind) {
    showing = null;
    lastClosedAt = Date.now();
    pump();
    return;
  }
  if (queued?.kind === kind) {
    queued = null;
    clearQueueTimer();
  }
}

/** True when nothing is showing, waiting or open, and no notice has been shown in this page view. */
export function noticeIsQuiet(): boolean {
  return !showing && !queued && modals === 0 && !anyShown;
}

/** The privacy choices dialog opened: any notice on screen except the consent bar leaves, others wait. */
export function claimModal(): void {
  modals += 1;
  anyShown = true;
  if (showing && showing.kind !== 'consent') {
    const current = showing;
    showing = null;
    preemptShowing(current);
    if (current.kind === 'update') queued = current;
  }
}

/** The privacy choices dialog closed. */
export function releaseModal(): void {
  modals = Math.max(0, modals - 1);
  if (modals === 0) {
    lastClosedAt = Date.now();
    pump();
  }
}

/** For tests. */
export function resetNotices(): void {
  clearQueueTimer();
  showing = null;
  queued = null;
  modals = 0;
  anyShown = false;
  lastClosedAt = Number.NEGATIVE_INFINITY;
}
