import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { hashSourceText } from '../shared/i18n/source-hash.ts';
import { LOCALES } from '../shared/i18n/locales.ts';
import { main, readEnglishPages, runCheck } from './check-translations.ts';

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// A scratch repository layout: the one English page, the CONTENT_PAGES block that names it, and the translations.
function scratch(translation?: (hash: string) => string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-translations-'));
  fs.mkdirSync(path.join(root, 'web/scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'shared/content'), { recursive: true });
  fs.mkdirSync(path.join(root, 'shared/content-i18n/es'), { recursive: true });
  const english = '# About\n\nText.\n';
  fs.writeFileSync(path.join(root, 'shared/content/about.md'), english);
  fs.writeFileSync(path.join(root, 'web/scripts/ssg.ts'), "const CONTENT_PAGES = [\n  { \n    slug: 'about', \n    file: 'about.md',\n    title: 'x'\n  }\n];\n\ntype ApiFetch = string;\n");
  if (translation) fs.writeFileSync(path.join(root, 'shared/content-i18n/es/about.md'), translation(hashSourceText(english)));
  return root;
}

const good = (hash: string): string => `---\nlocale: es\nslug: about\nsource_file: about.md\nsource_hash: ${hash}\nsource_version: 1.0.0\ntranslated_by: Agency\nreviewed_by: pending\nreviewed_on:\ntitle: Acerca\ndescription: Descripcion\n---\n# Hola\n`;

test('reads the English pages the build renders from ssg.ts', () => {
  const pages = readEnglishPages(rootDirectory);
  assert.ok(pages.length >= 15);
  assert.ok(pages.some((page) => page.slug === 'examples/tech' && page.file === 'examples-tech.md'));
});

test('fails loudly when ssg.ts no longer lists content pages', () => {
  const root = scratch();
  fs.writeFileSync(path.join(root, 'web/scripts/ssg.ts'), 'const CONTENT_PAGES = [];\ntype ApiFetch = string;\n');
  assert.throws(() => readEnglishPages(root), /no CONTENT_PAGES entries/);
});

test('fails loudly when the CONTENT_PAGES anchors are missing', () => {
  const root = scratch();
  fs.writeFileSync(path.join(root, 'web/scripts/ssg.ts'), 'nothing here\n');
  assert.throws(() => readEnglishPages(root), /could not find the CONTENT_PAGES block/);
});

test('is wired into ci:web and the pre-commit hook', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDirectory, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  assert.match(manifest.scripts['ci:web']!, /npm run check:translations/);
  assert.match(fs.readFileSync(path.join(rootDirectory, '.husky/pre-commit'), 'utf8'), /^npm run check:translations$/m);
});

test('the repository passes its own check', () => {
  assert.deepEqual(runCheck(rootDirectory), []);
  assert.ok(LOCALES.length > 0);
});

test('accepts a consistent translation', () => {
  assert.deepEqual(runCheck(scratch(good)), []);
});

test('rejects a stale translation, a leftover placeholder and a dead link', () => {
  const messages = runCheck(scratch((hash) => good(hash).replace(hash, 'old').replace('# Hola', '# Hola {{TODO}} [x](/nowhere)'))).map((p) => p.message);
  assert.ok(messages.some((m) => m.startsWith('stale')));
  assert.ok(messages.some((m) => m.includes('{{TODO}}')));
  assert.ok(messages.some((m) => m.includes('/nowhere')));
});

test('main exits 0 when consistent and 1 with a report when not', () => {
  const errors: string[] = [];
  const log = console.error;
  console.error = (message: string) => { errors.push(message); };
  try {
    assert.equal(main(scratch(good)), 0);
    assert.equal(errors.length, 0);
    assert.equal(main(scratch((hash) => good(hash).replace('title: Acerca\n', ''))), 1);
    assert.ok(errors.some((line) => line.includes('shared/content-i18n/es/about.md: front matter field "title"')));
    assert.ok(errors.some((line) => line.includes('translation problem(s)')));
  } finally {
    console.error = log;
  }
});

test('runs as a script and exits 0 on the repository', () => {
  const result = spawnSync('npx', ['tsx', 'scripts/check-translations.ts'], { cwd: rootDirectory, encoding: 'utf8', timeout: 60_000 });
  assert.equal(result.status, 0, result.stderr);
});
