import { createIcon } from '../utils/icons.ts';
import { t } from '../utils/i18n.ts';
import { announcePopupOpen, closeOnOtherPopup } from '../utils/header-popups.ts';
import { languageAnchor, readLocaleManifest, rememberLocaleChoice, switcherLinks } from './language-switcher.ts';
import type { CleanableElement } from '../types/app.d.ts';

const POPUP_ID = 'locale';
const PANEL_ID = 'locale-panel';

/**
 * The language menu of the header: an icon button that discloses a list of links, one per language (English and every
 * live language), each to the same page in that language or to that language's hub when the page has no translation
 * there. They are ordinary links (a navigation, never a redirect by browser language). Null, and nothing in the
 * header, when there is nothing to switch to.
 */
export function LocaleMenu({ pathname = location.pathname, doc = document }: { pathname?: string; doc?: Document } = {}): HTMLDivElement | null {
  const manifest = readLocaleManifest(doc);
  const links = manifest ? switcherLinks(manifest, pathname, { hubFallback: true }) : [];
  const current = links.find((link) => link.current);
  if (!current) return null;

  const container = doc.createElement('div');
  container.className = 'locale-menu-container';

  const toggle = doc.createElement('button');
  toggle.type = 'button';
  toggle.id = 'locale-toggle';
  toggle.className = 'icon-btn locale-toggle';
  // The name is the label plus the current language in its own script ("Language: Deutsch"); the icon is decoration
  toggle.setAttribute('aria-label', t('language.menu_button', { language: current.label }));
  toggle.setAttribute('data-tooltip', t('language.label'));
  toggle.setAttribute('data-tooltip-pos', 'bottom');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', PANEL_ID);
  toggle.appendChild(createIcon('globe', { classNames: ['icon'] })!);

  const panel = doc.createElement('div');
  panel.id = PANEL_ID;
  panel.className = 'locale-panel';
  panel.hidden = true;
  const list = doc.createElement('ul');
  list.className = 'locale-panel-list';
  for (const link of links) {
    // A link that is not a safe path is already dropped by switcherLinks; languageAnchor checks it again where it is written
    for (const anchor of [languageAnchor(link, doc)].filter((candidate): candidate is HTMLAnchorElement => candidate !== null)) {
      anchor.classList.add('locale-option');
      if (link.current) {
        // The current language is told by more than colour: a check mark next to the name
        const check = createIcon('check', { classNames: ['icon', 'locale-check'] })!;
        check.setAttribute('aria-hidden', 'true');
        anchor.appendChild(check);
      }
      const item = doc.createElement('li');
      item.appendChild(anchor);
      list.appendChild(item);
    }
  }
  panel.appendChild(list);
  container.appendChild(toggle);
  container.appendChild(panel);

  const options = (): HTMLAnchorElement[] => Array.from(panel.querySelectorAll<HTMLAnchorElement>('a.locale-option'));

  function close(): void {
    panel.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
  }

  function open(): void {
    announcePopupOpen(POPUP_ID);
    panel.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
  }

  toggle.addEventListener('click', (event) => {
    event.stopPropagation();
    if (panel.hidden) open();
    else close();
  });

  // Focus stays on the button when the panel opens (Tab then walks the links); ArrowDown is only a shortcut into the list
  toggle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    if (panel.hidden) open();
    options()[0]?.focus();
  });

  panel.addEventListener('keydown', (event) => {
    const items = options();
    const index = items.indexOf(doc.activeElement as HTMLAnchorElement);
    let next: HTMLAnchorElement | undefined;
    if (event.key === 'ArrowDown') next = items[(index + 1) % items.length];
    else if (event.key === 'ArrowUp') next = items[(index - 1 + items.length) % items.length];
    else if (event.key === 'Home') next = items[0];
    else if (event.key === 'End') next = items[items.length - 1];
    else return;
    event.preventDefault();
    next?.focus();
  });

  // Only a remembered convenience: nothing reads it to redirect
  panel.addEventListener('click', (event) => {
    const code = (event.target as Element).closest<HTMLElement>('a[data-locale]')?.dataset['locale'];
    if (code) rememberLocaleChoice(code);
  });

  // Tabbing out of the menu closes it; a click on something that cannot take focus is the document click below
  container.addEventListener('focusout', (event) => {
    const next = event.relatedTarget;
    if (next instanceof Node && !container.contains(next)) close();
  });

  const handleDocumentClick = (event: Event): void => {
    if (!container.contains(event.target as Node)) close();
  };
  const handleDocumentKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || panel.hidden) return;
    close();
    toggle.focus();
  };
  doc.addEventListener('click', handleDocumentClick);
  doc.addEventListener('keydown', handleDocumentKeydown);
  const stopListening = closeOnOtherPopup(POPUP_ID, close);

  (container as CleanableElement).cleanup = () => {
    doc.removeEventListener('click', handleDocumentClick);
    doc.removeEventListener('keydown', handleDocumentKeydown);
    stopListening();
  };

  return container;
}
