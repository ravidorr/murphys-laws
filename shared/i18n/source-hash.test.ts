import { describe, expect, it } from 'vitest';
import { ARCHIVE_SIZE_PLACEHOLDER, hashSourceText, normalizeTranslatableText } from './source-hash.ts';

describe('source hash', () => {
  it('collapses whitespace and line endings', () => {
    expect(normalizeTranslatableText('  A   b\r\n\r\nc\t d ')).toBe('A b c d');
  });

  it('ignores link and image URLs but keeps their text', () => {
    expect(normalizeTranslatableText('See [the page](/examples?x=1) and ![alt](/img/a.png).')).toBe('See [the page] and ![alt].');
    expect(normalizeTranslatableText('Go <https://example.com/x> now')).toBe('Go now');
    expect(normalizeTranslatableText('Intro\n\n[ref]: https://example.com "t"\n\nEnd')).toBe('Intro End');
  });

  it('treats the archive size placeholder as a fixed token whatever its spacing', () => {
    expect(normalizeTranslatableText('{{ ARCHIVE_SIZE }} entries')).toBe(`${ARCHIVE_SIZE_PLACEHOLDER} entries`);
  });

  it('is stable across reflows, URL changes and placeholder spacing, and changes with the prose', () => {
    const base = hashSourceText('# Title\n\nA [link](/a) with {{ARCHIVE_SIZE}}.');
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSourceText('# Title\n\nA   [link](/b)\nwith {{ ARCHIVE_SIZE }}.')).toBe(base);
    expect(hashSourceText('# Title\n\nA [link](/a) with {{ARCHIVE_SIZE}}!')).not.toBe(base);
    expect(hashSourceText('# Title\n\nA [other](/a) with {{ARCHIVE_SIZE}}.')).not.toBe(base);
  });
});
