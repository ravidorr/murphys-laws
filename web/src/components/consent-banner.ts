/**
 * Consent banner and "Privacy choices" dialog.
 *
 * The banner is a bar fixed to the bottom of the viewport (it overlays the bottom edge but does not reflow the page, lock scrolling or trap focus)
 * with Accept all, Analytics only, Reject all and Manage choices as four buttons of the same style. Analytics only
 * allows analytics and diagnostics and leaves advertising off. Manage choices, and any link marked
 * `data-privacy-choices` (the footer and the privacy page), open a dialog with one checkbox per category,
 * where the visitor can also change or withdraw an earlier choice. Nothing tracks the visitor before they
 * choose: see utils/consent.ts and the loaders that check it.
 *
 * It exists only where tracking services can load at all (the production site), so local, preview and test
 * builds are not covered by a bar nothing needs.
 */
import { API_BASE_URL } from '../utils/constants.ts';
import { getConsent, pageActions, setConsent, wouldReload, type ConsentChoice } from '../utils/consent.ts';
import { claimModal, releaseModal, releaseNotice, requestNotice, resetNotices } from '../utils/notices.ts';
import { shouldLoadThirdParty } from '../utils/third-party.ts';

export { pageActions };

const BAR_ID = 'consent-bar';
const DIALOG_ID = 'consent-dialog';
const CONSENT_COUNT_API = '/api/v1/consent-choices';

function removeBar(): void {
  document.getElementById(BAR_ID)?.remove();
  document.body.classList.remove('consent-bar-open');
  releaseNotice('consent');
}

/**
 * Adds one to an anonymous daily count on the site's own server: the bar being shown, or which groups a first answer
 * allowed. Nothing else is sent, with no visitor ID, cookies or storage, so visits that analytics cannot record can
 * still be sized. keepalive lets the request finish when a reload follows. A failure is ignored.
 */
function sendCount(choice: 'shown' | 'both' | 'analytics' | 'advertising' | 'none'): void {
  // Local, preview and test builds never show the bar to real visitors, so nothing from them is counted.
  if (!shouldLoadThirdParty()) return;
  try {
    fetch(`${API_BASE_URL}${CONSENT_COUNT_API}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ choice }),
      credentials: 'omit',
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // fetch is missing or refused the request: the choice still applies, it is only not counted.
  }
}

/** The groups a choice allows, as the count names them. */
function countName({ analytics, advertising }: ConsentChoice): 'both' | 'analytics' | 'advertising' | 'none' {
  if (analytics) return advertising ? 'both' : 'analytics';
  return advertising ? 'advertising' : 'none';
}

// The bar can leave for a dialog and come back: one page load is counted once.
let shownCounted = false;

function save(choice: ConsentChoice): void {
  // Only a first answer is counted, so a later change does not count the same visitor again
  const firstAnswer = getConsent() === null;
  const { reloadNeeded } = setConsent(choice);
  if (firstAnswer) sendCount(countName(choice));
  removeBar();
  if (reloadNeeded) {
    pageActions.reload();
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function buildSwitch(
  id: string,
  title: string,
  description: string,
  checked: boolean,
): { row: HTMLElement; input: HTMLInputElement } {
  const row = el('div', 'consent-option');
  const input = el('input', 'consent-option-input');
  input.type = 'checkbox';
  input.id = id;
  input.checked = checked;
  const label = el('label', 'consent-option-label');
  label.htmlFor = id;
  label.append(el('span', 'consent-option-title', title), el('span', 'consent-option-text', description));
  row.append(input, label);
  return { row, input };
}

function closeDialog(dialog: HTMLDialogElement): void {
  // Browsers without the dialog element's methods (Safari before 15.4) only have the `open` attribute.
  if (typeof dialog.close === 'function') {
    dialog.close();
  }
  if (dialog.isConnected) releaseModal();
  dialog.remove();
}

/** Opens the choices dialog, filled with the visitor's current choice (both off when they have not chosen). */
export function openConsentDialog(opener: Element | null = document.activeElement): void {
  if (document.getElementById(DIALOG_ID)) return;
  const current = getConsent();

  const dialog = el('dialog', 'consent-dialog');
  dialog.id = DIALOG_ID;
  dialog.setAttribute('aria-labelledby', 'consent-dialog-title');

  const form = el('form', 'consent-dialog-form');
  form.method = 'dialog';
  const title = el('h2', 'consent-dialog-title', 'Privacy choices');
  title.id = 'consent-dialog-title';
  const intro = el(
    'p',
    'consent-dialog-text',
    'Nothing below is loaded unless you allow it. You can change this at any time from "Privacy choices" in the footer.',
  );

  const analytics = buildSwitch(
    'consent-analytics',
    'Analytics and diagnostics',
    'Google Analytics, Pendo and Sentry count visits, show us how the site is used and report errors and page speed.',
    current?.analytics === true,
  );
  const advertising = buildSwitch(
    'consent-advertising',
    'Advertising',
    'Google AdSense shows one advertisement in the page footer and may use cookies to choose and measure it.',
    current?.advertising === true,
  );

  const actions = el('div', 'consent-actions');
  const chosen = (): ConsentChoice => ({ analytics: analytics.input.checked, advertising: advertising.input.checked });
  // Turning off a group that is already running reloads the page, which loses anything typed and not sent
  // (a law on the Submit page, say), so the first click says so and the second one goes ahead.
  const notice = el('p', 'consent-dialog-notice');
  notice.setAttribute('role', 'alert');
  let warned = false;
  const finish = (choice: ConsentChoice) => {
    if (wouldReload(choice) && !warned) {
      warned = true;
      notice.textContent = 'Turning this off reloads the page, and anything you have typed and not sent is lost. Choose again to continue.';
      return;
    }
    save(choice);
    closeDialog(dialog);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  };
  actions.append(
    button('Save choices', 'btn consent-button', () => finish(chosen())),
    button('Accept all', 'btn consent-button', () => finish({ analytics: true, advertising: true })),
    button('Reject all', 'btn consent-button', () => finish({ analytics: false, advertising: false })),
  );

  form.append(title, intro, analytics.row, advertising.row, notice, actions);
  dialog.append(form);

  // Escape, and a click on the dialog itself (its backdrop and padding), close it without changing anything.
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog(dialog);
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      closeDialog(dialog);
    }
  });

  claimModal();
  document.body.appendChild(dialog);
  let modal = typeof dialog.showModal === 'function';
  if (modal) {
    try {
      dialog.showModal();
    } catch {
      // The browser refused to open it as a modal: show it in place, like the no-support case below
      modal = false;
    }
  }
  if (!modal) {
    // No modal dialog support: show it in place (consent.css centres it) so the choices still work.
    dialog.setAttribute('open', '');
  }
  analytics.input.focus();
}

function buildBar(): HTMLElement {
  const bar = el('section', 'consent-bar');
  bar.id = BAR_ID;
  bar.setAttribute('aria-label', 'Privacy choices');

  const text = el('p', 'consent-bar-text');
  text.append(
    'We would like to use analytics, error reporting and advertising services. Nothing loads unless you allow it. See our ',
  );
  const link = el('a', '', 'privacy policy');
  link.href = '/privacy';
  text.append(link, '.');

  const actions = el('div', 'consent-actions');
  actions.append(
    button('Accept all', 'btn consent-button', () => save({ analytics: true, advertising: true })),
    button('Analytics only', 'btn consent-button', () => save({ analytics: true, advertising: false })),
    button('Reject all', 'btn consent-button', () => save({ analytics: false, advertising: false })),
    button('Manage choices', 'btn consent-button', () => openConsentDialog()),
  );
  bar.append(text, actions);
  return bar;
}

let delegationInstalled = false;

/**
 * Shows the bar when the visitor has not chosen, and wires every `[data-privacy-choices]` link to the
 * dialog. The links are real links to /privacy, so without this (no JavaScript, or a page where nothing
 * tracks) they still lead to the policy.
 */
export function initConsentBanner(): void {
  if (!shouldLoadThirdParty()) return;

  if (!delegationInstalled) {
    delegationInstalled = true;
    document.addEventListener('click', (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const trigger = target.closest('[data-privacy-choices]');
      if (trigger) {
        event.preventDefault();
        openConsentDialog(trigger);
      }
    });
  }

  if (getConsent() !== null || document.getElementById(BAR_ID)) return;

  // The consent bar has the highest priority: any other notice on screen leaves for it (see utils/notices.ts).
  requestNotice('consent', {
    grant: () => {
      // Placed right after the skip link so keyboard and screen reader users reach it early; it is fixed to the
      // bottom of the viewport, so its place in the document does not move any content.
      const bar = buildBar();
      const skipLink = document.querySelector('.skip-link');
      if (skipLink?.parentNode) {
        skipLink.parentNode.insertBefore(bar, skipLink.nextSibling);
      } else {
        document.body.prepend(bar);
      }
      // The bar is fixed, so the page gets bottom padding (see consent.css) that keeps its last lines and footer
      // links reachable while the bar is shown.
      document.body.classList.add('consent-bar-open');
      if (!shownCounted) {
        shownCounted = true;
        sendCount('shown');
      }
    },
  });
}

/** For tests. */
export function resetConsentBannerForTesting(): void {
  delegationInstalled = false;
  shownCounted = false;
  removeBar();
  document.getElementById(DIALOG_ID)?.remove();
  resetNotices();
}
