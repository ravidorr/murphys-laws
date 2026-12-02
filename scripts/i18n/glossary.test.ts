import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { glossaryCsv, glossaryPrompt, loadGlossary } from './glossary.ts';
import { BATCH_LOCALES } from './locales.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const real = path.join(root, 'shared/content-i18n/glossary.yml');
const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
function write(content: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'i18n-glossary-'));
  dirs.push(dir);
  const file = path.join(dir, 'glossary.yml');
  writeFileSync(file, content);
  return file;
}

describe('glossary', () => {
  const glossary = loadGlossary(real);

  it('has a confirmed rendering of every term in every language', () => {
    const term = (id: string) => glossary.terms.find((t) => t.id === id)!;
    assert.deepEqual(term('murphys-law').translations.es, { text: 'Ley de Murphy', status: 'confirmed' });
    assert.deepEqual(term('murphys-law').translations.id, { text: 'Hukum Murphy', status: 'confirmed' });
    assert.deepEqual(term('murphys-law').translations.ja, { text: 'マーフィーの法則', status: 'confirmed' });
    assert.deepEqual(term('sods-law').translations.es, { text: 'Ley de Sod', status: 'confirmed' });
    assert.deepEqual(term('corollary').translations.fr, { text: 'corollaire', status: 'confirmed' });
    for (const item of glossary.terms.flatMap((t) => Object.values(t.translations))) {
      assert.equal(item.status, 'confirmed');
      assert.ok(item.text);
    }
    for (const id of ['murphys-law', 'sods-law', 'corollary', 'edwards-afb']) {
      assert.deepEqual(Object.keys(term(id).translations), BATCH_LOCALES.map((l) => l.code));
    }
    assert.ok(glossary.doNotTranslate.includes('Project MX981'));
  });

  it('exports a CSV with a row per term and locale, and per do-not-translate name and locale', () => {
    const csv = glossaryCsv(glossary).trimEnd().split('\n');
    assert.equal(csv[0], 'term_id,source_en,locale,target,status,note');
    assert.equal(csv.length, 1 + (glossary.terms.length + glossary.doNotTranslate.length) * BATCH_LOCALES.length);
    assert.ok(csv.some((row) => row.startsWith('murphys-law,Murphy\'s Law,es,Ley de Murphy,confirmed,')));
    assert.ok(csv.some((row) => row.startsWith('do-not-translate,Project MX981,ja,Project MX981,do-not-translate,')));
  });

  it('leaves the target of a term without text empty in the CSV', () => {
    const csv = glossaryCsv(loadGlossary(write(translationsYaml({ status: 'needs-confirmation', text: null }))));
    assert.match(csv, /^a,A,zh,,needs-confirmation,c$/m);
  });

  it('quotes CSV cells that contain commas, quotes or line breaks', () => {
    const file = write(translationsYaml({ context: 'say "hi", then\nleave' }));
    assert.match(glossaryCsv(loadGlossary(file)), /"say ""hi"", then\nleave"/);
  });

  it('renders the prompt for a locale', () => {
    const es = glossaryPrompt(glossary, 'es');
    assert.match(es, /- Project MX981/);
    assert.match(es, /- Murphy's Law => Ley de Murphy\n/);
    assert.match(es, /- Sod's Law => Ley de Sod\n/);
    assert.match(es, /- corollary => corolario\n/);
    assert.match(glossaryPrompt(glossary, 'xx'), /no fixed rendering yet/);
    const proposal = glossaryPrompt(loadGlossary(write(translationsYaml({ status: 'needs-confirmation' }))), 'es');
    assert.match(proposal, /- A => t \(proposal: use it, the reviewer will confirm\)/);
    const gap = glossaryPrompt(loadGlossary(write(translationsYaml({ status: 'needs-confirmation', text: null }))), 'es');
    assert.match(gap, /- A => no fixed rendering yet; translate it consistently/);
  });

  it('rejects malformed glossaries', () => {
    assert.throws(() => loadGlossary(write('- nope')), /expected "do_not_translate" and "terms"/);
    assert.throws(() => loadGlossary(write('do_not_translate: []\nterms: [1]')), /every term needs/);
    assert.throws(() => loadGlossary(write('do_not_translate: []\nterms:\n  - { id: a, en: A, translations: { zh: { status: needs-confirmation } } }')), /no valid status for locale "es"/);
    assert.throws(() => loadGlossary(write(translationsYaml({ status: 'confirmed', text: null }))), /confirmed for "zh" but has no text/);
    assert.throws(() => loadGlossary(write(translationsYaml({}).replace(/text: t,/g, 'text: " ",'))), /confirmed for "zh" but has no text/);
    assert.throws(() => loadGlossary(write(translationsYaml({ doNotTranslate: '[X, " "]' }))), /non-empty string/);
    assert.throws(() => loadGlossary(write(translationsYaml({ doNotTranslate: '[X, ~]' }))), /do_not_translate entry must be a non-empty string/);
    const twice = translationsYaml({});
    assert.throws(() => loadGlossary(write(`${twice}${twice.split('terms:\n')[1]}`)), /term id "a" appears more than once/);
    assert.throws(() => loadGlossary(write(translationsYaml({ status: 'maybe' }))), /no valid status/);
  });

  it('accepts a term without context', () => {
    assert.equal(loadGlossary(write(translationsYaml({ context: null }))).terms[0]!.context, '');
    assert.equal(loadGlossary(write(translationsYaml({}).replace('context: "c"', 'context: 5'))).terms[0]!.context, '5');
  });
});

function translationsYaml(options: { context?: string | null; status?: string; text?: null; doNotTranslate?: string }): string {
  const text = options.text === null ? '' : 'text: t, ';
  const locales = BATCH_LOCALES.map((l) => `      ${l.code}: { ${text}status: ${options.status ?? 'confirmed'} }`).join('\n');
  const context = options.context === null ? '' : `    context: ${JSON.stringify(options.context ?? 'c')}\n`;
  return `do_not_translate: ${options.doNotTranslate ?? '[X]'}\nterms:\n  - id: a\n    en: A\n${context}    translations:\n${locales}\n`;
}
