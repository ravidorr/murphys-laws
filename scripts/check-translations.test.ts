import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromeSourceHashes } from '../shared/i18n/chrome-files.ts';
import { formatChromeJson } from '../shared/i18n/chrome.ts';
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

const good = (hash: string): string => `---\nlocale: es\nslug: about\nsource_file: about.md\nsource_hash: ${hash}\nsource_version: 1.0.0\ntranslated_by: Agency\nreviewed_by: pending\nreviewed_on:\nnative_reviewed_by: Native\nnative_reviewed_on: 2026-12-02\ntitle: Acerca\ndescription: Descripcion\n---\n# Hola\n`;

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

// The interface strings: a stale or missing string is reported like a stale page
function withChrome(root: string, files: { english?: Record<string, string>; strings?: Record<string, string>; sources?: Record<string, string> }): string {
  const dir = path.join(root, 'shared/content-i18n');
  if (files.english) fs.writeFileSync(path.join(dir, 'chrome.en.json'), formatChromeJson(files.english));
  // Every locale but es is live in shared/i18n/locales.ts and needs a complete, current catalog of its own
  if (files.english) {
    for (const { code } of LOCALES.filter((locale) => locale.code !== 'es')) {
      fs.mkdirSync(path.join(dir, code), { recursive: true });
      fs.writeFileSync(path.join(dir, code, 'chrome.json'), formatChromeJson(files.english));
      fs.writeFileSync(path.join(dir, code, 'chrome.sources.json'), formatChromeJson(chromeSourceHashes(files.english)));
    }
  }
  if (files.strings) fs.writeFileSync(path.join(dir, 'es/chrome.json'), formatChromeJson(files.strings));
  if (files.sources) fs.writeFileSync(path.join(dir, 'es/chrome.sources.json'), formatChromeJson(files.sources));
  return root;
}
const englishChrome = { 'nav.home': 'Home', 'nav.browse': 'Browse' };

test('accepts a complete, current chrome catalog and requires one from a live locale', () => {
  // es is live in shared/i18n/locales.ts, so a missing catalog is a problem
  assert.deepEqual(runCheck(withChrome(scratch(good), { english: englishChrome })).map((p) => `${p.file}: ${p.message}`), ['es/chrome.json: a live locale needs its interface strings (chrome.json)']);
  assert.deepEqual(runCheck(withChrome(scratch(good), { english: englishChrome, strings: { 'nav.home': 'Inicio', 'nav.browse': 'Explorar' }, sources: chromeSourceHashes(englishChrome) })), []);
});

test('reports a stale chrome string like a stale page, and a missing one for a live locale', () => {
  const sources = { ...chromeSourceHashes(englishChrome), 'nav.home': 'old' };
  const messages = runCheck(withChrome(scratch(good), { english: englishChrome, strings: { 'nav.home': 'Inicio' }, sources })).map((p) => `${p.file}: ${p.message}`);
  // A missing string is only reported for a live locale, and es is live
  assert.ok(messages.some((m) => m.startsWith('es/chrome.json:') && m.includes('is missing') && m.includes('nav.browse')));
  assert.ok(messages.some((m) => m.startsWith('es/chrome.json: stale: the English text of 1 string(s) changed (nav.home)')));
});

test('accepts an allowlisted stale chrome catalog, and the allowlist may name it', () => {
  const root = withChrome(scratch(good), {
    english: englishChrome,
    strings: { 'nav.home': 'Inicio', 'nav.browse': 'Explorar' },
    sources: { ...chromeSourceHashes(englishChrome), 'nav.home': 'old' }
  });
  fs.writeFileSync(path.join(root, 'shared/content-i18n/stale-allowlist.json'), JSON.stringify({ 'es/chrome.json': new Date().toISOString().slice(0, 10) }));
  assert.deepEqual(runCheck(root), []);
});

test('the English chrome catalog of the repository is in the canonical form', () => {
  const file = path.join(rootDirectory, 'shared/content-i18n/chrome.en.json');
  assert.equal(fs.readFileSync(file, 'utf8'), formatChromeJson(JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>));
});

test('reports chrome files in a directory that is not a locale', () => {
  const root = scratch(good);
  fs.mkdirSync(path.join(root, 'shared/content-i18n/typo'));
  fs.writeFileSync(path.join(root, 'shared/content-i18n/typo/chrome.json'), '{}');
  assert.ok(runCheck(root, '2026-12-10').some((problem) => problem.file === 'typo/chrome.json' && /not a known locale/.test(problem.message)));
});

test('reports a read failure as a clean message and exit 1', () => {
  const root = scratch(good);
  fs.writeFileSync(path.join(root, 'shared/content-i18n/chrome.en.json'), '{');
  const errors: string[] = [];
  const original = console.error;
  console.error = (message: string) => { errors.push(message); };
  try {
    assert.equal(main(root), 1);
  } finally {
    console.error = original;
  }
  assert.match(errors[0]!, /Translation check could not run: .*chrome\.en\.json is not valid JSON/);
});

test('exits 1 on a chrome problem, and flags an allowlist entry for a locale with no chrome.json', () => {
  const root = scratch(good);
  const i18n = path.join(root, 'shared/content-i18n');
  fs.writeFileSync(path.join(i18n, 'chrome.en.json'), formatChromeJson({ 'nav.home': 'Home' }));
  fs.writeFileSync(path.join(i18n, 'es/chrome.json'), formatChromeJson({ 'nav.home': '<b>Inicio</b>' }));
  fs.writeFileSync(path.join(i18n, 'es/chrome.sources.json'), formatChromeJson(chromeSourceHashes({ 'nav.home': 'Home' })));
  const errors: string[] = [];
  const original = console.error;
  console.error = (message: string) => { errors.push(message); };
  try {
    assert.equal(main(root), 1);
  } finally {
    console.error = original;
  }
  assert.ok(errors.some((line) => /es\/chrome\.json: string "nav\.home" contains markup characters/.test(line)));

  const clean = scratch(good);
  fs.writeFileSync(path.join(clean, 'shared/content-i18n/stale-allowlist.json'), JSON.stringify({ 'es/chrome.json': '2026-12-01' }));
  assert.ok(runCheck(clean, '2026-12-10').some((problem) => problem.file === 'es/chrome.json' && /does not exist/.test(problem.message)));
});
