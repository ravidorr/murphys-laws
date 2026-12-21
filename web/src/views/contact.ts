import { getPageContent, getRawMarkdownContent } from '@utils/markdown-content.ts';
import { SITE_NAME } from '@utils/constants.ts';
import { setExportContent, clearExportContent, ContentType } from '../utils/export-context.ts';
import { fetchLaw } from '../utils/api.ts';
import type { CleanableElement, Law, OnNavigate } from '../types/app.d.ts';

const CONTACT_EMAIL = 'contact@murphys-laws.com';

/** What a law page puts in `/contact?law=`: the law's slug, or its id when it has none. Anything else is ignored. Same slug format as backend/src/utils/law-slug.ts. */
const LAW_PARAM = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Longest law name written into the email subject; a law with no title is named by its text, which can be long. */
const MAX_LAW_NAME_LENGTH = 80;

/** The law's title, or its text when it has none, shortened for an email subject. '' when it has neither. */
function lawEmailName(law: Pick<Law, 'title' | 'text'>): string {
  const name = (typeof law.title === 'string' && law.title.trim()) || (typeof law.text === 'string' ? law.text.trim() : '');
  return name.length > MAX_LAW_NAME_LENGTH ? `${name.slice(0, MAX_LAW_NAME_LENGTH - 3).trimEnd()}...` : name;
}

/**
 * The email link for a message about one law: its subject and body name the law by its page address and, once
 * known, its title, so the reader doesn't have to say which law they mean.
 */
export function lawContactMailto(pageUrl: string, lawName = ''): string {
  const subject = lawName ? `About the law "${lawName}"` : 'About a law';
  const body = `${lawName ? `Law: ${lawName}\r\n` : ''}Page: ${pageUrl}\r\n\r\n`;
  return `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export function Contact({ onNavigate }: { onNavigate: OnNavigate }): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'container page content-page';

  // Set page title
  document.title = `Contact | ${SITE_NAME}`;

  el.innerHTML = getPageContent('contact');

  // A law page's "Send us a source" and "Report an issue" links open /contact?law=<slug>: fill the email link with
  // that law. The page address goes in at once; the title follows when the law loads, and a failed load keeps the address.
  const lawParam = (new URLSearchParams(window.location.search).get('law') ?? '').toLowerCase();
  const emailLink = el.querySelector(`a[href="mailto:${CONTACT_EMAIL}"]`);
  if (LAW_PARAM.test(lawParam) && emailLink) {
    const pageUrl = `${window.location.origin}/law/${lawParam}`;
    emailLink.setAttribute('href', lawContactMailto(pageUrl));
    fetchLaw(lawParam).then(
      (law) => {
        const lawName = lawEmailName(law);
        if (lawName) emailLink.setAttribute('href', lawContactMailto(pageUrl, lawName));
      },
      () => {
        // The link already names the law by its page address
      },
    );
  }

  // Register export content
  setExportContent({
    type: ContentType.CONTENT,
    title: 'Contact Us',
    data: getRawMarkdownContent('contact')
  });

  el.addEventListener('click', (e) => {
    const target = e.target;
    if (!(target instanceof HTMLElement)) return;

    const navBtn = target.closest('[data-nav]');
    if (navBtn) {
      e.preventDefault();
      const navTarget = navBtn.getAttribute('data-nav');
      if (navTarget) {
        onNavigate(navTarget);
      }
    }
  });

  // Cleanup function to clear export content on unmount
  (el as CleanableElement).cleanup =() => {
    clearExportContent();
  };

  return el;
}
