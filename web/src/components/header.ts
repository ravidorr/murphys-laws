// Header component in plain JS
import templateHtml from '@components/templates/header.html?raw';
import { hydrateIcons, createIcon } from '../utils/icons.ts';
import { localizeTree, t } from '../utils/i18n.ts';
import { getTheme, cycleTheme, getEffectiveTheme, getThemeIcon, getThemeLabel, getThemeTooltip, initTheme } from '../utils/theme.ts';
import { SearchAutocomplete } from './search-autocomplete.ts';
import { registerSearchLawsTool } from '../utils/webmcp-tools.ts';
import { isFavoritesEnabled } from '../utils/feature-flags.ts';
import { ExportMenu } from './export-menu.ts';
import { LocaleMenu } from './locale-menu.ts';
import { announcePopupOpen, closeOnOtherPopup } from '../utils/header-popups.ts';
import { trackPendoEvent } from '../utils/pendo.ts';
import type { CleanableElement, OnNavigate, SearchSurface, Theme } from '../types/app.d.ts';

export function Header({ onSearch, onNavigate }: { onSearch: (filters: { q: string }, surface?: SearchSurface) => void; onNavigate: OnNavigate; currentPage?: string }) {
  const header = document.createElement('header');
  header.className = 'sticky';
  header.setAttribute('role', 'banner');

  header.innerHTML = templateHtml;
  localizeTree(header);
  
  // Initialize theme system
  initTheme();

  // Conditionally inject favorites nav item if feature is enabled
  if (isFavoritesEnabled()) {
    const navList = header.querySelector('#nav-dropdown ul');
    const categoriesItem = navList?.querySelector('[data-nav="categories"]')?.closest('li');
    if (categoriesItem && navList) {
      const favoritesItem = document.createElement('li');
      const favoritesLink = document.createElement('a');
      favoritesLink.href = '/favorites';
      favoritesLink.className = 'nav-dropdown-item';
      favoritesLink.dataset['nav'] = 'favorites';
      // textContent, never markup: the text comes from a translated catalog
      favoritesLink.textContent = t('nav.favorites');
      favoritesItem.appendChild(favoritesLink);
      categoriesItem.after(favoritesItem);
    }
  }
  
  // Add export menu before theme toggle
  const exportMenuContainer = header.querySelector('#export-menu-container');
  let exportMenuCleanup: (() => void) | null | undefined = null;
  if (exportMenuContainer) {
    const exportMenu = ExportMenu();
    exportMenuContainer.replaceWith(exportMenu);
    exportMenuCleanup = (exportMenu as CleanableElement).cleanup;
  }

  // The language menu sits between the download button and the theme toggle; there is none when there is nothing to switch to
  const localeMenu = LocaleMenu();
  // insertBefore, not Element.before: the legacy browsers (web/DESIGN.md) have no polyfill for it
  const themeAnchor = header.querySelector('#theme-toggle');
  if (localeMenu && themeAnchor?.parentNode) themeAnchor.parentNode.insertBefore(localeMenu, themeAnchor);

  // Hydrate icons
  hydrateIcons(header);

  const navToggle = header.querySelector('#nav-menu-toggle');
  const navDropdown = header.querySelector('#nav-dropdown');
  const themeToggle = header.querySelector('#theme-toggle');

  // Toggle dropdown
  const handleToggleClick = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    const isOpen = navDropdown?.classList.toggle('open');
    navToggle?.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    if (isOpen) {
      announcePopupOpen('nav');
      navDropdown?.querySelector<HTMLElement>('a[href]')?.focus();
    }
  };

  // Opening the download or language menu closes this one
  const stopNavPopupListener = closeOnOtherPopup('nav', () => {
    navDropdown?.classList.remove('open');
    navToggle?.setAttribute('aria-expanded', 'false');
  });

  navToggle?.addEventListener('click', handleToggleClick);

  // Close dropdown when clicking outside
  const handleDocumentClick = (e: Event) => {
    if (!header.contains(e.target as Node)) {
      navDropdown?.classList.remove('open');
      navToggle?.setAttribute('aria-expanded', 'false');
    }
  };

  document.addEventListener('click', handleDocumentClick);

  const handleDocumentKeydown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !navDropdown?.classList.contains('open')) return;
    navDropdown.classList.remove('open');
    navToggle?.setAttribute('aria-expanded', 'false');
    if (navToggle instanceof HTMLElement) navToggle.focus();
  };

  document.addEventListener('keydown', handleDocumentKeydown);

  // Theme toggle functionality
  const updateThemeToggle = (theme: Theme) => {
    if (!themeToggle) return;
    
    const iconName = getThemeIcon(theme);
    const label = getThemeLabel(theme);
    const tooltip = getThemeTooltip(theme);
    
    // Update aria-label and tooltip
    themeToggle.setAttribute('aria-label', label);
    themeToggle.setAttribute('data-tooltip', tooltip);
    
    // Replace the icon
    const existingIcon = themeToggle.querySelector('.icon');
    const newIcon = createIcon(iconName, { classNames: ['icon'] });
    if (existingIcon && newIcon) {
      existingIcon.replaceWith(newIcon);
    }
  };

  // Set initial state
  updateThemeToggle(getTheme());

  // Handle theme toggle click
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const previousTheme = getTheme();
      const newTheme = cycleTheme();
      updateThemeToggle(newTheme);
      // One button cycles three states, so the click alone doesn't say which theme was picked
      trackPendoEvent('theme_changed', {
        theme: newTheme,
        previous_theme: previousTheme,
        effective_theme: getEffectiveTheme(newTheme),
      });
    });
  }

  // Listen for theme changes (e.g., from system preference changes in auto mode)
  const handleThemeChange = (e: Event) => {
    updateThemeToggle((e as CustomEvent).detail.theme);
  };
  document.addEventListener('themechange', handleThemeChange);

  // Store cleanup function on the element
  (header as CleanableElement).cleanup = () => {
    document.removeEventListener('click', handleDocumentClick);
    document.removeEventListener('keydown', handleDocumentKeydown);
    document.removeEventListener('themechange', handleThemeChange);
    stopNavPopupListener();
  };

  // Close dropdown when clicking a nav item
  navDropdown?.addEventListener('click', () => {
    navDropdown.classList.remove('open');
    navToggle?.setAttribute('aria-expanded', 'false');
  });

  header.addEventListener('click', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLElement)) return;

    const navBtn = t.closest('[data-nav]');
    if (navBtn) {
      e.preventDefault();
      const navTarget = navBtn.getAttribute('data-nav');
      if (navTarget) {
        onNavigate(navTarget);
      }
    }
  });

  const form = header.querySelector('form[role="search"]');
  let autocompleteCleanup: (() => void) | null = null;
  let unregisterSearchTool: () => void = () => {};

  if (form) {
    const input = form.querySelector<HTMLInputElement>('input[name="search"]') || form.querySelector<HTMLInputElement>('input');
    
    // Initialize search autocomplete
    if (input) {
      const autocomplete = SearchAutocomplete({
        inputElement: input,
        onSelect: (law) => {
          if (onNavigate && law.id) {
            onNavigate('law', String(law.id));
          }
        }
      });
      autocompleteCleanup = autocomplete.cleanup;
      // The header is on every page, so this is the one place the search tool is offered from
      unregisterSearchTool = registerSearchLawsTool(form as HTMLFormElement, input);
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input && 'value' in input ? (input as HTMLInputElement).value.trim() : '';
      onSearch({ q: q }, 'header');
    });
  }

  // Store cleanup function on the element
  const originalCleanup = (header as CleanableElement).cleanup;
  (header as CleanableElement).cleanup = () => {
    originalCleanup!();
    unregisterSearchTool();
    if (autocompleteCleanup) {
      autocompleteCleanup();
    }
    if (exportMenuCleanup) {
      exportMenuCleanup();
    }
    (localeMenu as CleanableElement | null)?.cleanup?.();
  };

  return header;
}
