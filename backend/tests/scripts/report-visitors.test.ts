import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyReferrer, readVisitorStats, summarizeVisitors } from '../../scripts/report-visitors.ts';

const DAY = '[04/Nov/2026:';
const CHROME = 'Mozilla/5.0 Chrome/140';
const BUNDLE = '/assets/index-CVEaaeiW.js';

function line(address: string, url: string, options: { status?: number; referrer?: string; agent?: string; method?: string; day?: string } = {}): string {
  const { status = 200, referrer = '-', agent = CHROME, method = 'GET', day = '04/Nov/2026' } = options;
  return `${address} - - [${day}:10:00:00 +0000] "${method} ${url} HTTP/2.0" ${status} 100 "${referrer}" "${agent}"`;
}

describe('classifyReferrer', () => {
  it.each([
    ['-', 'Direct or not sent'],
    ['', 'Direct or not sent'],
    ['https://murphys-laws.com/browse', 'This site'],
    ['https://www.google.co.il/', 'Search'],
    ['https://duckduckgo.com/', 'Search'],
    ['android-app://com.google.android.googlequicksearchbox/', 'Search'],
    ['https://gemini.google.com/app', 'AI assistant'],
    ['https://chatgpt.com/', 'AI assistant'],
    ['https://t.co/abc', 'Social'],
    ['https://old.reddit.com/r/x', 'Social'],
    ['https://notgoogle.example/', 'Other site'],
    ['not a url', 'Other site'],
    ['android-app://com.google.android.gm/', 'Other site'],
    ['https://mail.google.com/', 'Other site'],
    ['https://google.evil.com/', 'Other site'],
  ])('%s is %s', (referrer, expected) => {
    expect(classifyReferrer(referrer)).toBe(expected);
  });
});

describe('summarizeVisitors', () => {
  it('counts only clients that downloaded the app, with their first page as the landing', () => {
    const stats = summarizeVisitors([
      line('1.1.1.1', '/examples?utm=x', { referrer: 'https://www.google.com/' }),
      line('1.1.1.1', BUNDLE),
      line('1.1.1.1', '/law/a-slug', { referrer: 'https://murphys-laws.com/examples', status: 304 }),
      line('2.2.2.2', '/examples'),
      line('2.2.2.2', '/assets/index-legacy-DlehB4Y1.js', { status: 304 }),
      // A scraper with a browser User-Agent: pages, no bundle.
      line('3.3.3.3', '/browse'),
      'not a log line',
      '',
    ].join('\n'), DAY);
    expect(stats).toEqual({
      visitors: 2,
      pageLoads: 3,
      referrers: [{ name: 'Direct or not sent', visitors: 1 }, { name: 'Search', visitors: 1 }],
      landingPages: [{ path: '/examples', visitors: 2 }],
    });
  });

  it('leaves out bots, other days, failed and non-GET requests, the API and files', () => {
    const stats = summarizeVisitors([
      line('1.1.1.1', BUNDLE, { agent: 'Googlebot/2.1' }),
      line('2.2.2.2', BUNDLE, { day: '05/Nov/2026' }),
      line('3.3.3.3', BUNDLE, { status: 404 }),
      line('4.4.4.4', BUNDLE, { method: 'HEAD' }),
      line('5.5.5.5', '/api/v1/laws'),
      line('5.5.5.5', '/favicon.ico'),
      line('5.5.5.5', BUNDLE),
    ].join('\n'), DAY);
    // The last client's only page is a file, so it never loaded a page of the app.
    expect(stats).toEqual({ visitors: 0, pageLoads: 0, referrers: [], landingPages: [] });
  });

  it('does not count the pages the service worker downloads', () => {
    const stats = summarizeVisitors([
      line('1.1.1.1', '/offline', { referrer: 'https://murphys-laws.com/sw.js' }),
      line('1.1.1.1', BUNDLE, { referrer: 'https://murphys-laws.com/sw.js' }),
      line('1.1.1.1', '/browse'),
      line('1.1.1.1', BUNDLE, { referrer: 'https://murphys-laws.com/browse' }),
      // Only the worker's own downloads: not a visitor.
      line('2.2.2.2', '/browse'),
      line('2.2.2.2', BUNDLE, { referrer: 'https://murphys-laws.com/sw.js' }),
    ].join('\n'), DAY);
    expect(stats.visitors).toBe(1);
    expect(stats.pageLoads).toBe(1);
    expect(stats.landingPages).toEqual([{ path: '/browse', visitors: 1 }]);
  });

  it.each(['HeadlessChrome/151', 'Mediapartners-Google', 'Chrome-Lighthouse', 'meta-externalagent/1.1'])(
    'does not count %s',
    (agent) => {
      expect(summarizeVisitors([line('1.1.1.1', '/', { agent }), line('1.1.1.1', BUNDLE, { agent })].join('\n'), DAY).visitors).toBe(0);
    },
  );

  it('does not count pages the server renders itself', () => {
    const stats = summarizeVisitors([line('1.1.1.1', '/embed/law/x'), line('1.1.1.1', '/admin'), line('1.1.1.1', BUNDLE)].join('\n'), DAY);
    expect(stats.visitors).toBe(0);
  });

  it('keeps the ten most visited landing pages and cuts long paths', () => {
    const lines: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      lines.push(line(`10.0.0.${index}`, `/page-${String(index).padStart(2, '0')}`), line(`10.0.0.${index}`, BUNDLE));
    }
    lines.push(line('9.9.9.9', `/${'a'.repeat(200)}`), line('9.9.9.9', BUNDLE));
    const stats = summarizeVisitors(lines.join('\n'), DAY);
    expect(stats.landingPages).toHaveLength(10);
    expect(stats.landingPages[0]).toEqual({ path: `/${'a'.repeat(79)}`, visitors: 1 });
  });
});

describe('readVisitorStats', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('reads the rotated log before the current one', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'visitors-'));
    const log = path.join(dir, 'access.log');
    writeFileSync(`${log}.1`, line('1.1.1.1', '/first'));
    writeFileSync(log, [line('1.1.1.1', '/second'), line('1.1.1.1', BUNDLE)].join('\n'));
    expect(readVisitorStats(log, DAY).landingPages).toEqual([{ path: '/first', visitors: 1 }]);
  });

  it('works with one of the two files', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'visitors-'));
    const log = path.join(dir, 'access.log');
    writeFileSync(log, [line('1.1.1.1', '/'), line('1.1.1.1', BUNDLE)].join('\n'));
    expect(readVisitorStats(log, DAY).visitors).toBe(1);
  });

  it('throws rather than report zero when there is nothing to count or a file cannot be read', () => {
    dir = mkdtempSync(path.join(tmpdir(), 'visitors-'));
    const log = path.join(dir, 'access.log');
    expect(() => readVisitorStats(log, DAY)).toThrow('no lines of');
    writeFileSync(log, line('1.1.1.1', '/', { day: '05/Nov/2026' }));
    expect(() => readVisitorStats(log, DAY)).toThrow('no lines of');
    mkdirSync(`${log}.1`);
    expect(() => readVisitorStats(log, DAY)).toThrow('EISDIR');
  });
});
