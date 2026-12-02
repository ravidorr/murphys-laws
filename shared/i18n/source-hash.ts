import { createHash } from 'node:crypto';

/** The placeholder the static site generator replaces with the archive size. Its value never counts as prose. */
export const ARCHIVE_SIZE_PLACEHOLDER = '{{ARCHIVE_SIZE}}';

/**
 * The English prose a translator sees, reduced to what a change in meaning would touch: link and image URLs are
 * dropped (the link text stays), the archive-size placeholder is a fixed token, and all whitespace collapses to
 * single spaces. A reflow, a changed URL or a different archive size does not make a translation stale.
 */
export function normalizeTranslatableText(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(/(!?\[[^\]]*\])\([^)]*\)/g, '$1')
    .replace(/^\s*\[[^\]]+\]:\s+\S+.*$/gm, '')
    .replace(/<(https?:\/\/[^>\s]+)>/g, '')
    .replace(/\{\{\s*ARCHIVE_SIZE\s*\}\}/g, ARCHIVE_SIZE_PLACEHOLDER)
    .replace(/\s+/g, ' ')
    .trim();
}

/** SHA-256 (hex) of the normalised translatable text. The one hash function the check script and the XLIFF tooling share. */
export function hashSourceText(markdown: string): string {
  return createHash('sha256').update(normalizeTranslatableText(markdown), 'utf8').digest('hex');
}
