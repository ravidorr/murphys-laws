import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run, type CliIo } from './cli.ts';
import { PAGE_META } from './page-meta.ts';
import { parseXliff, buildXliff } from './xliff.ts';
import type { LlmClient } from './prefill.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dirs: string[] = [];
const tmp = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'i18n-cli-'));
  dirs.push(dir);
  return dir;
};
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function harness(env: Record<string, string | undefined> = {}, client?: LlmClient) {
  const out: string[] = [];
  const err: string[] = [];
  const i18nDir = tmp();
  writeFileSync(path.join(i18nDir, 'glossary.yml'), readFileSync(path.join(root, 'shared/content-i18n/glossary.yml')));
  const batchDir = path.join(tmp(), 'batch');
  const io: CliIo = {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    env,
    paths: { contentDir: path.join(root, 'shared/content'), i18nDir, batchDir },
    createClient: client ? () => client : undefined,
  };
  return { io, out, err, i18nDir, batchDir };
}

describe('cli', () => {
  it('prints usage for no command, help and unknown commands', async () => {
    const h = harness();
    assert.equal(await run([], h.io), 1);
    assert.equal(await run(['help'], h.io), 0);
    assert.equal(await run(['bogus'], h.io), 1);
    assert.match(h.err[0]!, /Usage: i18n/);
  });

  it('exports, and mentions the chrome strings only when the file exists', async () => {
    const h = harness();
    assert.equal(await run(['export', '--locale', 'es,id'], h.io), 0);
    assert.match(h.out[0]!, /No chrome strings/);
    assert.ok(existsSync(path.join(h.batchDir, 'es.xlf')) && existsSync(path.join(h.batchDir, 'id.xlf')));
    assert.ok(!existsSync(path.join(h.batchDir, 'de.xlf')));
    const chrome = path.join(h.i18nDir, 'chrome.en.json');
    writeFileSync(chrome, '{"a":"A"}');
    assert.equal(await run(['export', '--locale', 'es', '--out', path.join(h.batchDir, 'again')], h.io), 0);
    assert.match(h.out.join('\n'), /Including the chrome strings/);
    assert.match(readFileSync(path.join(h.batchDir, 'again', 'es.xlf'), 'utf8'), /chrome\.a/);
    await assert.rejects(run(['export', '--locale', 'es,xx'], h.io), /Unknown locale/);
    assert.ok(!existsSync(path.join(h.batchDir, 'xx.xlf')));
    // the chrome file exists now, so an import is checked against it
    const returned = path.join(h.batchDir, 'again', 'es.xlf');
    const doc = parseXliff(readFileSync(returned, 'utf8'));
    for (const f of doc.files) for (const u of f.units) { u.target = u.source; u.state = 'translated'; }
    writeFileSync(returned, buildXliff(doc));
    const out = tmp();
    writeFileSync(path.join(out, 'chrome.en.json'), '{"a":"A"}');
    h.io.paths = { ...h.io.paths, i18nDir: out };
    assert.equal(await run(['import', returned], h.io), 0);
    assert.equal(readFileSync(path.join(out, 'es', 'chrome.json'), 'utf8'), '{\n  "a": "A"\n}\n');
    // Chrome strings returned while chrome.en.json is missing are written but nothing checked them: that is a failure, not a warning
    const unchecked = harness();
    unchecked.io.paths = { ...h.io.paths, i18nDir: tmp() };
    assert.equal(await run(['import', returned], unchecked.io), 1);
    assert.match(unchecked.err.join('\n'), /written without chrome\.en\.json/);
  });

  it('exports all eight locales by default', async () => {
    const h = harness();
    await run(['export'], h.io);
    assert.equal(h.out.filter((line) => line.startsWith('wrote ')).length, 8);
  });

  it('prefills in place, in a dry run without a key and for real with one', async () => {
    const client: LlmClient = {
      async complete({ prompt }) {
        return JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(prompt) as Record<string, string>).map(([key, source]) => [key, source])));
      },
    };
    const h = harness({ ANTHROPIC_API_KEY: 'k' }, client);
    await run(['export', '--locale', 'es'], h.io);
    const dry = harness({}, client);
    await run(['export', '--locale', 'es'], dry.io);
    assert.equal(await run(['prefill', '--locale', 'es', '--dry-run'], dry.io), 0);
    assert.match(dry.out.join('\n'), /es: would draft \d+ unit\(s\) in \d+ batch\(es\), 0 already filled, 0 failed/);
    assert.equal(parseXliff(readFileSync(path.join(dry.batchDir, 'es.xlf'), 'utf8')).files[0]!.units[0]!.target, '');

    assert.equal(await run(['prefill', '--locale', 'es', '--batch-size', '500'], h.io), 0);
    const doc = parseXliff(readFileSync(path.join(h.batchDir, 'es.xlf'), 'utf8'));
    assert.ok(doc.files.every((file) => file.units.every((unit) => unit.state === 'needs-review-translation')));
    assert.match(h.out.join('\n'), /es: drafted \d+ unit\(s\)/);
  });

  it('refuses to prefill without ANTHROPIC_API_KEY', async () => {
    const h = harness();
    assert.equal(await run(['prefill'], h.io), 1);
    assert.deepEqual(h.err, ['ANTHROPIC_API_KEY is not set']);
  });

  it('prefills with the real client factory in a dry run (no key, no request)', async () => {
    const h = harness();
    await run(['export', '--locale', 'fr'], h.io);
    h.io.createClient = undefined;
    assert.equal(await run(['prefill', '--locale', 'fr', '--dry-run'], h.io), 0);
  });

  it('exits 1 and lists the units a model answered badly', async () => {
    const h = harness({ ANTHROPIC_API_KEY: 'k' }, { complete: async () => '{}' });
    await run(['export', '--locale', 'es'], h.io);
    assert.equal(await run(['prefill', '--locale', 'es'], h.io), 1);
    assert.match(h.err[0]!, /^es: about\.md#meta\.title: no translation returned/);
  });

  it('says to run export first when a locale file is missing, and rejects a bad batch size', async () => {
    const h = harness({ ANTHROPIC_API_KEY: 'k' }, { complete: async () => '{}' });
    assert.equal(await run(['prefill', '--locale', 'es', '--dry-run'], h.io), 1);
    assert.match(h.err.join('\n'), /es: .*es\.xlf not found \(run export first\)/);
    await run(['export', '--locale', 'es'], h.io);
    await assert.rejects(run(['prefill', '--locale', 'es', '--batch-size', 'abc'], h.io), /batch size/);
  });

  it('accepts stale pages only with --allow-stale', async () => {
    const h = harness();
    await run(['export', '--locale', 'es'], h.io);
    const file = path.join(h.batchDir, 'es.xlf');
    const doc = parseXliff(readFileSync(file, 'utf8'));
    for (const f of doc.files) for (const u of f.units) { u.target = u.source; u.state = 'translated'; }
    writeFileSync(file, buildXliff(doc));
    const stale = harness();
    stale.io.paths = { ...h.io.paths, i18nDir: tmp(), contentDir: tmp() };
    assert.equal(await run(['import', file], stale.io), 1);
    assert.match(stale.err.join('\n'), /ERROR English about\.md no longer exists/);
    assert.match(stale.err.join('\n'), /nothing was written/);
    assert.equal(await run(['import', file, '--allow-stale'], stale.io), 0);
    assert.match(stale.out.join('\n'), /No chrome\.en\.json/);
    assert.match(stale.err.join('\n'), /WARNING English about\.md no longer exists/);
  });

  it('imports returned files, refuses incomplete ones and reports drift', async () => {
    const h = harness();
    await run(['export', '--locale', 'es'], h.io);
    const file = path.join(h.batchDir, 'es.xlf');
    const doc = parseXliff(readFileSync(file, 'utf8'));
    for (const f of doc.files) for (const u of f.units) { u.target = u.source; u.state = 'translated'; }
    doc.files[0]!.units[2]!.state = 'needs-review-translation';
    const damaged = doc.files[2]!;
    damaged.skeleton = JSON.stringify(['<script>', ...(JSON.parse(damaged.skeleton!) as unknown[])]);
    writeFileSync(file, buildXliff(doc));
    const ok = harness();
    ok.io.paths = { ...h.io.paths, i18nDir: path.join(tmp(), 'out') };
    assert.equal(await run(['import', file, '--reviewed-by', 'Ana', '--translated-by', 'Acme', '--reviewed-on', '2026-12-20'], ok.io), 0);
    assert.match(ok.out.join('\n'), new RegExp(`es: wrote ${PAGE_META.length} file\\(s\\), refused 0`));
    assert.match(ok.out.join('\n'), /1 unit\(s\) are still at needs-review-translation/);
    assert.match(ok.out.join('\n'), new RegExp(`WARNING es: ${damaged.original.replace('.', '\\.')}: the returned skeleton differs`));
    const first = readFileSync(path.join(ok.io.paths.i18nDir!, 'es', 'about.md'), 'utf8');
    assert.match(first, /translated_by: Acme\nreviewed_by: Ana\nreviewed_on: 2026-12-20/);

    doc.files[1]!.units[0]!.target = '';
    writeFileSync(file, buildXliff(doc));
    const bad = harness();
    bad.io.paths = { ...h.io.paths, i18nDir: path.join(tmp(), 'out2'), contentDir: tmp() };
    assert.equal(await run(['import', file], bad.io), 1);
    assert.match(bad.err.join('\n'), /es: refused privacy\.md\n  - meta\.title: empty target/);
    assert.match(bad.err.join('\n'), /ERROR English about\.md no longer exists in shared\/content \(use --allow-stale to accept\)/);
  });

  it('needs a file to import', async () => {
    const h = harness();
    assert.equal(await run(['import'], h.io), 1);
    assert.match(h.err[0]!, /at least one \.xlf/);
  });

  it('exports the glossary CSV', async () => {
    const h = harness();
    assert.equal(await run(['glossary-export'], h.io), 0);
    assert.match(readFileSync(path.join(h.batchDir, 'glossary.csv'), 'utf8'), /^term_id,source_en,locale,target,status,note\n/);
    const custom = path.join(tmp(), 'sub', 'g.csv');
    mkdirSync(path.dirname(custom), { recursive: true });
    assert.equal(await run(['glossary-export', '--out', custom], h.io), 0);
    assert.ok(existsSync(custom));
  });
});
