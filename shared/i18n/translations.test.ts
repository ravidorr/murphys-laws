import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { serializeFrontMatter, type TranslationFrontMatter } from './front-matter.ts';
import type { Locale } from './locales.ts';
import { hashSourceText } from './source-hash.ts';
import {
  checkTranslations, describeSkippedTranslations, internalLinks, leftoverPlaceholders, readStaleAllowlist, readTranslationFiles, resolveTranslation,
  resolveTranslations, STALE_GRACE_DAYS, type EnglishPage, type TranslationContext, type TranslationFile
} from './translations.ts';

// A fixture locale that is not in the real list: the pipeline must handle it from the list alone.
const xx: Locale = { code: 'xx', nativeName: 'Xxish', htmlLang: 'xx-Latn', ogLocale: 'xx_XX', hreflang: 'xx-Latn', status: 'live' };
const draft: Locale = { ...xx, code: 'yy', status: 'draft' };

const english: EnglishPage[] = [
  { slug: 'about', file: 'about.md', raw: '# About\n\nSee [examples](/examples) now.\n' },
  { slug: 'examples/tech', file: 'examples-tech.md', raw: '# Tech\n\nText.\n' },
  { slug: 'examples', file: 'examples.md', raw: '# Examples\n\n{{ARCHIVE_SIZE}}\n' }
];

function frontMatter(overrides: Partial<TranslationFrontMatter> = {}, page: EnglishPage = english[0]!): TranslationFrontMatter {
  return {
    locale: 'xx', slug: page.slug, source_file: page.file, source_hash: hashSourceText(page.raw), source_version: '1.0.0',
    translated_by: 'Agency', reviewed_by: 'Reviewer', reviewed_on: '2026-12-01', native_reviewed_by: 'Native', native_reviewed_on: '2026-12-02', title: 'Titulo', description: 'Descripcion',
    ...overrides
  };
}

function file(overrides: Partial<TranslationFrontMatter> = {}, body = '# Hola\n', dir = 'xx', page: EnglishPage = english[0]!): TranslationFile {
  return { dir, fileName: page.file, raw: `${serializeFrontMatter(frontMatter(overrides, page))}${body}` };
}

const context = (overrides: Partial<TranslationContext> = {}): TranslationContext => ({ locales: [xx, draft], english, today: '2026-12-02', ...overrides });
const messages = (files: TranslationFile[], ctx = context()): string[] => checkTranslations(files, ctx).map((p) => `${p.file}: ${p.message}`);

describe('helpers', () => {
  it('finds leftover placeholders other than the archive size', () => {
    expect(leftoverPlaceholders('{{ARCHIVE_SIZE}} {{ ARCHIVE_SIZE }} {{TODO}} {{x y}}')).toEqual(['{{TODO}}', '{{x y}}']);
    expect(leftoverPlaceholders('none')).toEqual([]);
  });

  it('lists internal links without query, fragment or trailing slash, skipping external and protocol-relative ones', () => {
    expect(internalLinks('[a](/x/y?q=1#h) [b](/z/) [c](https://e.com) [d](//cdn.com/x) [e](/) [f](/a "t")')).toEqual(['/x/y', '/z', '/', '/a']);
  });
});

describe('resolveTranslation', () => {
  it('makes a live, reviewed, current page indexable', () => {
    expect(resolveTranslation(file(), context())).toMatchObject({ state: 'indexable', slug: 'about', locale: xx });
  });

  it('keeps a page of a draft locale noindex, whatever its review', () => {
    expect(resolveTranslation(file({ locale: 'yy' }, '# H', 'yy'), context())).toMatchObject({ state: 'noindex', reason: 'locale yy is draft' });
  });

  it('keeps a live page noindex while review is pending or the reviewer is blank', () => {
    expect(resolveTranslation(file({ reviewed_by: 'pending' }), context())).toMatchObject({ state: 'noindex', reason: 'review pending' });
    for (const missing of [{ native_reviewed_by: undefined }, { native_reviewed_on: undefined }, { native_reviewed_by: ' ' }]) {
      expect(resolveTranslation(file(missing), context())).toMatchObject({ state: 'noindex', reason: 'native review pending' });
    }
    expect(resolveTranslation(file({ reviewed_by: 'PENDING' }), context())?.state).toBe('noindex');
    expect(resolveTranslation(file({ reviewed_by: '' }), context())?.state).toBe('noindex');
  });

  it('skips directories that are not listed locales, and files without front matter, with an unknown page, a wrong locale or slug, or no title', () => {
    expect(resolveTranslation(file({}, '# H', 'qq'), context())).toBeNull();
    expect(resolveTranslation({ dir: 'xx', fileName: 'about.md', raw: '# no front matter' }, context())).toBeNull();
    expect(resolveTranslation(file({ source_file: 'nope.md' }), context())).toBeNull();
    expect(resolveTranslation(file({ locale: 'yy' }), context())).toBeNull();
    expect(resolveTranslation(file({ slug: 'other' }), context())).toBeNull();
    expect(resolveTranslation(file({ title: '' }), context())).toBeNull();
    expect(resolveTranslation(file({ description: '' }), context())).toBeNull();
  });

  it('falls back to the file name when source_file is absent', () => {
    const raw = file().raw.replace(/source_file: .*\n/, '');
    expect(resolveTranslation({ dir: 'xx', fileName: 'about.md', raw }, context())?.slug).toBe('about');
  });

  it('withdraws a stale page, unless an allowlist entry names it', () => {
    const stale = file({ source_hash: 'old' });
    expect(resolveTranslation(stale, context())).toMatchObject({ state: 'withdrawn' });
    expect(resolveTranslation(stale, context({ allowlist: { 'xx/about.md': '2026-12-01' } }))?.state).toBe('indexable');
    expect(resolveTranslation(stale, context({ allowlist: { 'xx/other.md': '2026-12-01' } }))?.state).toBe('withdrawn');
  });

  it('does not call a page stale after a reflow or a link change', () => {
    const page = { ...english[0]!, raw: '# About\n\nSee   [examples](/elsewhere)\nnow.\n' };
    expect(resolveTranslation(file(), context({ english: [page, ...english.slice(1)] }))?.state).toBe('indexable');
  });

  it('resolves a list of files, leaving out the ones that are skipped or withdrawn', () => {
    const files = [file(), file({}, '#', 'qq'), file({}, '# T', 'xx', english[1]!), file({ source_hash: 'old' }, '# S', 'xx', english[2]!)];
    expect(resolveTranslations(files, context()).map((r) => r.slug)).toEqual(['about', 'examples/tech']);
  });

  it('says why each file the build leaves out is left out', () => {
    const files = [file(), file({}, '#', 'qq'), file({ source_hash: 'old' }, '# S', 'xx', english[2]!)];
    expect(describeSkippedTranslations(files, context())).toEqual([
      expect.stringContaining('qq/about.md: skipped'),
      'xx/examples.md: withdrawn (stale: the English source changed)'
    ]);
  });
});

describe('checkTranslations', () => {
  it('passes a consistent translation, with a resolvable internal link', () => {
    const files = [file({}, '# Hola\n\n[ejemplos](/xx/examples) [ley](/law/12) [cats](/category/x) [en](/examples/tech) [inicio](/)\n'), file({}, '# E', 'xx', english[2]!)];
    expect(messages(files)).toEqual([]);
  });

  it('reports a directory that is not a listed locale', () => {
    expect(messages([file({}, '# H', 'qq')])[0]).toContain('is not a locale');
  });

  it('reports missing front matter', () => {
    expect(messages([{ dir: 'xx', fileName: 'about.md', raw: '# x' }])).toEqual(['xx/about.md: missing front matter']);
  });

  it('reports empty required fields, but not an empty reviewed_on, and unknown fields', () => {
    const raw = file({ title: '' }).raw.replace('---\n', '---\nextra: 1\n');
    const out = messages([{ dir: 'xx', fileName: 'about.md', raw }]);
    expect(out).toContain('xx/about.md: front matter field "title" is missing or empty');
    expect(out).toContain('xx/about.md: unknown front matter field "extra"');
    expect(messages([file({ reviewed_by: 'pending', reviewed_on: '' })])).toEqual([]);
  });

  it('reports locale, date and review mismatches', () => {
    expect(messages([file({ locale: 'yy' })])).toContain('xx/about.md: locale "yy" does not match its directory "xx"');
    expect(messages([file({ reviewed_on: '01/12/2026' })])).toContain('xx/about.md: reviewed_on must be YYYY-MM-DD or empty');
    expect(messages([file({ reviewed_on: '' })])).toContain('xx/about.md: a reviewed page needs reviewed_on');
  });

  it('requires the native reader, with a date, on every page of a live locale', () => {
    expect(messages([file({ native_reviewed_by: undefined, native_reviewed_on: undefined })])).toEqual([
      'xx/about.md: a page of the live locale xx needs native_reviewed_by',
      'xx/about.md: a page of the live locale xx needs native_reviewed_on'
    ]);
    expect(messages([file({ native_reviewed_by: '' })])).toEqual([
      'xx/about.md: native_reviewed_on needs native_reviewed_by',
      'xx/about.md: a page of the live locale xx needs native_reviewed_by'
    ]);
    expect(messages([file({ native_reviewed_on: '' })])).toEqual([
      'xx/about.md: a page read by a native speaker needs native_reviewed_on',
      'xx/about.md: a page of the live locale xx needs native_reviewed_on'
    ]);
    expect(messages([file({ native_reviewed_on: '02/12/2026' })])).toEqual(['xx/about.md: native_reviewed_on must be YYYY-MM-DD or empty']);
  });

  it('does not ask a draft locale for the native reader, but checks one that is given', () => {
    const draftFile = (overrides: Partial<TranslationFrontMatter> = {}) => file({ locale: 'yy', native_reviewed_by: undefined, native_reviewed_on: undefined, ...overrides }, '# Hola\n', 'yy');
    expect(messages([draftFile()])).toEqual([]);
    expect(messages([draftFile({ native_reviewed_by: 'Native' })])).toEqual(['yy/about.md: a page read by a native speaker needs native_reviewed_on']);
  });

  it('reports an unknown source file, a wrong file name and a wrong slug', () => {
    expect(messages([file({ source_file: 'nope.md' })])[0]).toContain('source_file "nope.md" is not an English content page');
    const renamed = { ...file(), fileName: 'renamed.md' };
    expect(messages([renamed])).toContain('xx/renamed.md: file name must equal source_file "about.md"');
    expect(messages([file({ slug: 'other' })])).toContain('xx/about.md: slug "other" must be "about"');
  });

  it('does not repeat the source file error when source_file is absent', () => {
    const raw = file().raw.replace(/source_file: .*\n/, '');
    expect(messages([{ dir: 'xx', fileName: 'about.md', raw }])).toEqual(['xx/about.md: front matter field "source_file" is missing or empty']);
  });

  it('fails a stale translation unless allowlisted, and flags an expired allowlist entry', () => {
    const stale = file({ source_hash: 'old' });
    expect(messages([stale])[0]).toContain('stale: the English source changed');
    expect(messages([stale], context({ allowlist: { 'xx/about.md': '2026-12-01' } }))).toEqual([]);
    expect(messages([stale], context({ allowlist: { 'xx/about.md': '2026-01-01' } }))[0]).toContain('older than 30 days');
    const edge = new Date(Date.parse('2026-12-02') - STALE_GRACE_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(messages([stale], context({ allowlist: { 'xx/about.md': edge } }))).toEqual([]);
  });

  it('rejects an allowlist date that is malformed or in the future, so an entry cannot outlive the rule', () => {
    const stale = file({ source_hash: 'old' });
    expect(messages([stale], context({ allowlist: { 'xx/about.md': 'soon' } }))).toContain('xx/about.md: allowlist date must be a past or present YYYY-MM-DD');
    expect(messages([stale], context({ allowlist: { 'xx/about.md': '2999-01-01' } }))).toContain('xx/about.md: allowlist date must be a past or present YYYY-MM-DD');
  });

  it('reports an allowlist entry for a file that does not exist', () => {
    expect(messages([], context({ allowlist: { 'xx/ghost.md': '2026-12-01' } }))).toEqual(['xx/ghost.md: allowlist entry names a translation that does not exist']);
  });

  it('reports leftover placeholders in the body, title and description, but not the archive size', () => {
    expect(messages([file({ title: '{{TITLE}}' }, '# H {{ARCHIVE_SIZE}} {{TODO}}')])).toEqual([
      'xx/about.md: leftover placeholder {{TITLE}} (only {{ARCHIVE_SIZE}} is allowed)',
      'xx/about.md: leftover placeholder {{TODO}} (only {{ARCHIVE_SIZE}} is allowed)'
    ]);
  });

  it('does not accept a link to a translated page the build withdraws or skips', () => {
    const withdrawn = file({ source_hash: 'old' }, '# S', 'xx', english[1]!);
    const out = messages([file({}, '[a](/xx/examples/tech)'), withdrawn], context({ allowlist: { 'xx/examples-tech.md': '2026-12-01' } }));
    expect(out).toEqual([]);
    const outWithdrawn = messages([file({}, '[a](/xx/examples/tech)'), withdrawn]);
    expect(outWithdrawn).toContain('xx/about.md: internal link /xx/examples/tech does not resolve');
  });

  it('reports internal links that resolve to nothing, in English and in a locale', () => {
    const out = messages([file({}, '[a](/nowhere) [b](/xx/missing) [c](/yy/about) [d](/xx/about)')]);
    expect(out).toEqual([
      'xx/about.md: internal link /nowhere does not resolve',
      'xx/about.md: internal link /xx/missing does not resolve',
      'xx/about.md: internal link /yy/about does not resolve'
    ]);
  });
});

describe('reading the content directory', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-')); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  it('reads markdown files per locale directory in a stable order, ignoring other files', () => {
    fs.mkdirSync(path.join(root, 'xx'));
    fs.mkdirSync(path.join(root, 'aa'));
    fs.writeFileSync(path.join(root, 'xx/b.md'), 'B');
    fs.writeFileSync(path.join(root, 'xx/a.md'), 'A');
    fs.writeFileSync(path.join(root, 'xx/notes.txt'), 'no');
    fs.writeFileSync(path.join(root, 'aa/c.md'), 'C');
    fs.writeFileSync(path.join(root, 'README.md'), 'readme');
    expect(readTranslationFiles(root).map((f) => `${f.dir}/${f.fileName}`)).toEqual(['aa/c.md', 'xx/a.md', 'xx/b.md']);
  });

  it('returns nothing for a missing directory', () => {
    expect(readTranslationFiles(path.join(root, 'absent'))).toEqual([]);
  });

  it('names the file when the allowlist is not valid JSON', () => {
    fs.writeFileSync(path.join(root, 'stale-allowlist.json'), '{oops');
    expect(() => readStaleAllowlist(root)).toThrow(/stale-allowlist\.json is not valid JSON/);
  });

  it('reads the stale allowlist, and an empty one when there is no file', () => {
    expect(readStaleAllowlist(root)).toEqual({});
    fs.writeFileSync(path.join(root, 'stale-allowlist.json'), '{"xx/a.md":"2026-12-01"}');
    expect(readStaleAllowlist(root)).toEqual({ 'xx/a.md': '2026-12-01' });
  });
});
