import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkChrome, chromeSourceHashes, chromeStatus, effectiveChromeStrings, readChromeEnglish, readChromeFiles } from './chrome-files.ts';
import { formatChromeJson } from './chrome.ts';
import type { Locale } from './locales.ts';

const xx: Locale = { code: 'xx', nativeName: 'Xxish', htmlLang: 'xx', ogLocale: 'xx_XX', hreflang: 'xx', status: 'live' };
const yy: Locale = { ...xx, code: 'yy', status: 'draft' };
const english = { 'nav.home': 'Home', 'footer.version': 'Version: {version}' };
const good = { 'nav.home': 'Inicio', 'footer.version': 'Versión: {version}' };

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-files-')); });
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

function put(dir: string, name: string, text: string): void {
  fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, dir, name), text);
}
const files = (strings: Record<string, string> | null, sources: Record<string, string> | null = chromeSourceHashes(english)) => [{
  dir: 'xx', strings, sources, raw: strings && formatChromeJson(strings)
}];
const context = { locales: [xx, yy], english, today: '2026-12-10' };

describe('reading', () => {
  it('reads the English catalog, or null when there is none', () => {
    expect(readChromeEnglish(root)).toBeNull();
    put('.', 'chrome.en.json', formatChromeJson(english));
    expect(readChromeEnglish(root)).toEqual(english);
  });

  it('rejects an English catalog that is not a flat string map', () => {
    put('.', 'chrome.en.json', '{');
    expect(() => readChromeEnglish(root)).toThrow(/not valid JSON/);
    put('.', 'chrome.en.json', '[]');
    expect(() => readChromeEnglish(root)).toThrow(/must be a JSON object/);
    put('.', 'chrome.en.json', '{"a":1}');
    expect(() => readChromeEnglish(root)).toThrow(/"a" is not a string/);
  });

  it('reads a locale catalog with its sidecar, and reports a broken file instead of throwing', () => {
    put('xx', 'chrome.json', formatChromeJson(good));
    put('xx', 'chrome.sources.json', formatChromeJson(chromeSourceHashes(english)));
    put('yy', 'chrome.json', '{');
    const [ok, broken, none] = readChromeFiles(root, ['xx', 'yy', 'zz']);
    expect(ok).toMatchObject({ dir: 'xx', strings: good, sources: chromeSourceHashes(english) });
    expect(broken).toMatchObject({ dir: 'yy', strings: null, error: expect.stringContaining('not valid JSON') });
    expect(none).toEqual({ dir: 'zz', strings: null, sources: null, raw: null });
    put('zz', 'chrome.json', formatChromeJson(good));
    expect(readChromeFiles(root, ['zz'])[0]).toMatchObject({ strings: good, sources: null });
  });
});

describe('status and effective strings', () => {
  it('finds missing, extra and stale keys', () => {
    const sources = { ...chromeSourceHashes(english), 'nav.home': 'old' };
    expect(chromeStatus(english, { strings: { 'nav.home': 'Inicio', other: 'x' }, sources })).toEqual({
      missing: ['footer.version'], extra: ['other'], stale: ['nav.home']
    });
    expect(chromeStatus(english, { strings: null, sources: null })).toEqual({ missing: ['nav.home', 'footer.version'], extra: [], stale: [] });
  });

  it('uses only current keys, unless the locale is allowlisted as stale', () => {
    const sources = { ...chromeSourceHashes(english), 'nav.home': 'old' };
    expect(effectiveChromeStrings(english, { strings: good, sources })).toEqual({ 'footer.version': good['footer.version'] });
    expect(effectiveChromeStrings(english, { strings: good, sources }, true)).toEqual(good);
    expect(effectiveChromeStrings(english, { strings: good, sources: null })).toEqual({});
    expect(effectiveChromeStrings(english, { strings: null, sources: null }, true)).toEqual({});
  });
});

describe('checkChrome', () => {
  it('passes a complete, current catalog and ignores a draft locale without one', () => {
    expect(checkChrome({ ...context, files: files(good) })).toEqual([]);
    expect(checkChrome({ ...context, files: [] })).toEqual([{ file: 'xx/chrome.json', message: 'a live locale needs its interface strings (chrome.json)' }]);
    expect(checkChrome({ ...context, english: null, files: [] })).toEqual([]);
  });

  it('reports a read error, a non-canonical file and a missing sidecar', () => {
    expect(checkChrome({ ...context, files: [{ dir: 'xx', strings: null, sources: null, raw: null, error: 'bad' }] })).toEqual([{ file: 'xx/chrome.json', message: 'bad' }]);
    const messages = checkChrome({ ...context, files: [{ dir: 'xx', strings: good, sources: null, raw: JSON.stringify(good) }] }).map((p) => p.message);
    expect(messages.some((m) => m.includes('canonical form'))).toBe(true);
    expect(messages.some((m) => m.includes('chrome.sources.json is missing'))).toBe(true);
  });

  it('reports missing, extra and placeholder-breaking strings', () => {
    const messages = checkChrome({ ...context, files: files({ 'footer.version': 'Versión', extra: 'x' }) }).map((p) => p.message);
    expect(messages).toContain('string "nav.home" is missing (the page falls back to English)');
    expect(messages).toContain('string "extra" is not an English chrome string');
    expect(messages).toContain('string "footer.version" does not keep the placeholders of the English text');
  });

  it('rejects markup in a string', () => {
    const messages = checkChrome({ ...context, files: files({ ...good, 'nav.home': '<img src=x>' }) }).map((p) => p.message);
    expect(messages).toEqual(['string "nav.home" contains markup characters (< or >): interface strings are plain text']);
  });

  it('reports a stale string like a stale page, with the allowlist grace period', () => {
    const stale = { ...chromeSourceHashes(english), 'nav.home': 'old' };
    const [problem] = checkChrome({ ...context, files: files(good, stale) });
    expect(problem!.message).toMatch(/^stale: the English text of 1 string\(s\) changed \(nav\.home\)/);
    const many = { ...english, a: '1', b: '2', c: '3' };
    const manyProblem = checkChrome({ ...context, english: many, files: files({ ...good, a: '1', b: '2', c: '3' }, {}) })[0]!;
    expect(manyProblem.message).toContain('nav.home, footer.version, a, ...');
    expect(checkChrome({ ...context, files: files(good, stale), allowlist: { 'xx/chrome.json': '2026-12-01' } })).toEqual([]);
    expect(checkChrome({ ...context, files: files(good, stale), allowlist: { 'xx/chrome.json': '2026-10-01' } })[0]!.message).toMatch(/older than 30 days/);
  });
});
