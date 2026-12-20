import { describe, it, expect, vi } from 'vitest';
import { clearUpdateFirstSeen, handleNeedRefresh, handleRegistered, markUpdateAsked, rememberUpdateLater, scheduleUpdateToast, UPDATE_FIRST_SEEN_KEY, UPDATE_LATER_HOLD_MS, UPDATE_LATER_KEY, UPDATE_TOAST_AFTER_MS, updateToastDelay } from '../src/utils/update-policy.ts';

const DAY = 24 * 60 * 60 * 1000;

describe('updateToastDelay', () => {
  it('waits a week for a new tab and a new version', () => {
    expect(updateToastDelay({ now: 100, pageAgeMs: 0, firstSeen: null })).toBe(UPDATE_TOAST_AFTER_MS);
    expect(updateToastDelay({ now: 100, pageAgeMs: 0, firstSeen: 100 })).toBe(UPDATE_TOAST_AFTER_MS);
  });

  it('is due when the tab has been open for a week', () => {
    expect(updateToastDelay({ now: 100, pageAgeMs: 7 * DAY, firstSeen: 100 })).toBe(0);
    expect(updateToastDelay({ now: 100, pageAgeMs: 8 * DAY, firstSeen: 100 })).toBe(0);
  });

  it('is due when the version has been waiting for a week', () => {
    expect(updateToastDelay({ now: 8 * DAY, pageAgeMs: 1000, firstSeen: 0 })).toBe(0);
  });

  it('takes the sooner of the two', () => {
    expect(updateToastDelay({ now: 6 * DAY, pageAgeMs: 5 * DAY, firstSeen: 0 })).toBe(DAY);
    expect(updateToastDelay({ now: 6 * DAY, pageAgeMs: 3 * DAY, firstSeen: 0 })).toBe(DAY);
    expect(updateToastDelay({ now: 4 * DAY, pageAgeMs: 6 * DAY, firstSeen: 3 * DAY })).toBe(DAY);
  });

  it('holds the toast back for a while after Later, even when it is otherwise due', () => {
    expect(updateToastDelay({ now: 10 * DAY, pageAgeMs: 8 * DAY, firstSeen: 0, laterAt: 8 * DAY })).toBe(UPDATE_LATER_HOLD_MS - 2 * DAY);
    expect(updateToastDelay({ now: 10 * DAY, pageAgeMs: 8 * DAY, firstSeen: 0, laterAt: 10 * DAY - UPDATE_LATER_HOLD_MS })).toBe(0);
    expect(updateToastDelay({ now: 10 * DAY, pageAgeMs: 8 * DAY, firstSeen: 0, laterAt: null })).toBe(0);
  });
});

const BUILD = 'build-a';

function record(firstSeen: number, asked = false, version = BUILD) {
  return JSON.stringify({ version, firstSeen, asked });
}

function env(initial: string | null, pageAgeMs = 0, now = 10 * DAY) {
  const store = new Map<string, string>();
  if (initial !== null) store.set(UPDATE_FIRST_SEEN_KEY, initial);
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  const setTimeout = vi.fn();
  return { store, setTimeout, env: { storage, version: BUILD, now: () => now, pageAgeMs: () => pageAgeMs, setTimeout } };
}

function stored(store: Map<string, string>) {
  const raw = store.get(UPDATE_FIRST_SEEN_KEY);
  return raw === undefined ? undefined : JSON.parse(raw);
}

describe('scheduleUpdateToast', () => {
  it('records when the version was first seen, for this build, and waits a week', () => {
    const { store, setTimeout, env: e } = env(null);
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBe(UPDATE_TOAST_AFTER_MS);
    expect(stored(store)).toEqual({ version: BUILD, firstSeen: 10 * DAY, asked: false });
    expect(show).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_TOAST_AFTER_MS);
  });

  it('shows at once when the version was first seen a week ago', () => {
    const { setTimeout, env: e } = env(record(3 * DAY));
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBe(0);
    expect(show).toHaveBeenCalledTimes(1);
    expect(setTimeout).not.toHaveBeenCalled();
  });

  it('shows at once for a tab open for a week', () => {
    const { env: e } = env(record(10 * DAY), 7 * DAY);
    const show = vi.fn();
    scheduleUpdateToast(show, e);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('does not show again for a build it already showed for, even in a tab open for a week', () => {
    const { store, setTimeout, env: e } = env(record(3 * DAY, true), 8 * DAY);
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBeNull();
    expect(show).not.toHaveBeenCalled();
    expect(setTimeout).not.toHaveBeenCalled();
    expect(stored(store)).toEqual({ version: BUILD, firstSeen: 3 * DAY, asked: true });
  });

  it('starts over for a record kept by another build', () => {
    const { store, env: e } = env(record(DAY, true, 'build-old'));
    expect(scheduleUpdateToast(vi.fn(), e)).toBe(UPDATE_TOAST_AFTER_MS);
    expect(stored(store)).toEqual({ version: BUILD, firstSeen: 10 * DAY, asked: false });
  });

  it('does not show when another tab showed it while the timer waited', () => {
    const { store, setTimeout, env: e } = env(null);
    const show = vi.fn();
    scheduleUpdateToast(show, e);
    store.set(UPDATE_FIRST_SEEN_KEY, record(10 * DAY, true));
    expect(setTimeout.mock.calls[0]![0]()).toBeNull();
    expect(show).not.toHaveBeenCalled();
  });

  it('ignores a stored value that is not a record, or has a time that is not usable', () => {
    const bads = ['abc', String(3 * DAY), 'null', '', record(20 * DAY), JSON.stringify({ version: BUILD, firstSeen: 'x' }), JSON.stringify({ version: BUILD })];
    for (const bad of bads) {
      const { store, env: e } = env(bad);
      expect(scheduleUpdateToast(vi.fn(), e)).toBe(UPDATE_TOAST_AFTER_MS);
      expect(stored(store)).toEqual({ version: BUILD, firstSeen: 10 * DAY, asked: false });
    }
  });

  it('works without storage, and when storage throws', () => {
    const base = env(null).env;
    expect(scheduleUpdateToast(vi.fn(), { ...base, storage: null })).toBe(UPDATE_TOAST_AFTER_MS);
    const throwing = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(scheduleUpdateToast(vi.fn(), { ...base, storage: throwing })).toBe(UPDATE_TOAST_AFTER_MS);
    const show = vi.fn();
    expect(scheduleUpdateToast(show, { ...base, pageAgeMs: () => 7 * DAY, storage: throwing })).toBe(0);
    expect(show).toHaveBeenCalledTimes(1);
    expect(() => clearUpdateFirstSeen(throwing)).not.toThrow();
    expect(() => markUpdateAsked({ ...base, storage: throwing })).not.toThrow();
  });
});

describe('markUpdateAsked', () => {
  it('records that the toast showed for this build, keeping the first-seen date, or starting one', () => {
    const kept = env(record(3 * DAY));
    markUpdateAsked(kept.env);
    expect(stored(kept.store)).toEqual({ version: BUILD, firstSeen: 3 * DAY, asked: true });
    const fresh = env(null);
    markUpdateAsked(fresh.env);
    expect(stored(fresh.store)).toEqual({ version: BUILD, firstSeen: 10 * DAY, asked: true });
  });
});

describe('scheduleUpdateToast after Later', () => {
  it('does not show when Later was picked in another tab after the timer was set', () => {
    const { store, setTimeout, env: e } = env(record(8 * DAY), 0, 10 * DAY);
    const show = vi.fn();
    let current = 10 * DAY;
    const live = { ...e, now: () => current, pageAgeMs: () => current - 10 * DAY };
    scheduleUpdateToast(show, live);
    expect(setTimeout).toHaveBeenCalledTimes(1);
    const fire = setTimeout.mock.calls[0]![0] as () => void;
    current = 15 * DAY;
    store.set(UPDATE_LATER_KEY, String(15 * DAY));
    fire();
    expect(show).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenLastCalledWith(expect.any(Function), UPDATE_LATER_HOLD_MS);
    current = 15 * DAY + UPDATE_LATER_HOLD_MS;
    (setTimeout.mock.calls[1]![0] as () => void)();
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('waits out the hold when Later was picked recently', () => {
    const { store, setTimeout, env: e } = env(record(DAY));
    store.set(UPDATE_LATER_KEY, String(9 * DAY));
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBe(UPDATE_LATER_HOLD_MS - DAY);
    expect(show).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_LATER_HOLD_MS - DAY);
  });

  it('shows at once when the hold is over, and ignores a Later time in the future', () => {
    for (const later of [String(10 * DAY - UPDATE_LATER_HOLD_MS), String(20 * DAY)]) {
      const { store, env: e } = env(record(DAY));
      store.set(UPDATE_LATER_KEY, later);
      const show = vi.fn();
      expect(scheduleUpdateToast(show, e)).toBe(0);
      expect(show).toHaveBeenCalledTimes(1);
    }
  });
});

describe('clearUpdateFirstSeen', () => {
  it('forgets the record and the Later time, and accepts no storage', () => {
    const { store, env: e } = env(record(DAY));
    store.set(UPDATE_LATER_KEY, String(DAY));
    clearUpdateFirstSeen(e.storage);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(false);
    expect(store.has(UPDATE_LATER_KEY)).toBe(false);
    expect(() => clearUpdateFirstSeen(null)).not.toThrow();
  });
});

describe('rememberUpdateLater', () => {
  it('stores the time, and works without storage or when storage throws', () => {
    const { store, env: e } = env(null);
    rememberUpdateLater(e.storage, 5 * DAY);
    expect(store.get(UPDATE_LATER_KEY)).toBe(String(5 * DAY));
    expect(() => rememberUpdateLater(null, 5 * DAY)).not.toThrow();
    expect(() => rememberUpdateLater({ setItem: () => { throw new Error('blocked'); } }, 5 * DAY)).not.toThrow();
  });
});

describe('handleNeedRefresh', () => {
  it('shows the toast after a week, not before, and does not reset the first-seen date when asked again', () => {
    const { store, setTimeout, env: e } = env(null);
    const showToast = vi.fn();
    handleNeedRefresh(e, showToast, vi.fn());
    expect(showToast).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_TOAST_AFTER_MS);
    const first = stored(store).firstSeen;
    handleNeedRefresh({ ...e, now: () => 17 * DAY }, showToast, vi.fn());
    expect(stored(store).firstSeen).toBe(first);
  });

  it('asks the service worker to switch when Refresh is used, and keeps the record so this build is not asked again', () => {
    const { store, env: e } = env(record(DAY));
    const updateSW = vi.fn().mockReturnValue('done');
    let refresh: ((reload?: boolean) => unknown) | undefined;
    let shown: (() => void) | undefined;
    const showToast = vi.fn((update: (reload?: boolean) => unknown, _later: () => void, onShown: () => void) => { refresh = update; shown = onShown; });
    handleNeedRefresh(e, showToast, updateSW);
    expect(stored(store).asked).toBe(false);
    shown!();
    expect(refresh!(true)).toBe('done');
    expect(updateSW).toHaveBeenCalledWith(true);
    expect(stored(store)).toEqual({ version: BUILD, firstSeen: DAY, asked: true });
    // A newer release found later by the hourly check, in the same tab
    handleNeedRefresh({ ...e, pageAgeMs: () => 8 * DAY }, showToast, updateSW);
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('does not count the toast as shown while it waits behind another notice', () => {
    const { store, env: e } = env(record(DAY));
    handleNeedRefresh(e, vi.fn(), vi.fn());
    expect(stored(store).asked).toBe(false);
  });

  it('remembers when Later is picked', () => {
    const { store, env: e } = env(record(DAY));
    let later: (() => void) | undefined;
    handleNeedRefresh(e, (_update, onLater) => { later = onLater; }, vi.fn());
    later!();
    expect(store.get(UPDATE_LATER_KEY)).toBe(String(10 * DAY));
  });
});

describe('handleRegistered', () => {
  it('clears the record only when no new version is waiting', () => {
    const { store, env: e } = env(record(DAY));
    handleRegistered({ waiting: {} as ServiceWorker }, e.storage);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(true);
    handleRegistered({ waiting: null }, e.storage);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(false);
  });
});
