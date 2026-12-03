import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { buildLocaleDocument, exportXliff, loadSourcePages, readChromeStrings } from './export.ts';
import { chromeSourceHashes } from '../../shared/i18n/chrome-files.ts';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import { importXliff } from './import.ts';
import { BATCH_LOCALES, findLocale } from './locales.ts';
import { PAGE_META } from './page-meta.ts';
import { buildXliff, parseXliff, propValue } from './xliff.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const realContent = path.join(root, 'shared/content');
const realChrome = path.join(root, 'shared/content-i18n/chrome.en.json');
const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'i18n-'));
  dirs.push(dir);
  return dir;
};
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const normalise = (text: string): string => text.replace(/\s+/g, ' ').trim();

describe('locales and hash', () => {
  it('lists the eight batch locales with their hreflang codes', () => {
    assert.deepEqual(BATCH_LOCALES.map((l) => l.code), ['zh', 'es', 'id', 'pt', 'fr', 'ja', 'ru', 'de']);
    assert.equal(findLocale('zh').xliffLanguage, 'zh-Hans');
    // A language added to shared/i18n/locales.ts needs its English name in scripts/i18n/locales.ts.
    assert.ok(BATCH_LOCALES.every((l) => typeof l.name === 'string' && l.name.length > 0));
    assert.throws(() => findLocale('xx'), /Unknown locale "xx"/);
  });

  it('hashes whitespace-normalised prose and ignores link URLs', () => {
    assert.equal(hashSourceText('A  [link](/a)\r\n\n text'), hashSourceText('A [link](/b) text '));
    assert.equal(hashSourceText('![img](/a.png) <https://x.test> {{ ARCHIVE_SIZE }}'), hashSourceText('![img](/b.png) {{ARCHIVE_SIZE}}'));
    assert.notEqual(hashSourceText('A [link](/a) text'), hashSourceText('A [link](/a) other'));
    assert.match(hashSourceText('x'), /^[0-9a-f]{64}$/);
  });
});

describe('export', () => {
  it('writes one deterministic XLIFF per locale for every page in shared/content', () => {
    const a = tmp();
    const b = tmp();
    const written = exportXliff({ contentDir: realContent, chrome: null }, a);
    exportXliff({ contentDir: realContent, chrome: null }, b);
    assert.deepEqual(written.map((file) => path.basename(file)), BATCH_LOCALES.map((l) => `${l.code}.xlf`));
    for (const file of readdirSync(a)) assert.equal(readFileSync(path.join(a, file), 'utf8'), readFileSync(path.join(b, file), 'utf8'));
    const doc = parseXliff(readFileSync(path.join(a, 'zh.xlf'), 'utf8'));
    assert.equal(doc.sourceLanguage, 'en');
    assert.equal(doc.targetLanguage, 'zh-Hans');
    assert.equal(doc.files.length, 19);
    assert.deepEqual(doc.files.map((f) => propValue(f, 'slug')), PAGE_META.map((p) => p.slug));
    for (const file of doc.files) {
      assert.deepEqual(file.units.slice(0, 2).map((u) => u.id), ['meta.title', 'meta.description']);
      assert.match(propValue(file, 'source_hash')!, /^[0-9a-f]{64}$/);
      assert.ok(propValue(file, 'source_version'));
      assert.ok(file.units.every((unit) => unit.state === 'needs-translation' && unit.target === ''));
    }
  });

  it('exports only the requested locales', () => {
    const out = tmp();
    exportXliff({ contentDir: realContent, chrome: null }, out, ['es']);
    assert.deepEqual(readdirSync(out), ['es.xlf']);
  });

  it('puts no markdown syntax into translatable text', () => {
    const doc = buildLocaleDocument('es', loadSourcePages(realContent), null);
    for (const file of doc.files) {
      for (const unit of file.units) {
        const text = unit.source.replace(/<(ph|bpt|ept)\b[^>]*>[^<]*<\/\1>/g, '').replace(/<\/?g\b[^>]*>/g, '');
        assert.doesNotMatch(text, /\]\(|`|\*\*|\{\{/, `${file.original} ${unit.id}: ${text}`);
      }
    }
  });

  it('refuses a returned page whose title source was altered', () => {
    const doc = buildLocaleDocument('es', loadSourcePages(realContent), null);
    for (const file of doc.files) for (const unit of file.units) { unit.target = unit.source; unit.state = 'translated'; }
    const title = doc.files[0]!.units[0]!;
    title.source += '<ph id="9" ctype="x-placeholder">{{INJECTED}}</ph>';
    title.target += '<ph id="9"/>';
    const out = tmp();
    const report = importXliff(buildXliff(doc), { outDir: out, contentDir: realContent, translatedBy: 't', reviewedBy: 'pending', reviewedOn: '' });
    assert.equal(report.refused.length, 1);
    assert.match(report.refused[0]!.reasons.join('|'), /meta\.title: the <source> differs/);
    assert.equal(report.written.length, PAGE_META.length - 1);
  });

  it('includes the chrome strings when given', () => {
    const doc = buildLocaleDocument('fr', [], { 'nav.home': 'Home', 'nav.count': 'Showing {count} of %s' });
    assert.equal(doc.files[0]!.original, 'chrome.json');
    assert.deepEqual(doc.files[0]!.units.map((u) => u.id), ['chrome.nav.home', 'chrome.nav.count']);
    assert.match(doc.files[0]!.units[1]!.source, /<ph id="1" ctype="x-placeholder">\{count\}<\/ph>/);
    assert.match(propValue(doc.files[0]!, 'source_hash')!, /^[0-9a-f]{64}$/);
  });

  it('reads the chrome JSON, or nothing when it does not exist', () => {
    const dir = tmp();
    assert.equal(readChromeStrings(path.join(dir, 'missing.json')), null);
    writeFileSync(path.join(dir, 'ok.json'), '{"a":"A"}');
    assert.deepEqual(readChromeStrings(path.join(dir, 'ok.json')), { a: 'A' });
    writeFileSync(path.join(dir, 'array.json'), '[]');
    assert.throws(() => readChromeStrings(path.join(dir, 'array.json')), /must be a JSON object/);
    writeFileSync(path.join(dir, 'null.json'), 'null');
    assert.throws(() => readChromeStrings(path.join(dir, 'null.json')), /must be a JSON object/);
    writeFileSync(path.join(dir, 'nested.json'), '{"a":{"b":"c"}}');
    assert.throws(() => readChromeStrings(path.join(dir, 'nested.json')), /"a" is not a string/);
  });

  it('refuses a content directory with an unlisted page or a missing version', () => {
    const dir = tmp();
    for (const meta of PAGE_META) writeFileSync(path.join(dir, meta.file), `# ${meta.slug}\n`);
    const versions = Object.fromEntries(PAGE_META.map((meta) => [meta.slug, { version: '1.0.0' }]));
    writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(versions));
    assert.equal(loadSourcePages(dir).length, 19);
    writeFileSync(path.join(dir, 'new-page.md'), '# New\n');
    assert.throws(() => loadSourcePages(dir), /No page title\/description for new-page\.md/);
    rmSync(path.join(dir, 'new-page.md'));
    delete versions.about;
    writeFileSync(path.join(dir, 'metadata.json'), JSON.stringify(versions));
    assert.throws(() => loadSourcePages(dir), /no version for "about"/);
  });
});

describe('acceptance: export, then import with target = source, reproduces the English files', () => {
  it('for every file in shared/content, in every locale', () => {
    const out = tmp();
    const chromeEnglish = readChromeStrings(realChrome)!;
    exportXliff({ contentDir: realContent, chrome: chromeEnglish }, out);
    for (const locale of BATCH_LOCALES) {
      const doc = parseXliff(readFileSync(path.join(out, `${locale.code}.xlf`), 'utf8'));
      for (const file of doc.files) {
        for (const unit of file.units) {
          unit.target = unit.source;
          unit.state = 'translated';
        }
      }
      const i18nDir = path.join(tmp(), 'content-i18n');
      const report = importXliff(buildXliff(doc), { outDir: i18nDir, contentDir: realContent, chromeEnglish, translatedBy: 'test', reviewedBy: 'pending', reviewedOn: '' });
      assert.deepEqual(report.refused, []);
      assert.deepEqual(report.stale, []);
      assert.ok(report.written.some((file) => path.basename(file) === 'chrome.sources.json'));
      assert.equal(report.written.filter((file) => path.basename(file) === 'chrome.json').length, 1);
      assert.equal(report.written.filter((file) => PAGE_META.some((meta) => meta.file === path.basename(file))).length, PAGE_META.length);
      for (const meta of PAGE_META) {
        const imported = readFileSync(path.join(i18nDir, locale.code, meta.file), 'utf8');
        const [, front, body] = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(imported)!;
        const english = readFileSync(path.join(realContent, meta.file), 'utf8');
        assert.equal(normalise(body!), normalise(english), meta.file);
        assert.equal(body, english, `${meta.file} is not byte-identical`);
        const fields = load(front!) as Record<string, unknown>;
        assert.deepEqual(Object.keys(fields), ['locale', 'slug', 'source_file', 'source_hash', 'source_version', 'translated_by', 'reviewed_by', 'reviewed_on', 'title', 'description']);
        assert.equal(fields.locale, locale.code);
        assert.equal(fields.source_hash, hashSourceText(english));
        assert.equal(fields.title, meta.title);
        assert.equal(fields.description, meta.description);
        assert.equal(fields.reviewed_by, 'pending');
        assert.equal(fields.reviewed_on, null);
      }
      // The English catalog survives the round trip byte for byte, and each string records the English it came from
      assert.equal(readFileSync(path.join(i18nDir, locale.code, 'chrome.json'), 'utf8'), readFileSync(realChrome, 'utf8'));
      assert.deepEqual(JSON.parse(readFileSync(path.join(i18nDir, locale.code, 'chrome.sources.json'), 'utf8')), chromeSourceHashes(chromeEnglish));
    }
  });

  it('names each translated file after its English source file, as check-translations expects', () => {
    const out = tmp();
    exportXliff({ contentDir: realContent, chrome: null }, out, ['de']);
    const doc = parseXliff(readFileSync(path.join(out, 'de.xlf'), 'utf8'));
    for (const unit of doc.files.flatMap((f) => f.units)) {
      unit.target = unit.source;
      unit.state = 'translated';
    }
    const i18nDir = tmp();
    importXliff(buildXliff(doc), { outDir: i18nDir, contentDir: realContent, translatedBy: 't', reviewedBy: 'pending', reviewedOn: '' });
    assert.deepEqual(readdirSync(path.join(i18nDir, 'de')).sort(), PAGE_META.map((m) => m.file).sort());
    assert.match(readFileSync(path.join(i18nDir, 'de', 'examples-work.md'), 'utf8'), /^slug: examples\/work$/m);
  });
});
