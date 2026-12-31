import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildMultipartMessage,
  buildSubject,
  captureCommandStdout,
  collectDailyReport,
  escapeHtml,
  labelValueItem,
  mapLogSections,
  type LogAnalyzerJson,
  renderHtmlReport,
  mapVulnerabilitySection,
  renderPlainTextReport,
  runCli,
  wrapHtmlForMimeTransport,
  type DailyReport,
} from '../backend/scripts/render-daily-report.ts';

const SMTP_MAX_LINE_BYTES = 998;

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function htmlPartFromMultipart(message: string): string {
  const marker = 'Content-Type: text/html; charset=utf-8';
  const start = message.indexOf(marker);
  assert.ok(start >= 0);
  const bodyStart = message.indexOf('\n\n', start) + 2;
  const boundaryEnd = message.indexOf('\n--murphys-daily-', bodyStart);
  return message.slice(bodyStart, boundaryEnd === -1 ? undefined : boundaryEnd).trimEnd();
}

function simulateSmtpLineFolding(body: string): string {
  const out: string[] = [];
  for (const line of body.split('\n')) {
    if (utf8ByteLength(line) <= SMTP_MAX_LINE_BYTES) {
      out.push(line);
      continue;
    }
    let rest = line;
    while (utf8ByteLength(rest) > SMTP_MAX_LINE_BYTES) {
      let cut = 0;
      let bytes = 0;
      while (cut < rest.length) {
        const codePoint = rest.codePointAt(cut)!;
        const unitLength = codePoint > 0xffff ? 2 : 1;
        const unitBytes = utf8ByteLength(rest.slice(cut, cut + unitLength));
        if (bytes + unitBytes > SMTP_MAX_LINE_BYTES) {
          break;
        }
        bytes += unitBytes;
        cut += unitLength;
      }
      if (cut === 0) {
        cut = 1;
      }
      out.push(rest.slice(0, cut));
      rest = ` ${rest.slice(cut)}`;
    }
    if (rest.length > 0) {
      out.push(rest);
    }
  }
  return out.join('\n');
}

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

test('escapeHtml escapes metacharacters', () => {
  assert.equal(escapeHtml(`<script>"'&</script>`), '&lt;script&gt;&quot;&#39;&amp;&lt;/script&gt;');
});

test('captureCommandStdout preserves stdout on nonzero exit', () => {
  const output = captureCommandStdout('bash', ['-lc', 'echo inactive; exit 3']);
  assert.equal(output, 'inactive');
});

test('renderHtmlReport escapes dynamic values and avoids terminal separators', () => {
  const model: DailyReport = {
    date: '2026-10-11',
    subjectSuffix: '',
    preview: 'System status and security findings',
    summary: [{ label: 'API', value: 'Healthy', tone: 'success' }],
    sections: [
      {
        title: 'TRAFFIC & BANDWIDTH',
        items: [{ label: 'Top URL', value: '</script> & /laws' }],
      },
    ],
  };

  const html = renderHtmlReport(model);
  assert.match(html, /&lt;\/script&gt; &amp; \/laws/);
  assert.match(html, /max-width:640px/);
  assert.match(html, /Daily Status Report/);
  assert.match(html, /width:1%;white-space:nowrap/);
  assert.doesNotMatch(html, /━━━━━━━━|====|<pre>/);
});

test('renderHtmlReport applies tone colors in section rows', () => {
  const model: DailyReport = {
    date: '2026-10-11',
    subjectSuffix: '',
    preview: 'Preview',
    summary: [],
    sections: [
      {
        title: 'BACKUP STATUS',
        items: [{ value: 'WARNING: Backup is 72 hours old', tone: 'warning' }],
      },
    ],
  };

  const html = renderHtmlReport(model);
  assert.match(html, /color:#a16207/);
  assert.match(html, /WARNING: Backup is 72 hours old/);
});

test('mapVulnerabilitySection uses passing markers only when scan is clean', () => {
  const clean = mapVulnerabilitySection({
    summary: { totalIssues: 0, securityUpdates: 0, lines: ['No npm issues'] },
    findings: ['All clear'],
  });
  const plainClean = renderPlainTextReport({
    date: '2026-10-11',
    subjectSuffix: '',
    preview: '',
    summary: [],
    sections: [clean],
  });
  assert.match(plainClean, /\[OK\] No npm issues/);
  assert.match(plainClean, /\[OK\] All clear/);

  const failing = mapVulnerabilitySection({
    summary: {
      totalIssues: 3,
      securityUpdates: 2,
      lines: ['2 security updates available'],
    },
    findings: ['High: lodash dependency'],
  });
  const plainFail = renderPlainTextReport({
    date: '2026-10-11',
    subjectSuffix: '',
    preview: '',
    summary: [],
    sections: [failing],
  });
  assert.match(plainFail, /\[!\] 2 security updates available/);
  assert.match(plainFail, /\[!\] High: lodash dependency/);
  assert.doesNotMatch(plainFail, /\[OK\]/);
  assert.match(plainFail, /Total issues: \[!\] 3/);
});

test('buildTestEmailReport vulnerability fixture has consistent issue count', () => {
  const report = collectDailyReport({ mode: 'test-email', now: new Date('2026-10-11T12:00:00Z') });
  const vuln = report.sections.find((entry) => entry.title === 'WEEKLY VULNERABILITY SCAN');
  assert.ok(vuln);
  const plain = renderPlainTextReport(report);
  assert.doesNotMatch(plain, /Total issues: [1-9]/);
  assert.match(plain, /No critical vulnerabilities or security updates found/);
});

test('renderPlainTextReport mirrors section content', () => {
  const model: DailyReport = {
    date: '2026-10-11',
    subjectSuffix: '',
    preview: 'Preview',
    summary: [],
    sections: [
      {
        title: 'TRAFFIC & BANDWIDTH',
        items: [{ label: 'Top URL', value: '</script> & /laws' }],
      },
    ],
  };

  const plain = renderPlainTextReport(model);
  assert.match(plain, /Daily Status Report/);
  assert.match(plain, /Top URL: <\/script> & \/laws/);
});

test('renderPlainTextReport tags glance rows from tone', () => {
  const model: DailyReport = {
    date: '2026-10-11',
    subjectSuffix: '',
    preview: 'Preview',
    summary: [
      { label: 'API', value: 'Healthy', tone: 'success' },
      { label: 'Security', value: '2 attempts', tone: 'warning' },
    ],
    sections: [],
  };
  const plain = renderPlainTextReport(model);
  assert.match(plain, /API: \[OK\] Healthy/);
  assert.match(plain, /Security: \[!\] 2 attempts/);
});

test('renderHtmlReport uses exclamation for attention glyphs', () => {
  const model: DailyReport = {
    date: '2026-10-11',
    subjectSuffix: '',
    preview: 'Preview',
    summary: [{ label: 'Security', value: '2 attempts', tone: 'warning' }],
    sections: [
      {
        title: 'PEAK',
        items: [
          {
            label: 'CPU',
            value: '88 %',
            tone: 'warning',
            timestamp: '2026-10-09T08:00:00Z',
          },
        ],
      },
      {
        title: 'CALLOUT',
        items: [{ value: 'Stale backup', tone: 'warning' }],
      },
    ],
  };
  const html = renderHtmlReport(model);
  assert.match(html, />!<\/span>/);
  assert.match(html, /font-weight:bold;">! /);
  assert.doesNotMatch(html, /&#9650;/);
});

test('wrapHtmlForMimeTransport keeps HTML lines SMTP-safe', () => {
  const report = collectDailyReport({ mode: 'test-email', now: new Date('2026-10-11T12:00:00Z') });
  const wrapped = wrapHtmlForMimeTransport(renderHtmlReport(report));
  for (const line of wrapped.split('\n')) {
    const bytes = utf8ByteLength(line);
    assert.ok(
      bytes <= SMTP_MAX_LINE_BYTES,
      `line utf8 length ${bytes} exceeds ${SMTP_MAX_LINE_BYTES}`,
    );
  }
  const folded = simulateSmtpLineFolding(wrapped);
  assert.doesNotMatch(folded, /< td\b/);
  assert.doesNotMatch(folded, /< tr\b/);
  assert.match(folded, /MAIN DROPLET \(murphys-laws\.com\)/);
  assert.match(folded, /ssh murphys-main/);
});

test('renderHtmlReport allows long label cells to wrap on narrow screens', () => {
  const report = collectDailyReport({ mode: 'test-email', now: new Date('2026-10-11T12:00:00Z') });
  const html = renderHtmlReport(report);
  assert.match(html, /MAIN DROPLET \(murphys-laws\.com\)/);
  assert.match(html, /width:38%;white-space:normal;overflow-wrap:break-word;word-break:normal;/);
  assert.match(html, /MAIN DROPLET \(murphys-laws\.com\)[\s\S]*width:62%;[\s\S]*ssh murphys-main/);
  assert.doesNotMatch(html, /max-width:42%;white-space:normal;word-break:break-word;/);
});

test('renderHtmlReport renders section bullets as full-width list lines', () => {
  const report = collectDailyReport({ mode: 'test-email', now: new Date('2026-10-11T12:00:00Z') });
  const html = renderHtmlReport(report);
  assert.match(
    html,
    /colspan="2"[^>]*>[\s\S]*&bull;[\s\S]*Keep current application droplet size/,
  );
  assert.match(
    html,
    /colspan="2"[^>]*>[\s\S]*&bull;[\s\S]*All tests should pass, including the encrypted off-site copy checks/,
  );
});

test('wrapHtmlForMimeTransport folds multibyte text on safe boundaries', () => {
  const emoji = '😀'.repeat(400);
  const wrapped = wrapHtmlForMimeTransport(
    `<table><tr><td>${escapeHtml(emoji)}</td></tr></table>`,
  );
  for (const line of wrapped.split('\n')) {
    assert.ok(utf8ByteLength(line) <= SMTP_MAX_LINE_BYTES);
  }
  assert.match(wrapped, /😀/);
  assert.doesNotMatch(wrapped, /&#[0-9]+;\n/);
});

test('buildMultipartMessage uses multipart alternative', () => {
  const model: DailyReport = {
    date: '2026-10-11',
    subjectSuffix: '',
    preview: 'Preview',
    summary: [],
    sections: [],
  };

  const { message, subject } = buildMultipartMessage(model, {
    from: 'Test <test@example.com>',
    to: 'user@example.com',
  });

  assert.match(subject, /Daily Status Report - 2026-10-11/);
  assert.match(message, /multipart\/alternative/);
  assert.match(message, /Content-Type: text\/plain/);
  assert.match(message, /Content-Type: text\/html/);
});

test('runCli --test-email requires DAILY_REPORT_TEST_RECIPIENT', () => {
  const env = { ...process.env };
  delete env.DAILY_REPORT_TEST_RECIPIENT;
  assert.throws(
    () => runCli(['--test-email'], { env, sendmailPath: '/bin/false' }),
    /DAILY_REPORT_TEST_RECIPIENT/,
  );
});

test('test-email subject includes UTC timestamp tag', () => {
  const report = collectDailyReport({ mode: 'test-email', now: new Date('2026-10-11T12:08:10.123Z') });
  assert.match(buildSubject(report), /\[test 2026-10-11T12:08:10Z\]/);
});

test('collectDailyReport test fixture includes all optional sections', () => {
  const report = collectDailyReport({ mode: 'test-email', now: new Date('2026-10-11T05:00:00Z') });
  const titles = report.sections.map((section) => section.title).join('\n');

  assert.match(titles, /WEEKLY VULNERABILITY SCAN/);
  assert.match(titles, /MONTHLY COST OPTIMIZATION REPORT/);
  assert.match(titles, /PEAK RESOURCE USAGE/);
  assert.match(titles, /MONTHLY BACKUP TEST REMINDER/);
  assert.doesNotMatch(renderPlainTextReport(report), /COST OPTIMIZATION REPORT\n.*====/s);
});

// The analyzer reports the previous UTC day by default.
function nginxLogDate(date = new Date(Date.now() - 86_400_000)): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${day}/${months[date.getUTCMonth()]}/${date.getUTCFullYear()}`;
}

test('log-analyzer --format json includes detail arrays', () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'log-analyzer-'));
  const logPath = path.join(tempDir, 'access.log');
  const today = nginxLogDate();
  writeFileSync(
    logPath,
    `1.2.3.4 - - [${today}:12:00:00 +0000] "GET /missing HTTP/1.1" 404 123 "-" "sqlmap"\n` +
      `1.2.3.4 - - [${today}:12:01:00 +0000] "GET /api HTTP/1.1" 200 123 "-" "Mozilla"\n` +
      `5.6.7.8 - - [${today}:12:02:00 +0000] "GET / HTTP/1.1" "-" 0 "-" "Mozilla"\n`,
  );

  const script = path.join(rootDirectory, 'backend/scripts/log-analyzer.sh');
  const stdout = execFileSync('bash', [script, '--format', 'json'], {
    env: { ...process.env, NGINX_ACCESS_LOG: logPath, LOG_ANALYZER_LOG: path.join(tempDir, 'log.log') },
    encoding: 'utf8',
  });

  const parsed = JSON.parse(stdout) as {
    statusCodes: Array<{ code: number; count: number }>;
    topUrls: Array<{ url: string; count: number }>;
  };

  assert.deepEqual(parsed.statusCodes.find((row) => row.code === 404), { code: 404, count: 1 });
  assert.deepEqual(
    parsed.statusCodes.map((row) => row.code).sort(),
    [200, 404],
    'a non-numeric status field ("-") must be excluded, not break JSON generation',
  );
  assert.deepEqual(parsed.topUrls.find((row) => row.url === '/missing'), { url: '/missing', count: 1 });
});

function logFixture(overrides: Partial<LogAnalyzerJson> = {}): LogAnalyzerJson {
  return {
    summary: {
      totalAttackAttempts: 8,
      totalRequests: 300,
      errors4xx: 231,
      errors5xx: 0,
      attackLines: ['Path Traversal: 7 attempts', 'No security issues detected in logs'],
    },
    statusCodes: [{ code: 404, count: 231 }],
    topUrls: [{ url: '/missing', count: 12 }],
    topIps: [{ ip: '1.2.3.4', count: 40 }],
    suspiciousUserAgents: [{ agent: 'sqlmap/1.7', count: 3 }],
    errorSamples: [
      {
        code: 404,
        total: 231,
        samples: [
          { count: 20, ip: '1.2.3.4', agent: 'sqlmap/1.7', request: 'GET /wp-login.php' },
          { count: 5, ip: '5.6.7.8', agent: '-', request: 'GET /.env' },
        ],
      },
    ],
    securityFindings: [{ category: 'Path Traversal', count: 7, samples: ['1.2.3.4 - - "GET /../.env HTTP/1.1" 400 166'] }],
    applicationErrors: [],
    ...overrides,
  };
}

function reportFromSections(sections: DailyReport['sections']): DailyReport {
  return { date: '2026-10-22', subjectSuffix: '', summary: [], preview: 'preview', sections };
}

test('labelValueItem splits "Label: value" lines and keeps others as plain text', () => {
  assert.deepEqual(labelValueItem('Total Requests: 4500'), { label: 'Total Requests', value: '4500' });
  assert.deepEqual(labelValueItem('Bandwidth: 39MB: peak'), { label: 'Bandwidth', value: '39MB: peak' });
  assert.deepEqual(labelValueItem('no separator'), { value: 'no separator', kind: 'text' });
});

test('mapLogSections renders log rows without bullets and adds HTTP error examples', () => {
  const report = reportFromSections(mapLogSections(logFixture(), '2026-10-10'));
  const html = renderHtmlReport(report);
  assert.equal(html.includes('&bull;'), false);
  assert.match(html, /HTTP 404 - 231 requests, top 2 distinct/);
  assert.match(html, /GET \/wp-login\.php/);
  assert.match(html, /20 requests - e\.g\. 1\.2\.3\.4 - sqlmap\/1\.7/);
  assert.match(html, />Path Traversal<\/td>/);

  const plain = renderPlainTextReport(report);
  assert.match(plain, /HTTP 404 - 231 requests, top 2 distinct/);
  assert.match(plain, /GET \/\.env: 5 requests - e\.g\. 5\.6\.7\.8 - -/);
  assert.match(plain, /Path Traversal: 7 attempts/);
  assert.equal(plain.includes('•'), false);
});

test('mapLogSections says whether attack attempts were blocked or answered with 2xx/3xx', () => {
  const blocked = logFixture({
    summary: { ...logFixture().summary, servedAttackAttempts: 0 },
    securityFindings: [{ category: 'Path Traversal', count: 7, samples: [], served: 0, servedSamples: [] }],
  });
  const blockedPlain = renderPlainTextReport(reportFromSections(mapLogSections(blocked, '2026-10-10')));
  assert.equal((blockedPlain.match(/Answered with 2xx\/3xx: none/g) ?? []).length, 2);
  assert.equal(blockedPlain.includes('review these'), false);

  const servedLine = '1.2.3.4 - - "GET /../.env HTTP/1.1" 200 166';
  const served = logFixture({
    summary: { ...logFixture().summary, servedAttackAttempts: 2 },
    securityFindings: [{ category: 'Path Traversal', count: 7, samples: [], served: 2, servedSamples: [servedLine] }],
  });
  const servedPlain = renderPlainTextReport(reportFromSections(mapLogSections(served, '2026-10-10')));
  assert.equal((servedPlain.match(/Answered with 2xx\/3xx \(not blocked, review these\): 2/g) ?? []).length, 2);
  assert.match(servedPlain, /GET \/\.\.\/\.env HTTP\/1\.1" 200 166/);
  assert.equal(servedPlain.includes('Answered with 2xx/3xx: none'), false);
});

test('mapLogSections lists no served lines when the finding has a count but no samples, or samples but no count', () => {
  const noSamples = logFixture({
    securityFindings: [{ category: 'Path Traversal', count: 7, samples: [], served: 2 }],
  });
  const plain = renderPlainTextReport(reportFromSections(mapLogSections(noSamples, '2026-10-10')));
  assert.match(plain, /Answered with 2xx\/3xx \(not blocked, review these\): 2/);

  const noCount = logFixture({
    securityFindings: [{ category: 'Path Traversal', count: 7, samples: [], servedSamples: ['1.2.3.4 - - "GET /x HTTP/1.1" 200 1'] }],
  });
  assert.equal(renderPlainTextReport(reportFromSections(mapLogSections(noCount, '2026-10-10'))).includes('GET /x HTTP/1.1'), false);
});

test('mapLogSections puts the served verdict in the summary section and the finding section separately', () => {
  const sections = mapLogSections(
    logFixture({
      summary: { ...logFixture().summary, servedAttackAttempts: 1 },
      securityFindings: [{ category: 'Path Traversal', count: 7, samples: [], served: 0, servedSamples: [] }],
    }),
    '2026-10-10',
  );
  const rows = (title: string) => sections.find((entry) => entry.title === title)?.items.map((item) => `${item.label}=${item.value}`) ?? [];
  assert.ok(rows('LOG ANALYSIS & ATTACK DETECTION').includes('Answered with 2xx/3xx (not blocked, review these)=1'));
  assert.ok(rows('PATH TRAVERSAL ATTEMPTS').includes('Answered with 2xx/3xx=none'));
});

test('mapLogSections shows no verdict when the analyzer predates served counts or nothing was attempted', () => {
  const old = renderPlainTextReport(reportFromSections(mapLogSections(logFixture(), '2026-10-10')));
  assert.equal(old.includes('Answered with 2xx/3xx'), false);
  assert.equal(old.includes('review these'), false);

  const quiet = logFixture({
    summary: { ...logFixture().summary, totalAttackAttempts: 0, servedAttackAttempts: 0 },
    securityFindings: [],
  });
  assert.equal(renderPlainTextReport(reportFromSections(mapLogSections(quiet, '2026-10-10'))).includes('Answered with 2xx/3xx'), false);
});

test('mapLogSections lists the home and law page views in the access log section', () => {
  const sections = mapLogSections(logFixture({ pageViews: { home: 120, law: 45 } }), '2026-10-10');
  const nginx = sections.find((entry) => entry.title === 'NGINX ACCESS LOG ANALYSIS');
  const rows = nginx?.items.map((item) => `${item.label ?? item.kind}=${item.value}`) ?? [];
  assert.deepEqual(rows.slice(0, 5), [
    'Day covered=2026-10-10 (UTC)',
    'Total requests=300',
    'subheading=Page views (crawlers left out)',
    'Home page=120 views',
    'Law pages=45 views',
  ]);
  const plain = renderPlainTextReport(reportFromSections(sections));
  assert.match(plain, /Home page: 120 views/);
  assert.match(plain, /Law pages: 45 views/);
});

test('mapLogSections omits the page views when the analyzer predates them', () => {
  const plain = renderPlainTextReport(reportFromSections(mapLogSections(logFixture(), '2026-10-10')));
  assert.equal(plain.includes('Page views'), false);
  assert.equal(plain.includes('Home page:'), false);
});

test('mapLogSections omits the HTTP error group when the analyzer predates errorSamples', () => {
  const report = reportFromSections(mapLogSections(logFixture({ errorSamples: undefined }), '2026-10-10'));
  assert.equal(renderPlainTextReport(report).includes('HTTP 404'), false);
});

test('mapLogSections truncates very long error sample requests and user agents', () => {
  const fixture = logFixture();
  fixture.errorSamples = [
    {
      code: 400,
      total: 1,
      samples: [{ count: 1, ip: '1.2.3.4', agent: 'A'.repeat(400), request: `\\x16\\x03${'\\xAB'.repeat(500)}` }],
    },
  ];
  const plain = renderPlainTextReport(reportFromSections(mapLogSections(fixture, '2026-10-10')));
  const line = plain.split('\n').find((row) => row.includes('\\x16\\x03')) ?? '';
  assert.ok(line.length > 0 && line.length < 400, `row length ${line.length}`);
  assert.match(line, /\.\.\.: 1 requests/);
  assert.match(line, /A{20,}\.\.\.$/);
});

test('renderHtmlReport renders text rows without a bullet', () => {
  const html = renderHtmlReport(
    reportFromSections([{ title: "MURPHY'S LAW OF THE DAY", items: [{ value: 'Anything can go wrong.', kind: 'text' }] }]),
  );
  assert.match(html, /Anything can go wrong\./);
  assert.equal(html.includes('&bull;'), false);
});

test('log-analyzer errorSamples caps at 10 distinct requests per code, most frequent first', () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'log-analyzer-errors-'));
  const logPath = path.join(tempDir, 'access.log');
  const today = nginxLogDate();
  const lines: string[] = [];
  for (let index = 0; index < 14; index += 1) {
    lines.push(`1.1.1.${index} - - [${today}:12:00:00 +0000] "GET /missing-${index} HTTP/1.1" 404 10 "-" "bot"`);
  }
  for (let repeat = 0; repeat < 5; repeat += 1) {
    lines.push(`9.9.9.9 - - [${today}:12:00:00 +0000] "GET /missing-0 HTTP/1.1" 404 10 "-" "bot"`);
  }
  lines.push(`2.2.2.2 - - [${today}:12:01:00 +0000] "GET /boom HTTP/1.1" 502 10 "-" "Mozilla"`);
  // A 200 whose response size is 404 bytes must not be counted as a 4xx error.
  lines.push(`3.3.3.3 - - [${today}:12:02:00 +0000] "GET /big HTTP/1.1" 200 404 "-" "Mozilla"`);
  writeFileSync(logPath, `${lines.join('\n')}\n`);

  const script = path.join(rootDirectory, 'backend/scripts/log-analyzer.sh');
  const stdout = execFileSync('bash', [script, '--format', 'json'], {
    env: { ...process.env, NGINX_ACCESS_LOG: logPath, LOG_ANALYZER_LOG: path.join(tempDir, 'log.log') },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const parsed = JSON.parse(stdout) as {
    summary: { errors4xx: number; errors5xx: number };
    errorSamples: Array<{ code: number; total: number; samples: Array<{ count: number; request: string; ip: string }> }>;
  };

  assert.equal(parsed.summary.errors4xx, 19);
  assert.equal(parsed.summary.errors5xx, 1);

  assert.deepEqual(parsed.errorSamples.map((group) => group.code), [404, 502]);
  const notFound = parsed.errorSamples[0];
  assert.equal(notFound.total, 19);
  assert.equal(notFound.samples.length, 10);
  assert.deepEqual(notFound.samples[0], { count: 6, ip: '1.1.1.0', agent: 'bot', request: 'GET /missing-0' });
  assert.equal(parsed.errorSamples[1].samples[0].request, 'GET /boom');
});

// The scripts under test count only recent rows, measured from the real clock, so a fixed date in a fixture stops matching
// as the calendar moves on: analyze-resource-peaks.sh reads the CSV of every month its window touches, and it and the
// capacity analyzer behind cost-optimization-report.sh both use only rows from the last 30 days. This sample is a day old,
// which leaves a wide margin on both sides of that window, and is stamped in UTC like the collector writes it. The
// file name's month is the timestamp's month, so the row is in the current or the previous month's file.
// The response times are the frontend, API and database columns; an empty one is allowed.
function recentMetricsSample(role: string, responseTimes: { frontend?: number; api?: number; db?: number } = {}) {
  const timestamp = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const header =
    'timestamp,role,frontend_response_ms,api_response_ms,db_query_ms,memory_used_mb,memory_available_mb,memory_pressure_percent,swap_used_mb,swap_in,swap_out,cpu_cores,cpu_load_1m,cpu_load_5m,cpu_load_15m,cpu_normalized_percent,disk_used_gb,disk_available_gb,disk_percent,db_size_mb,pm2_api_restarts,pm2_api_uptime_hours,pm2_api_rss_mb,pm2_api_memory_limit_mb,collector_errors';
  const times = [responseTimes.frontend, responseTimes.api, responseTimes.db].map((value) => value ?? '').join(',');
  const row = `${timestamp},${role},${times},400,500,50,0,0,0,1,0.5,0.4,0.3,50,10,14,49,1.6,0,1,120,512,`;
  return { timestamp, fileName: `metrics-${role}-${timestamp.slice(0, 7)}.csv`, content: `${header}\n${row}\n` };
}

test('analyze-resource-peaks --format json returns metrics array', () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'peaks-'));
  const metricsDir = path.join(tempDir, 'metrics');
  mkdirSync(metricsDir, { recursive: true });
  const sample = recentMetricsSample('main-app');
  writeFileSync(path.join(metricsDir, sample.fileName), sample.content);

  const script = path.join(rootDirectory, 'backend/scripts/analyze-resource-peaks.sh');
  const stdout = execFileSync('bash', [script, '--format', 'json', '--role', 'main-app'], {
    env: { ...process.env, METRICS_DIR: metricsDir },
    encoding: 'utf8',
  });

  const parsed = JSON.parse(stdout) as { metrics: Array<{ label: string; value: string; timestamp: string }>; sampleCount: number };
  // A fixture outside the 30-day window prints {"sampleCount":0,"metrics":[]}.
  assert.equal(parsed.sampleCount, 1);
  assert.deepEqual(parsed.metrics.find((metric) => metric.label === 'Min MemAvailable MB'), {
    label: 'Min MemAvailable MB',
    value: '500 MB',
    timestamp: sample.timestamp,
  });
});

test('cost-optimization-report --format json includes capacity decision', () => {
  const metricsDir = mkdtempSync(path.join(tmpdir(), 'cost-metrics-'));
  const sample = recentMetricsSample('main-app', { frontend: 100, api: 100, db: 1 });
  writeFileSync(path.join(metricsDir, sample.fileName), sample.content);

  const inventoryFile = path.join(rootDirectory, 'backend/config/infrastructure-inventory.json.example');
  const script = path.join(rootDirectory, 'backend/scripts/cost-optimization-report.sh');
  const stdout = execFileSync('bash', [script, '--format', 'json', '--no-email'], {
    env: {
      ...process.env,
      REPO_ROOT: rootDirectory,
      METRICS_DIR: metricsDir,
      INVENTORY_FILE: inventoryFile,
      PATH: `${path.join(rootDirectory, 'node_modules/.bin')}:${process.env.PATH ?? ''}`,
    },
    encoding: 'utf8',
  });

  const parsed = JSON.parse(stdout) as { capacity: { decision: string; reasons: string[] } };
  // One sample is far below the 90% hourly coverage the analyzer needs, so the decision is "Collecting baseline", and the
  // reason says how many samples it counted (analyze-capacity-metrics.ts): a fixture outside the 30-day window gives 0.
  assert.equal(parsed.capacity.decision, 'Collecting baseline', JSON.stringify(parsed.capacity));
  assert.ok(
    parsed.capacity.reasons.some((reason) => reason.includes('; 1 raw samples')),
    JSON.stringify(parsed.capacity),
  );
});

test('vulnerability-scanner --format json returns summary object', () => {
  const script = path.join(rootDirectory, 'backend/scripts/vulnerability-scanner.sh');
  const stdout = execFileSync('bash', [script, '--format', 'json'], {
    env: { ...process.env, VULNERABILITY_SCANNER_SKIP_APT: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const parsed = JSON.parse(stdout) as { summary: { totalIssues: number } };
  assert.ok(typeof parsed.summary.totalIssues === 'number');
});

test('runCli test-email sends multipart message when recipient set', () => {
  const tempDir = mkdtempSync(path.join(tmpdir(), 'sendmail-'));
  const sendmailPath = path.join(tempDir, 'sendmail.sh');
  writeFileSync(
    sendmailPath,
    `#!/usr/bin/env bash
cat > "${path.join(tempDir, 'message.eml')}"
`,
    { mode: 0o755 },
  );

  runCli(['--test-email'], {
    env: {
      ...process.env,
      DAILY_REPORT_TEST_RECIPIENT: 'test@example.com',
    },
    sendmailPath,
  });

  const message = readFileSync(path.join(tempDir, 'message.eml'), 'utf8');
  assert.match(message, /MONTHLY COST OPTIMIZATION REPORT/);
  assert.match(message, /PEAK RESOURCE USAGE/);
  assert.match(message, /WEEKLY VULNERABILITY SCAN/);
  assert.doesNotMatch(message, /====/);
});

test('deploy workflow sends template smoke email when renderer changes', () => {
  const deployWorkflow = readFileSync(
    path.join(rootDirectory, '.github/workflows/deploy.yml'),
    'utf8',
  );
  assert.match(deployWorkflow, /render-daily-report\.ts/);
  assert.match(deployWorkflow, /DAILY_REPORT_TEST_RECIPIENT/);
  assert.match(deployWorkflow, /daily-report\.sh --test-email/);
});
