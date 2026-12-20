/**
 * PWA Update Notification Component
 *
 * Shows a notification when a new version of the app is available. It only shows when no other notice is on
 * screen, and it waits its turn behind one that is (see utils/notices.ts). When it shows at all is decided in
 * utils/update-policy.ts.
 */
import { hydrateIcons } from '@utils/icons.ts';
import { releaseNotice, requestNotice } from '../utils/notices.ts';

const TITLE = 'Update Available';
const MESSAGE = 'A new version is available. Refresh to update.';

/** Removes the notification at once and tells the coordinator the screen is free. */
function removeNow(notification: HTMLElement) {
  notification.remove();
  releaseNotice('update');
}

/** Hands focus to the main landmark when the toast that had it is gone. */
function focusMain() {
  const main = document.getElementById('main-content');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) {
    main.setAttribute('tabindex', '-1');
    main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
  }
  main.focus({ preventScroll: true });
}

function buildNotification({ onUpdate, onDismiss }: { onUpdate?: () => void; onDismiss?: () => void }): HTMLElement {
  const notification = document.createElement('div');
  notification.className = 'pwa-notification';

  // Only the title and message are a live region (the buttons are not announced again), and the text is filled one
  // frame after the toast is in the page so that it is announced when it appears.
  notification.innerHTML = `
    <div class="pwa-notification-content">
      <span class="icon pwa-notification-icon" data-icon="refresh" aria-hidden="true"></span>
      <div class="pwa-notification-text" role="status"></div>
    </div>
    <div class="pwa-notification-actions">
      <button class="pwa-notification-btn pwa-notification-btn-primary" data-action="update">Refresh</button>
      <button class="pwa-notification-btn pwa-notification-btn-secondary" data-action="dismiss">Later</button>
    </div>
  `;
  hydrateIcons(notification);

  notification.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof Element)) return;

    // Use closest() so clicks on wrapped labels (e.g. <font> added by page translation) still work
    const actionEl = target.closest<HTMLElement>('[data-action]');
    if (!actionEl || !notification.contains(actionEl)) return;

    const action = actionEl.dataset.action;
    if (action === 'update' && onUpdate) {
      onUpdate();
      removeNow(notification);
    } else if (action === 'dismiss') {
      const hadFocus = notification.contains(document.activeElement);
      removeNow(notification);
      if (hadFocus) focusMain();
      if (onDismiss) onDismiss();
    }
  });

  document.body.appendChild(notification);

  requestAnimationFrame(() => {
    const text = notification.querySelector('.pwa-notification-text');
    if (!text || !notification.isConnected) return;
    const strong = document.createElement('strong');
    strong.className = 'pwa-notification-title';
    strong.textContent = TITLE;
    const paragraph = document.createElement('p');
    paragraph.className = 'pwa-notification-message';
    paragraph.textContent = MESSAGE;
    text.append(strong, paragraph);
  });

  return notification;
}

/**
 * Create and show the update notification, when no other notice is on screen. When one is, it waits in line and
 * shows after that notice closes and a quiet gap has passed.
 * @param {Object} options
 * @param {Function} [options.onUpdate] - Callback when user clicks update
 * @param {Function} [options.onDismiss] - Callback when user dismisses
 * @param {Function} [options.onShown] - Callback when the notification is on screen (not while it waits its turn)
 * @returns {HTMLElement | null} The notification element, or null when it is waiting its turn
 */
export function showUpdateNotification({ onUpdate, onDismiss, onShown }: { onUpdate?: () => void; onDismiss?: () => void; onShown?: () => void } = {}): HTMLElement | null {
  let shown: HTMLElement | null = null;
  requestNotice('update', {
    grant: () => {
      shown = buildNotification({ onUpdate, onDismiss });
      if (onShown) onShown();
    },
    preempt: () => {
      document.querySelectorAll('.pwa-notification').forEach((node) => node.remove());
    },
  });
  return shown;
}

/**
 * Show update available notification
 * @param {Function} updateSW - Function to call to update the service worker
 * @param {Function} [onLater] - Callback when the visitor picks Later, so the choice can be remembered
 * @param {Function} [onShown] - Callback when the toast is on screen, so it can be recorded as shown
 */
export function showUpdateAvailable(updateSW: (reloadPage?: boolean) => void, onLater?: () => void, onShown?: () => void) {
  showUpdateNotification({
    onUpdate: () => {
      updateSW(true);
    },
    onDismiss: onLater,
    onShown,
  });
}
