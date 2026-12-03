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
  const lawPage = locationRegex('^/law/(');
  const lawId = locationRegex('^/law/\\d+');
  const lawEmbed = locationRegex('^/embed/');
  const ogImage = locationRegex('^/api/v1/og/law/');

  it.each(['/law/2375', '/law/greys-law', '/law/Greys-Law', '/law/law-123', '/law/0123'])('sends %s to the prerendered page or the API', (uri) => {
    expect(lawPage.test(uri)).toBe(true);
  });

  it.each(['/law', '/law/', '/law/a/b', '/law/a_b', '/law/-a', '/law/a-', '/law/a--b', '/law/x.php', '/law/2375/related', '/laws/greys-law'])('does not send %s to the law page route', (uri) => {
    expect(lawPage.test(uri)).toBe(false);
  });

  it.each(['/law/2375', '/law/2375/', '/law/0123'])('sends the old address %s to the backend for its redirect, ahead of the slug block', (uri) => {
    expect(lawId.test(uri)).toBe(true);
    expect(apex.indexOf('location ~ ^/law/\\d+')).toBeLessThan(apex.indexOf('location ~ ^/law/('));
  });

  it.each(['/law/greys-law', '/law/law-123', '/law/2375/related', '/law/2375x', '/law/'])('does not send %s to the id block', (uri) => {
    expect(lawId.test(uri)).toBe(false);
  });

  it('answers the old address from the backend alone: no try_files, so a stale prerendered /law/<id> never answers 200', () => {
    const start = apex.indexOf('location ~ ^/law/\\d+');
    const block = apex.slice(start, apex.indexOf('\n    }\n', start));
    expect(block).toContain('proxy_pass http://127.0.0.1:8787;');
    expect(block).toContain('proxy_intercept_errors on;');
    expect(block).not.toContain('try_files');
  });

  it('leaves /law/<id>/ to the backend, so it reaches the slug in one hop, and strips the slash from every other path', () => {
    expect(apex).toContain('rewrite ^/(?!law/\\d+/$)(.+)/$ /$1 permanent;');
    const rewrite = /^\/(?!law\/\d+\/$)(.+)\/$/;
    expect(rewrite.test('/law/2375/')).toBe(false);
    expect(rewrite.test('/law/greys-law/')).toBe(true);
    expect(rewrite.test('/browse/')).toBe(true);
    expect(rewrite.test('/law/2375/x/')).toBe(true);
  });

  it('keeps the exact /law and /law/null redirects, which win over the regex', () => {
    expect(apex).toContain('location = /law {');
    expect(apex).toContain('location = /law/null {');
    // Both are exact locations, so nginx picks them before it tries any regex location
  });

  it('falls back to the API for a law the static build does not have, and 404s an unknown slug there', () => {
    const block = apex.slice(apex.indexOf('location ~ ^/law/('), apex.indexOf('location ~ ^/category/'));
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
