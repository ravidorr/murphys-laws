import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { showUpdateNotification, showUpdateAvailable } from '../src/components/update-notification.js';
import { releaseNotice, requestNotice, resetNotices, QUIET_GAP_MS } from '../src/utils/notices.ts';

function toast(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.pwa-notification');
}

describe('Update Notification Component', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main id="main-content"></main>';
    resetNotices();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetNotices();
    document.body.innerHTML = '';
  });

  describe('showUpdateNotification', () => {
    it('creates the notification and returns it', () => {
      const notification = showUpdateNotification();

      expect(notification).toBe(toast());
      expect(notification!.classList.contains('pwa-notification')).toBe(true);
    });

    it('fills the title and message one frame after it is in the page', () => {
      showUpdateNotification();
      expect(document.querySelector('.pwa-notification-title')).toBeNull();

      vi.advanceTimersByTime(50);

      expect(document.querySelector('.pwa-notification-title')!.textContent).toBe('Update Available');
      expect(document.querySelector('.pwa-notification-message')!.textContent).toBe('A new version is available. Refresh to update.');
    });

    it('does not fill the text when the toast was removed before the frame', () => {
      showUpdateNotification();
      toast()!.remove();

      vi.advanceTimersByTime(50);

      expect(document.querySelector('.pwa-notification-title')).toBeNull();
    });

    it('has a polite status region around the text only', () => {
      const notification = showUpdateNotification()!;

      expect(notification.getAttribute('role')).toBeNull();
      expect(notification.getAttribute('aria-live')).toBeNull();
      expect(notification.querySelector('.pwa-notification-text')!.getAttribute('role')).toBe('status');
      expect(notification.querySelector('.pwa-notification-actions [role]')).toBeNull();
    });

    it('has a Refresh and a Later button', () => {
      showUpdateNotification();

      expect(document.querySelector('[data-action="update"]')!.textContent).toBe('Refresh');
      expect(document.querySelector('[data-action="dismiss"]')!.textContent).toBe('Later');
    });

    it('stays until the visitor answers', () => {
      showUpdateNotification();
      vi.advanceTimersByTime(60_000);
      expect(toast()).toBeTruthy();
    });

    it('calls onUpdate and removes the notification when Refresh is clicked', () => {
      const onUpdate = vi.fn();
      showUpdateNotification({ onUpdate });

      document.querySelector<HTMLElement>('[data-action="update"]')!.click();

      expect(onUpdate).toHaveBeenCalledTimes(1);
      expect(toast()).toBeNull();
    });

    it('keeps the notification when Refresh is clicked without an onUpdate callback', () => {
      showUpdateNotification();

      document.querySelector<HTMLElement>('[data-action="update"]')!.click();

      expect(toast()).toBeTruthy();
    });

    it('removes the notification and calls onDismiss when Later is clicked', () => {
      const onDismiss = vi.fn();
      showUpdateNotification({ onDismiss });

      document.querySelector<HTMLElement>('[data-action="dismiss"]')!.click();

      expect(toast()).toBeNull();
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('dismisses without an onDismiss callback', () => {
      showUpdateNotification();
      document.querySelector<HTMLElement>('[data-action="dismiss"]')!.click();
      expect(toast()).toBeNull();
    });

    it('moves focus to the main landmark when the button that had it is used, and cleans up after', () => {
      showUpdateNotification();
      const later = document.querySelector<HTMLElement>('[data-action="dismiss"]')!;
      later.focus();

      later.click();

      const main = document.getElementById('main-content')!;
      expect(document.activeElement).toBe(main);
      expect(main.getAttribute('tabindex')).toBe('-1');
      main.blur();
      expect(main.hasAttribute('tabindex')).toBe(false);
    });

    it('leaves focus alone when it was not inside the toast', () => {
      showUpdateNotification();
      const input = document.createElement('input');
      document.body.append(input);
      input.focus();

      document.querySelector<HTMLElement>('[data-action="dismiss"]')!.click();

      expect(document.activeElement).toBe(input);
    });

    it('does not fail without a main landmark, and keeps the landmark tabindex it already had', () => {
      document.body.innerHTML = '';
      showUpdateNotification();
      const later = document.querySelector<HTMLElement>('[data-action="dismiss"]')!;
      later.focus();
      expect(() => later.click()).not.toThrow();

      document.body.innerHTML = '<main id="main-content" tabindex="0"></main>';
      resetNotices();
      showUpdateNotification();
      const again = document.querySelector<HTMLElement>('[data-action="dismiss"]')!;
      again.focus();
      again.click();
      expect(document.getElementById('main-content')!.getAttribute('tabindex')).toBe('0');
    });

    it('works when the click lands on a child of the button', () => {
      const onUpdate = vi.fn();
      showUpdateNotification({ onUpdate });
      const label = document.createElement('font');
      const button = document.querySelector<HTMLElement>('[data-action="update"]')!;
      button.append(label);

      label.click();

      expect(onUpdate).toHaveBeenCalledTimes(1);
    });

    it('ignores a click whose target is not an element', () => {
      const onDismiss = vi.fn();
      showUpdateNotification({ onDismiss });
      const event = new Event('click', { bubbles: true });
      Object.defineProperty(event, 'target', { value: document.createTextNode('translated') });
      toast()!.dispatchEvent(event);
      expect(toast()).toBeTruthy();
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it('ignores clicks that are not on an action', () => {
      const onDismiss = vi.fn();
      showUpdateNotification({ onDismiss });
      document.body.dataset.action = 'dismiss';
      try {
        document.querySelector<HTMLElement>('.pwa-notification-content')!.click();
        toast()!.dispatchEvent(new Event('click', { bubbles: true }));
        expect(toast()).toBeTruthy();
        expect(onDismiss).not.toHaveBeenCalled();
      } finally {
        delete document.body.dataset.action;
      }
    });
  });

  describe('one notice at a time', () => {
    it('waits behind another notice and shows after it closes and the quiet gap passes', () => {
      requestNotice('consent', { grant: () => {}, preempt: () => {} });

      expect(showUpdateNotification()).toBeNull();
      expect(toast()).toBeNull();

      releaseNotice('consent');
      vi.advanceTimersByTime(QUIET_GAP_MS - 1);
      expect(toast()).toBeNull();
      vi.advanceTimersByTime(1);
      expect(toast()).toBeTruthy();
    });

    it('takes the screen from the language card at once', () => {
      const preempt = vi.fn();
      requestNotice('language', { grant: () => {}, preempt });

      expect(showUpdateNotification()).toBeTruthy();
      expect(preempt).toHaveBeenCalledTimes(1);
    });

    it('lets the next notice in the line show after the toast is answered and the gap passes', () => {
      showUpdateNotification();
      document.querySelector<HTMLElement>('[data-action="dismiss"]')!.click();

      expect(showUpdateNotification()).toBeNull();
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(toast()).toBeTruthy();
    });

    it('goes back in line when the consent bar takes the screen from it', () => {
      showUpdateNotification();
      requestNotice('consent', { grant: () => {}, preempt: () => {} });
      expect(toast()).toBeNull();

      releaseNotice('consent');
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(toast()).toBeTruthy();
    });
  });

  describe('showUpdateAvailable', () => {
    it('shows the notification', () => {
      showUpdateAvailable(vi.fn());
      expect(toast()).toBeTruthy();
    });

    it('reloads through the callback when Refresh is clicked', () => {
      const updateSW = vi.fn();
      showUpdateAvailable(updateSW);

      document.querySelector<HTMLElement>('[data-action="update"]')!.click();

      expect(updateSW).toHaveBeenCalledWith(true);
    });

    it('calls onLater when Later is clicked, and not the update', () => {
      const updateSW = vi.fn();
      const onLater = vi.fn();
      showUpdateAvailable(updateSW, onLater);

      document.querySelector<HTMLElement>('[data-action="dismiss"]')!.click();

      expect(onLater).toHaveBeenCalledTimes(1);
      expect(updateSW).not.toHaveBeenCalled();
      expect(toast()).toBeNull();
    });
  });

  describe('onShown', () => {
    it('is called when the toast is on screen, not while it waits behind another notice', () => {
      const onShown = vi.fn();
      requestNotice('consent', { grant: () => {}, preempt: () => {} });
      showUpdateAvailable(vi.fn(), vi.fn(), onShown);
      expect(onShown).not.toHaveBeenCalled();

      releaseNotice('consent');
      vi.advanceTimersByTime(QUIET_GAP_MS);
      expect(toast()).toBeTruthy();
      expect(onShown).toHaveBeenCalledTimes(1);
    });

    it('is called at once when nothing else is on screen', () => {
      const onShown = vi.fn();
      showUpdateNotification({ onShown });
      expect(onShown).toHaveBeenCalledTimes(1);
    });
  });

  describe('stylesheet', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../styles/partials/update-notification.css'), 'utf8');

    it('uses the theme tokens that flip in dark mode, not the surface tokens', () => {
      const rule = css.split('\n.pwa-notification {')[1]!.split('}')[0]!;
      expect(rule).toContain('background: var(--bg)');
      expect(rule).toContain('color: var(--fg)');
      expect(rule).toContain('border: 1px solid var(--border)');
      expect(css).not.toContain('--surface');
    });

    it('uses the dark link colour for the icon and the focus ring in both dark mechanisms', () => {
      expect(css).toMatch(/prefers-color-scheme: dark[\s\S]*:root:not\(\[data-theme="light"\]\) \.pwa-notification-icon[\s\S]*var\(--dark-link\)/);
      expect(css).toMatch(/:root\[data-theme="dark"\] \.pwa-notification-icon \{\s*color: var\(--dark-link\)/);
      expect(css).toMatch(/:root\[data-theme="dark"\] \.pwa-notification :focus-visible \{\s*outline-color: var\(--dark-link\)/);
    });

    it('is sized with its padding inside the width, so it fits a narrow screen', () => {
      expect(css.split('\n.pwa-notification {')[1]!.split('}')[0]!).toContain('box-sizing: border-box');
    });

    it('has high contrast and forced colours rules, and no exit animation', () => {
      expect(css).toContain('prefers-contrast: more');
      expect(css).toContain('forced-colors: active');
      expect(css).not.toContain('exiting');
    });
  });
});
