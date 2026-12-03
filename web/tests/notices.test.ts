import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { claimModal, noticeIsQuiet, QUIET_GAP_MS, releaseModal, releaseNotice, requestNotice, resetNotices, type NoticeKind } from '../src/utils/notices.ts';

function handlers() {
  return { grant: vi.fn(), preempt: vi.fn() };
}
function ask(kind: NoticeKind) {
  const h = handlers();
  return { h, result: requestNotice(kind, h) };
}

describe('notices', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetNotices();
  });
  afterEach(() => {
    resetNotices();
    vi.useRealTimers();
  });

  it('grants the first notice at once, and drops the same kind asked twice', () => {
    const first = ask('consent');
    expect(first.result).toBe('granted');
    expect(first.h.grant).toHaveBeenCalledTimes(1);
    expect(ask('consent').result).toBe('dropped');
  });

  it('is not quiet once a notice has been shown, even after it closed', () => {
    expect(noticeIsQuiet()).toBe(true);
    ask('install');
    expect(noticeIsQuiet()).toBe(false);
    releaseNotice('install');
    expect(noticeIsQuiet()).toBe(false);
  });

  it('drops the install prompt while another notice is showing', () => {
    ask('consent');
    expect(ask('install').result).toBe('dropped');
  });

  it('lets the install prompt show right after another notice closed, without the gap', () => {
    ask('update');
    releaseNotice('update');
    expect(ask('install').result).toBe('granted');
  });

  it('lets a higher priority take the screen from a lower one', () => {
    const language = ask('language');
    const consent = ask('consent');
    expect(consent.result).toBe('granted');
    expect(language.h.preempt).toHaveBeenCalledTimes(1);
  });

  it('puts a preempted update back in line, and shows it after the gap', () => {
    const update = ask('update');
    ask('consent');
    expect(update.h.preempt).toHaveBeenCalledTimes(1);
    releaseNotice('consent');
    expect(update.h.grant).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(QUIET_GAP_MS);
    expect(update.h.grant).toHaveBeenCalledTimes(2);
  });

  it('queues an update behind a notice, then grants it after the quiet gap', () => {
    ask('consent');
    const update = ask('update');
    expect(update.result).toBe('queued');
    expect(update.h.grant).not.toHaveBeenCalled();
    releaseNotice('consent');
    vi.advanceTimersByTime(QUIET_GAP_MS - 1);
    expect(update.h.grant).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(update.h.grant).toHaveBeenCalledTimes(1);
  });

  it('queues an update that arrives inside the quiet gap after a notice closed', () => {
    ask('install');
    releaseNotice('install');
    const update = ask('update');
    expect(update.result).toBe('queued');
    vi.advanceTimersByTime(QUIET_GAP_MS);
    expect(update.h.grant).toHaveBeenCalledTimes(1);
  });

  it('grants an update when the gap has already passed', () => {
    ask('install');
    releaseNotice('install');
    vi.advanceTimersByTime(QUIET_GAP_MS);
    expect(ask('update').result).toBe('granted');
  });

  it('drops a queued update when it is released before its turn', () => {
    ask('consent');
    const update = ask('update');
    releaseNotice('update');
    releaseNotice('consent');
    vi.advanceTimersByTime(QUIET_GAP_MS * 2);
    expect(update.h.grant).not.toHaveBeenCalled();
  });

  it('ignores a release for a notice that is not showing or queued', () => {
    ask('consent');
    releaseNotice('install');
    expect(noticeIsQuiet()).toBe(false);
    expect(ask('install').result).toBe('dropped');
  });

  it('never shows the language card after another notice, or while one is queued', () => {
    ask('consent');
    releaseNotice('consent');
    expect(ask('language').result).toBe('dropped');
    resetNotices();
    ask('consent');
    ask('update');
    expect(ask('language').result).toBe('dropped');
  });

  it('grants the language card on a quiet page, and any notice then takes the screen from it', () => {
    const language = ask('language');
    expect(language.result).toBe('granted');
    expect(ask('update').result).toBe('granted');
    expect(language.h.preempt).toHaveBeenCalledTimes(1);
  });

  describe('modal (the privacy choices dialog)', () => {
    it('takes the screen from every notice but the consent bar', () => {
      const update = ask('update');
      claimModal();
      expect(update.h.preempt).toHaveBeenCalledTimes(1);
      releaseModal();

      resetNotices();
      const consent = ask('consent');
      claimModal();
      expect(consent.h.preempt).not.toHaveBeenCalled();
    });

    it('does not bring back a language card it took the screen from', () => {
      const language = ask('language');
      claimModal();
      releaseModal();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(language.h.preempt).toHaveBeenCalledTimes(1);
      expect(language.h.grant).toHaveBeenCalledTimes(1);
    });

    it('puts an update it took the screen from back in line', () => {
      const update = ask('update');
      claimModal();
      releaseModal();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(update.h.grant).toHaveBeenCalledTimes(2);
    });

    it('holds an update back while open, and shows it after it closes and the gap passes', () => {
      claimModal();
      const update = ask('update');
      expect(update.result).toBe('queued');
      expect(ask('install').result).toBe('dropped');
      expect(noticeIsQuiet()).toBe(false);
      releaseModal();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(update.h.grant).toHaveBeenCalledTimes(1);
    });

    it('does not let a higher notice preempt while open', () => {
      claimModal();
      expect(ask('consent').result).toBe('dropped');
    });

    it('counts nested dialogs and never goes below zero', () => {
      claimModal();
      claimModal();
      releaseModal();
      expect(ask('update').result).toBe('queued');
      releaseModal();
      releaseModal();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(ask('install').result).toBe('granted');
    });
  });

  it('copes with a notice that has no preempt handler', () => {
    requestNotice('update', { grant: vi.fn() });
    expect(ask('consent').result).toBe('granted');
    resetNotices();
    requestNotice('install', { grant: vi.fn() });
    claimModal();
    expect(noticeIsQuiet()).toBe(false);
  });

  describe('a handler that throws', () => {
    beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => undefined));
    const boom = () => {
      throw new Error('boom');
    };

    it('does not leave the screen taken: a later notice still shows, and the failure is reported', () => {
      expect(requestNotice('consent', { grant: boom })).toBe('dropped');
      expect(console.error).toHaveBeenCalled();
      expect(ask('update').result).toBe('granted');
    });

    it('drops a queued update whose grant throws and goes on to the next', () => {
      ask('install');
      requestNotice('update', { grant: boom });
      releaseNotice('install');
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(ask('install').result).toBe('granted');
    });

    it('shows the higher notice and keeps the update in line when the preempt throws', () => {
      requestNotice('update', { grant: vi.fn(), preempt: boom });
      const consent = ask('consent');
      expect(consent.result).toBe('granted');
      expect(consent.h.grant).toHaveBeenCalledTimes(1);
    });

    it('opens the modal and counts it when the preempt throws, and a failed grant of the higher notice reports dropped', () => {
      requestNotice('update', { grant: vi.fn(), preempt: boom });
      claimModal();
      releaseModal();
      expect(noticeIsQuiet()).toBe(false);
      resetNotices();
      requestNotice('language', { grant: vi.fn(), preempt: boom });
      expect(requestNotice('install', { grant: boom })).toBe('dropped');
      resetNotices();
      expect(requestNotice('language', { grant: boom })).toBe('dropped');
    });

    it('keeps the latest handlers when an update asks twice while queued', () => {
      ask('consent');
      const first = ask('update');
      const second = ask('update');
      releaseNotice('consent');
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(first.h.grant).not.toHaveBeenCalled();
      expect(second.h.grant).toHaveBeenCalledTimes(1);
    });
  });

  it('does nothing when the line is empty or a notice is showing as the timer fires', () => {
    ask('consent');
    ask('update');
    releaseNotice('consent');
    ask('install');
    vi.advanceTimersByTime(QUIET_GAP_MS * 2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
