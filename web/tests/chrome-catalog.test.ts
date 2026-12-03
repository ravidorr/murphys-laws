import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUB_GROUPS } from '../../shared/i18n/hub-groups.ts';

const webRoot = path.resolve(__dirname, '..');
const catalogPath = path.resolve(webRoot, '../shared/content-i18n/chrome.en.json');
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf-8')) as Record<string, string>;

function filesUnder(dir: string, extensions: string[]): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(full, extensions);
    return extensions.some((extension) => entry.name.endsWith(extension)) ? [full] : [];
  });
}

const sources = [...filesUnder(path.join(webRoot, 'src'), ['.ts', '.html']), ...filesUnder(path.join(webRoot, 'scripts'), ['.ts']),
  // The language hub groups name their heading keys in shared code
  ...filesUnder(path.resolve(webRoot, '../shared/i18n'), ['.ts']).filter((file) => !file.endsWith('.test.ts'))];
// Comments do not count as a use: a key named only in a comment is unused
const withoutComments = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
const used = sources.map((file) => withoutComments(fs.readFileSync(file, 'utf-8'))).join('\n');

describe('the English chrome catalog', () => {
  it('has a non-empty string for every key, and only stable dotted keys', () => {
    for (const [key, value] of Object.entries(catalog)) {
      expect(key).toMatch(/^[a-z]+(\.[a-z_]+)+$/);
      expect(value.trim()).not.toBe('');
    }
  });

  it('has every heading key of the language hub groups (a missing key would show as the raw key)', () => {
    for (const { headingKey } of HUB_GROUPS) expect(Object.keys(catalog), headingKey).toContain(headingKey);
  });

  it('has no key that nothing reads (an unused key costs eight translations)', () => {
    for (const key of Object.keys(catalog)) {
      const asCall = used.includes(`'${key}'`) || used.includes(`"${key}"`) || used.includes(`\`${key}\``);
      const asAttribute = used.includes(`:${key}"`) || used.includes(`:${key};`);
      expect(asCall || asAttribute, key).toBe(true);
    }
  });

  it('is complete for every key the templates name, and the template English equals the catalog', () => {
    for (const file of filesUnder(path.join(webRoot, 'src'), ['.html'])) {
      const root = document.createElement('div');
      root.innerHTML = fs.readFileSync(file, 'utf-8');
      for (const element of root.querySelectorAll<HTMLElement>('[data-i18n]')) {
        const key = element.dataset['i18n']!;
        expect(catalog, `${file}: ${key}`).toHaveProperty(key);
        // The app replaces the whole content with text, so a child element would be lost
        expect(element.children.length, `${file}: ${key} has child elements`).toBe(0);
        expect(element.textContent!.trim(), `${file}: ${key}`).toBe(catalog[key]);
      }
      for (const element of root.querySelectorAll<HTMLElement>('[data-i18n-attrs]')) {
        for (const pair of element.dataset['i18nAttrs']!.split(';')) {
          const [attribute, key] = pair.split(':') as [string, string];
          expect(catalog, `${file}: ${key}`).toHaveProperty(key);
          expect(element.getAttribute(attribute), `${file}: ${key}`).toBe(catalog[key]);
        }
      }
    }
  });

  it('is complete for every key the code asks for', () => {
    for (const match of used.matchAll(/\bt\(\s*['"`]([a-z_.]+)['"`]/g)) expect(catalog, match[1]).toHaveProperty(match[1]!);
  });
});
