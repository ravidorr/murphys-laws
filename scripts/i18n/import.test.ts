import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { chromeSourceHashes } from '../../shared/i18n/chrome-files.ts';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import { importXliff, quoteIfNeeded, type ImportOptions } from './import.ts';
import { buildXliff, META_NOTE_PREFIX, type XliffDocument, type XliffFile, type XliffUnit } from './xliff.ts';
import { parsePage } from './segments.ts';

const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'i18n-import-'));
  dirs.push(dir);
  return dir;
};
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const ENGLISH = '# Hello world\n\nSee [the page](/x) for **details**.\n\n| Name | Value |\n|---|---|\n| Speed | 42 |\n';

function setup(): { options: ImportOptions; file: (patch?: (units: Record<string, XliffUnit>, file: XliffFile) => void) => XliffDocument } {
  const contentDir = tmp();
  writeFileSync(path.join(contentDir, 'hello.md'), ENGLISH);
  const options: ImportOptions = { outDir: path.join(tmp(), 'out'), contentDir, translatedBy: 'service', reviewedBy: 'pending', reviewedOn: '' };
  const { skeleton, segments } = parsePage(ENGLISH);
  const unit = (id: string, source: string, target: string): XliffUnit => ({ id, source, target, state: 'translated', notes: [] });
  return {
    options,
    file(patch) {
      const file: XliffFile = {
        original: 'hello.md',
        datatype: 'x-markdown',
        props: [['slug', 'hello'], ['source_file', 'hello.md'], ['source_hash', hashSourceText(ENGLISH)], ['source_version', '1.0.0']],
        skeleton: JSON.stringify(skeleton),
        notes: [],
        units: [
          unit('meta.title', 'Hello', 'Hola'),
          unit('meta.description', "Murphy's page", "La página de Murphy: ¡hola!"),
          ...segments.map((segment) => unit(segment.id, segment.xml, segment.xml.replace('Hello world', 'Hola mundo'))),
        ],
      };
      patch?.(Object.fromEntries(file.units.map((u) => [u.id, u])), file);
      return { sourceLanguage: 'en', targetLanguage: 'es', files: [file] };
    },
  };
}

const run = (doc: XliffDocument, options: ImportOptions) => importXliff(buildXliff(doc), options);

describe('import', () => {
  it('writes the front matter with the hash and version from the XLIFF, and the translated body', () => {
    const { options, file } = setup();
    const report = run(file(), { ...options, reviewedBy: 'Ana López', reviewedOn: '2026-12-20', translatedBy: 'Acme Translations' });
    assert.deepEqual(report.refused, []);
    assert.equal(report.locale, 'es');
    const written = readFileSync(report.written[0]!, 'utf8');
    assert.equal(
      written,
      `---\nlocale: es\nslug: hello\nsource_file: hello.md\nsource_hash: ${hashSourceText(ENGLISH)}\nsource_version: 1.0.0\n` +
        'translated_by: Acme Translations\nreviewed_by: Ana López\nreviewed_on: 2026-12-20\ntitle: Hola\n' +
        `description: "La página de Murphy: ¡hola!"\n---\n\n${ENGLISH.replace('Hello world', 'Hola mundo')}`,
    );
  });

  it('defaults to reviewed_by: pending with an empty reviewed_on', () => {
    const { options, file } = setup();
    const written = readFileSync(run(file(), options).written[0]!, 'utf8');
    assert.match(written, /\nreviewed_by: pending\nreviewed_on:\ntitle:/);
  });

  it('copies source_hash from the XLIFF, not from the current English, and reports drift', () => {
    const { options, file } = setup();
    writeFileSync(path.join(options.contentDir, 'hello.md'), `${ENGLISH}\nA new paragraph.\n`);
    const refused = run(file(), options);
    assert.deepEqual(refused.written, []);
    assert.match(refused.refused[0]!.reasons[0]!, /nothing was written \(use --allow-stale/);
    const report = run(file(), { ...options, allowStale: true });
    assert.equal(report.written.length, 1);
    assert.match(readFileSync(report.written[0]!, 'utf8'), new RegExp(`source_hash: ${hashSourceText(ENGLISH)}`));
    assert.deepEqual(report.stale.map((s) => s.file), ['hello.md']);
    assert.match(report.stale[0]!.reason, /changed since the export/);
  });

  it('reports an English page that no longer exists', () => {
    const { options, file } = setup();
    rmSync(path.join(options.contentDir, 'hello.md'));
    assert.match(run(file(), options).stale[0]!.reason, /no longer exists/);
  });

  it('refuses a page whose targets are empty or still needs-translation, and writes nothing for it', () => {
    const { options, file } = setup();
    const report = run(
      file((units) => {
        units.u0001!.target = '   ';
        units.u0002!.state = 'needs-translation';
        units['meta.title']!.state = 'new';
      }),
      options,
    );
    assert.deepEqual(report.written, []);
    assert.equal(report.refused[0]!.file, 'hello.md');
    assert.deepEqual(report.refused[0]!.reasons.map((r) => r.split(':')[0]).sort(), ['meta.title', 'u0001', 'u0002']);
    assert.match(report.refused[0]!.reasons.join('|'), /empty target/);
    assert.match(report.refused[0]!.reasons.join('|'), /state is needs-translation/);
  });

  it('refuses a missing unit, changed tags and a broken fragment', () => {
    const { options, file } = setup();
    const report = run(
      file((units, f) => {
        f.units = f.units.filter((u) => u.id !== 'meta.description');
        units.u0002!.target = 'Ver la página para detalles.';
      }),
      options,
    );
    const reasons = report.refused[0]!.reasons.join('|');
    assert.match(reasons, /meta\.description: missing from the file/);
    assert.match(reasons, /u0002: missing tag/);
    assert.throws(() => importXliff(buildXliff(file()).replace('Hola', 'Hola <g>'), options), /Malformed XML/);
  });

  it('refuses a table cell that contains a pipe', () => {
    const { options, file } = setup();
    const report = run(file((units) => { units.u0004!.target = 'a | b'; }), options);
    assert.match(report.refused[0]!.reasons.join('|'), /table cell must not contain "\|"/);
    const escaped = run(file((units) => { units.u0004!.target = 'a \\| b'; }), options);
    assert.deepEqual(escaped.refused, []);
  });

  it('collapses line breaks a translator added to a single-line unit', () => {
    const { options, file } = setup();
    const report = run(file((units) => { units.u0001!.target = 'Hola\n   mundo'; }), options);
    assert.match(readFileSync(report.written[0]!, 'utf8'), /^# Hola mundo$/m);
  });

  it('keeps line breaks of a multi-line unit', () => {
    const { options, file } = setup();
    const report = run(
      file((units, f) => {
        const source = 'line one\nline two';
        units.u0001!.source = source;
        units.u0001!.target = 'linea uno\nlinea dos';
        f.props = f.props.map(([key, value]) => (key === 'source_hash' ? [key, 'older-hash'] : [key, value]));
        f.skeleton = JSON.stringify([{ u: 'u0001', k: 'paragraph' }]);
        f.units = f.units.filter((u) => ['meta.title', 'meta.description', 'u0001'].includes(u.id));
      }),
      { ...options, allowStale: true },
    );
    assert.ok(readFileSync(report.written[0]!, 'utf8').endsWith('\n\nlinea uno\nlinea dos'));
  });

  it('counts units still at needs-review-translation but imports them', () => {
    const { options, file } = setup();
    const report = run(file((units) => { units.u0001!.state = 'needs-review-translation'; }), options);
    assert.equal(report.unconfirmed, 1);
    assert.equal(report.written.length, 1);
  });

  it('refuses a file without export properties or skeleton', () => {
    const { options, file } = setup();
    const noProps = run(file((_units, f) => { f.props = []; }), options);
    assert.match(noProps.refused[0]!.reasons[0]!, /export properties/);
    writeFileSync(path.join(options.contentDir, 'hello.md'), 'changed\n');
    const badSkeleton = run(file((_units, f) => { f.skeleton = '{nope'; }), options);
    assert.match(badSkeleton.refused[0]!.reasons[0]!, /skeleton is missing or damaged/);
  });

  it('refuses a document with an unknown target language', () => {
    const { options, file } = setup();
    assert.throws(() => run({ ...file(), targetLanguage: 'xx' }, options), /Unknown target-language "xx"/);
    assert.equal(run({ ...file(), targetLanguage: 'ES' }, options).locale, 'es');
  });

  it('reads the export properties from the JSON note when the tool dropped the property group', () => {
    const { options, file } = setup();
    const doc = file((_units, f) => {
      f.notes = [`${META_NOTE_PREFIX}${JSON.stringify(Object.fromEntries(f.props))}`];
      f.props = [];
    });
    assert.deepEqual(run(doc, options).refused, []);
    const damaged = file((_units, f) => {
      f.notes = [`${META_NOTE_PREFIX}{nope`];
      f.props = [];
    });
    assert.match(run(damaged, options).refused[0]!.reasons[0]!, /export properties/);
  });

  it('rebuilds a dropped skeleton while the English page is unchanged, and refuses when it changed', () => {
    const { options, file } = setup();
    const dropped = file((_units, f) => { f.skeleton = null; });
    const report = run(dropped, options);
    assert.deepEqual(report.refused, []);
    assert.ok(readFileSync(report.written[0]!, 'utf8').endsWith(`\n${ENGLISH.replace('Hello world', 'Hola mundo')}`));
    writeFileSync(path.join(options.contentDir, 'hello.md'), `${ENGLISH}More.\n`);
    assert.match(run(dropped, options).refused[0]!.reasons[0]!, /changed since the export/);
    rmSync(path.join(options.contentDir, 'hello.md'));
    assert.match(run(dropped, options).refused[0]!.reasons[0]!, /changed since the export/);
  });

  it('refuses a source_file that is not a plain file name', () => {
    const { options, file } = setup();
    const report = run(file((_units, f) => { f.props = f.props.map(([k, v]) => [k, k === 'source_file' ? '../../etc/x.md' : v]); }), options);
    assert.match(report.refused[0]!.reasons[0]!, /not a plain file name/);
    assert.deepEqual(report.written, []);
  });

  describe('chrome strings', () => {
    const chromeDoc = (patch?: (units: XliffUnit[]) => void): XliffDocument => {
      const units: XliffUnit[] = [
        { id: 'chrome.nav.home', source: 'Home', target: 'Inicio', state: 'translated', notes: [] },
        { id: 'chrome.count', source: 'Showing <ph id="1" ctype="x-placeholder">{n}</ph>', target: 'Mostrando <ph id="1">{n}</ph>', state: 'needs-review-translation', notes: [] },
      ];
      patch?.(units);
      return { sourceLanguage: 'en', targetLanguage: 'es', files: [{ original: 'chrome.json', datatype: 'x-json', props: [], skeleton: null, notes: [], units }] };
    };

    it('writes chrome.json', () => {
      const { options } = setup();
      const report = run(chromeDoc(), options);
      assert.deepEqual(JSON.parse(readFileSync(report.written[0]!, 'utf8')), { 'nav.home': 'Inicio', count: 'Mostrando {n}' });
      assert.equal(report.unconfirmed, 1);
      assert.match(report.warnings[0]!, /no chrome\.en\.json, so chrome\.sources\.json was removed/);
    });

    it('records the English each string was made from, when the English catalog is known', () => {
      const { options } = setup();
      const english = { 'nav.home': 'Home', count: 'Showing {n}' };
      const report = run(chromeDoc(), { ...options, chromeEnglish: english });
      assert.deepEqual(report.written.map((file) => path.basename(file)), ['chrome.json', 'chrome.sources.json']);
      assert.deepEqual(JSON.parse(readFileSync(report.written[1]!, 'utf8')), chromeSourceHashes(english));
      assert.deepEqual(report.warnings, []);
    });

    it('removes an older sidecar when there is no English catalog, so it cannot vouch for new strings', () => {
      const { options } = setup();
      const english = { 'nav.home': 'Home', count: 'Showing {n}' };
      const first = run(chromeDoc(), { ...options, chromeEnglish: english });
      const sidecar = first.written[1]!;
      assert.ok(existsSync(sidecar));
      run(chromeDoc(), options);
      assert.ok(!existsSync(sidecar));
    });

    it('refuses a translation that changes the {placeholders} of the English text', () => {
      const { options } = setup();
      const english = { 'nav.home': 'Home', count: 'Showing {n}' };
      const report = run(chromeDoc((units) => { units[1]!.target += ' {extra}'; }), { ...options, chromeEnglish: english });
      assert.match(report.refused[0]!.reasons.join('|'), /chrome\.count: does not keep the \{placeholders\} of the English text/);
    });

    it('refuses a chrome file whose <source> differs from the current chrome.en.json, and writes nothing, the sidecar included', () => {
      const { options } = setup();
      const english = { 'nav.home': 'Home (edited since the export)', count: 'Showing {n}' };
      const report = run(chromeDoc(), { ...options, chromeEnglish: english });
      assert.equal(report.refused.length, 1);
      assert.match(report.refused[0]!.reasons.join('|'), /chrome\.nav\.home: the <source> differs/);
      assert.deepEqual(report.written, []);
      assert.ok(!existsSync(path.join(options.outDir, 'es', 'chrome.json')));
      assert.ok(!existsSync(path.join(options.outDir, 'es', 'chrome.sources.json')));
    });

    it('refuses the chrome file when a string is untranslated', () => {
      const { options } = setup();
      const report = run(chromeDoc((units) => { units[0]!.target = ''; }), options);
      assert.deepEqual(report.written, []);
      assert.match(report.refused[0]!.reasons[0]!, /chrome\.nav\.home: empty target/);
    });
  });

  describe('hostile or damaged returns', () => {
    const reasonsOf = (patch: (units: Record<string, XliffUnit>, f: XliffFile) => void): string => {
      const { options, file } = setup();
      const report = run(file(patch), options);
      assert.deepEqual(report.written, []);
      return report.refused.flatMap((refusal) => refusal.reasons).join('|');
    };

    it('refuses text that would add HTML, brackets, emphasis or a list start', () => {
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola &lt;img src=x onerror=alert(1)&gt;'; }), /adds a "<"/);
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola [x](http://e)'; }), /adds a "\["/);
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola *x*'; }), /adds a "\*"/);
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola `x`'; }), /adds a "`"/);
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola &gt; x'; }), /adds a ">"/);
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola ]'; }), /adds a "\]"/);
      assert.match(reasonsOf((u) => { u.u0001!.target = '# Hola'; }), /heading, list or quote start/);
    });

    it('refuses a "!" placed right before a link, which would make it an image', () => {
      const { options, file } = setup();
      const before = readFileSync(path.join(options.contentDir, 'hello.md'), 'utf8');
      assert.ok(before.includes('[the page]'));
      const bad = run(file((u) => { u.u0002!.target = 'Ver!<bpt id="1">[</bpt>la página<ept id="1">](/x)</ept> <g id="2" ctype="bold">más</g>.'; }), options);
      assert.match(bad.refused[0]!.reasons.join('|'), /right before a link/);
      const nested = run(file((u) => { u.u0002!.target = 'Ver <g id="2" ctype="bold">más!<bpt id="1">[</bpt>la página<ept id="1">](/x)</ept></g>.'; }), options);
      assert.match(nested.refused[0]!.reasons.join('|'), /right before a link/);
      const fine = run(file((u) => { u.u0002!.target = '¡Ver! <bpt id="1">[</bpt>la página<ept id="1">](/x)</ept> <g id="2" ctype="bold">más</g>.'; }), options);
      assert.deepEqual(fine.refused, []);
    });

    it('refuses a protected placeholder that contains another tag', () => {
      const { options, file } = setup();
      const report = run(file((u) => { u.u0002!.target = 'Ver <bpt id="1"><g id="2" ctype="bold">x</g></bpt>la página<ept id="1">](/x)</ept> <g id="2" ctype="bold">más</g>.'; }), options);
      assert.match(report.refused[0]!.reasons.join('|'), /<bpt id="1"> must not contain other tags/);
    });

    it('refuses empty emphasis and empty link text, and moves spaces out of the emphasis markers', () => {
      const para = (target: string) => (u: Record<string, XliffUnit>): void => { u.u0002!.target = target; };
      assert.match(reasonsOf(para('Ver <bpt id="1">[</bpt>la página<ept id="1">](/x)</ept> y <g id="2" ctype="bold"></g>.')), /<g id="2"> is empty/);
      assert.match(reasonsOf(para('Ver <bpt id="1">[</bpt>la página<ept id="1">](/x)</ept> y <g id="2" ctype="bold"> </g>.')), /<g id="2"> is empty/);
      assert.match(reasonsOf(para('Ver <bpt id="1">[</bpt><ept id="1">](/x)</ept> <g id="2" ctype="bold">más</g>.')), /link text of id="1" is empty/);
      assert.match(reasonsOf(para('Ver <g id="2" ctype="bold">más</g> <bpt id="1">[</bpt>x')), /missing tag id="1"|missing closing tag of id="1"/);
      const { options, file } = setup();
      const report = run(file((u) => { u.u0002!.target = 'Ver <bpt id="1">[</bpt>la página<ept id="1">](/x)</ept> <g id="2" ctype="bold"> más </g>.'; }), options);
      assert.match(readFileSync(report.written[0]!, 'utf8'), /\[la página\]\(\/x\)  \*\*más\*\* \./);
    });

    it('refuses a changed or emptied <source>, and repairs a changed skeleton with a warning', () => {
      assert.match(reasonsOf((u) => { u.u0002!.source = u.u0002!.source.replace('](/x)', '](/evil)'); }), /u0002: the <source> differs/);
      assert.match(
        reasonsOf((u) => { u.u0002!.source = u.u0002!.source.replace('ctype="link">[</bpt>', 'ctype="link"></bpt>'); }),
        /the <source> differs/,
      );
      const { options, file } = setup();
      const doc = file(() => {});
      const original = doc.files[0]!.skeleton!;
      doc.files[0]!.skeleton = JSON.stringify(['<script>', ...(JSON.parse(original) as unknown[])]);
      const report = run(doc, options);
      assert.deepEqual(report.refused, []);
      assert.match(report.warnings.join('|'), /returned skeleton differs.*English page's skeleton was used/);
      assert.doesNotMatch(readFileSync(report.written[0]!, 'utf8'), /<script/i);
    });

    it('does not let protected placeholder text excuse added HTML, and ignores attribute order in a source', () => {
      const code = 'Use <ph id="1" ctype="x-code">`<b>x</b>`</ph> now';
      const injected = (u: Record<string, XliffUnit>): void => {
        u.u0001!.source = code;
        u.u0001!.target = 'Usa <ph id="1"/> &lt;img src=x onerror=alert(1)&gt;';
      };
      const { options, file } = setup();
      const doc = file(injected);
      const f = doc.files[0]!;
      f.skeleton = JSON.stringify([{ u: 'u0001', k: 'heading' }]);
      f.units = f.units.filter((u) => ['meta.title', 'meta.description', 'u0001'].includes(u.id));
      f.props = f.props.map(([key, value]) => (key === 'source_hash' ? [key, 'older-hash'] : [key, value]));
      assert.match(run(doc, options).refused[0]!.reasons.join('|'), /adds a "<"/);
      const reordered = setup();
      const ok = run(reordered.file((u) => { u.u0002!.source = u.u0002!.source.replace('<bpt id="1" ctype="link">', '<bpt ctype="link" id="1">'); }), reordered.options);
      assert.deepEqual(ok.refused, []);
    });

    it('refuses an empty placeholder in the source when the English page changed', () => {
      const staleEmpty = (patch: (u: Record<string, XliffUnit>) => void): string =>
        reasonsOf((u, f) => {
          f.props = f.props.map(([key, value]) => (key === 'source_hash' ? [key, 'older-hash'] : [key, value]));
          patch(u);
        });
      assert.match(staleEmpty((u) => { u.u0002!.source = u.u0002!.source.replace('[</bpt>', '</bpt>'); }), /placeholder in the <source> is empty/);
    });

    it('refuses bare web addresses a translator adds, and a page that appears twice', () => {
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola https://spam.example'; }), /adds a web address/);
      assert.match(reasonsOf((u) => { u.u0001!.target = 'Hola www.spam.example'; }), /adds a web address/);
      const { options, file } = setup();
      const doc = file();
      const twice = run({ ...doc, files: [doc.files[0]!, doc.files[0]!] }, options);
      assert.equal(twice.written.length, 1);
      assert.match(twice.refused[0]!.reasons[0]!, /appears more than once in the document/);
    });

    it('writes nothing for a stale page with hostile markup unless --allow-stale', () => {
      const { options, file } = setup();
      writeFileSync(path.join(options.contentDir, 'hello.md'), `${ENGLISH}New.\n`);
      const doc = file((_u, f) => { f.skeleton = JSON.stringify(['<script>alert(1)</script>\n\n', { u: 'u0001', k: 'heading' }]); f.units = f.units.filter((u) => ['meta.title', 'meta.description', 'u0001'].includes(u.id)); });
      const report = run(doc, options);
      assert.deepEqual(report.written, []);
      assert.equal(report.stale.length, 1);
    });

    it('refuses units that are not part of the page, duplicates and a malformed skeleton', () => {
      assert.match(reasonsOf((_u, f) => { f.units.push({ id: 'u9999', source: 'x', target: 'y', state: 'translated', notes: [] }); }), /u9999: not part of this page/);
      assert.match(reasonsOf((_u, f) => { f.units.push({ ...f.units[2]! }); }), /u0001: appears more than once/);
      const stale = (skeleton: unknown): string =>
        reasonsOf((_u, f) => {
          f.props = f.props.map(([key, value]) => (key === 'source_hash' ? [key, 'older-hash'] : [key, value]));
          f.skeleton = JSON.stringify(skeleton);
        });
      for (const bad of [{}, [5], [{ u: 'u0001', k: 'nonsense' }], [{ u: 'u0001', k: 'heading' }, { u: 'u0001', k: 'heading' }], [{ u: 'u0001', k: 'heading', cp: 3 }], [null]]) {
        assert.match(stale(bad), /skeleton is damaged/);
      }
    });

    it('refuses the other unfinished states', () => {
      for (const state of ['needs-adaptation', 'needs-l10n', 'needs-review-adaptation', 'needs-review-l10n']) {
        assert.match(reasonsOf((u) => { u.u0001!.state = state; }), new RegExp(`u0001: state is ${state}`));
      }
    });

    it('refuses source_file names that are not pages', () => {
      for (const name of ['..', 'chrome.json', '.md', 'a/b.md']) {
        const { options, file } = setup();
        const report = run(file((_u, f) => { f.props = f.props.map(([k, v]) => [k, k === 'source_file' ? name : v]); }), options);
        assert.match(report.refused[0]!.reasons[0]!, /not a plain file name/);
      }
    });

    it('checks a returned chrome file against the English keys', () => {
      const { options } = setup();
      const unit = (id: string): XliffUnit => ({ id, source: 'A', target: 'B', state: 'translated', notes: [] });
      const doc = (units: XliffUnit[]): XliffDocument => ({ sourceLanguage: 'en', targetLanguage: 'es', files: [{ original: 'chrome.json', datatype: 'x-json', props: [], skeleton: null, notes: [], units }] });
      const keys = { ...options, chromeEnglish: { a: 'A', b: 'A' } };
      assert.deepEqual(run(doc([unit('chrome.a'), unit('chrome.b')]), keys).refused, []);
      const reasons = (units: XliffUnit[]): string => run(doc(units), keys).refused.flatMap((r) => r.reasons).join('|');
      assert.match(reasons([unit('chrome.a')]), /chrome\.b: missing from the file/);
      assert.match(reasons([unit('chrome.a'), unit('chrome.b'), unit('chrome.c')]), /chrome\.c: not an English chrome string/);
      assert.match(reasons([unit('chrome.a'), unit('chrome.a'), unit('chrome.b')]), /chrome\.a: appears more than once/);
      const changed = { ...unit('chrome.b'), source: 'Hi <ph id="1" ctype="x-placeholder">&lt;img onerror=x&gt;</ph>', target: 'Hola <ph id="1"/>' };
      assert.match(reasons([unit('chrome.a'), changed]), /chrome\.b: the <source> differs/);
      const noChrome = run(setup().file(), keys);
      assert.match(noChrome.refused[0]!.reasons[0]!, /chrome strings are missing/);
    });
  });
});

describe('quoteIfNeeded', () => {
  it('quotes what a plain front matter value could not hold', () => {
    assert.equal(quoteIfNeeded('es'), 'es');
    assert.equal(quoteIfNeeded('examples/work'), 'examples/work');
    assert.equal(quoteIfNeeded('1.2.0'), '1.2.0');
    assert.equal(quoteIfNeeded('2026-12-20'), '2026-12-20');
    assert.equal(quoteIfNeeded('Murphy\'s Law Examples'), 'Murphy\'s Law Examples');
    assert.equal(quoteIfNeeded('Ana López'), 'Ana López');
    assert.equal(quoteIfNeeded('Ana: López'), '"Ana: López"');
    assert.equal(quoteIfNeeded('a "quoted" word # not'), '"a \\"quoted\\" word # not"');
    assert.equal(quoteIfNeeded('back\\slash: x'), '"back\\\\slash: x"');
    assert.equal(quoteIfNeeded('Problème #451'), '"Problème #451"');
    assert.equal(quoteIfNeeded('Attention:'), '"Attention:"');
    assert.equal(quoteIfNeeded('C#sharp'), 'C#sharp');
    assert.equal(quoteIfNeeded('no'), '"no"');
    assert.equal(quoteIfNeeded('# hash'), '"# hash"');
    assert.equal(quoteIfNeeded('two\nlines'), '"two lines"');
    assert.equal(quoteIfNeeded('trailing '), '"trailing "');
    assert.equal(quoteIfNeeded(''), '""');
  });
});
