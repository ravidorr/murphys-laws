import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { localeCodes } from '../shared/i18n/locales.ts';

const rootDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nginx = fs.readFileSync(path.join(rootDirectory, 'nginx.conf'), 'utf8');
const fallbackStart = nginx.indexOf('    location / {');
const fallbackEnd = nginx.indexOf('    location @law-detail');
const fallback = nginx.slice(fallbackStart, fallbackEnd);

test('the fallback location was found', () => {
  assert.ok(fallbackStart > 0 && fallbackEnd > fallbackStart);
});

// A translated page is prerendered at dist/<code>/<slug>/index.html. The router (web/src/router.ts) and the build
// (web/scripts/ssg.ts) read shared/i18n/locales.ts; nginx must agree without naming a locale, so a language added to
// the list needs no change here.
test('the fallback location serves a prerendered page and answers 404 for anything else', () => {
  assert.match(fallback, /try_files \$uri\/index\.html \$uri =404;/);
});

test('a bare locale directory is a real 404, not nginx\'s 403 for a directory without an index', () => {
  assert.match(nginx, /^\s*error_page 403 =404 \/404\.html;$/m);
  assert.match(nginx, /^\s*error_page 404 410 \/404\.html;$/m);
  assert.doesNotMatch(fallback, /^\s*error_page /m);
});

test('no rule names a locale from the list', () => {
  for (const code of localeCodes()) {
    assert.doesNotMatch(nginx, new RegExp(`location[^\\n{]*\\/${code}(\\/|\\)|\\$|\\||\\s)`), `nginx.conf names the locale ${code}`);
    assert.doesNotMatch(nginx, new RegExp(`(map|if|return)[^\\n]*[ "'~^]\\/${code}\\/`), `nginx.conf routes the locale ${code}`);
    assert.doesNotMatch(nginx, new RegExp(`rewrite[^\\n]*\\^?\\/${code}\\/`), `nginx.conf rewrites the locale ${code}`);
  }
});
