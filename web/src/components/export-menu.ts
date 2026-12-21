/**
 * @fileoverview Export Menu Component
 *
 * Provides a dropdown menu for exporting page content to various formats.
 * The component subscribes to the export context and dynamically updates
 * available format options based on the current page content type.
 *
 * @module export-menu
 */

import { createIcon } from '../utils/icons.ts';
import {
  getExportContent,
  getAvailableFormats,
  subscribeToExportContent
} from '../utils/export-context.ts';
import {
  exportToPDF,
  exportToCSV,
  exportToMarkdown,
  exportToText,
  generateFilename
} from '../utils/export.ts';
import { recordQualifyingUserAction } from './install-prompt.ts';
import { trackPendoEvent, getPagePath, getErrorMessage } from '../utils/pendo.ts';
import { announcePopupOpen, closeOnOtherPopup } from '../utils/header-popups.ts';
import type { CleanableElement } from '../types/app.d.ts';

/**
 * Format labels for the dropdown menu
 */
const FORMAT_LABELS = {
  pdf: 'PDF Document',
  csv: 'CSV Spreadsheet',
  md: 'Markdown',
  txt: 'Plain Text'
};

/**
 * Shown in the menu when building the file fails
 */
const EXPORT_ERROR_MESSAGE = "Couldn't create the file. Try again.";

/**
 * Create the export menu component.
 * Format options are dynamically shown based on current page content type.
 * CSV is hidden for non-structured content (about, privacy, etc.).
 * The menu subscribes to content changes to update available options.
 *
 * @returns {HTMLElement} The export menu container element
 */
export function ExportMenu(): HTMLDivElement {
  const container = document.createElement('div');
  container.className = 'export-menu-container';

  // Create the toggle button
  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.id = 'export-toggle';
  toggleBtn.className = 'icon-btn export-toggle';
  toggleBtn.setAttribute('data-tooltip', 'Download page');
  toggleBtn.setAttribute('data-tooltip-pos', 'bottom');
  toggleBtn.setAttribute('aria-label', 'Download page content');
  toggleBtn.setAttribute('aria-haspopup', 'true');
  toggleBtn.setAttribute('aria-expanded', 'false');
  toggleBtn.disabled = true; // Disabled by default until content is registered

  // Add download icon
  const icon = createIcon('download');
  if (icon) {
    toggleBtn.appendChild(icon);
  }

  // Create the dropdown menu
  const dropdown = document.createElement('div');
  dropdown.id = 'export-dropdown';
  dropdown.className = 'export-dropdown';
  dropdown.setAttribute('role', 'menu');
  dropdown.setAttribute('aria-label', 'Export formats');
  dropdown.hidden = true;

  // A live region outside the menu (a menu may only own menu items) that is there before a failure, so the message
  // is announced when its text is set, also when the chosen item already has focus
  const status = document.createElement('div');
  status.className = 'visually-hidden';
  status.setAttribute('role', 'status');

  container.appendChild(toggleBtn);
  container.appendChild(dropdown);
  container.appendChild(status);

  // Set once a format is picked, so closing the menu afterwards isn't reported as a close without a choice
  let formatSelected = false;

  /**
   * Update the dropdown with available formats
   */
  function updateFormats() {
    const formats = getAvailableFormats();
    const hasContent = formats.length > 0;

    // Update button state
    toggleBtn.disabled = !hasContent;
    toggleBtn.setAttribute('aria-disabled', String(!hasContent));

    // Update tooltip
    toggleBtn.setAttribute(
      'data-tooltip',
      hasContent ? 'Download page' : 'No exportable content'
    );

    // Clear and rebuild dropdown
    dropdown.innerHTML = '';

    if (!hasContent) {
      return;
    }

    formats.forEach((format, index) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'export-dropdown-item';
      item.setAttribute('role', 'menuitem');
      item.setAttribute('data-format', format);
      item.setAttribute('tabindex', index === 0 ? '0' : '-1');
      item.textContent = FORMAT_LABELS[format as keyof typeof FORMAT_LABELS] || format.toUpperCase();
      dropdown.appendChild(item);
    });
  }

  /**
   * Open the dropdown menu
   */
  function openDropdown() {
    announcePopupOpen('export');
    formatSelected = false;
    dropdown.hidden = false;
    toggleBtn.setAttribute('aria-expanded', 'true');

    // Focus first item
    const firstItem = dropdown.querySelector('[role="menuitem"]') as HTMLElement | null;
    if (firstItem) {
      firstItem.focus();
    }
  }

  /**
   * Remove the failed-export message, if one is shown
   */
  function clearExportError() {
    status.textContent = '';
    dropdown.querySelector('.export-dropdown-error')?.remove();
    dropdown.querySelector('[aria-describedby="export-error"]')?.removeAttribute('aria-describedby');
  }

  /**
   * Show the failed-export message in the menu and tie it to the chosen item
   * @param {string} format - Format identifier that failed
   */
  function showExportError(format: string) {
    clearExportError();
    // The visible message is a plain paragraph hidden from assistive technology (a menu may only own menu items);
    // the live region announces it, and the chosen item points to it as its description
    const message = document.createElement('p');
    message.id = 'export-error';
    message.className = 'export-dropdown-error';
    message.setAttribute('aria-hidden', 'true');
    message.textContent = EXPORT_ERROR_MESSAGE;
    dropdown.appendChild(message);
    status.textContent = EXPORT_ERROR_MESSAGE;

    const item = dropdown.querySelector<HTMLElement>(`[data-format="${format}"]`);
    if (item) {
      item.setAttribute('aria-describedby', 'export-error');
      item.focus();
    }
  }

  /**
   * Close the dropdown menu
   */
  function closeDropdown() {
    clearExportError();
    dropdown.hidden = true;
    toggleBtn.setAttribute('aria-expanded', 'false');
  }

  /**
   * Close an open dropdown that the visitor left without picking a format
   * @param {string} closeMethod - How the menu was closed
   */
  function dismissDropdown(closeMethod: 'escape' | 'tab' | 'outside_click') {
    if (dropdown.hidden) {
      return;
    }

    if (!formatSelected) {
      const content = getExportContent();
      trackPendoEvent('export_menu_dismissed', {
        close_method: closeMethod,
        content_type: content?.type,
        format_count: dropdown.querySelectorAll('[role="menuitem"]').length,
        page_path: getPagePath(),
      });
    }

    closeDropdown();
  }

  /**
   * Toggle the dropdown menu
   */
  function toggleDropdown() {
    if (dropdown.hidden) {
      openDropdown();
    } else {
      closeDropdown();
    }
  }

  /**
   * Handle format selection
   * @param {string} format - Format identifier
   * @param {string} triggerMethod - Whether the item was clicked or chosen with the keyboard
   */
  async function handleExport(format: string, triggerMethod: 'click' | 'keyboard') {
    const content = getExportContent();
    if (!content) {
      return;
    }

    recordQualifyingUserAction();
    clearExportError();

    // Reported before the file is built, so a failed export still shows which format was picked
    formatSelected = true;
    trackPendoEvent('export_format_selected', {
      format,
      content_type: content.type,
      page_path: getPagePath(),
      trigger_method: triggerMethod,
    });

    const filename = generateFilename(content.title, format);

    try {
      switch (format) {
        case 'pdf':
          await exportToPDF(content, filename);
          break;
        case 'csv':
          exportToCSV(content, filename);
          break;
        case 'md':
          exportToMarkdown(content, filename);
          break;
        case 'txt':
          exportToText(content, filename);
          break;
      }
    } catch (error) {
      // Keep the menu open so the visitor can try again, and record why it failed
      trackPendoEvent('content_export_failed', {
        format,
        content_type: content.type,
        page_path: getPagePath(),
        trigger_method: triggerMethod,
        error_message: getErrorMessage(error),
      });
      showExportError(format);
      return;
    }

    // Reported after the file is produced; the menu click alone doesn't say what was exported
    trackPendoEvent('content_exported', {
      format,
      content_type: content.type,
      export_title: content.title,
      item_count: Array.isArray(content.data) ? content.data.length : 1,
      page_path: getPagePath(),
      trigger_method: triggerMethod,
    });

    closeDropdown();
  }

  /**
   * Handle keyboard navigation within dropdown
   * @param {KeyboardEvent} e - Keyboard event
   */
  function handleKeydown(e: KeyboardEvent) {
    const items = Array.from(dropdown.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (currentIndex < items.length - 1) {
          items[currentIndex + 1]?.focus();
        } else {
          // Wrap to first item
          items[0]?.focus();
        }
        break;

      case 'ArrowUp':
        e.preventDefault();
        if (currentIndex > 0) {
          items[currentIndex - 1]?.focus();
        } else {
          // Wrap to last item
          items[items.length - 1]?.focus();
        }
        break;

      case 'Enter':
      case ' ': {
        e.preventDefault();
        const activeItem = dropdown.querySelector<HTMLElement>(':focus[data-format]');
        if (activeItem) {
          const format = activeItem.getAttribute('data-format') as string;
          handleExport(format, 'keyboard');
        }
        break;
      }

      case 'Escape':
        e.preventDefault();
        dismissDropdown('escape');
        toggleBtn.focus();
        break;

      case 'Tab':
        // Close dropdown when tabbing out
        dismissDropdown('tab');
        break;
    }
  }

  // Event listeners
  toggleBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!toggleBtn.disabled) {
      toggleDropdown();
    }
  });

  dropdown.addEventListener('click', (e) => {
    const item = (e.target as HTMLElement).closest('[data-format]');
    if (item) {
      const format = item.getAttribute('data-format') as string;
      handleExport(format, 'click');
    }
  });

  dropdown.addEventListener('keydown', handleKeydown);

  // Close on outside click
  const handleDocumentClick = (e: Event) => {
    if (!container.contains(e.target as Node)) {
      dismissDropdown('outside_click');
    }
  };
  document.addEventListener('click', handleDocumentClick);

  // Close on escape anywhere
  const handleDocumentKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !dropdown.hidden) {
      dismissDropdown('escape');
      toggleBtn.focus();
    }
  };
  document.addEventListener('keydown', handleDocumentKeydown);

  // Subscribe to content changes
  const unsubscribe = subscribeToExportContent(() => {
    updateFormats();
    // Close dropdown when content changes
    closeDropdown();
  });

  // Initial update
  updateFormats();

  // Opening the main menu or the language menu closes this one
  const stopPopupListener = closeOnOtherPopup('export', closeDropdown);

  // Cleanup function
  (container as CleanableElement).cleanup = () => {
    stopPopupListener();
    document.removeEventListener('click', handleDocumentClick);
    document.removeEventListener('keydown', handleDocumentKeydown);
    unsubscribe();
  };

  return container;
}
