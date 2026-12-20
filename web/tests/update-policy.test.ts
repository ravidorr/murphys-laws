import { describe, it, expect, vi } from 'vitest';
import { clearUpdateFirstSeen, handleNeedRefresh, handleRegistered, rememberUpdateLater, scheduleUpdateToast, UPDATE_FIRST_SEEN_KEY, UPDATE_LATER_HOLD_MS, UPDATE_LATER_KEY, UPDATE_TOAST_AFTER_MS, updateToastDelay } from '../src/utils/update-policy.ts';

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

function env(initial: string | null, pageAgeMs = 0, now = 10 * DAY) {
  const store = new Map<string, string>();
  if (initial !== null) store.set(UPDATE_FIRST_SEEN_KEY, initial);
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  const setTimeout = vi.fn();
  return { store, setTimeout, env: { storage, now: () => now, pageAgeMs: () => pageAgeMs, setTimeout } };
}

describe('scheduleUpdateToast', () => {
  it('records when the version was first seen and waits a week', () => {
    const { store, setTimeout, env: e } = env(null);
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBe(UPDATE_TOAST_AFTER_MS);
    expect(store.get(UPDATE_FIRST_SEEN_KEY)).toBe(String(10 * DAY));
    expect(show).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_TOAST_AFTER_MS);
  });

  it('shows at once when the version was first seen a week ago', () => {
    const { setTimeout, env: e } = env(String(3 * DAY));
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBe(0);
    expect(show).toHaveBeenCalledTimes(1);
    expect(setTimeout).not.toHaveBeenCalled();
  });

  it('shows at once for a tab open for a week', () => {
    const { env: e } = env(String(10 * DAY), 7 * DAY);
    const show = vi.fn();
    scheduleUpdateToast(show, e);
    expect(show).toHaveBeenCalledTimes(1);
  });

  it('ignores a stored value that is not a time, or is in the future', () => {
    for (const bad of ['abc', String(20 * DAY), '']) {
      const { store, env: e } = env(bad);
      expect(scheduleUpdateToast(vi.fn(), e)).toBe(UPDATE_TOAST_AFTER_MS);
      expect(store.get(UPDATE_FIRST_SEEN_KEY)).toBe(String(10 * DAY));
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
    expect(() => clearUpdateFirstSeen(throwing)).not.toThrow();
  });
});

describe('scheduleUpdateToast after Later', () => {
  it('does not show when Later was picked in another tab after the timer was set', () => {
    const { store, setTimeout, env: e } = env(String(8 * DAY), 0, 10 * DAY);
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
    const { store, setTimeout, env: e } = env(String(DAY));
    store.set(UPDATE_LATER_KEY, String(9 * DAY));
    const show = vi.fn();
    expect(scheduleUpdateToast(show, e)).toBe(UPDATE_LATER_HOLD_MS - DAY);
    expect(show).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_LATER_HOLD_MS - DAY);
  });

  it('shows at once when the hold is over, and ignores a Later time in the future', () => {
    for (const later of [String(10 * DAY - UPDATE_LATER_HOLD_MS), String(20 * DAY)]) {
      const { store, env: e } = env(String(DAY));
      store.set(UPDATE_LATER_KEY, later);
      const show = vi.fn();
      expect(scheduleUpdateToast(show, e)).toBe(0);
      expect(show).toHaveBeenCalledTimes(1);
    }
  });
});

describe('clearUpdateFirstSeen', () => {
  it('forgets the date and the Later time, and accepts no storage', () => {
    const { store, env: e } = env(String(DAY));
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
    const first = store.get(UPDATE_FIRST_SEEN_KEY);
    handleNeedRefresh({ ...e, now: () => 17 * DAY }, showToast, vi.fn());
    expect(store.get(UPDATE_FIRST_SEEN_KEY)).toBe(first);
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('forgets the first-seen date and then asks the service worker to switch when Refresh is used', () => {
    const { store, env: e } = env(String(DAY));
    const updateSW = vi.fn().mockReturnValue('done');
    let refresh: ((reload?: boolean) => unknown) | undefined;
    handleNeedRefresh(e, (update) => { refresh = update; }, updateSW);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(true);
    expect(refresh!(true)).toBe('done');
    expect(updateSW).toHaveBeenCalledWith(true);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(false);
  });

  it('remembers when Later is picked, so the toast is held back on the next visit', () => {
    const { store, setTimeout, env: e } = env(String(DAY));
    let later: (() => void) | undefined;
    handleNeedRefresh(e, (_update, onLater) => { later = onLater; }, vi.fn());
    later!();
    expect(store.get(UPDATE_LATER_KEY)).toBe(String(10 * DAY));
    const showToast = vi.fn();
    handleNeedRefresh(e, showToast, vi.fn());
    expect(showToast).not.toHaveBeenCalled();
    expect(setTimeout).toHaveBeenCalledWith(expect.any(Function), UPDATE_LATER_HOLD_MS);
  });
});

describe('handleRegistered', () => {
  it('clears the first-seen date only when no new version is waiting', () => {
    const { store, env: e } = env(String(DAY));
    handleRegistered({ waiting: {} as ServiceWorker }, e.storage);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(true);
    handleRegistered({ waiting: null }, e.storage);
    expect(store.has(UPDATE_FIRST_SEEN_KEY)).toBe(false);
  });
});
