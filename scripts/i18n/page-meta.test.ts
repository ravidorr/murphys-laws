import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PAGE_META } from './page-meta.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ssg = readFileSync(path.join(root, 'web/scripts/ssg.ts'), 'utf8');
const unescape = (literal: string): string => literal.replace(/\\'/g, "'");

describe('PAGE_META', () => {
  it('covers every page in shared/content', () => {
    const files = readdirSync(path.join(root, 'shared/content')).filter((name) => name.endsWith('.md')).sort();
    assert.deepEqual(PAGE_META.map((page) => page.file).sort(), files);
  });

  it('matches CONTENT_PAGES in web/scripts/ssg.ts', () => {
    const block = ssg.slice(ssg.indexOf('const CONTENT_PAGES'), ssg.indexOf('type ApiFetch'));
    const entries = [...block.matchAll(/slug:\s*'([^']+)',\s*file:\s*'([^']+)',\s*title:\s*(.+?),\s*(?:headTitle:\s*'(?:[^'\\]|\\.)*',\s*)?description:\s*(.+?)(?:,\s*fullTitle: true)?\s*\}/gs)];
    assert.equal(entries.length, PAGE_META.length);
    for (const [index, entry] of entries.entries()) {
      const page = PAGE_META[index]!;
      assert.equal(entry[1], page.slug);
      assert.equal(entry[2], page.file);
      for (const [literal, expected] of [[entry[3]!.trim(), page.title], [entry[4]!.trim(), page.description]] as const) {
        // Either a quoted literal, or a reference to a constant that page-meta.ts imports.
        if (literal.startsWith("'")) assert.equal(unescape(literal.slice(1, -1)), expected, page.slug);
        else assert.match(literal, /^[A-Z_]+\.(title|description)$/, page.slug);
      }
    }
  });
});
