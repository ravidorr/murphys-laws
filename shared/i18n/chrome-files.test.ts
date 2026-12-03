import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkChrome, chromeSourceHashes, findStrayChromeFiles, chromeStatus, effectiveChromeStrings, readChromeEnglish, readChromeFiles } from './chrome-files.ts';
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

  it('reports a broken or non-string sidecar as an error, with no strings', () => {
    put('xx', 'chrome.json', formatChromeJson(good));
    put('xx', 'chrome.sources.json', '{');
    expect(readChromeFiles(root, ['xx'])[0]).toMatchObject({ strings: null, sources: null, error: expect.stringContaining('chrome.sources.json is not valid JSON') });
    put('xx', 'chrome.sources.json', '{"nav.home":3}');
    expect(readChromeFiles(root, ['xx'])[0]).toMatchObject({ strings: null, error: 'xx/chrome.sources.json: "nav.home" is not a string' });
  });

  it('reports a chrome.json that cannot be read as an error, not an exception', () => {
    fs.mkdirSync(path.join(root, 'xx', 'chrome.json'), { recursive: true });
    expect(readChromeFiles(root, ['xx'])[0]).toMatchObject({ dir: 'xx', strings: null, raw: null, error: expect.any(String) });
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
    // An allowlisted locale without a sidecar still uses what it has
    expect(effectiveChromeStrings(english, { strings: good, sources: null }, true)).toEqual(good);
  });
});

describe('checkChrome', () => {
  it('passes a complete, current catalog and ignores a draft locale without one', () => {
    expect(checkChrome({ ...context, files: files(good) })).toEqual([]);
    expect(checkChrome({ ...context, files: [] })).toEqual([{ file: 'xx/chrome.json', message: 'a live locale needs its interface strings (chrome.json)' }]);
    expect(checkChrome({ ...context, english: null, files: [] })).toEqual([]);
  });

  it('reports strings it cannot check when the English catalog is missing', () => {
    expect(checkChrome({ ...context, english: null, files: files(good) })).toEqual([{ file: 'xx/chrome.json', message: 'chrome.en.json is missing, so these strings cannot be checked' }]);
  });

  it('reports a sidecar with no chrome.json next to it', () => {
    const orphan = [{ dir: 'yy', strings: null, sources: chromeSourceHashes(english), raw: null }];
    expect(checkChrome({ ...context, files: [...files(good), ...orphan] })).toEqual([{ file: 'yy/chrome.sources.json', message: 'has no chrome.json next to it: remove it or import the strings again' }]);
  });

  it('finds chrome files in a directory that is not a locale', () => {
    expect(findStrayChromeFiles(path.join(root, 'none'), [])).toEqual([]);
    put('xx', 'chrome.json', '{}');
    put('typo', 'chrome.json', '{}');
    put('typo', 'chrome.sources.json', '{}');
    put('empty', 'about.md', '');
    fs.writeFileSync(path.join(root, 'loose.json'), '');
    expect(findStrayChromeFiles(root, ['xx'])).toEqual(['typo/chrome.json', 'typo/chrome.sources.json']);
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

  it('lets the allowlist suppress only a stale string, never a missing, extra or placeholder problem', () => {
    const stale = { ...chromeSourceHashes(english), 'nav.home': 'old' };
    const broken = { 'footer.version': 'Versión', extra: 'x' };
    const allowlist = { 'xx/chrome.json': '2026-12-01' };
    const messages = checkChrome({ ...context, files: files(broken, stale), allowlist }).map((problem) => problem.message);
    expect(messages).toEqual([
      'string "nav.home" is missing (the page falls back to English)',
      'string "extra" is not an English chrome string',
      'string "footer.version" does not keep the placeholders of the English text'
    ]);
  });

  it('keeps the allowlist for exactly 30 days', () => {
    const stale = { ...chromeSourceHashes(english), 'nav.home': 'old' };
    expect(checkChrome({ ...context, files: files(good, stale), allowlist: { 'xx/chrome.json': '2026-11-10' } })).toEqual([]);
    expect(checkChrome({ ...context, files: files(good, stale), allowlist: { 'xx/chrome.json': '2026-11-09' } })[0]!.message).toMatch(/older than 30 days/);
  });

  it('counts an empty translation as missing, for a live locale', () => {
    const messages = checkChrome({ ...context, files: files({ ...good, 'nav.home': '' }) }).map((problem) => problem.message);
    expect(messages).toEqual(['string "nav.home" is missing (the page falls back to English)']);
  });

  it('does not make a draft locale wait for a new English string, but still checks everything else about it', () => {
    const draft = (strings: Record<string, string>): ReturnType<typeof files> => [{ dir: 'yy', strings, sources: chromeSourceHashes(english), raw: formatChromeJson(strings) }];
    // "nav.home" is a new English string the draft has not been imported with: no problem
    expect(checkChrome({ ...context, files: [...files(good), ...draft({ 'footer.version': 'Versión: {version}' })] })).toEqual([]);
    // A live locale missing it fails
    expect(checkChrome({ ...context, files: files({ 'footer.version': 'Versión: {version}' }) }).map((problem) => problem.message)).toEqual(['string "nav.home" is missing (the page falls back to English)']);
    // A draft still may not carry extra strings, markup or a broken placeholder
    const messages = checkChrome({ ...context, files: [...files(good), ...draft({ 'nav.home': '<b>', 'footer.version': 'Versión', extra: 'x' })] }).map((problem) => problem.message);
    expect(messages).toEqual([
      'string "extra" is not an English chrome string',
      'string "nav.home" contains markup characters (< or >): interface strings are plain text',
      'string "footer.version" does not keep the placeholders of the English text'
    ]);
  });
});
