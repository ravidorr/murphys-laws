import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const conf = readFileSync(resolve(__dirname, '..', '..', 'nginx.conf'), 'utf8');

// The directives of a top-level location of a server block, found by its opening line, without comments.
function directives(opening: string): string[] {
  const start = conf.indexOf(`\n    ${opening} {\n`);
  expect(start, `${opening} is missing`).toBeGreaterThan(-1);
  return conf
    .slice(start, conf.indexOf('\n    }\n', start))
    .split('\n')
    .slice(2)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
}

describe('nginx: the consent count requests', () => {
  const OPENING = 'location ~ ^/api/v1/consent-choices/?$';

  it('are written to no log, so no IP address is stored with them', () => {
    expect(directives(OPENING)).toEqual(expect.arrayContaining(['access_log off;', 'error_log /dev/null crit;']));
  });

  it('are otherwise served like the rest of the API', () => {
    const logging = /^(access_log|error_log) /;
    expect(directives(OPENING).filter((line) => !logging.test(line))).toEqual(directives('location /api'));
  });

  it('cover the path the site posts to', () => {
    const banner = readFileSync(resolve(__dirname, '..', 'src', 'components', 'consent-banner.ts'), 'utf8');
    const path = /CONSENT_COUNT_API = '([^']+)'/.exec(banner)![1]!;
    expect(path).toMatch(new RegExp(OPENING.replace('location ~ ', '')));
  });
});
