import { createHash } from 'node:crypto';

/**
 * The `source_hash` of an English page. This is a copy of `hashSourceText` in `shared/i18n/source-hash.ts` (plumbing
 * PR #470), so that the hashes written at export equal the ones `check-translations` computes. Replace this file with
 * an import of that module once the PR is merged.
 */
export const ARCHIVE_SIZE_PLACEHOLDER = '{{ARCHIVE_SIZE}}';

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

export function hashSourceText(markdown: string): string {
  return createHash('sha256').update(normalizeTranslatableText(markdown), 'utf8').digest('hex');
}
