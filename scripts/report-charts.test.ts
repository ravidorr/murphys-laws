import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  formatChartDay,
  formatChartValue,
  renderChart,
  stackSegments,
  summarizeSeries,
  type ChartSpec,
} from '../backend/scripts/report-charts.ts';
import {
  HISTORY_DAYS,
  backupDaysFromListing,
  ipValues,
  leadingNumber,
  mergeDays,
  nginxBackfillCommand,
  parseNginxBackfill,
  performanceDaysFromCsv,
  readHistory,
  recentPerformanceMeans,
  seriesValues,
  shiftDay,
  statusCodeValues,
  topEntries,
  windowDays,
  writeHistory,
  type HistoryDay,
} from '../backend/scripts/report-history.ts';
import {
  HTML_REPORT_BUDGET_BYTES,
  attachCharts,
  backfillHistory,
  performanceCsvTexts,
  recordHistoryAndAttachCharts,
  renderHtmlReport,
  renderPlainTextReport,
  type DailyReport,
  type ReportSection,
} from '../backend/scripts/render-daily-report.ts';

const TODAY = '2026-12-01';
const DAYS = windowDays(TODAY);

// Backfill reads fixed server paths by default; point them at empty directories so no test depends on the host.
process.env.REPORT_PERFORMANCE_DIR = mkdtempSync(path.join(tmpdir(), 'report-perf-'));
process.env.REPORT_BACKUP_DIR = mkdtempSync(path.join(tmpdir(), 'report-backups-'));
process.env.NGINX_ACCESS_LOG = path.join(mkdtempSync(path.join(tmpdir(), 'report-nginx-')), 'access.log');

function tempDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'report-charts-'));
}

function bars(values: Array<number | null>, extra: Partial<Extract<ChartSpec, { kind: 'bars' }>> = {}): ChartSpec {
  return { kind: 'bars', days: DAYS, values, unit: 'count', ...extra };
}

/** The days a plot's cells stand for: each cell counts for its colspan. */
function plotCells(html: string): number {
  return [...html.matchAll(/<td(?: colspan="(\d+)")? style="border-bottom:\d+px solid[^"]*"><\/td>/g)].reduce(
    (total, match) => total + Number(match[1] ?? 1),
    0,
  );
}

function ramp(count: number, step = 1): number[] {
  return Array.from({ length: count }, (_, index) => (index + 1) * step);
}

// ---------------------------------------------------------------------------------------------------------------
// History file and day arithmetic
// ---------------------------------------------------------------------------------------------------------------

test('windowDays ends on the given day and shiftDay crosses month and year ends', () => {
  assert.equal(DAYS.length, HISTORY_DAYS);
  assert.equal(DAYS[0], '2026-11-02');
  assert.equal(DAYS[DAYS.length - 1], TODAY);
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
});

test('readHistory treats a missing, unparsable or non-array file as empty', () => {
  const dir = tempDir();
  assert.deepEqual(readHistory(path.join(dir, 'none.json')), []);
  writeFileSync(path.join(dir, 'bad.json'), '{not json');
  assert.deepEqual(readHistory(path.join(dir, 'bad.json')), []);
  writeFileSync(path.join(dir, 'object.json'), '{"a":1}');
  assert.deepEqual(readHistory(path.join(dir, 'object.json')), []);
});

test('readHistory keeps valid days and drops malformed entries and non-numeric values', () => {
  const dir = tempDir();
  const file = path.join(dir, 'h.json');
  writeFileSync(
    file,
    JSON.stringify([
      null,
      'x',
      { date: 'yesterday', values: {} },
      { date: '2026-11-30', fullDay: true, values: { requests: 5, api_ms: 'slow', db_ms: null }, statusCodes: { '200': 4, '404': 'x' }, ips: { '1.2.3.4': 9 } },
      { date: '2026-11-29', values: 7 },
    ]),
  );
  assert.deepEqual(readHistory(file), [
    { date: '2026-11-30', fullDay: true, values: { requests: 5 }, statusCodes: { '200': 4 }, ips: { '1.2.3.4': 9 } },
    { date: '2026-11-29', values: {} },
  ]);
});

test('writeHistory creates the directory and round-trips through readHistory', () => {
  const file = path.join(tempDir(), 'nested', 'dir', 'h.json');
  const days: HistoryDay[] = [{ date: '2026-11-30', fullDay: true, values: { requests: 1 }, statusCodes: { '200': 1 } }];
  writeHistory(file, days);
  assert.deepEqual(readHistory(file), days);
  assert.equal(existsSync(`${file}.tmp`), false);
});

test('readHistory drops the access-log numbers of a day that was not counted in full', () => {
  const file = path.join(tempDir(), 'h.json');
  writeFileSync(
    file,
    JSON.stringify([
      {
        date: '2026-11-30',
        values: { requests: 5, bandwidth_mb: 1, attacks: 2, errors_4xx: 3, errors_5xx: 4, ssh_failed: 6, api_ms: 7 },
        statusCodes: { '200': 4 },
        ips: { '1.2.3.4': 9 },
      },
    ]),
  );
  assert.deepEqual(readHistory(file), [{ date: '2026-11-30', values: { ssh_failed: 6, api_ms: 7 } }]);
});

test('mergeDays keeps a day marked as counted in full', () => {
  const full: HistoryDay = { date: '2026-11-30', fullDay: true, values: { requests: 1 } };
  const partial: HistoryDay = { date: '2026-11-30', values: { api_ms: 2 } };
  assert.equal(mergeDays([full], [partial], TODAY)[0].fullDay, true);
  assert.equal(mergeDays([partial], [full], TODAY)[0].fullDay, true);
  assert.equal('fullDay' in mergeDays([partial], [partial], TODAY)[0], false);
});

test('mergeDays lets updates win per value, keeps the rest, sorts and prunes', () => {
  const history: HistoryDay[] = [
    { date: '2026-11-30', values: { requests: 1, api_ms: 9 }, statusCodes: { '200': 1 } },
    { date: '2026-01-01', values: { requests: 1 } },
  ];
  const merged = mergeDays(
    history,
    [
      { date: '2026-12-01', values: { requests: 3 } },
      { date: '2026-11-30', values: { requests: 2 }, statusCodes: { '404': 5 }, ips: { '9.9.9.9': 4 } },
      { date: '2027-01-01', values: { requests: 99 } },
    ],
    TODAY,
  );
  assert.deepEqual(merged, [
    { date: '2026-11-30', values: { requests: 2, api_ms: 9 }, statusCodes: { '404': 5 }, ips: { '9.9.9.9': 4 } },
    { date: '2026-12-01', values: { requests: 3 } },
  ]);
});

test('series lookups return null for days the history lacks', () => {
  const history: HistoryDay[] = [
    { date: '2026-11-30', values: { requests: 4 }, statusCodes: { '200': 4 }, ips: { '1.1.1.1': 2 } },
    { date: TODAY, values: {} },
  ];
  assert.deepEqual(seriesValues(history, DAYS.slice(-3), 'requests'), [null, 4, null]);
  assert.deepEqual(statusCodeValues(history, DAYS.slice(-3), '200'), [null, 4, null]);
  assert.deepEqual(statusCodeValues(history, DAYS.slice(-3), '500'), [null, 0, null]);
  assert.deepEqual(ipValues(history, DAYS.slice(-3), '1.1.1.1'), [null, 2, null]);
  assert.deepEqual(ipValues(history, DAYS.slice(-3), '2.2.2.2'), [null, null, null]);
});

test('leadingNumber reads the first number of a report value', () => {
  assert.equal(leadingNumber('24 (SSH 1, scanners 23)'), 24);
  assert.equal(leadingNumber(' 32.05'), 32.05);
  assert.equal(leadingNumber('none'), null);
  assert.equal(leadingNumber(undefined), null);
  assert.equal(leadingNumber(null), null);
});

test('topEntries keeps the busiest, ties by name', () => {
  assert.deepEqual(topEntries({ b: 2, a: 2, c: 9, d: 1 }, 3), { c: 9, a: 2, b: 2 });
});

// ---------------------------------------------------------------------------------------------------------------
// Backfill parsers
// ---------------------------------------------------------------------------------------------------------------

const CSV_HEADER =
  'timestamp,role,frontend_response_ms,api_response_ms,db_query_ms,memory_used_mb,memory_available_mb,memory_pressure_percent,swap_used_mb,swap_in,swap_out,cpu_cores,cpu_load_1m,cpu_load_5m,cpu_load_15m,cpu_normalized_percent,disk_used_gb,disk_available_gb,disk_percent';

function csvRow(timestamp: string, frontend: string, api: string, memory: string, disk: string): string {
  return `${timestamp},main-app,${frontend},${api},0,500,400,${memory},0,0,0,1,0.1,0.1,0.1,10,12,${disk},50`;
}

test('performanceDaysFromCsv averages response times and memory and takes the last free disk of each day', () => {
  const csv = [
    CSV_HEADER,
    csvRow('2026-11-29T01:00:00Z', '100', '200', '40', '13'),
    csvRow('2026-11-29T02:00:00Z', '300', '', '60', '12'),
    csvRow('2026-11-30T01:00:00Z', '', '50', '', ''),
    'garbage,row',
    csvRow('not-a-day', '1', '1', '1', '1'),
  ].join('\n');
  const days = performanceDaysFromCsv([csv, 'only,a,header', CSV_HEADER]);
  const byDate = Object.fromEntries(days.map((day) => [day.date, day.values]));
  assert.deepEqual(byDate['2026-11-29'], { frontend_ms: 200, api_ms: 200, db_ms: 0, memory_pct: 50, disk_free_gb: 12 });
  assert.deepEqual(byDate['2026-11-30'], { api_ms: 50, db_ms: 0 });
});

test('performanceDaysFromCsv reads the legacy memory_percent column and ignores absent columns', () => {
  const csv = ['timestamp,frontend_response_ms,memory_percent', '2026-11-29T01:00:00Z,10,70'].join('\n');
  assert.deepEqual(performanceDaysFromCsv([csv]), [{ date: '2026-11-29', values: { frontend_ms: 10, memory_pct: 70 } }]);
});

test('recentPerformanceMeans averages the newest rows the way the report prints them', () => {
  const rows = [CSV_HEADER, ...ramp(30).map((n) => csvRow(`2026-11-30T${String(n % 24).padStart(2, '0')}:00:00Z`, String(n), '10', '50', '12'))];
  const means = recentPerformanceMeans(rows.join('\n'));
  assert.equal(means.frontend_ms, (7 + 30) / 2);
  assert.equal(means.memory_pct, 50);
  assert.deepEqual(recentPerformanceMeans(CSV_HEADER), {});
  assert.deepEqual(recentPerformanceMeans('a,b\n1,2'), {});
});

const NGINX_LINES = [
  '1.1.1.1 - - [29/Nov/2026:01:00:00 +0000] "GET / HTTP/1.1" 200 1048576 "-" "ua"',
  '1.1.1.1 - - [29/Nov/2026:04:59:59 +0000] "GET /x HTTP/1.1" 404 0 "-" "ua"',
  '1.1.1.1 - - [29/Nov/2026:05:30:00 +0000] "GET /late HTTP/1.1" 200 999 "-" "ua"',
  '2.2.2.2 - - [30/Nov/2026:02:00:00 +0000] "GET /a\\x22q HTTP/1.1" 502 - "-" "ua"',
  '2.2.2.2 - - [30/Nov/2026:02:00:01 +0000] "\\x16\\x03\\x01" 400 150 "-" "-"',
  '3.3.3.3 - - [01/Dec/2026:02:00:00 +0000] "GET / HTTP/1.1" 200 10 "-" "ua"',
  'short line',
];

test('the nginx backfill command counts each whole day, across plain and gzipped logs', () => {
  const dir = tempDir();
  const log = path.join(dir, 'access.log');
  const busy = Array.from({ length: 12 }, () => '9.9.9.9 - - [29/Nov/2026:01:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "ua"');
  writeFileSync(`${log}.1`, `${NGINX_LINES.slice(0, 3).concat(busy).join('\n')}\n`);
  writeFileSync(`${log}.2.gz`, gzipSync(`${NGINX_LINES.slice(3, 5).join('\n')}\n`));
  writeFileSync(log, `${NGINX_LINES.slice(5).join('\n')}\n`);
  const command = nginxBackfillCommand(log);
  assert.ok(command);
  const output = execFileSync('bash', ['-c', command], { encoding: 'utf8' });
  const days = parseNginxBackfill(output, windowDays('2026-11-30'));
  const byDate = Object.fromEntries(days.map((day) => [day.date, day]));
  assert.deepEqual(byDate['2026-11-29'].values, { requests: 15, bandwidth_mb: 1, errors_4xx: 1, errors_5xx: 0 });
  assert.deepEqual(byDate['2026-11-29'].statusCodes, { '200': 14, '404': 1 });
  assert.deepEqual(byDate['2026-11-29'].ips, { '9.9.9.9': 12 });
  assert.deepEqual(byDate['2026-11-30'].values, { requests: 2, bandwidth_mb: 0, errors_4xx: 1, errors_5xx: 1 });
  assert.equal(byDate['2026-12-01'], undefined);
});

test('nginxBackfillCommand quotes the log path', () => {
  assert.match(nginxBackfillCommand("/tmp/it's/access.log"), /'\/tmp\/it'\\''s\/access\.log'/);
});

test('parseNginxBackfill ignores other days, malformed lines and non-numeric counts', () => {
  const output = [
    'D 2026-11-29 10 2097152 2 1',
    'D 2026-11-28 x 1 1 1',
    'D 2026-10-01 5 5 5 5',
    'S 2026-11-29 200 9',
    'S 2026-11-29 500 nope',
    'I 2026-11-29 1.2.3.4 30',
    'I 2026-10-01 1.2.3.4 30',
    'D too short',
    '',
  ].join('\n');
  assert.deepEqual(parseNginxBackfill(output, windowDays('2026-11-30')), [
    {
      date: '2026-11-29',
      values: { requests: 10, bandwidth_mb: 2, errors_4xx: 2, errors_5xx: 1 },
      statusCodes: { '200': 9 },
      ips: { '1.2.3.4': 30 },
      fullDay: true,
    },
  ]);
});

test('backupDaysFromListing reads the day and size from backup file names', () => {
  const listing = ['murphys_db_20261129_040001.db 2097152', 'murphys_db_20261128_040001.db 1048576', 'murphys_db_20250101_040001.db 5', 'other.db 7', ''].join('\n');
  assert.deepEqual(backupDaysFromListing(listing, ['2026-11-29', '2026-11-28']), [
    { date: '2026-11-29', values: { backup_mb: 2 } },
    { date: '2026-11-28', values: { backup_mb: 1 } },
  ]);
});

// ---------------------------------------------------------------------------------------------------------------
// Chart rendering
// ---------------------------------------------------------------------------------------------------------------

test('formatChartValue and formatChartDay', () => {
  assert.equal(formatChartValue(1234.4, 'count'), '1,234');
  assert.equal(formatChartValue(481.2, 'ms'), '481 ms');
  assert.equal(formatChartValue(48.94, 'percent'), '48.9%');
  assert.equal(formatChartValue(12, 'gb'), '12 GB');
  assert.equal(formatChartValue(11.97, 'gb'), '12.0 GB');
  assert.equal(formatChartValue(2.24, 'mb'), '2.2 MB');
  assert.equal(formatChartValue(198.4, 'mb'), '198 MB');
  assert.equal(formatChartDay('2026-11-02'), 'Nov 2');
});

test('summarizeSeries describes range, trend, gaps and short history', () => {
  assert.equal(summarizeSeries([null, null], 'count'), null);
  assert.equal(summarizeSeries([0, 0, 0], 'count')?.text, 'Last 3 days: 0 on all 3 days.');
  assert.equal(summarizeSeries([5, 5, 5], 'ms')?.text, 'Last 3 days: steady at 5 ms.');
  const up = summarizeSeries([10, 10, 10, 10, 10, 10, 10, 20], 'count');
  assert.match(up?.text ?? '', /min 10, max 20, today 20, trend up 100% vs prior 7-day average\./);
  assert.match(summarizeSeries([20, 20, 20, 10], 'count')?.text ?? '', /trend down 50%/);
  assert.match(summarizeSeries([100, 100, 100, 102], 'count')?.text ?? '', /trend steady vs prior 7-day average/);
  assert.match(summarizeSeries([0, 0, 0, 7], 'count')?.text ?? '', /today 7\.$/);
  const gappy = summarizeSeries([null, 1, null, 3, null], 'count');
  assert.match(gappy?.text ?? '', /today n\/a, 2 days missing, 4 days of history\.$/);
  const breach = summarizeSeries([1, 90, 99, 5], 'percent', { direction: 'above', limit: 85, tone: 'warning' });
  assert.match(breach?.text ?? '', /above 85\.0% on 2 days/);
  assert.equal(breach?.breachDays, 2);
  assert.match(summarizeSeries([1, 5, 1, 2], 'gb', { direction: 'below', limit: 2, tone: 'warning' })?.text ?? '', /below 2 GB on 2 days\./);
});

test('a bar chart draws 30 days from zero, today in ink, with a text summary under it', () => {
  const html = renderChart(bars(ramp(30, 10)));
  assert.match(html, /aria-hidden="true"/);
  assert.equal(plotCells(html), 30);
  assert.match(html, /border-bottom:36px solid #111"/);
  assert.match(html, /border-bottom:1px solid #555"|border-bottom:2px solid #777"/);
  assert.match(html, /Nov 2 to Dec 1 \(today\): min 10, max 300, today 300/);
});

test('a flat zero series merges into one baseline cell and says so in words', () => {
  const html = renderChart(bars(Array(30).fill(0)));
  assert.equal(html.match(/border-bottom:\d+px solid/g)?.length, 1);
  assert.match(html, /colspan="30" style="border-bottom:1px solid #555"/);
  assert.match(html, /0 on all 30 days/);
});

test('missing days are pale inside the series and empty before it starts', () => {
  const values = [...Array(10).fill(null), 5, null, 7, ...Array(17).fill(3)];
  const html = renderChart(bars(values));
  assert.match(html, /colspan="10" style="border-bottom:0px solid transparent"/);
  assert.match(html, /border-bottom:36px solid #eee"/);
  assert.match(html, /Dec 1 \(today\)|Nov 12 to Dec 1/);
  assert.match(html, /1 day missing, 20 days of history/);
});

test('a series with one or two points shows only its summary', () => {
  const html = renderChart(bars([...Array(28).fill(null), 4, 6]));
  assert.doesNotMatch(html, /aria-hidden/);
  assert.match(html, /Last 30 days: /);
  assert.equal(renderChart(bars(Array(30).fill(null))), '');
});

test('days over a threshold take the warning colour, and a fixed maximum scales the plot', () => {
  const values = [...Array(28).fill(40), 90, 50];
  const html = renderChart(bars(values, { unit: 'percent', fixedMax: 100, threshold: { direction: 'above', limit: 85, tone: 'warning' } }));
  assert.match(html, /border-bottom:32px solid #a16207"/);
  assert.match(html, /border-bottom:14px solid #777"/);
  assert.match(html, /border-bottom:18px solid #111"/);
  assert.match(html, /above 85\.0% on 1 day/);
  const critical = renderChart(bars([1, 1, 1, 9], { threshold: { direction: 'above', limit: 5, tone: 'critical' } }));
  assert.match(critical, /#b91c1c/);
});

test('stackSegments groups status codes by class', () => {
  const segments = stackSegments([[{ code: '200', count: 5 }, { code: '204', count: 1 }, { code: '404', count: 2 }, { code: '503', count: 1 }], null]);
  assert.deepEqual(
    segments.map((segment) => [segment.label, segment.counts]),
    [['2xx', [6, null]], ['3xx', [0, null]], ['4xx', [2, null]], ['5xx', [1, null]]],
  );
});

test('the status-class chart stacks layers to the full height and lists each class with its share', () => {
  const day = [{ code: '200', count: 80 }, { code: '301', count: 10 }, { code: '404', count: 9 }, { code: '502', count: 1 }];
  const codes = DAYS.map((_, index) => (index < 5 || index === 10 ? null : index === 7 ? [] : day));
  const html = renderChart({ kind: 'stacked', days: DAYS, codes });
  assert.match(html, /<div style="height:28px;background:#111"><\/div>/);
  assert.match(html, /background:#b91c1c"/);
  assert.match(html, /1 &middot; 2xx &middot; 1,840 &middot; 80%/);
  assert.match(html, /4 &middot; 5xx &middot; 23 &middot; 1%/);
  assert.match(html, /height:1px;background:#555/);
  assert.match(html, /background:#eee/);
  assert.equal(renderChart({ kind: 'stacked', days: DAYS, codes: DAYS.map(() => null) }), '');
  const zero = DAYS.map(() => [{ code: '200', count: 0 }]);
  assert.match(renderChart({ kind: 'stacked', days: DAYS, codes: zero }), /height:1px;background:#555/);
});

test('the top-address chart shares one scale and escapes the label', () => {
  const rows = [
    { label: '1.1.1.1', values: DAYS.map(() => 100) },
    { label: '<b>x</b>', values: DAYS.map((_, index) => (index === 29 ? 10 : 0)) },
    { label: 'sparse', values: [...Array(29).fill(null), 5] },
  ];
  const html = renderChart({ kind: 'multi', days: DAYS, rows });
  assert.match(html, /1 &middot; 1\.1\.1\.1/);
  assert.match(html, /2 &middot; &lt;b&gt;x&lt;\/b&gt;/);
  assert.doesNotMatch(html, /sparse/);
  assert.match(html, /3,000 total<br>peak 100/);
  assert.match(html, /border-bottom:2px solid #111"/);
  assert.match(html, /top 2 addresses, all on the same scale/);
  assert.equal(renderChart({ kind: 'multi', days: DAYS, rows: [{ label: 'a', values: [1] }] }), '');
});

// ---------------------------------------------------------------------------------------------------------------
// Report integration
// ---------------------------------------------------------------------------------------------------------------

function sampleSections(): ReportSection[] {
  return [
    { title: 'SYSTEM STATUS', items: [{ label: 'Disk', value: '50% of 24G used (12G free)' }] },
    {
      title: 'PERFORMANCE METRICS',
      items: [
        { label: 'Frontend', value: 'avg 503ms' },
        { label: 'API', value: 'avg 481ms' },
        { label: 'Database', value: 'avg 0ms' },
        { label: 'Avg Memory Usage', value: '48.9%' },
      ],
    },
    { title: 'TRAFFIC & BANDWIDTH', items: [{ label: 'Total Requests', value: '3483' }, { label: 'Bandwidth', value: '32.05MB' }] },
    {
      title: 'SECURITY SUMMARY',
      items: [
        { label: 'Failed SSH Attempts', value: '0' },
        { label: 'Fail2ban Currently Banned', value: '24 (SSH 1, scanners 23)' },
        { label: 'Fail2ban Total Bans', value: '490 (SSH 202, scanners 288)' },
      ],
    },
    { title: 'BACKUP STATUS', items: [{ label: 'Backup size', value: '2.2M' }, { label: 'Total backup size', value: '198M' }] },
    {
      title: 'LOG ANALYSIS & ATTACK DETECTION',
      items: [
        { label: 'Total attack attempts', value: '0' },
        { label: 'Total requests', value: '3483' },
        { label: '4xx errors', value: '40' },
        { label: '5xx errors', value: '0' },
      ],
    },
    {
      title: 'NGINX ACCESS LOG ANALYSIS',
      items: [
        { label: 'Total requests', value: '3483' },
        { kind: 'subheading', value: 'Status codes' },
        { label: '200', value: '3184 requests' },
        { kind: 'subheading', value: 'Top IPs' },
        { label: '10.17.0.2', value: '130 requests' },
      ],
    },
  ];
}

function sampleHistory(): HistoryDay[] {
  return DAYS.map((date, index) => ({
    date,
    values: {
      disk_free_gb: 14 - index * 0.07,
      frontend_ms: 300 + index,
      api_ms: 250 + index,
      db_ms: 0,
      memory_pct: 50,
      requests: 3000 + index * 10,
      bandwidth_mb: 30,
      ssh_failed: 0,
      banned_now: 10 + index,
      bans_total: 300 + index * 5,
      backup_mb: 2.2,
      backups_total_mb: 150 + index,
      attacks: 0,
      errors_4xx: 40,
      errors_5xx: 0,
    },
    statusCodes: { '200': 3000, '301': 200, '404': 40 },
    ips: { '10.17.0.2': 130 + index, '67.217.62.238': 100 },
  }));
}

function reportOf(sections: ReportSection[]): DailyReport {
  return { date: TODAY, subjectSuffix: '', preview: 'p', summary: [], sections };
}

test('attachCharts puts a chart under every requested metric', () => {
  const sections = sampleSections();
  attachCharts(sections, sampleHistory(), TODAY);
  const charted = sections.flatMap((section) => section.items.filter((item) => item.chart).map((item) => `${section.title}/${item.label ?? item.value}`));
  assert.equal(charted.length, 19);
  assert.ok(charted.includes('SYSTEM STATUS/Disk'));
  assert.ok(charted.includes('NGINX ACCESS LOG ANALYSIS/Status codes'));
  assert.ok(charted.includes('NGINX ACCESS LOG ANALYSIS/Top IPs'));
  const html = renderHtmlReport(reportOf(sections));
  assert.equal(html.match(/aria-hidden="true"/g)?.length, 17 + 1 + 2);
  assert.match(html, /Charts cover the last 30 days/);
  assert.doesNotMatch(html, /left out/);
});

test('the access-log charts end on the day before the report and say so', () => {
  const sections = sampleSections();
  attachCharts(sections, sampleHistory(), TODAY);
  const chartOf = (title: string, label: string) =>
    sections.find((section) => section.title === title)?.items.find((item) => (item.label ?? item.value) === label)?.chart;
  assert.equal(chartOf('TRAFFIC & BANDWIDTH', 'Total Requests')?.days.at(-1), '2026-11-30');
  assert.equal(chartOf('NGINX ACCESS LOG ANALYSIS', 'Status codes')?.days.at(-1), '2026-11-30');
  assert.equal(chartOf('SECURITY SUMMARY', 'Failed SSH Attempts')?.days.at(-1), TODAY);
  const html = renderHtmlReport(reportOf(sections));
  assert.match(html, /to Nov 30 \(yesterday\)/);
  assert.match(html, /to Dec 1 \(today\)/);
  assert.match(html, /yesterday&#39;s top 1 addresses|yesterday&#39;s top 2 addresses/);
  assert.match(html, /Nov 30 &middot; yesterday/);
});

test('attachCharts skips metrics the report does not show', () => {
  const sections: ReportSection[] = [{ title: 'SYSTEM STATUS', items: [{ label: 'Uptime', value: 'up' }] }];
  attachCharts(sections, sampleHistory(), TODAY);
  assert.equal(sections[0].items[0].chart, undefined);
  assert.doesNotMatch(renderHtmlReport(reportOf(sections)), /Charts cover/);
});

test('the plain-text report is identical with and without charts', () => {
  const plain = renderPlainTextReport(reportOf(sampleSections()));
  const charted = sampleSections();
  attachCharts(charted, sampleHistory(), TODAY);
  assert.equal(renderPlainTextReport(reportOf(charted)), plain);
});

test('charts are dropped, busiest kinds first, and the report says so when the email would pass the size budget', () => {
  const sections = sampleSections();
  sections.push({
    title: 'FILLER',
    items: Array.from({ length: 205 }, (_, index) => ({ label: `Label number ${index}`, value: `value text for row number ${index} goes here` })),
  });
  attachCharts(sections, sampleHistory(), TODAY);
  const html = renderHtmlReport(reportOf(sections));
  assert.ok(Buffer.byteLength(html) <= HTML_REPORT_BUDGET_BYTES, `${Buffer.byteLength(html)} bytes`);
  assert.match(html, /\d+ charts? (were|was) left out to keep this email under Gmail's size limit/);
  assert.doesNotMatch(html, /top \d addresses/);
});

test('a chart that cannot be drawn is left out instead of stopping the report', () => {
  const sections = sampleSections();
  sections[0].items[0].chart = { kind: 'bars', days: [], values: [1, 2, 3], unit: 'count' };
  const html = renderHtmlReport(reportOf(sections));
  assert.match(html, /50% of 24G used/);
});

test('recordHistoryAndAttachCharts stores today, keeps older days and draws the charts', () => {
  const dir = tempDir();
  const file = path.join(dir, 'h.json');
  const accessLog = path.join(dir, 'access.log');
  writeFileSync(accessLog, '');
  const previous = { file: process.env.REPORT_HISTORY_FILE, log: process.env.NGINX_ACCESS_LOG };
  process.env.REPORT_HISTORY_FILE = file;
  process.env.NGINX_ACCESS_LOG = accessLog;
  try {
    // The older day was counted up to 05:00 only; yesterday's full count replaces it.
    writeHistory(file, [{ date: '2026-11-29', fullDay: true, values: { requests: 7 } }, { date: '2026-11-30', values: { requests: 2 } }]);
    const sections = sampleSections();
    recordHistoryAndAttachCharts(
      sections,
      { date: TODAY, values: { ssh_failed: 3 } },
      { date: '2026-11-30', fullDay: true, values: { requests: 9 }, statusCodes: { '200': 9 }, ips: { '10.17.0.2': 9 } },
      new Date(`${TODAY}T05:00:00Z`),
    );
    const stored = readHistory(file);
    assert.deepEqual(stored.map((day) => [day.date, day.values]), [
      ['2026-11-29', { requests: 7 }],
      ['2026-11-30', { requests: 9 }],
      [TODAY, { ssh_failed: 3 }],
    ]);
    assert.ok(sections[2].items[0].chart);
  } finally {
    for (const [key, value] of [['REPORT_HISTORY_FILE', previous.file], ['NGINX_ACCESS_LOG', previous.log]] as const) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
});

test('recordHistoryAndAttachCharts still draws the charts when the history file cannot be written', () => {
  const dir = tempDir();
  const blocker = path.join(dir, 'file');
  writeFileSync(blocker, 'x');
  const previous = process.env.REPORT_HISTORY_FILE;
  process.env.REPORT_HISTORY_FILE = path.join(blocker, 'sub', 'h.json');
  try {
    const sections = sampleSections();
    recordHistoryAndAttachCharts(sections, { date: TODAY, values: {} }, { date: '2026-11-30', fullDay: true, values: { requests: 5 } }, new Date(`${TODAY}T05:00:00Z`));
    assert.ok(sections[2].items[0].chart);
  } finally {
    if (previous === undefined) {
      delete process.env.REPORT_HISTORY_FILE;
    } else {
      process.env.REPORT_HISTORY_FILE = previous;
    }
  }
});

test('backfillHistory fills nginx days from the rotated logs and never asks for older days than they hold', () => {
  const dir = tempDir();
  const log = path.join(dir, 'access.log');
  writeFileSync(`${log}.1`, '1.1.1.1 - - [30/Nov/2026:01:00:00 +0000] "GET / HTTP/1.1" 200 1048576 "-" "ua"\n');
  const previous = process.env.NGINX_ACCESS_LOG;
  process.env.NGINX_ACCESS_LOG = log;
  try {
    const filled = backfillHistory([], new Date(`${TODAY}T05:00:00Z`), DAYS);
    const nginxDay = filled.find((day) => day.date === '2026-11-30' && day.values.requests !== undefined);
    assert.deepEqual(nginxDay?.values, { requests: 1, bandwidth_mb: 1, errors_4xx: 0, errors_5xx: 0 });
    const complete = DAYS.slice(-15, -1).map((date) => ({ date, values: { requests: 1, frontend_ms: 1, disk_free_gb: 1, backup_mb: 1 } }));
    const oldHistory = complete.concat([{ date: DAYS[0], values: {} }]);
    assert.deepEqual(
      backfillHistory(oldHistory, new Date(`${TODAY}T05:00:00Z`), DAYS).filter((day) => day.values.requests !== undefined),
      [],
    );
  } finally {
    if (previous === undefined) {
      delete process.env.NGINX_ACCESS_LOG;
    } else {
      process.env.NGINX_ACCESS_LOG = previous;
    }
  }
});

test('the daily report loads its chart modules from the scripts directory the deploy copies', () => {
  const source = readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../backend/scripts/render-daily-report.ts'), 'utf8');
  assert.match(source, /from '\.\/report-charts\.ts'/);
  assert.match(source, /from '\.\/report-history\.ts'/);
});

test('performanceCsvTexts reads every month the window touches, including the middle one', () => {
  const dir = tempDir();
  for (const month of ['2026-10', '2026-11', '2026-12']) {
    writeFileSync(path.join(dir, `metrics-main-app-${month}.csv`), `${month}\n`);
  }
  writeFileSync(path.join(dir, 'metrics-2026-11.csv'), 'legacy\n');
  assert.deepEqual(performanceCsvTexts('2026-12-01', dir), ['2026-11\n', '2026-12\n']);
  assert.deepEqual(performanceCsvTexts('2026-12-31', dir), ['2026-12\n']);
  writeFileSync(path.join(dir, 'metrics-main-app-2026-11.csv'), '');
  rmSync(path.join(dir, 'metrics-main-app-2026-11.csv'));
  assert.deepEqual(performanceCsvTexts('2026-12-01', dir), ['legacy\n', '2026-12\n']);
});

test('a day recorded again replaces its status codes and addresses instead of joining them', () => {
  const merged = mergeDays(
    [{ date: TODAY, values: { requests: 1 }, statusCodes: { '200': 1, '404': 1 }, ips: { '1.1.1.1': 5 } }],
    [{ date: TODAY, values: { requests: 2 }, statusCodes: { '200': 2 }, ips: { '2.2.2.2': 6 } }],
    TODAY,
  );
  assert.deepEqual(merged, [{ date: TODAY, values: { requests: 2 }, statusCodes: { '200': 2 }, ips: { '2.2.2.2': 6 } }]);
});

test('the nginx backfill counts the whole day', () => {
  const dir = tempDir();
  const log = path.join(dir, 'access.log');
  writeFileSync(`${log}.1`, [
    '1.1.1.1 - - [30/Nov/2026:04:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "ua"',
    '1.1.1.1 - - [30/Nov/2026:14:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "ua"',
    '',
  ].join('\n'));
  const previous = process.env.NGINX_ACCESS_LOG;
  process.env.NGINX_ACCESS_LOG = log;
  try {
    const filled = backfillHistory([], new Date(`${TODAY}T14:30:00Z`), DAYS);
    assert.equal(filled.find((day) => day.date === '2026-11-30' && day.values.requests !== undefined)?.values.requests, 2);
  } finally {
    if (previous === undefined) {
      delete process.env.NGINX_ACCESS_LOG;
    } else {
      process.env.NGINX_ACCESS_LOG = previous;
    }
  }
});

test('the chart note and the dropped count ignore charts that draw nothing', () => {
  const sections = sampleSections();
  attachCharts(sections, [], TODAY);
  const html = renderHtmlReport(reportOf(sections));
  assert.doesNotMatch(html, /Charts cover|left out|aria-hidden/);
  const young = sampleSections();
  attachCharts(young, sampleHistory().slice(-2), TODAY);
  const youngHtml = renderHtmlReport(reportOf(young));
  assert.doesNotMatch(youngHtml, /aria-hidden|left out/);
  assert.match(youngHtml, /Last 30 days: /);
});

test('backfillHistory joins the sources that hold the same day', () => {
  const dir = tempDir();
  const log = path.join(dir, 'access.log');
  writeFileSync(`${log}.1`, '1.1.1.1 - - [30/Nov/2026:01:00:00 +0000] "GET / HTTP/1.1" 200 1 "-" "ua"\n');
  const previous = process.env.NGINX_ACCESS_LOG;
  process.env.NGINX_ACCESS_LOG = log;
  try {
    const filled = backfillHistory([], new Date(`${TODAY}T05:00:00Z`), DAYS);
    assert.equal(filled.filter((day) => day.date === '2026-11-30').length, 1);
    assert.equal(filled.find((day) => day.date === '2026-11-30')?.values.requests, 1);
  } finally {
    if (previous === undefined) {
      delete process.env.NGINX_ACCESS_LOG;
    } else {
      process.env.NGINX_ACCESS_LOG = previous;
    }
  }
});

test('readHistory moves a corrupt file aside and says so, instead of letting the next write destroy it', () => {
  const dir = tempDir();
  const file = path.join(dir, 'h.json');
  writeFileSync(file, '{broken');
  const problems: string[] = [];
  assert.deepEqual(readHistory(file, (message) => problems.push(message)), []);
  assert.equal(existsSync(file), false);
  assert.equal(readFileSync(`${file}.corrupt`, 'utf8'), '{broken');
  assert.match(problems[0], /not a valid history .* moved to .*\.corrupt/);
  writeFileSync(file, '{"a":1}');
  assert.deepEqual(readHistory(file, (message) => problems.push(message)), []);
  assert.match(problems[1], /does not hold a list of days/);
});

test('a stacked column never grows past the plot height, however skewed the mix', () => {
  const skewed = [{ code: '200', count: 10_000 }, { code: '301', count: 1 }, { code: '404', count: 1 }, { code: '503', count: 1 }];
  const html = renderChart({ kind: 'stacked', days: DAYS, codes: DAYS.map(() => skewed) });
  const column = /<td valign="bottom">((?:<div style="height:\d+px;background:#[0-9a-f]+"><\/div>)+)<\/td>/.exec(html);
  assert.ok(column);
  const heights = [...column[1].matchAll(/height:(\d+)px/g)].map((match) => Number(match[1]));
  assert.equal(heights.length, 4);
  assert.equal(heights.reduce((sum, height) => sum + height, 0), 36);
});

test('a free-disk threshold colours days below it and not a day equal to it', () => {
  const values = [...Array(27).fill(10), 3, 2, 1];
  const html = renderChart(bars(values, { unit: 'gb', threshold: { direction: 'below', limit: 3, tone: 'warning' } }));
  assert.equal(html.match(/solid #a16207/g)?.length, 2);
  assert.doesNotMatch(html, /border-bottom:36px solid #111"/);
  assert.match(html, /below 3 GB on 2 days/);
});

test('summarizeSeries skips the trend when the prior average is zero and treats exactly 5% as steady', () => {
  assert.doesNotMatch(summarizeSeries([0, 0, 0, 7], 'count')?.text ?? '', /trend/);
  assert.match(summarizeSeries([100, 100, 100, 105], 'count')?.text ?? '', /trend steady/);
  assert.match(summarizeSeries([100, 100, 100, 106], 'count')?.text ?? '', /trend up 6%/);
});

test('the top-address chart starts its dates at the first bar it draws', () => {
  const rows = [
    { label: 'early-but-sparse', values: [5, 5, ...Array(28).fill(null)] },
    { label: 'steady', values: [...Array(20).fill(null), ...Array(10).fill(4)] },
  ];
  assert.match(renderChart({ kind: 'multi', days: DAYS, rows }), /Nov 22<\/td>/);
});

test('the chart note counts charts that could not be drawn, once', () => {
  const sections = sampleSections();
  sections[0].items[0].chart = { kind: 'bars', days: [], values: [1, 2, 3], unit: 'count' };
  attachCharts(sections, sampleHistory(), TODAY);
  sections[0].items[0].chart = { kind: 'bars', days: [], values: [1, 2, 3], unit: 'count' };
  const html = renderHtmlReport(reportOf(sections));
  assert.match(html, /1 chart could not be drawn; see the daily-report log\./);
});

test('backfill takes the performance and backup days from the configured directories', () => {
  const perf = tempDir();
  const backups = tempDir();
  writeFileSync(path.join(perf, 'metrics-main-app-2026-11.csv'), [CSV_HEADER, csvRow('2026-11-29T01:00:00Z', '100', '200', '40', '13')].join('\n'));
  writeFileSync(path.join(backups, 'murphys_db_20261129_040001.db'), Buffer.alloc(1048576));
  const previous = { perf: process.env.REPORT_PERFORMANCE_DIR, backups: process.env.REPORT_BACKUP_DIR };
  process.env.REPORT_PERFORMANCE_DIR = perf;
  process.env.REPORT_BACKUP_DIR = backups;
  try {
    const filled = backfillHistory([], new Date(`${TODAY}T05:00:00Z`), DAYS);
    const day = filled.find((candidate) => candidate.date === '2026-11-29');
    assert.equal(day?.values.frontend_ms, 100);
    assert.equal(day?.values.disk_free_gb, 13);
    assert.equal(day?.values.backup_mb, 1);
  } finally {
    process.env.REPORT_PERFORMANCE_DIR = previous.perf;
    process.env.REPORT_BACKUP_DIR = previous.backups;
  }
});
