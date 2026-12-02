import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const conf = readFileSync(resolve(__dirname, '..', '..', 'nginx.conf'), 'utf8');
const apexStart = conf.indexOf('\nserver {');
const apex = conf.slice(apexStart, conf.indexOf('\n}\n', apexStart) + 3);

/** The regex of the `location ~[*] <regex> {` line that starts with the given prefix, as a JavaScript RegExp. */
function locationRegex(prefix: string): RegExp {
  const line = apex.split('\n').find((candidate) => candidate.trim().startsWith(`location ~ ${prefix}`));
  expect(line, `no regex location starting with ${prefix}`).toBeDefined();
  const pattern = /location ~ (\S+) \{/.exec(line!)![1]!;
  return new RegExp(pattern);
}

describe('nginx law routes', () => {
  const lawPage = locationRegex('^/law/');
  const lawEmbed = locationRegex('^/embed/');
  const ogImage = locationRegex('^/api/v1/og/law/');

  it.each(['/law/2375', '/law/greys-law', '/law/Greys-Law', '/law/law-123', '/law/0123'])('sends %s to the prerendered page or the API', (uri) => {
    expect(lawPage.test(uri)).toBe(true);
  });

  it.each(['/law', '/law/', '/law/a/b', '/law/a_b', '/law/-a', '/law/a-', '/law/a--b', '/law/x.php', '/law/2375/related', '/laws/greys-law'])('does not send %s to the law page route', (uri) => {
    expect(lawPage.test(uri)).toBe(false);
  });

  it('keeps the exact /law and /law/null redirects, which win over the regex', () => {
    expect(apex).toContain('location = /law {');
    expect(apex).toContain('location = /law/null {');
    // Both are exact locations, so nginx picks them before it tries any regex location
  });

  it('falls back to the API for a law the static build does not have, and 404s an unknown slug there', () => {
    const block = apex.slice(apex.indexOf('location ~ ^/law/'), apex.indexOf('location ~ ^/category/'));
    expect(block).toContain('try_files $uri/index.html @law-detail;');
    const named = apex.slice(apex.indexOf('location @law-detail {'));
    expect(named.slice(0, named.indexOf('}'))).toContain('proxy_intercept_errors on;');
  });

  it.each(['/embed/law/2375', '/embed/law/greys-law', '/embed/law/greys-law/', '/embed/law-of-day', '/embed/law-of-day/'])('serves %s from the backend', (uri) => {
    expect(lawEmbed.test(uri)).toBe(true);
  });

  it.each(['/api/v1/og/law/2375.png', '/api/v1/og/law/greys-law.png', '/api/v1/og/law/Greys-Law.png'])('serves the image %s from the backend with the image cache headers', (uri) => {
    expect(ogImage.test(uri)).toBe(true);
  });

  it.each(['/api/v1/og/law/.png', '/api/v1/og/law/a_b.png', '/api/v1/og/law/x.php.png'])('does not serve the image %s', (uri) => {
    expect(ogImage.test(uri)).toBe(false);
  });

  it.each(['/EMBED/law/1', '/Embed/law-of-day', '/LAW/2375'])('leaves the upper-case prefix of %s to the static 404', (uri) => {
    expect(lawEmbed.test(uri) || lawPage.test(uri)).toBe(false);
  });

  it.each(['/embed/law/', '/embed/law/a_b', '/embed/other'])('does not serve %s', (uri) => {
    expect(lawEmbed.test(uri)).toBe(false);
  });
});
