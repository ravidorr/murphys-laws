/**
 * Daily operational report renderer and delivery.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fillEnvFromFiles, parseRecipientList, resolveAlertRecipient } from './alert-recipient.ts';
import { ADMIN_PAGE_PATH, SITE_URL } from '../src/utils/constants.ts';
import { renderChart, type ChartSpec } from './report-charts.ts';
import {
  DEFAULT_HISTORY_FILE,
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
  type SeriesKey,
} from './report-history.ts';
import { readVisitorStats, type VisitorStats } from './report-visitors.ts';

export type ReportItemKind =
  | 'row'
  | 'bullet'
  | 'bullet-pass'
  | 'text'
  | 'callout'
  | 'callout-check-failed'
  | 'subheading'
  | 'command'
  | 'closing';

export interface ReportItem {
  label?: string;
  value: string;
  tone?: 'neutral' | 'success' | 'warning' | 'critical';
  kind?: ReportItemKind;
  /** ISO timestamp shown in muted parentheses (peak metrics). */
  timestamp?: string;
  boldValue?: boolean;
  /** Marks a healthy row with a green tick (`[OK]` in plain text). A `warning` tone takes precedence over it. */
  checkmark?: boolean;
  valueSecondary?: string;
  /** Rendered as a link in the HTML report only; the plain-text report shows `value`, so put the URL there too. */
  href?: string;
  /** A 30-day chart drawn under this row in the HTML report only; the plain-text report ignores it. */
  chart?: ChartSpec;
}

export interface ReportSection {
  title: string;
  items: ReportItem[];
}

export interface DailyReport {
  date: string;
  subjectSuffix: string;
  /** When set, appended to the subject as `[test <timestamp>]` for smoke-test mail. */
  testEmailSentAtUtc?: string;
  preview: string;
  summary: ReportItem[];
  /** Shown above the at-a-glance summary, only when the server should be restarted. */
  restart?: ReportSection;
  sections: ReportSection[];
}

export interface CollectOptions {
  mode?: 'live' | 'test-email';
  now?: Date;
  repoRoot?: string;
}

export interface MessageOptions {
  from: string;
  to: string;
}

const DEFAULT_FROM = "Murphy's Laws Server <alerts@murphys-laws.com>";
const SECTION_RULE = '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━';

const PENDING_COUNT_TIMEOUT_MS = 15_000;

/** Path of the admin moderation page, appended to the configured base URL. */
export const ADMIN_UI_PATH = ADMIN_PAGE_PATH;

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

type GlanceState = 'healthy' | 'attention' | 'check-failed' | 'down';

function itemToneColor(tone: ReportItem['tone']): string {
  switch (tone) {
    case 'success':
      return '#15803d';
    case 'warning':
      return '#a16207';
    case 'critical':
      return '#b91c1c';
    default:
      return '#111827';
  }
}

function glanceStateFromItem(item: ReportItem): GlanceState {
  if (item.tone === 'success') {
    return 'healthy';
  }
  if (item.tone === 'critical') {
    return 'down';
  }
  if (item.tone === 'warning' && /unknown|unavailable/i.test(item.value)) {
    return 'check-failed';
  }
  if (item.tone === 'warning') {
    return 'attention';
  }
  return 'attention';
}

function plainGlanceTag(state: GlanceState): string {
  switch (state) {
    case 'healthy':
      return '[OK]';
    case 'attention':
      return '[!]';
    case 'check-failed':
      return '[?]';
    case 'down':
      return '[X]';
  }
}

function splitSectionTitle(title: string): { main: string; suffix?: string } {
  const match = title.match(/^(.+?)\s+\(([^)]+)\)$/);
  if (!match) {
    return { main: title };
  }
  return { main: match[1], suffix: match[2] };
}

function renderGlyphSpan(state: GlanceState): string {
  switch (state) {
    case 'healthy':
      return '<span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border:1px solid #15803d;background:#f0fdf4;color:#15803d;font-size:14px;font-weight:bold;">&#10003;</span>';
    case 'attention':
      return '<span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border:1px solid #a16207;background:#fefce8;color:#a16207;font-size:14px;font-weight:bold;">!</span>';
    case 'check-failed':
      return '<span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border:1px dashed #a16207;background:#fefce8;color:#a16207;font-size:14px;font-weight:bold;">?</span>';
    case 'down':
      return '<span style="display:inline-block;width:24px;height:24px;line-height:24px;text-align:center;border:1px solid #b91c1c;background:#b91c1c;color:#ffffff;font-size:14px;font-weight:bold;">&#10005;</span>';
  }
}

function renderHtmlHeader(date: string): string {
  return [
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%">',
    '<tr><td style="font-size:12px;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;color:#4b5563;padding:0 0 4px 0;">Murphy&#39;s Laws Server</td></tr>',
    '<tr><td style="font-size:22px;line-height:28px;font-weight:bold;color:#111827;">Daily Status Report</td></tr>',
    `<tr><td style="font-size:14px;color:#4b5563;padding:2px 0 0 0;">${escapeHtml(date)}</td></tr>`,
    '</table>',
  ].join('');
}

const LONG_LABEL_CHARACTER_THRESHOLD = 28;
const LONG_LABEL_COLUMN_WIDTH = '38%';
const LONG_LABEL_VALUE_COLUMN_WIDTH = '62%';

function labelColumnPresentation(label?: string): {
  widthAttr: string;
  widthStyle: string;
  valueWidthStyle: string;
} {
  const longLabel = (label?.length ?? 0) > LONG_LABEL_CHARACTER_THRESHOLD;
  if (longLabel) {
    return {
      widthAttr: `width="${LONG_LABEL_COLUMN_WIDTH}"`,
      widthStyle: `width:${LONG_LABEL_COLUMN_WIDTH};white-space:normal;overflow-wrap:break-word;word-break:normal;`,
      valueWidthStyle: `width:${LONG_LABEL_VALUE_COLUMN_WIDTH};`,
    };
  }
  return {
    widthAttr: 'width="1%"',
    widthStyle: 'width:1%;white-space:nowrap;',
    valueWidthStyle: 'width:99%;',
  };
}

function narrowLabelTdStyle(extra: string, label?: string): string {
  const { widthStyle } = labelColumnPresentation(label);
  return `${widthStyle}padding:8px 12px 8px 0;font-size:13px;line-height:20px;color:#4b5563;vertical-align:top;${extra}`;
}

function valueTdStyle(extra: string, label?: string): string {
  const { valueWidthStyle } = labelColumnPresentation(label);
  return `${valueWidthStyle}padding:8px 0;font-size:14px;line-height:20px;color:#111827;vertical-align:top;word-break:break-word;${extra}`;
}

function renderHtmlAtAGlance(items: ReportItem[]): string {
  const rows: string[] = [
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0 0 0;">',
    '<tr><td colspan="3" style="padding:10px 0 6px 0;border-top:2px solid #111827;font-size:12px;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;color:#111827;">At a glance</td></tr>',
  ];
  for (const item of items) {
    const state = glanceStateFromItem(item);
    const toneColor = itemToneColor(item.tone);
    rows.push(
      `<tr><td width="1%" style="${narrowLabelTdStyle('border-top:1px solid #e5e7eb;font-size:12px;letter-spacing:0.06em;text-transform:uppercase;vertical-align:middle;')}">${escapeHtml(item.label ?? 'Status')}</td>`,
      `<td width="1%" style="width:1%;white-space:nowrap;padding:10px 8px 10px 0;border-top:1px solid #e5e7eb;vertical-align:middle;">${renderGlyphSpan(state)}</td>`,
      `<td style="width:99%;padding:10px 0;border-top:1px solid #e5e7eb;font-size:15px;line-height:20px;font-weight:bold;color:${toneColor};vertical-align:middle;">${escapeHtml(item.value)}</td></tr>`,
    );
  }
  rows.push('</table>');
  return rows.join('');
}

function renderHtmlLabelValueRow(item: ReportItem, strongTop: boolean): string {
  const topRule = strongTop ? '2px solid #111827' : '1px solid #e5e7eb';
  let valueHtml = escapeHtml(item.value);
  if (item.timestamp) {
    valueHtml += `<span style="font-size:12px;color:#4b5563;"> (${escapeHtml(item.timestamp)})</span>`;
  }
  if (item.href) {
    valueHtml = `<a href="${escapeHtml(item.href)}" style="color:#1d4ed8;">${valueHtml}</a>`;
  }
  if (item.tone === 'warning') {
    valueHtml = `<span style="color:#a16207;font-weight:bold;">! </span>${valueHtml}`;
  } else if (item.checkmark) {
    valueHtml = `<span style="color:#15803d;font-weight:bold;">&#10003; </span>${valueHtml}`;
  } else if (item.boldValue && !item.label?.includes('MAIN DROPLET')) {
    valueHtml = `<span style="font-weight:bold;">${valueHtml}</span>`;
  }
  const monoValue =
    item.label === 'MAIN DROPLET (murphys-laws.com)'
      ? `<span style="font-family:&#39;Courier New&#39;,Courier,monospace;">${escapeHtml(item.value)}</span>`
      : valueHtml;
  const labelHtml =
    item.boldValue && item.label
      ? `<span style="font-weight:bold;color:#111827;">${escapeHtml(item.label)}</span>`
      : escapeHtml(item.label ?? '');
  const { widthAttr } = labelColumnPresentation(item.label);
  return [
    `<tr><td ${widthAttr} style="${narrowLabelTdStyle(`border-top:${topRule};`, item.label)}">${labelHtml}</td>`,
    `<td style="${valueTdStyle(`border-top:${topRule};`, item.label)}">${monoValue}</td></tr>`,
  ].join('');
}

function renderHtmlBulletRow(item: ReportItem): string {
  const marker =
    item.kind === 'bullet-pass'
      ? '<span style="color:#15803d;font-weight:bold;">&#10003;</span>'
      : '&bull;';
  const text =
    item.kind === 'bullet-pass'
      ? `<span style="color:#111827;">${escapeHtml(item.value)}</span>`
      : escapeHtml(item.value);
  return [
    '<tr>',
    `<td colspan="2" style="padding:6px 0;border-top:1px solid #e5e7eb;font-size:14px;line-height:20px;color:#111827;vertical-align:top;word-break:break-word;overflow-wrap:break-word;">`,
    `<span style="color:#4b5563;padding-right:6px;">${marker}</span>${text}`,
    '</td></tr>',
  ].join('');
}

function renderHtmlTextRow(item: ReportItem): string {
  return [
    '<tr>',
    `<td colspan="2" style="${valueTdStyle(`border-top:1px solid #e5e7eb;overflow-wrap:break-word;${item.boldValue ? 'font-weight:bold;font-size:16px;line-height:24px;' : ''}`)}">${escapeHtml(item.value)}</td>`,
    '</tr>',
  ].join('');
}

function renderHtmlTrafficCodeRow(value: string): string {
  const match = value.match(/^(\d{3}):\s*(.+)$/);
  if (!match) {
    return renderHtmlBulletRow({ value, kind: 'bullet' });
  }
  return [
    '<tr>',
    `<td width="1%" style="${narrowLabelTdStyle('border-top:1px solid #e5e7eb;')}">${escapeHtml(match[1])}</td>`,
    `<td style="${valueTdStyle('border-top:1px solid #e5e7eb;')}">${escapeHtml(match[2])}</td>`,
    '</tr>',
  ].join('');
}

function renderHtmlCallout(item: ReportItem): string {
  const checkFailed = item.kind === 'callout-check-failed';
  const critical = item.tone === 'critical';
  const background = checkFailed ? '#f3f4f6' : critical ? '#fef2f2' : '#fefce8';
  const border = checkFailed
    ? '1px dashed #a16207'
    : critical
      ? '1px solid #fecaca'
      : '1px solid #fde68a';
  const prefix = checkFailed
    ? '? '
    : critical
      ? '<span style="color:#b91c1c;font-weight:bold;">&#10005; </span>'
      : '<span style="color:#a16207;font-weight:bold;">! </span>';
  const primary = item.boldValue !== false ? `<strong>${escapeHtml(item.value)}</strong>` : escapeHtml(item.value);
  const secondary = item.valueSecondary
    ? ` ${escapeHtml(item.valueSecondary)}`
    : '';
  return [
    '<tr><td colspan="2" style="padding:8px 0 4px 0;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>',
    `<td style="padding:10px 12px;background:${background};border:${border};font-size:14px;line-height:20px;color:#111827;">${prefix}${primary}${secondary}</td>`,
    '</tr></table></td></tr>',
  ].join('');
}

function renderHtmlSubheading(label: string): string {
  return `<tr><td colspan="2" style="padding:16px 0 4px 0;font-size:11px;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;color:#4b5563;">${escapeHtml(label)}</td></tr>`;
}

function renderHtmlCommand(value: string): string {
  return [
    '<tr><td colspan="2" style="padding:4px 0;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr>',
    `<td style="padding:10px 12px;background:#f3f4f6;border:1px solid #e5e7eb;font-family:&#39;Courier New&#39;,Courier,monospace;font-size:13px;line-height:18px;color:#111827;word-break:break-all;">${escapeHtml(value)}</td>`,
    '</tr></table></td></tr>',
  ].join('');
}

function defaultItemKind(item: ReportItem): ReportItemKind {
  if (item.kind) {
    return item.kind;
  }
  if (item.label) {
    return 'row';
  }
  if (item.tone === 'warning' || item.tone === 'critical') {
    return 'callout';
  }
  return 'bullet';
}

const failedCharts = new WeakSet<ChartSpec>();

/** Draws a chart; one that throws is logged once, counted in {@link failedCharts} and left out. */
function safeRenderChart(chart: ChartSpec): string {
  if (failedCharts.has(chart)) {
    return '';
  }
  try {
    return renderChart(chart);
  } catch (error) {
    failedCharts.add(chart);
    logCollectorError('chart rendering', error);
    return '';
  }
}

function renderHtmlItemRow(item: ReportItem): string {
  const kind = defaultItemKind(item);
  if (kind === 'subheading') {
    return renderHtmlSubheading(item.value);
  }
  if (kind === 'callout' || kind === 'callout-check-failed') {
    return renderHtmlCallout(item);
  }
  if (kind === 'command') {
    return renderHtmlCommand(item.value);
  }
  if (kind === 'closing') {
    return renderHtmlLabelValueRow(item, true);
  }
  if (kind === 'row' && item.label) {
    return renderHtmlLabelValueRow(item, false);
  }
  if (kind === 'text') {
    return renderHtmlTextRow(item);
  }
  if (!item.label && /^\d{3}:\s/.test(item.value)) {
    return renderHtmlTrafficCodeRow(item.value);
  }
  return renderHtmlBulletRow(item);
}

type ChartKind = ChartSpec['kind'];

function renderHtmlSection(sectionBlock: ReportSection, droppedCharts: ReadonlySet<ChartSpec> = new Set()): string {
  const { main, suffix } = splitSectionTitle(sectionBlock.title);
  const suffixHtml = suffix
    ? `<span style="font-weight:normal;color:#4b5563;"> (${escapeHtml(suffix)})</span>`
    : '';
  const rows: string[] = [
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:28px 0 0 0;">',
    `<tr><td colspan="2" style="padding:10px 0 6px 0;border-top:2px solid #111827;font-size:12px;font-weight:bold;letter-spacing:0.08em;text-transform:uppercase;color:#111827;">${escapeHtml(main)}${suffixHtml}</td></tr>`,
  ];

  for (const item of sectionBlock.items) {
    rows.push(renderHtmlItemRow(item));
    if (item.chart && !droppedCharts.has(item.chart)) {
      rows.push(safeRenderChart(item.chart));
    }
  }

  rows.push('</table>');
  return rows.join('');
}

function appendPlainSection(lines: string[], sectionBlock: ReportSection): void {
  lines.push(SECTION_RULE);
  lines.push(sectionBlock.title);
  lines.push(SECTION_RULE);
  lines.push('');
  for (const item of sectionBlock.items) {
    const kind = defaultItemKind(item);
    if (kind === 'subheading') {
      lines.push('');
      lines.push(item.value);
      continue;
    }
    if (kind === 'text') {
      lines.push(`  ${item.value}`);
      continue;
    }
    if (kind === 'callout' || kind === 'callout-check-failed') {
      const tag = kind === 'callout-check-failed' ? '[?]' : '[!]';
      lines.push(`  • ${tag} ${item.value}${item.valueSecondary ? ` ${item.valueSecondary}` : ''}`);
      continue;
    }
    if (kind === 'command') {
      lines.push(`  • ${item.value}`);
      continue;
    }
    if (kind === 'closing' || (kind === 'row' && item.label)) {
      const ts = item.timestamp ? ` (${item.timestamp})` : '';
      const flagged = item.tone === 'warning' ? '[!] ' : item.checkmark ? '[OK] ' : '';
      lines.push(`${item.label}: ${flagged}${item.value}${ts}`);
      continue;
    }
    if (kind === 'bullet-pass') {
      lines.push(`  • [OK] ${item.value}`);
      continue;
    }
    lines.push(`  • ${item.value}`);
  }
  lines.push('');
}

export function renderPlainTextReport(report: DailyReport): string {
  const lines: string[] = ['Daily Status Report', report.date, ''];
  if (report.restart) {
    appendPlainSection(lines, report.restart);
  }
  if (report.summary.length > 0) {
    lines.push('At a glance');
    lines.push('');
    for (const item of report.summary) {
      const tag = plainGlanceTag(glanceStateFromItem(item));
      lines.push(`${item.label ?? 'Status'}: ${tag} ${item.value}`);
    }
    lines.push('');
  }
  for (const sectionBlock of report.sections) {
    appendPlainSection(lines, sectionBlock);
  }
  return lines.join('\n').trimEnd();
}

/** Gmail clips a message near 102KB, so charts are dropped, least important first, to stay under this. */
export const HTML_REPORT_BUDGET_BYTES = 98_000;
const CHART_DROP_PRIORITY: ChartKind[] = ['multi', 'stacked', 'bars'];

export function renderHtmlReport(report: DailyReport): string {
  const charts = drawnCharts(report);
  // Top-IP and status-code charts go first, then bar charts from the bottom of the report upwards.
  const order = CHART_DROP_PRIORITY.flatMap((kind) => {
    const ofKind = charts.filter((chart) => chart.kind === kind);
    return kind === 'bars' ? ofKind.reverse() : ofKind;
  });
  let dropped = new Set<ChartSpec>();
  let html = renderHtmlDocument(report, dropped);
  for (const chart of order) {
    if (utf8ByteLength(html) <= HTML_REPORT_BUDGET_BYTES) {
      break;
    }
    dropped = new Set(dropped).add(chart);
    html = renderHtmlDocument(report, dropped);
  }
  return html;
}

function reportCharts(report: DailyReport): ChartSpec[] {
  return report.sections.flatMap((sectionBlock) => sectionBlock.items.flatMap((item) => (item.chart ? [item.chart] : [])));
}

function drawnCharts(report: DailyReport): ChartSpec[] {
  return reportCharts(report).filter((chart) => safeRenderChart(chart) !== '');
}

function renderHtmlChartNote(report: DailyReport, droppedCharts: ReadonlySet<ChartSpec>): string {
  const failed = reportCharts(report).filter((chart) => failedCharts.has(chart)).length;
  if (drawnCharts(report).length === 0 && failed === 0) {
    return '';
  }
  const omitted = droppedCharts.size;
  const omittedText = omitted > 0 ? ` ${omitted} ${omitted === 1 ? 'chart was' : 'charts were'} left out to keep this email under Gmail's size limit.` : '';
  const failedText = failed > 0 ? ` ${failed} ${failed === 1 ? 'chart' : 'charts'} could not be drawn; see the daily-report log.` : '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0 0 0;"><tr><td style="border-top:1px solid #e5e7eb;padding:8px 0 0 0;font-size:11px;line-height:14px;color:#4b5563;">Charts cover the last 30 days. Access log figures (traffic, errors and attacks) count whole UTC days, up to yesterday; failed SSH logins count from 00:00 UTC to the time of the report; response times and memory are daily averages.${omittedText}${failedText}</td></tr></table>`;
}

function renderHtmlDocument(report: DailyReport, droppedCharts: ReadonlySet<ChartSpec>): string {
  const inner: string[] = [
    renderHtmlHeader(report.date),
    report.restart ? renderHtmlSection(report.restart) : '',
    report.summary.length > 0 ? renderHtmlAtAGlance(report.summary) : '',
    ...report.sections.map((sectionBlock) => renderHtmlSection(sectionBlock, droppedCharts)),
    renderHtmlChartNote(report, droppedCharts),
  ].filter(Boolean);

  return [
    '<!DOCTYPE html>',
    '<html><head><meta charset="utf-8"></head>',
    '<body style="margin:0;padding:0;font-family:Arial,Helvetica,sans-serif;color:#111827;background:#f3f4f6;">',
    `<div style="display:none;max-height:0;overflow:hidden;">${escapeHtml(report.preview)}</div>`,
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#f3f4f6"><tr><td align="center" style="padding:12px;">',
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#ffffff" style="max-width:640px;background:#ffffff;border-top:4px solid #111827;"><tr><td style="padding:20px;">',
    inner.join(''),
    '</td></tr></table></td></tr></table></body></html>',
  ].join('');
}

export function buildSubject(report: DailyReport): string {
  const base = `Daily Status Report - ${report.date}${report.subjectSuffix}`;
  if (report.testEmailSentAtUtc) {
    return `${base} [test ${report.testEmailSentAtUtc}]`;
  }
  return base;
}

/** RFC 5321 limit; Postfix folds longer lines with a leading space that breaks HTML tags. */
const MIME_HTML_MAX_LINE_BYTES = 900;

function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

function findHtmlMimeFoldEnd(segment: string, start: number, maxBytes: number): number {
  let bytes = 0;
  let lastGtEnd = start;
  let lastSpaceEnd = start;
  let index = start;

  while (index < segment.length) {
    const codePoint = segment.codePointAt(index)!;
    const unitLength = codePoint > 0xffff ? 2 : 1;
    const units = segment.slice(index, index + unitLength);
    const unitBytes = utf8ByteLength(units);

    if (bytes + unitBytes > maxBytes) {
      if (lastGtEnd > start) {
        return lastGtEnd;
      }
      if (lastSpaceEnd > start) {
        return lastSpaceEnd;
      }
      if (index > start) {
        return index;
      }
      return index + unitLength;
    }

    bytes += unitBytes;
    if (units === '>') {
      lastGtEnd = index + unitLength;
    } else if (/\s/u.test(units)) {
      lastSpaceEnd = index + unitLength;
    }
    index += unitLength;
  }

  return segment.length;
}

function foldEndAvoidingEntitySplit(segment: string, start: number, foldEnd: number): number {
  if (foldEnd <= start) {
    return foldEnd;
  }
  const probe = foldEnd - 1;
  const amp = segment.lastIndexOf('&', probe);
  if (amp < start) {
    return foldEnd;
  }
  const semi = segment.indexOf(';', amp);
  if (semi === -1 || semi < probe) {
    return foldEnd;
  }
  return amp > start ? amp : foldEnd;
}

/**
 * Inserts newlines between tags and folds any remaining long lines at `>` or
 * whitespace (UTF-8 byte length) so MTA transport does not split HTML tags or
 * entities.
 */
export function wrapHtmlForMimeTransport(html: string): string {
  const withTagBreaks = html.replace(/></g, '>\n<');
  const lines: string[] = [];
  for (const segment of withTagBreaks.split('\n')) {
    let start = 0;
    while (start < segment.length) {
      const rest = segment.slice(start);
      if (utf8ByteLength(rest) <= MIME_HTML_MAX_LINE_BYTES) {
        lines.push(rest);
        break;
      }
      let foldEnd = findHtmlMimeFoldEnd(segment, start, MIME_HTML_MAX_LINE_BYTES);
      foldEnd = foldEndAvoidingEntitySplit(segment, start, foldEnd);
      if (foldEnd <= start) {
        foldEnd = findHtmlMimeFoldEnd(segment, start, MIME_HTML_MAX_LINE_BYTES);
      }
      lines.push(segment.slice(start, foldEnd));
      start = foldEnd;
    }
  }
  return lines.join('\n');
}

export function buildMultipartMessage(
  report: DailyReport,
  options: MessageOptions,
): { subject: string; message: string } {
  const boundary = `murphys-daily-${Date.now().toString(16)}`;
  const plain = renderPlainTextReport(report);
  const html = wrapHtmlForMimeTransport(renderHtmlReport(report));
  const subject = buildSubject(report);

  const message = [
    `From: ${options.from}`,
    `To: ${options.to}`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    plain,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    html,
    '',
    `--${boundary}--`,
    '',
  ].join('\n');

  return { subject, message };
}

function repoRootFromEnv(envRoot?: string): string {
  if (envRoot && existsSync(envRoot)) {
    return envRoot;
  }
  const fromScript = path.resolve(scriptDirectory, '../..');
  if (existsSync(path.join(fromScript, 'backend'))) {
    return fromScript;
  }
  return process.env.REPO_ROOT ?? '/root/murphys-laws';
}

function scriptPath(repoRoot: string, fileName: string): string {
  const inRepo = path.join(repoRoot, 'backend/scripts', fileName);
  if (existsSync(inRepo)) {
    return inRepo;
  }
  const installed = path.join('/usr/local/bin', fileName);
  if (existsSync(installed)) {
    return installed;
  }
  return inRepo;
}

/** Writes a collector failure to stderr so it lands in the daily-report log. */
export function logCollectorError(collector: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`[daily-report] ${collector} failed: ${message}\n`);
}

function runShellJson<T>(script: string, args: string[], env: NodeJS.ProcessEnv): T {
  const stdout = execFileSync('bash', [script, ...args], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(stdout) as T;
}

function runShellCapture(script: string, args: string[], env: NodeJS.ProcessEnv): string {
  return execFileSync('bash', [script, ...args], {
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function tryCommand(command: string, args: string[]): string {
  return captureCommandStdout(command, args);
}

/** Returns stdout even when the process exits nonzero (e.g. systemctl is-active). */
export function captureCommandStdout(command: string, args: string[], timeoutMs?: number): string {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(timeoutMs === undefined ? {} : { timeout: timeoutMs }),
    }).trim();
  } catch (error) {
    if (error && typeof error === 'object' && 'stdout' in error) {
      const stdout = String((error as { stdout?: Buffer | string }).stdout ?? '').trim();
      if (stdout.length > 0) {
        return stdout;
      }
    }
    return '';
  }
}

/**
 * The fail2ban jails the report counts bans for: SSH, and the scanner jail
 * (config/fail2ban/jail.d-nginx-scanner.local) that bans the addresses nginx's scanner defense drops. Both are
 * expected, so a jail that cannot be read is reported, not skipped.
 */
export const FAIL2BAN_JAILS = [
  { name: 'sshd', label: 'SSH' },
  { name: 'nginx-scanner', label: 'scanners' },
] as const;

/** How long one `fail2ban-client status` may take before the jail counts as unreadable. */
const FAIL2BAN_STATUS_TIMEOUT_MS = 10_000;

/**
 * Reads the currently-banned and total-banned counts out of `fail2ban-client status <jail>`. Null unless both are
 * present, which is what a missing jail or an unreadable fail2ban gives.
 */
export function parseFail2banJailStatus(output: string): { current: number; total: number } | null {
  const current = /Currently banned:\s*(\d+)/.exec(output);
  const total = /Total banned:\s*(\d+)/.exec(output);
  return current && total ? { current: Number(current[1]), total: Number(total[1]) } : null;
}

export interface Fail2banSummary {
  /** The sum, then the split, such as "3 (SSH 1, scanners 2)"; null when no jail could be read. */
  currentlyBanned: string | null;
  totalBans: string | null;
  /** The jails that could not be read, each with the first line fail2ban printed (or why there was none). */
  unreadable: Array<{ jail: string; label: string; detail: string }>;
}

/** Ban counts across the jails in FAIL2BAN_JAILS, and the jails that could not be read. */
export function summarizeFail2banBans(readStatus: (jail: string) => string): Fail2banSummary {
  const counts: Array<{ label: string; current: number; total: number }> = [];
  const unreadable: Fail2banSummary['unreadable'] = [];
  for (const { name, label } of FAIL2BAN_JAILS) {
    const output = readStatus(name);
    const parsed = parseFail2banJailStatus(output);
    if (parsed) {
      counts.push({ label, ...parsed });
    } else {
      const detail =
        output.split('\n').find((line) => line.trim() !== '')?.trim() ??
        'no output (fail2ban-client missing, not run as root, or timed out)';
      unreadable.push({ jail: name, label, detail });
    }
  }
  const format = (pick: (count: { current: number; total: number }) => number): string | null =>
    counts.length === 0
      ? null
      : `${counts.reduce((sum, count) => sum + pick(count), 0)} (${counts.map((count) => `${count.label} ${pick(count)}`).join(', ')})`;
  return { currentlyBanned: format((count) => count.current), totalBans: format((count) => count.total), unreadable };
}

export interface Pm2Process {
  name?: string;
  pm2_env?: {
    status?: string;
    restart_time?: number;
  };
}

/**
 * `pm2 jlist` can print diagnostics on stdout before the JSON array (the
 * "In-memory PM2 is out-of-date" banner, or "[PM2] Spawning PM2 daemon..."
 * when no daemon is running), so find the line where the array actually parses.
 */
export function parsePm2Jlist(stdout: string): Pm2Process[] {
  const lines = stdout.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].trimStart().startsWith('[')) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(lines.slice(index).join('\n'));
      if (Array.isArray(parsed)) {
        return parsed as Pm2Process[];
      }
    } catch {
      // Not the JSON start (e.g. a "[PM2] ..." diagnostic line); keep scanning.
    }
  }
  throw new Error('pm2 jlist output contained no JSON array');
}

function resolvePm2Executable(): string | null {
  if (process.env.PM2_PATH && existsSync(process.env.PM2_PATH)) {
    return process.env.PM2_PATH;
  }
  const fromPath = captureCommandStdout('bash', ['-lc', 'command -v pm2']);
  if (fromPath) {
    return fromPath;
  }
  const defaultPath = '/root/.nvm/versions/node/v22.20.0/bin/pm2';
  return existsSync(defaultPath) ? defaultPath : null;
}

function collectMurphysApiPm2Status(): { section: ReportSection; summaryItem?: ReportItem } {
  const pm2Executable = resolvePm2Executable();
  if (!pm2Executable) {
    return {
      section: section('PM2 APPLICATIONS', [
        { value: 'PM2 not available', kind: 'callout-check-failed' },
      ]),
      summaryItem: { label: 'API', value: 'PM2 unavailable', tone: 'warning' },
    };
  }

  try {
    const stdout = execFileSync(pm2Executable, ['jlist'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const processes = parsePm2Jlist(stdout);
    const api = processes.find((process) => process.name === 'murphys-api');
    if (!api?.pm2_env?.status) {
      return {
        section: section('PM2 APPLICATIONS', [
          { value: 'murphys-api not found in PM2', kind: 'callout', tone: 'critical' },
        ]),
        summaryItem: { label: 'API', value: 'Not running', tone: 'critical' },
      };
    }

    const status = api.pm2_env.status;
    const restarts = String(api.pm2_env.restart_time ?? 0);
    const tone: ReportItem['tone'] = status === 'online' ? 'success' : 'critical';
    return {
      section: section('PM2 APPLICATIONS', [
        { label: 'Name', value: 'murphys-api' },
        { label: 'Status', value: status },
        { label: 'Restarts', value: restarts },
      ]),
      summaryItem: { label: 'API', value: `${status} (${restarts} restarts)`, tone },
    };
  } catch (error) {
    logCollectorError('PM2 status', error);
    return {
      section: section('PM2 APPLICATIONS', [
        { value: 'Unable to retrieve PM2 status', kind: 'callout-check-failed' },
      ]),
      summaryItem: { label: 'API', value: 'Unknown', tone: 'warning' },
    };
  }
}

function summarizePerformanceMetrics(metricsPath: string): ReportItem[] {
  const lines = readFileSync(metricsPath, 'utf8').trim().split('\n').filter(Boolean);
  if (lines.length < 2) {
    return [];
  }
  const header = lines[0].split(',');
  const indexOf = (name: string): number => header.indexOf(name);
  const fe = indexOf('frontend_response_ms');
  const ae = indexOf('api_response_ms');
  const de = indexOf('db_query_ms');
  const mp = indexOf('memory_pressure_percent') >= 0 ? indexOf('memory_pressure_percent') : indexOf('memory_percent');

  const average = (column: number): number | null => {
    if (column < 0) {
      return null;
    }
    const values = lines.slice(-24).flatMap((line) => {
      const cols = line.split(',');
      const raw = cols[column]?.trim();
      if (!raw) {
        return [];
      }
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? [parsed] : [];
    });
    if (values.length === 0) {
      return null;
    }
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  };

  const avgFrontend = average(fe);
  const avgApi = average(ae);
  const avgDb = average(de);
  const avgMemory = average(mp);
  const items: ReportItem[] = [];
  if (avgFrontend !== null) {
    items.push({ label: 'Frontend', value: `avg ${avgFrontend.toFixed(0)}ms` });
  }
  if (avgApi !== null) {
    items.push({ label: 'API', value: `avg ${avgApi.toFixed(0)}ms` });
  }
  if (avgDb !== null) {
    items.push({ label: 'Database', value: `avg ${avgDb.toFixed(0)}ms` });
  }
  if (avgMemory !== null) {
    items.push({ label: 'Avg Memory Usage', value: `${avgMemory.toFixed(1)}%` });
  }
  return items;
}

const ERROR_SAMPLE_REQUEST_MAX_LENGTH = 120;
const ERROR_SAMPLE_AGENT_MAX_LENGTH = 100;

/** Raw attack payloads (e.g. TLS handshakes) can be kilobytes long; keep report rows readable. */
function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}

/** Splits "Label: value" output lines into label/value rows; other lines stay plain text. */
export function labelValueItem(line: string): ReportItem {
  const separator = line.indexOf(': ');
  if (separator <= 0) {
    return { value: line, kind: 'text' };
  }
  return { label: line.slice(0, separator), value: line.slice(separator + 2) };
}

function section(title: string, items: ReportItem[]): ReportSection {
  return { title, items: items.filter((item) => item.value.trim() !== '') };
}

function subjectSuffixForDate(date: Date, forceAllOptional: boolean): string {
  const parts: string[] = [];
  const dayOfWeek = date.getUTCDay();
  const dayOfMonth = date.getUTCDate();

  if (forceAllOptional || dayOfWeek === 0) {
    parts.push('Vulnerability Scan');
  }
  if (forceAllOptional || dayOfMonth === 1) {
    parts.push('Cost Report');
    parts.push('Backup Test Reminder');
  }
  if (forceAllOptional || dayOfMonth === 15) {
    parts.push('Peak Resource Report');
  }
  if (parts.length === 0) {
    return '';
  }
  return ` (+ ${parts.join(' + ')})`;
}

export interface LogAnalyzerJson {
  summary: {
    totalAttackAttempts: number;
    /** Attack attempts nginx answered with 2xx/3xx. Absent when the installed log-analyzer.sh predates it. */
    servedAttackAttempts?: number;
    totalRequests: number;
    errors4xx: number;
    errors5xx: number;
    attackLines: string[];
  };
  statusCodes: Array<{ code: number; count: number }>;
  topUrls: Array<{ url: string; count: number }>;
  /** The day's server page views of the home page and the law pages. Absent when the installed log-analyzer.sh predates it. */
  pageViews?: { home: number; law: number };
  topIps: Array<{ ip: string; count: number }>;
  suspiciousUserAgents: Array<{ agent: string; count: number }>;
  /** Absent when the installed log-analyzer.sh predates error samples. */
  errorSamples?: Array<{
    code: number;
    total: number;
    samples: Array<{ count: number; ip: string; agent: string; request: string }>;
  }>;
  securityFindings: Array<{
    category: string;
    count: number;
    samples: string[];
    /** Attempts nginx answered with 2xx/3xx. Absent when the installed log-analyzer.sh predates it. */
    served?: number;
    servedSamples?: string[];
  }>;
  applicationErrors: string[];
}

interface PeakJson {
  metrics: Array<{ label: string; value: string; timestamp: string }>;
  sampleCount: number;
}

interface VulnerabilityJson {
  summary: {
    totalIssues: number;
    securityUpdates: number;
    lines: string[];
  };
  findings: string[];
}

interface CostJson {
  generatedAt: string;
  inventoryNote: string;
  monthlyUsdEstimate: number | null;
  snapshot: {
    memory: string;
    swap: string;
    cpu: string;
  };
  traffic: {
    files: number;
    requests: number;
    bandwidthGb: string;
  };
  capacity: {
    decision: string;
    reasons: string[];
    details: string[];
  };
  recommendations: string[];
  actionItems: string[];
  nextReview: string;
}

export function mapLogSections(log: LogAnalyzerJson, dayLabel: string): ReportSection[] {
  const sections: ReportSection[] = [];
  const dayCovered: ReportItem = { label: 'Day covered', value: `${dayLabel} (UTC)` };
  const summaryItems: ReportItem[] = [{ ...dayCovered }];
  for (const line of log.summary.attackLines) {
    summaryItems.push(labelValueItem(line));
  }
  summaryItems.push({ label: 'Total attack attempts', value: String(log.summary.totalAttackAttempts) });
  const servedTotal = log.summary.servedAttackAttempts;
  if (servedTotal !== undefined && log.summary.totalAttackAttempts > 0) {
    summaryItems.push(
      servedTotal > 0
        ? { label: 'Answered with 2xx/3xx (not blocked, review these)', value: String(servedTotal) }
        : { label: 'Answered with 2xx/3xx', value: 'none' },
    );
  }
  summaryItems.push({ label: 'Total requests', value: String(log.summary.totalRequests) });
  summaryItems.push({ label: '4xx errors', value: String(log.summary.errors4xx) });
  summaryItems.push({ label: '5xx errors', value: String(log.summary.errors5xx) });
  sections.push(section('LOG ANALYSIS & ATTACK DETECTION', summaryItems));

  const nginxItems: ReportItem[] = [
    { ...dayCovered },
    { label: 'Total requests', value: String(log.summary.totalRequests) },
  ];
  if (log.pageViews) {
    nginxItems.push({ kind: 'subheading', value: 'Page views (crawlers left out)' });
    nginxItems.push({ label: 'Home page', value: `${log.pageViews.home} views` });
    nginxItems.push({ label: 'Law pages', value: `${log.pageViews.law} views` });
  }
  nginxItems.push({ kind: 'subheading', value: 'Status codes' });
  for (const row of log.statusCodes) {
    nginxItems.push({ label: String(row.code), value: `${row.count} requests` });
  }
  nginxItems.push({ kind: 'subheading', value: 'Top IPs' });
  for (const row of log.topIps) {
    nginxItems.push({ label: row.ip, value: `${row.count} requests` });
  }
  nginxItems.push({ kind: 'subheading', value: 'Top URLs' });
  for (const row of log.topUrls.slice(0, 10)) {
    nginxItems.push({ label: row.url, value: `${row.count} times` });
  }
  if (log.suspiciousUserAgents.length > 0) {
    nginxItems.push({ kind: 'subheading', value: 'Suspicious user agents' });
  }
  for (const row of log.suspiciousUserAgents) {
    nginxItems.push({ label: row.agent, value: `${row.count} requests` });
  }
  for (const errorGroup of log.errorSamples ?? []) {
    nginxItems.push({
      kind: 'subheading',
      value: `HTTP ${errorGroup.code} - ${errorGroup.total} requests, top ${errorGroup.samples.length} distinct`,
    });
    for (const sample of errorGroup.samples) {
      nginxItems.push({
        label: truncateText(sample.request, ERROR_SAMPLE_REQUEST_MAX_LENGTH),
        value: `${sample.count} requests - e.g. ${sample.ip} - ${truncateText(sample.agent, ERROR_SAMPLE_AGENT_MAX_LENGTH)}`,
      });
    }
  }
  sections.push(section('NGINX ACCESS LOG ANALYSIS', nginxItems));

  for (const finding of log.securityFindings) {
    const items: ReportItem[] = [
      { label: 'Detected', value: `${finding.count} potential ${finding.category} attempts` },
    ];
    for (const sample of finding.samples) {
      items.push({ value: sample, kind: 'text' });
    }
    const served = finding.served;
    if (served !== undefined) {
      items.push(
        served > 0
          ? { label: 'Answered with 2xx/3xx (not blocked, review these)', value: String(served) }
          : { label: 'Answered with 2xx/3xx', value: 'none' },
      );
      for (const sample of finding.servedSamples ?? []) {
        items.push({ value: sample, kind: 'text' });
      }
    }
    sections.push(section(`${finding.category.toUpperCase()} ATTEMPTS`, items));
  }

  if (log.applicationErrors.length > 0) {
    sections.push(
      section(
        'APPLICATION ERRORS',
        log.applicationErrors.map((line) => ({ value: line })),
      ),
    );
  }

  return sections;
}

function mapPeakSection(peaks: PeakJson): ReportSection {
  const items: ReportItem[] = peaks.metrics.map((metric) => {
    const cpuMetric = metric.label.toLowerCase().includes('cpu normalized');
    const numeric = Number.parseFloat(metric.value.replace('%', '').trim());
    return {
      label: metric.label,
      value: metric.value,
      timestamp: metric.timestamp,
      tone: cpuMetric && Number.isFinite(numeric) && numeric > 50 ? 'warning' : undefined,
      kind: 'row',
    };
  });
  items.push({ label: 'Total records analyzed', value: String(peaks.sampleCount), kind: 'row' });
  return section('PEAK RESOURCE USAGE (Last 30 Days)', items);
}

export function mapVulnerabilitySection(vuln: VulnerabilityJson): ReportSection {
  const passing = vuln.summary.totalIssues === 0;
  const issueItem = (value: string): ReportItem =>
    passing
      ? { value, kind: 'bullet-pass' }
      : { value, kind: 'callout', tone: 'warning' };
  const items: ReportItem[] = vuln.summary.lines.map(issueItem);
  if (vuln.summary.totalIssues > 0) {
    items.push({
      label: 'Total issues',
      value: String(vuln.summary.totalIssues),
      tone: 'warning',
      kind: 'row',
    });
  }
  for (const finding of vuln.findings) {
    items.push(issueItem(finding));
  }
  return section('WEEKLY VULNERABILITY SCAN', items);
}

function mapCostSection(cost: CostJson): ReportSection {
  const items: ReportItem[] = [
    { label: 'Generated', value: cost.generatedAt, kind: 'row' },
    { label: 'Inventory', value: cost.inventoryNote, kind: 'row' },
  ];
  if (cost.monthlyUsdEstimate !== null) {
    items.push({
      label: 'Estimated monthly cost',
      value: `$${cost.monthlyUsdEstimate}`,
      boldValue: true,
      kind: 'row',
    });
  }
  items.push({ kind: 'subheading', value: 'Resources' });
  items.push({ label: 'Memory', value: cost.snapshot.memory, kind: 'row' });
  items.push({ label: 'Swap', value: cost.snapshot.swap, kind: 'row' });
  items.push({ label: 'CPU', value: cost.snapshot.cpu, kind: 'row' });
  items.push({
    label: 'Traffic',
    value: `${cost.traffic.requests} requests across ${cost.traffic.files} log file(s), ${cost.traffic.bandwidthGb}GB`,
    kind: 'row',
  });
  items.push({ kind: 'subheading', value: 'Decision' });
  items.push({
    label: 'Capacity decision',
    value: cost.capacity.decision,
    boldValue: true,
    kind: 'row',
  });
  for (const detail of cost.capacity.details) {
    items.push({ kind: 'callout', tone: 'warning', value: detail });
  }
  for (const reason of cost.capacity.reasons) {
    items.push({ value: reason, kind: 'bullet' });
  }
  for (const recommendation of cost.recommendations) {
    items.push({ value: recommendation, kind: 'bullet' });
  }
  for (const action of cost.actionItems) {
    items.push({ value: action, kind: 'bullet' });
  }
  items.push({ label: 'Next review', value: cost.nextReview, kind: 'closing' });
  return section('MONTHLY COST OPTIMIZATION REPORT', items);
}

const BACKUP_LOG_PATH = '/var/log/backup-murphys.log';
/** The log is appended to forever, so only its end is read: the last off-site result is always recent. */
const BACKUP_LOG_TAIL_BYTES = 256 * 1024;
/** One missed daily run: the 04:00 backup is about 25 hours old at the next 05:00 report, so 30 leaves slack. */
const OFFSITE_STALE_HOURS = 30;
/** How far ahead of the report's clock a log line may be dated before the row stops trusting it. */
const OFFSITE_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export interface OffsiteBackupStatus {
  /** The text after `Off-site copy:` on the last such line, for example `ok (encrypted, ...)`. */
  status: string;
  /** The `[YYYY-MM-DD HH:MM:SS]` stamp the backup script put on that line (server time, UTC), or null. */
  loggedAt: string | null;
  /** True when a backup run started after that line and never logged an off-site result (it died or is running). */
  interrupted: boolean;
}

function lastLineIndex(lines: string[], text: string): number {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    if (lines[index].includes(text)) {
      return index;
    }
  }
  return -1;
}

/** The last `Off-site copy:` line the backup script logged (ok, not configured or FAILED), or null. */
export function parseOffsiteBackupStatus(logText: string): OffsiteBackupStatus | null {
  const marker = 'Off-site copy:';
  const lines = logText.split('\n');
  const lastOffsite = lastLineIndex(lines, marker);
  if (lastOffsite === -1) {
    return null;
  }
  const last = lines[lastOffsite];
  const stamp = /^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})\]/.exec(last);
  return {
    status: last.slice(last.indexOf(marker) + marker.length).trim(),
    loggedAt: stamp ? stamp[1] : null,
    interrupted: lastLineIndex(lines, 'Starting backup...') > lastOffsite,
  };
}

function readTail(file: string, bytes: number): string {
  const size = statSync(file).size;
  const fd = openSync(file, 'r');
  try {
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return buffer.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

/**
 * The report row for the latest off-site backup result. It warns unless the last run copied off-site and did so
 * recently, because a run that dies before the off-site step leaves an old "ok" line behind.
 */
export function offsiteBackupItem(logPath: string, now: Date = new Date()): ReportItem {
  let found: OffsiteBackupStatus | null = null;
  try {
    found = parseOffsiteBackupStatus(readTail(logPath, BACKUP_LOG_TAIL_BYTES));
  } catch (error) {
    logCollectorError('off-site backup status', error);
    const reason = error instanceof Error ? error.message : String(error);
    return { label: 'Off-site copy', value: `could not read the backup log: ${reason}`, tone: 'warning' };
  }
  if (found === null) {
    return { label: 'Off-site copy', value: 'no result in the backup log', tone: 'warning' };
  }
  const value = found.loggedAt ? `${found.status} (logged ${found.loggedAt} UTC)` : found.status;
  if (found.interrupted) {
    return {
      label: 'Off-site copy',
      value: `the latest backup run did not reach the off-site step; previous result: ${value}`,
      tone: 'warning',
    };
  }
  if (!/^ok(\s|\(|$)/.test(found.status)) {
    return { label: 'Off-site copy', value, tone: 'warning' };
  }
  // A tick means "copied and recent", so a line whose time cannot be read, or lies in the future, gets no tick.
  const loggedMs = found.loggedAt ? Date.parse(`${found.loggedAt.replace(' ', 'T')}Z`) : Number.NaN;
  if (!Number.isFinite(loggedMs)) {
    return { label: 'Off-site copy', value: `${value}; could not tell when this ran`, tone: 'warning' };
  }
  const ageMs = now.getTime() - loggedMs;
  if (ageMs > OFFSITE_STALE_HOURS * 3600 * 1000) {
    return { label: 'Off-site copy', value: `${value}; no newer result for over ${OFFSITE_STALE_HOURS} hours`, tone: 'warning' };
  }
  if (ageMs < -OFFSITE_FUTURE_TOLERANCE_MS) {
    return { label: 'Off-site copy', value: `${value}; the logged time is in the future (clock skew?)`, tone: 'warning' };
  }
  return { label: 'Off-site copy', value, checkmark: true };
}

/** The nightly cron jobs started through run-cron-job.sh (backend/config/cron.d). `name` is the name of their state file. */
export const CRON_JOBS = [
  { name: 'law-of-day', label: 'Law of the Day (00:00 UTC)' },
  { name: 'daily-email', label: 'Daily email (06:15 UTC)' },
  { name: 'daily-push', label: 'Daily push (06:20 UTC)' },
] as const;
/** A daily job is flagged when it has no successful run in this many hours: a day plus two hours of slack. */
export const CRON_STALE_HOURS = 26;

/** What run-cron-job.sh records for a job, in epoch seconds; null where it has no value yet. */
export interface CronJobState {
  lastStart: number | null;
  lastEnd: number | null;
  lastStatus: number | null;
  lastSuccess: number | null;
  failures: number;
}

/** Parses a `KEY=VALUE` state file of run-cron-job.sh. A line that is not a whole number is ignored. */
export function parseCronJobState(text: string): CronJobState {
  const values = new Map<string, number>();
  for (const line of text.split('\n')) {
    const match = /^(last_start|last_end|last_status|last_success|failures)=(\d+)$/.exec(line.trim());
    if (match) {
      values.set(match[1], Number(match[2]));
    }
  }
  return {
    lastStart: values.get('last_start') ?? null,
    lastEnd: values.get('last_end') ?? null,
    lastStatus: values.get('last_status') ?? null,
    lastSuccess: values.get('last_success') ?? null,
    failures: values.get('failures') ?? 0,
  };
}

const formatEpoch = (seconds: number): string => `${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/**
 * The report row for one nightly job, from the state file run-cron-job.sh keeps. A job that never started leaves no
 * failure alert, so this is where it shows: no record at all, or no successful run in the last 26 hours, is flagged
 * (critical when the last record is a failure or an old success, warning when there is no record yet).
 */
export function cronJobItem(job: { name: string; label: string }, stateDir: string, now: Date = new Date()): ReportItem {
  let state: CronJobState | null = null;
  try {
    state = parseCronJobState(readFileSync(path.join(stateDir, `${job.name}.state`), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logCollectorError(`cron job ${job.name} state`, error);
    }
  }
  if (state === null || (state.lastStart === null && state.lastSuccess === null)) {
    return { label: job.label, value: 'NEVER RAN: no run recorded (cron did not start it, or no run since the failure alerts were installed)', tone: 'warning' };
  }
  const nowSeconds = Math.floor(now.getTime() / 1000);
  const successFresh = state.lastSuccess !== null && nowSeconds - state.lastSuccess <= CRON_STALE_HOURS * 3600;
  const lastSuccess = state.lastSuccess === null ? 'no successful run recorded' : `last success ${formatEpoch(state.lastSuccess)}`;
  const lastRun =
    state.lastStatus !== null && state.lastStatus !== 0
      ? `the last run failed with exit status ${state.lastStatus} at ${formatEpoch(state.lastEnd ?? state.lastStart ?? nowSeconds)} (${state.failures} in a row)`
      : state.lastStart !== null && (state.lastEnd === null || state.lastEnd < state.lastStart)
        ? `the last run started ${formatEpoch(state.lastStart)} and did not finish`
        : null;
  if (!successFresh) {
    const detail = lastRun ? `${lastRun}; ${lastSuccess}` : lastSuccess;
    return { label: job.label, value: `NO SUCCESSFUL RUN in the last ${CRON_STALE_HOURS} hours: ${detail}`, tone: 'critical' };
  }
  if (lastRun) {
    return { label: job.label, value: `${lastRun}; ${lastSuccess}`, tone: 'warning' };
  }
  return { label: job.label, value: `ran OK ${formatEpoch(state.lastSuccess as number)}`, tone: 'success' };
}

/** The nightly jobs section, and how many rows are flagged (not `success`). */
export function buildCronJobsSection(stateDir: string, now: Date = new Date()): { section: ReportSection; flagged: ReportItem[] } {
  const items = CRON_JOBS.map((job) => cronJobItem(job, stateDir, now));
  return { section: section('NIGHTLY CRON JOBS', items), flagged: items.filter((item) => item.tone !== 'success') };
}

function backupReminderSection(): ReportSection {
  return section('MONTHLY BACKUP TEST REMINDER', [
    {
      kind: 'callout',
      tone: 'warning',
      value: 'Monthly Action Required: Test Backup Restore Process',
      valueSecondary:
        "It's time to run the monthly non-disruptive backup test on the main application droplet.",
    },
    {
      label: 'MAIN DROPLET (murphys-laws.com)',
      value: 'ssh murphys-main',
      boldValue: true,
      kind: 'row',
    },
    { kind: 'command', value: 'sudo /usr/local/bin/test-backup-restore.sh' },
    { value: 'All tests should pass, including the encrypted off-site copy checks', kind: 'bullet' },
    { value: 'Backup age < 30 hours', kind: 'bullet' },
    { value: 'Database integrity checks pass', kind: 'bullet' },
    { value: 'Off-site copy is fresh and restores (database and env)', kind: 'bullet' },
  ]);
}

function buildTestEmailReport(now: Date): DailyReport {
  const date = now.toISOString().slice(0, 10);
  const pm2Status = collectMurphysApiPm2Status();
  const apiSummary: ReportItem =
    pm2Status.summaryItem ?? { label: 'API', value: 'Healthy', tone: 'success' };

  return {
    date,
    subjectSuffix: subjectSuffixForDate(now, true),
    testEmailSentAtUtc: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    preview: 'System Status | Database Metrics | Website Activity | Performance | Security | SSL Status | Backups',
    summary: [
      apiSummary,
      { label: 'Security', value: '2 path traversal attempts detected', tone: 'warning' },
    ],
    sections: [
      section('SYSTEM STATUS', [
        { label: 'Uptime', value: 'up 2 days' },
        { label: 'Memory', value: '512Mi of 961Mi used (53.2%)' },
      ]),
      pm2Status.section,
      section('TRAFFIC & BANDWIDTH', [
        { label: 'Total Requests', value: '120' },
        { value: '404: 2 requests' },
        { label: 'Top URL', value: '</script> & /laws' },
      ]),
      mapPeakSection({
        sampleCount: 720,
        metrics: [
          { label: 'Memory pressure %', value: '50 %', timestamp: '2026-10-10T12:00:00Z' },
          { label: 'CPU normalized %', value: '88 %', timestamp: '2026-10-09T08:00:00Z' },
        ],
      }),
      mapVulnerabilitySection({
        summary: { totalIssues: 0, securityUpdates: 0, lines: ['No critical npm vulnerabilities'] },
        findings: ['No critical vulnerabilities or security updates found'],
      }),
      mapCostSection({
        generatedAt: `${date} 05:00:00 UTC`,
        inventoryNote: 'Single application droplet (verified)',
        monthlyUsdEstimate: 7,
        snapshot: {
          memory: '433MB used, 528MB available (50.0% pressure)',
          swap: '52MB',
          cpu: '1 cores, load 0.16, normalized 10.0%',
        },
        traffic: { files: 15, requests: 415255, bandwidthGb: '2.97' },
        capacity: {
          decision: 'No change justified',
          reasons: ['Keep current application droplet size.'],
          details: ['Peak normalized CPU 88.0% exceeds 50%.'],
        },
        recommendations: [
          'Infrastructure: single application droplet (n8n automation retired).',
          'Backup storage: Local retention 30 days, and the same for the encrypted off-site copy when configured (see the backup status above).',
        ],
        actionItems: ['Run monthly test-backup-restore.sh (local and off-site restore)'],
        nextReview: '2026-11-11',
      }),
      backupReminderSection(),
    ],
  };
}

/** Parses `BASE_URL` as an http(s) URL with no query or fragment, or returns null. */
function parseBaseUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    const isHttp = url.protocol === 'http:' || url.protocol === 'https:';
    return isHttp && !url.search && !url.hash ? url : null;
  } catch {
    return null;
  }
}

/**
 * Builds the admin moderation page URL from the configured base URL (`BASE_URL`, else the
 * site URL). A blank, unparsable, non-http(s) `BASE_URL`, or one carrying a query or
 * fragment (which would swallow the admin path), is logged and ignored.
 */
export function buildAdminUrl(env: NodeJS.ProcessEnv = process.env): string {
  let base = new URL(SITE_URL);
  const configured = env.BASE_URL?.trim();
  if (configured) {
    const parsed = parseBaseUrl(configured);
    if (parsed) {
      base = parsed;
    } else {
      logCollectorError('admin link', new Error(`ignoring BASE_URL that is not a plain http(s) URL: ${configured}`));
    }
  }
  base.pathname = `${base.pathname.replace(/\/+$/, '')}${ADMIN_UI_PATH}`;
  return base.toString();
}

/**
 * Counts laws with status 'in_review' by querying `dbPath` through the sqlite3 CLI.
 * Returns null (after logging) if the query fails, times out, or prints a non-numeric
 * result, so the report can still be sent.
 */
export function countPendingApprovals(dbPath: string): number | null {
  try {
    const stdout = execFileSync(
      'sqlite3',
      [dbPath, "SELECT COUNT(*) FROM laws WHERE status='in_review';"],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PENDING_COUNT_TIMEOUT_MS },
    ).trim();
    if (!/^\d+$/.test(stdout)) {
      throw new Error(`unexpected sqlite3 output: ${JSON.stringify(stdout)}`);
    }
    return Number(stdout);
  } catch (error) {
    const stderr = String((error as { stderr?: Buffer | string } | null)?.stderr ?? '').trim();
    const reason = error instanceof Error ? error.message : String(error);
    logCollectorError('pending approvals count', stderr ? `${reason}: ${stderr}` : error);
    return null;
  }
}

/**
 * Builds the pending approvals section: null (count unavailable) and a positive count
 * both warn, a zero count is a success, and only a positive count carries the admin link.
 */
export function buildPendingApprovalsSection(
  pending: number | null,
  env: NodeJS.ProcessEnv = process.env,
): ReportSection {
  if (pending === null) {
    return section('PENDING APPROVALS', [
      { label: 'Awaiting Approval', value: 'Count unavailable - see the daily-report log', tone: 'warning' },
    ]);
  }
  if (pending === 0) {
    return section('PENDING APPROVALS', [
      { label: 'Awaiting Approval', value: '0 (nothing to review)', tone: 'success' },
    ]);
  }
  const adminUrl = buildAdminUrl(env);
  return section('PENDING APPROVALS', [
    { label: 'Awaiting Approval', value: String(pending), tone: 'warning' },
    { label: 'Review Queue', value: adminUrl, href: adminUrl },
  ]);
}

/** One UTC day's counts for the daily-email signup, from the database. */
export interface SignupDbStats {
  /** Confirmation emails the signup sent that day, from the confirmation_sends record (failed attempts excluded). */
  emailsSent: number;
  confirmedThatDay: number;
  /** Unconfirmed addresses waiting now, all time. */
  pending: number;
  /** Addresses that must never be mailed (spam reports). */
  suppressed: number;
}

/** One UTC day's POSTs to the signup endpoint, by nginx status. */
export interface SignupRequestStats {
  attempts: number;
  accepted: number;
  refused: number;
  rateLimited: number;
  failed: number;
}

/** Confirmation emails in the day at or beyond which, with few confirmations, the report suggests a CAPTCHA. */
export const SIGNUP_EMAIL_WARN_THRESHOLD = 10;

const NGINX_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The last complete UTC day before `now`. The report goes out at 5 AM UTC, when today holds only five hours of
 * signups, so this section reports the whole previous day.
 */
export function previousUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
}

/** The bracketed start of an nginx combined-format timestamp for the UTC day of `day`, such as `[25/Nov/2026:`. */
export function nginxDayPrefix(day: Date): string {
  const dayOfMonth = String(day.getUTCDate()).padStart(2, '0');
  return `[${dayOfMonth}/${NGINX_MONTHS[day.getUTCMonth()]}/${day.getUTCFullYear()}:`;
}

/**
 * Requests and bandwidth of one UTC day from the access log and the rotations that can hold it, as "Label: value"
 * lines. Empty when there is no log to read.
 */
export function collectTrafficSummary(accessLog: string, day: Date): string {
  // Call bash directly, not through captureCommandStdout: with a literal argument list the path is visibly a
  // positional argument and never part of the script (CodeQL js/shell-command-injection-from-environment).
  try {
    return execFileSync(
      'bash',
      [
        '-c',
        [
          'files=(); for f in "$2".2.gz "$2".2 "$2".1 "$2"; do [ -r "$f" ] && files+=("$f"); done',
          '[ ${#files[@]} -gt 0 ] || exit 0',
          // Field 1 (before the first quote) holds the timestamp; the byte count is the tenth space-separated field.
          `gzip -cdf "\${files[@]}" | awk -v day="$1" '{ split($0, quoted, "\\""); if (index(quoted[1], day)) { requests++; bytes += $10 } } END { printf "Total Requests: %d\\nBandwidth: %.2fMB\\n", requests, bytes / 1024 / 1024 }'`,
        ].join('; '),
        'traffic-summary',
        nginxDayPrefix(day),
        accessLog,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    ).trim();
  } catch (error) {
    logCollectorError('traffic summary', error);
    return '';
  }
}

/**
 * Parses the `status count` lines the nginx counting script prints. Null when the log could not be read.
 * Any status that is not 202, 400 or 429 counts as failed (the API answers 502 when the confirmation email
 * cannot be sent and 503 when email is off).
 */
export function parseSignupRequestStats(output: string): SignupRequestStats | null {
  if (output.trim() === 'UNREADABLE') {
    return null;
  }
  const stats: SignupRequestStats = { attempts: 0, accepted: 0, refused: 0, rateLimited: 0, failed: 0 };
  for (const line of output.split('\n')) {
    const match = /^(\d{3}) (\d+)$/.exec(line.trim());
    if (!match) {
      continue;
    }
    const count = Number(match[2]);
    stats.attempts += count;
    if (match[1] === '202') stats.accepted += count;
    else if (match[1] === '400') stats.refused += count;
    else if (match[1] === '429') stats.rateLimited += count;
    else stats.failed += count;
  }
  return stats;
}

/**
 * Counts the signup POSTs of one UTC day by status in the nginx access log and its first rotation (`.1`). Null
 * (after logging) when neither can be read. The log's timestamps are server-local time and the server runs on UTC,
 * which the day prefix relies on.
 */
export function collectSignupRequestStats(accessLog: string, day: Date): SignupRequestStats | null {
  try {
    const stdout = execFileSync(
      'bash',
      [
        '-c',
        [
          // nginx rotates the log at midnight UTC, so by the 5 AM report all of yesterday is in access.log.1 and
          // access.log only holds today; read both, whichever exist. Only when neither can be read is it unreadable.
          'files=(); for f in "$2" "$2.1"; do [ -r "$f" ] && files+=("$f"); done',
          '[ ${#files[@]} -gt 0 ] || { echo UNREADABLE; exit 0; }',
          // Field 1 (before the first quote) holds the timestamp and field 2 is the request line, so a User-Agent or
          // referrer that mentions the day or the URL does not count. index() takes the day literally, with no regex.
          // The URL may carry a trailing slash or a query string, which the API routes accept too.
          `awk -F'"' -v day="$1" 'index($1, day) && $2 ~ /^POST \\/api\\/v1\\/subscriptions\\/?(\\?[^ ]*)? / {split($3, a, " "); print a[1]}' "\${files[@]}" | sort | uniq -c | awk '{print $2, $1}'`,
        ].join('; '),
        'signup-stats',
        nginxDayPrefix(day),
        accessLog,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PENDING_COUNT_TIMEOUT_MS },
    );
    const stats = parseSignupRequestStats(stdout);
    if (stats === null) {
      throw new Error(`cannot read ${accessLog} or ${accessLog}.1`);
    }
    return stats;
  } catch (error) {
    logCollectorError('signup request counts', error);
    return null;
  }
}

/** Counts one UTC day's signup activity in the database through the sqlite3 CLI. Null (after logging) on any failure. */
export function collectSignupDbStats(dbPath: string, day: Date): SignupDbStats | null {
  const dayStart = `${day.toISOString().slice(0, 10)} 00:00:00`;
  const dayEnd = `${new Date(day.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10)} 00:00:00`;
  try {
    const stdout = execFileSync(
      'sqlite3',
      [
        dbPath,
        `SELECT (SELECT COUNT(*) FROM confirmation_sends WHERE ok = 1 AND sent_at >= '${dayStart}' AND sent_at < '${dayEnd}'), ` +
          `(SELECT COUNT(*) FROM email_subscriptions WHERE confirmed_at >= '${dayStart}' AND confirmed_at < '${dayEnd}'), ` +
          "(SELECT COUNT(*) FROM email_subscriptions WHERE status = 'pending'), " +
          '(SELECT COUNT(*) FROM email_suppressions);',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PENDING_COUNT_TIMEOUT_MS },
    ).trim();
    const match = /^(\d+)\|(\d+)\|(\d+)\|(\d+)$/.exec(stdout);
    if (!match) {
      throw new Error(`unexpected sqlite3 output: ${JSON.stringify(stdout)}`);
    }
    return { emailsSent: Number(match[1]), confirmedThatDay: Number(match[2]), pending: Number(match[3]), suppressed: Number(match[4]) };
  } catch (error) {
    logCollectorError('signup database counts', error);
    return null;
  }
}

/**
 * The signup protection section for one UTC day (`dayLabel`, such as 2026-11-04): how many signup attempts the
 * form got, how many the token and Turnstile checks refused, and how many confirmation emails still went out. Many emails with few
 * confirmations means bots are getting past the checks (Turnstile stays off until both of its keys are set).
 */
export function buildSignupProtectionSection(db: SignupDbStats | null, requests: SignupRequestStats | null, dayLabel: string): ReportSection {
  const emailsSent = db === null ? 0 : db.emailsSent;
  const items: ReportItem[] = [];
  if (requests === null) {
    items.push({ label: 'Signup Attempts', value: 'Unavailable - see the daily-report log', tone: 'warning' });
  } else {
    items.push({ label: 'Signup Attempts', value: `${requests.attempts} on ${dayLabel} (UTC)` });
    // 400 covers a missing or bad form token, a refused Turnstile check, an invalid email address and an unreadable or oversized body
    items.push({ label: 'Refused (400: bad token, check, email or body)', value: String(requests.refused) });
    // 429 covers the per-visitor limit and the site-wide daily limit of confirmation emails
    items.push({ label: 'Rate Limited', value: String(requests.rateLimited) });
    items.push({
      label: 'Failed (502/503: email or Turnstile unavailable)',
      value: String(requests.failed),
      tone: requests.failed > 0 ? 'warning' : 'neutral',
    });
    if (db !== null) {
      items.push({
        label: 'Answered 202, No Email',
        value: `${Math.max(0, requests.accepted - emailsSent)} (trap field, address limit, suppressed or already subscribed)`,
      });
    }
  }

  if (db === null) {
    items.push({ label: 'Confirmation Emails', value: 'Unavailable - see the daily-report log', tone: 'warning' });
  } else {
    const suspicious = emailsSent >= SIGNUP_EMAIL_WARN_THRESHOLD && db.confirmedThatDay * 5 < emailsSent;
    items.push({
      label: 'Confirmation Emails Sent',
      value: `${emailsSent} (${db.confirmedThatDay} confirmed that day)`,
      tone: suspicious ? 'warning' : 'neutral',
    });
    items.push({ label: 'Unconfirmed Addresses', value: String(db.pending) });
    items.push({ label: 'Suppressed Addresses', value: String(db.suppressed) });
    if (suspicious) {
      items.push({
        label: 'Assessment',
        value: 'Many confirmation emails and few confirmations: bots may be getting past the checks. Turnstile stops them once TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are set in backend/.env; if they are set, look at the Refused count and the signup log.',
        tone: 'warning',
      });
    }
  }
  return section('SIGNUP PROTECTION', items);
}

export interface ConsentCountRow {
  day: string;
  choice: string;
  count: number;
}

const CONSENT_REPORT_DAYS = 7;

/** The consent bar counts of the seven UTC days ending on `day`, or null (after logging) when they cannot be read. */
export function collectConsentCounts(dbPath: string, day: Date): ConsentCountRow[] | null {
  const last = day.toISOString().slice(0, 10);
  const first = new Date(day.getTime() - (CONSENT_REPORT_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  try {
    const output = execFileSync(
      'sqlite3',
      [dbPath, `SELECT day, choice, count FROM consent_choice_counts WHERE day BETWEEN '${first}' AND '${last}';`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PENDING_COUNT_TIMEOUT_MS },
    ).trim();
    return output.split('\n').filter(Boolean).map((line) => {
      const match = /^(\d{4}-\d{2}-\d{2})\|([a-z]+)\|(\d+)$/.exec(line);
      if (!match) throw new Error(`unexpected sqlite3 output: ${line}`);
      return { day: match[1]!, choice: match[2]!, count: Number(match[3]) };
    });
  } catch (error) {
    logCollectorError('consent counts', error);
    return null;
  }
}

/** How often the consent bar was shown and what was answered, for `dayLabel` and the seven days ending on it. */
export function buildConsentSection(rows: ConsentCountRow[] | null, dayLabel: string): ReportSection {
  if (rows === null) {
    return section('CONSENT BAR', [{ label: 'Consent Counts', value: 'Unavailable - see the daily-report log', tone: 'warning' }]);
  }
  const total = (choices: string[], onDay?: string) =>
    rows.filter((row) => choices.includes(row.choice) && (!onDay || row.day === onDay)).reduce((sum, row) => sum + row.count, 0);
  const share = (part: number, whole: number, empty = 'no answers') => (whole === 0 ? empty : `${part} of ${whole} (${Math.round((part / whole) * 100)}%)`);
  const grouped = ['both', 'analytics', 'advertising', 'none'];
  const older = ['accepted', 'rejected'];
  const all = [...grouped, ...older];
  const olderAnswers = total(older);
  // No 'shown' row at all means showings were not counted then, which is not the same as none
  const shown = total(['shown']) === 0 ? 'not counted in these 7 days' : `${total(['shown'], dayLabel)} page loads on ${dayLabel} (UTC), ${total(['shown'])} in 7 days`;
  const items: ReportItem[] = [
    { label: 'Bar Shown', value: shown },
    { label: 'Answers', value: `${total(all, dayLabel)} on ${dayLabel}, ${total(all)} in 7 days` },
    { label: 'Analytics Allowed (7 days)', value: share(total(['both', 'analytics', 'accepted']), total(all)) },
    { label: 'Advertising Allowed (7 days)', value: share(total(['both', 'advertising']), total(grouped), olderAnswers > 0 ? 'not known (older counter only)' : undefined) },
    { value: 'Bar Shown counts page loads, not people: someone who never answers is counted on every load, so it is not the number who ignored the bar. Advertising is known only for answers counted with their groups.', kind: 'text' },
  ];
  if (olderAnswers > 0) {
    items.push({ value: `${olderAnswers} of the answers in 7 days came from the older counter, which did not count showings and also counted changed choices, so do not compare them with Bar Shown.`, kind: 'text' });
  }
  return section('CONSENT BAR', items);
}

/**
 * The browser visitors of one UTC day (`dayLabel`): how many, where they came from and where they landed. Null
 * stats mean the access log could not be read.
 */
export function buildVisitorsSection(stats: VisitorStats | null, dayLabel: string): ReportSection {
  if (stats === null) {
    return section('VISITORS', [{ label: 'Browser Visitors', value: 'Unavailable - see the daily-report log', tone: 'warning' }]);
  }
  const items: ReportItem[] = [
    { label: 'Browser Visitors', value: `${stats.visitors} on ${dayLabel} (UTC)` },
    { label: 'Page Loads by Them', value: String(stats.pageLoads) },
    { value: 'An estimate: a visitor is an address and browser that loaded a page and downloaded the app, so returning visitors with a cached copy are missed. Moving between pages inside the app is not counted.', kind: 'text' },
  ];
  if (stats.referrers.length > 0) {
    items.push({ kind: 'subheading', value: 'Arrived from' });
    for (const row of stats.referrers) items.push({ label: row.name, value: `${row.visitors} visitors` });
    items.push({ kind: 'subheading', value: 'Top landing pages' });
    for (const row of stats.landingPages) items.push({ label: row.path, value: `${row.visitors} visitors` });
  }
  return section('VISITORS', items);
}

/** The visitor counts for one UTC day. Null (after logging) when the access log cannot be read. */
export function collectVisitorStats(accessLog: string, day: Date): VisitorStats | null {
  try {
    return readVisitorStats(accessLog, nginxDayPrefix(day));
  } catch (error) {
    logCollectorError('visitor counts', error);
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 30-day charts (HTML only)
// ---------------------------------------------------------------------------------------------------------------

const BACKFILL_TIMEOUT_MS = 60_000;
const BACKFILL_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
const TOP_IP_CHART_ROWS = 5;
/** nginx keeps 14 rotated access logs, so with today's that is a 15-day window (14 past days) the logs can fill. */
const NGINX_RETENTION_DAYS = 15;

function runBackfillShell(source: string, command: string): string {
  try {
    return execFileSync('bash', ['-c', command], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: BACKFILL_TIMEOUT_MS,
      maxBuffer: BACKFILL_MAX_BUFFER_BYTES,
    });
  } catch (error) {
    // The shell's own stderr and the signal or code (a timeout, an oversized output) say why it failed.
    const detail = error as { stderr?: Buffer | string; signal?: string; code?: string };
    const stderr = String(detail.stderr ?? '').trim().split('\n').slice(0, 3).join(' | ');
    logCollectorError(`chart history backfill (${source})`, new Error(`${detail.signal ?? detail.code ?? 'failed'} ${stderr}`.trim()));
    return '';
  }
}

export function performanceCsvTexts(
  date: string,
  dir: string = process.env.REPORT_PERFORMANCE_DIR ?? '/var/log/performance-metrics',
): string[] {
  const texts: string[] = [];
  for (const month of new Set(windowDays(date).map((day) => day.slice(0, 7)))) {
    for (const name of [`metrics-main-app-${month}.csv`, `metrics-${month}.csv`]) {
      const file = path.join(dir, name);
      if (existsSync(file)) {
        texts.push(readFileSync(file, 'utf8'));
        break;
      }
    }
  }
  return texts;
}

function missingDays(history: HistoryDay[], days: string[], key: SeriesKey): boolean {
  const have = new Set(history.filter((day) => day.values[key] !== undefined).map((day) => day.date));
  return days.slice(0, -1).some((day) => !have.has(day));
}

/** Days the server still holds data for but the history lacks: filled in once, never over a recorded day. */
export function backfillHistory(history: HistoryDay[], now: Date, days: string[]): HistoryDay[] {
  const filled: HistoryDay[] = [];
  const pastDays = days.slice(0, -1);
  const fromSource = (source: string, run: () => HistoryDay[]): void => {
    try {
      filled.push(...run());
    } catch (error) {
      logCollectorError(`chart history backfill (${source})`, error);
    }
  };
  if (missingDays(history, days, 'frontend_ms') || missingDays(history, days, 'disk_free_gb')) {
    fromSource('performance CSV', () => performanceDaysFromCsv(performanceCsvTexts(days[days.length - 1])));
  }
  if (missingDays(history, days.slice(-NGINX_RETENTION_DAYS), 'requests')) {
    fromSource('nginx logs', () => {
      const command = nginxBackfillCommand(process.env.NGINX_ACCESS_LOG ?? '/var/log/nginx/access.log');
      return parseNginxBackfill(runBackfillShell('nginx logs', command), pastDays);
    });
  }
  const backupDir = process.env.REPORT_BACKUP_DIR ?? '/root/backups';
  if (missingDays(history, days, 'backup_mb') && existsSync(backupDir)) {
    fromSource('backup files', () =>
      backupDaysFromListing(
        runBackfillShell(
          'backup files',
          `cd '${backupDir.replaceAll("'", "'\\''")}' && for f in murphys_db_*.db; do [ -f "$f" ] && echo "$f $(wc -c < "$f" | tr -d ' ')"; done; true`,
        ),
        pastDays,
      ),
    );
  }
  // Several sources can hold the same day: join them field by field (the caller then lets recorded days win).
  return mergeDays([], filled, days[days.length - 1]);
}

function findItem(sections: ReportSection[], title: string, match: (item: ReportItem) => boolean): ReportItem | undefined {
  return sections.find((candidate) => candidate.title === title)?.items.find(match);
}

export function attachCharts(sections: ReportSection[], history: HistoryDay[], date: string): void {
  const days = windowDays(date);
  // Access-log numbers are whole days, so their charts end on the day before the report's.
  const logDay = shiftDay(date, -1);
  const logDays = windowDays(logDay);
  const bars = (
    title: string,
    label: string,
    key: SeriesKey,
    unit: Extract<ChartSpec, { kind: 'bars' }>['unit'],
    extra: Partial<Extract<ChartSpec, { kind: 'bars' }>> = {},
  ): void => {
    const item = findItem(sections, title, (candidate) => candidate.label === label);
    if (item) {
      item.chart = { kind: 'bars', days, values: seriesValues(history, days, key), unit, ...extra };
    }
  };
  const logBars = (title: string, label: string, key: SeriesKey, unit: 'count' | 'mb'): void =>
    bars(title, label, key, unit, { days: logDays, values: seriesValues(history, logDays, key), latest: 'yesterday' });
  bars('SYSTEM STATUS', 'Disk', 'disk_free_gb', 'gb', { threshold: { direction: 'below', limit: 3, tone: 'warning' } });
  bars('PERFORMANCE METRICS', 'Frontend', 'frontend_ms', 'ms');
  bars('PERFORMANCE METRICS', 'API', 'api_ms', 'ms');
  bars('PERFORMANCE METRICS', 'Database', 'db_ms', 'ms');
  bars('PERFORMANCE METRICS', 'Avg Memory Usage', 'memory_pct', 'percent', {
    fixedMax: 100,
    threshold: { direction: 'above', limit: 85, tone: 'warning' },
  });
  logBars('TRAFFIC & BANDWIDTH', 'Total Requests', 'requests', 'count');
  logBars('TRAFFIC & BANDWIDTH', 'Bandwidth', 'bandwidth_mb', 'mb');
  bars('SECURITY SUMMARY', 'Failed SSH Attempts', 'ssh_failed', 'count');
  bars('SECURITY SUMMARY', 'Fail2ban Currently Banned', 'banned_now', 'count');
  bars('SECURITY SUMMARY', 'Fail2ban Total Bans', 'bans_total', 'count');
  bars('BACKUP STATUS', 'Backup size', 'backup_mb', 'mb');
  bars('BACKUP STATUS', 'Total backup size', 'backups_total_mb', 'mb');
  const log = 'LOG ANALYSIS & ATTACK DETECTION';
  logBars(log, 'Total attack attempts', 'attacks', 'count');
  logBars(log, 'Total requests', 'requests', 'count');
  logBars(log, '4xx errors', 'errors_4xx', 'count');
  logBars(log, '5xx errors', 'errors_5xx', 'count');
  const nginx = 'NGINX ACCESS LOG ANALYSIS';
  logBars(nginx, 'Total requests', 'requests', 'count');

  const statusHeading = findItem(sections, nginx, (item) => item.kind === 'subheading' && item.value === 'Status codes');
  if (statusHeading) {
    const known = new Map(history.map((day) => [day.date, day.statusCodes]));
    statusHeading.chart = {
      kind: 'stacked',
      days: logDays,
      latest: 'yesterday',
      codes: logDays.map((day) => {
        const codes = known.get(day);
        return codes ? Object.entries(codes).map(([code, count]) => ({ code, count })) : null;
      }),
    };
  }
  const ipHeading = findItem(sections, nginx, (item) => item.kind === 'subheading' && item.value === 'Top IPs');
  if (ipHeading) {
    const latestIps = history.find((day) => day.date === logDay)?.ips ?? {};
    ipHeading.chart = {
      kind: 'multi',
      days: logDays,
      latest: 'yesterday',
      rows: Object.keys(topEntries(latestIps, TOP_IP_CHART_ROWS)).map((ip) => ({
        label: ip,
        values: ipValues(history, logDays, ip),
      })),
    };
  }
}

/**
 * Stores this run's numbers (`today`, and the access-log numbers of the day before in `logDay`), fills earlier days
 * where the server still has the data, and draws the charts.
 */
export function recordHistoryAndAttachCharts(sections: ReportSection[], today: HistoryDay, logDay: HistoryDay, now: Date): void {
  const file = process.env.REPORT_HISTORY_FILE ?? DEFAULT_HISTORY_FILE;
  let history: HistoryDay[];
  try {
    const days = windowDays(today.date);
    const recorded = readHistory(file, (problem) => logCollectorError('report history read', new Error(problem)));
    // This run's numbers go in first, so the day just counted is not one the backfill looks for.
    const live = mergeDays(recorded, [logDay, today], today.date);
    history = mergeDays(backfillHistory(live, now, days), live, today.date);
  } catch (error) {
    logCollectorError('report charts', error);
    return;
  }
  // A history that cannot be saved still draws today's charts.
  try {
    writeHistory(file, history);
  } catch (error) {
    logCollectorError(`report history write ${file}`, error);
  }
  try {
    attachCharts(sections, history, today.date);
  } catch (error) {
    logCollectorError('report charts', error);
  }
}

/** Ubuntu's reboot marker; `REBOOT_REQUIRED_FILE` is a test-only override that points at a scratch file. */
function rebootRequiredPath(): string {
  return process.env.REBOOT_REQUIRED_FILE || '/var/run/reboot-required';
}

/** The packages that asked for a reboot (Ubuntu writes them to /var/run/reboot-required.pkgs), or an empty list. */
function rebootPackages(): string[] {
  try {
    return readFileSync(`${rebootRequiredPath()}.pkgs`, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean);
  } catch (error) {
    // The .pkgs file is optional, so a missing one is normal; anything else (permissions, a directory) is not.
    if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
      logCollectorError('reboot packages', error);
    }
    return [];
  }
}

/** The section shown above the at-a-glance summary when the server needs a restart. */
export function buildRestartSection(packages: string[]): ReportSection {
  const unique = [...new Set(packages)];
  const items: ReportItem[] = [
    {
      value: 'Restart the server: a reboot is required to finish installing updated packages.',
      kind: 'callout',
      tone: 'warning',
    },
  ];
  if (unique.length > 0) {
    items.push({ label: 'Requested by', value: unique.join(', ') });
  }
  return { title: 'RESTART NEEDED', items };
}

function collectLiveReport(now: Date, repoRoot: string): DailyReport {
  const date = now.toISOString().slice(0, 10);
  const dayOfWeek = now.getUTCDay();
  const dayOfMonth = now.getUTCDate();
  const env = { ...process.env, REPO_ROOT: repoRoot };

  const summary: ReportItem[] = [];
  const sections: ReportSection[] = [];
  const todayValues: HistoryDay['values'] = {};
  // The access-log sections report the previous day, the last complete one.
  const logDay = previousUtcDay(now);
  const logDayLabel = logDay.toISOString().slice(0, 10);
  const logValues: HistoryDay['values'] = {};
  let logStatusCodes: Record<string, number> | undefined;
  let logIps: Record<string, number> | undefined;

  const uptime = tryCommand('uptime', ['-p']);
  const load = tryCommand('bash', ['-lc', "uptime | awk -F'load average:' '{print $2}'"]);
  const memory = tryCommand('bash', ['-lc', "free -h | awk 'NR==2{printf \"%s of %s used (%.1f%%)\", $3, $2, $3*100/$2}'"]);
  const disk = tryCommand('bash', ['-lc', "df -h / | tail -1 | awk '{print $5 \" of \" $2 \" used (\" $4 \" free)\"}'"]);

  const diskFreeGb = Number(tryCommand('bash', ['-lc', "df -BG / | tail -1 | awk '{print $4}' | tr -d G"]));
  if (Number.isFinite(diskFreeGb) && diskFreeGb > 0) {
    todayValues.disk_free_gb = diskFreeGb;
  }

  sections.push(
    section('SYSTEM STATUS', [
      { label: 'Uptime', value: uptime || 'Unknown' },
      { label: 'Load Average', value: load || 'Unknown' },
      { label: 'Memory', value: memory || 'Unknown' },
      { label: 'Disk', value: disk || 'Unknown' },
      { label: 'nginx', value: captureCommandStdout('systemctl', ['is-active', 'nginx']) || 'unknown' },
      {
        label: 'fail2ban',
        value: captureCommandStdout('systemctl', ['is-active', 'fail2ban']) || 'unknown',
      },
      { label: 'SSH', value: captureCommandStdout('systemctl', ['is-active', 'ssh']) || 'unknown' },
      {
        label: 'Postfix',
        value: captureCommandStdout('systemctl', ['is-active', 'postfix']) || 'unknown',
      },
    ]),
  );

  const pm2Status = collectMurphysApiPm2Status();
  sections.push(pm2Status.section);
  if (pm2Status.summaryItem) {
    summary.push(pm2Status.summaryItem);
  }

  const dbPath = path.join(repoRoot, 'backend/murphys.db');
  if (existsSync(dbPath)) {
    const dbSize = tryCommand('du', ['-h', dbPath]).split('\t')[0] ?? 'Unknown';
    const dbRows = tryCommand('sqlite3', [dbPath, 'SELECT COUNT(*) FROM laws;']);
    sections.push(
      section('DATABASE METRICS', [
        { label: 'Size', value: dbSize },
        { label: 'Total Laws', value: dbRows || 'N/A' },
      ]),
    );

    const lawsSubmitted = tryCommand('sqlite3', [
      dbPath,
      "SELECT COUNT(*) FROM laws WHERE datetime(created_at) >= datetime('now', '-1 day');",
    ]);
    const upvotes = tryCommand('sqlite3', [
      dbPath,
      "SELECT COUNT(*) FROM votes WHERE datetime(created_at) >= datetime('now', '-1 day') AND vote_type='up';",
    ]);
    const downvotes = tryCommand('sqlite3', [
      dbPath,
      "SELECT COUNT(*) FROM votes WHERE datetime(created_at) >= datetime('now', '-1 day') AND vote_type='down';",
    ]);
    const published = tryCommand('sqlite3', [dbPath, "SELECT COUNT(*) FROM laws WHERE status='published';"]);
    sections.push(
      section('WEBSITE ACTIVITY', [
        { label: 'Laws Submitted', value: lawsSubmitted || 'N/A' },
        { label: 'Upvotes', value: upvotes || 'N/A' },
        { label: 'Downvotes', value: downvotes || 'N/A' },
        { label: 'Total Published Laws', value: published || 'N/A' },
      ]),
    );

    sections.push(buildPendingApprovalsSection(countPendingApprovals(dbPath), env));

    const signupDay = previousUtcDay(now);
    sections.push(
      buildSignupProtectionSection(
        collectSignupDbStats(dbPath, signupDay),
        collectSignupRequestStats(process.env.NGINX_ACCESS_LOG ?? '/var/log/nginx/access.log', signupDay),
        signupDay.toISOString().slice(0, 10),
      ),
    );

    // Same rule as LawsService.findFeaturedLawId, so the report names the law visitors saw: the newest history
    // row for the day whose law is still published (a day can have two rows after a pick was unpublished and
    // replaced). `date` is the UTC day from `now.toISOString()`, so it is safe to interpolate.
    let lawOfDay = '';
    let lawLookupFailed = false;
    try {
      lawOfDay = execFileSync(
        'sqlite3',
        [
          dbPath,
          `SELECT COALESCE(l.title || ': ', '') || l.text FROM law_of_the_day_history lod JOIN laws l ON l.id = lod.law_id WHERE lod.featured_date = '${date}' AND l.status = 'published' ORDER BY lod.rowid DESC LIMIT 1;`,
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ).trim();
    } catch (error) {
      lawLookupFailed = true;
      logCollectorError('law of the day', error);
    }
    // First section of the report, right below the at-a-glance summary. A failed lookup must not read as "no law set".
    const lawItem: ReportItem = lawLookupFailed
      ? { value: 'Could not read the law of the day (sqlite3 failed); see the daily report log.', kind: 'callout-check-failed', tone: 'warning' }
      : { value: lawOfDay || `No law of the day set for ${date}`, kind: 'text', boldValue: Boolean(lawOfDay) };
    sections.unshift(section('MURPHY\'S LAW OF THE DAY', [lawItem]));
  } else {
    logCollectorError('pending approvals count', new Error(`database not found at ${dbPath}`));
    sections.push(buildPendingApprovalsSection(null, env));
  }

  const visitorDay = previousUtcDay(now);
  sections.push(
    buildConsentSection(existsSync(dbPath) ? collectConsentCounts(dbPath, visitorDay) : null, visitorDay.toISOString().slice(0, 10)),
  );
  sections.push(
    buildVisitorsSection(
      collectVisitorStats(process.env.NGINX_ACCESS_LOG ?? '/var/log/nginx/access.log', visitorDay),
      visitorDay.toISOString().slice(0, 10),
    ),
  );

  const cronJobs = buildCronJobsSection(path.join(repoRoot, 'backend/logs/cron-state'), now);
  sections.push(cronJobs.section);
  if (cronJobs.flagged.length > 0) {
    const worst = cronJobs.flagged.some((item) => item.tone === 'critical') ? 'critical' : 'warning';
    summary.push({ label: 'Cron jobs', value: `${cronJobs.flagged.map((item) => item.label).join(', ')}: needs attention`, tone: worst });
  }

  const metricsMonth = date.slice(0, 7);
  let metricsFile = `/var/log/performance-metrics/metrics-main-app-${metricsMonth}.csv`;
  if (!existsSync(metricsFile)) {
    metricsFile = `/var/log/performance-metrics/metrics-${metricsMonth}.csv`;
  }
  if (existsSync(metricsFile)) {
    const perfItems = summarizePerformanceMetrics(metricsFile);
    Object.assign(todayValues, recentPerformanceMeans(readFileSync(metricsFile, 'utf8')));
    if (perfItems.length > 0) {
      sections.push(section('PERFORMANCE METRICS', perfItems));
    }
  }

  if (dayOfMonth === 15) {
    try {
      const peaks = runShellJson<PeakJson>(
        scriptPath(repoRoot, 'analyze-resource-peaks.sh'),
        ['--format', 'json', '--role', 'main-app'],
        env,
      );
      sections.push(mapPeakSection(peaks));
    } catch (error) {
      logCollectorError('resource peak analysis', error);
      sections.push(section('PEAK RESOURCE USAGE (Last 30 Days)', [{ value: 'Peak resource analysis not available' }]));
    }
  }

  const trafficSummary = collectTrafficSummary(process.env.NGINX_ACCESS_LOG ?? '/var/log/nginx/access.log', logDay);
  if (trafficSummary) {
    const requests = leadingNumber(/Total Requests:\s*(\d+)/.exec(trafficSummary)?.[1]);
    const megabytes = leadingNumber(/Bandwidth:\s*([\d.]+)MB/.exec(trafficSummary)?.[1]);
    if (requests !== null) {
      logValues.requests = requests;
    }
    if (megabytes !== null) {
      logValues.bandwidth_mb = megabytes;
    }
    sections.push(
      section('TRAFFIC & BANDWIDTH', [
        { label: 'Day covered', value: `${logDayLabel} (UTC)` },
        ...trafficSummary.split('\n').map(labelValueItem),
      ]),
    );
  }

  const failedSsh = tryCommand('bash', [
    '-lc',
    'grep "Failed password" /var/log/auth.log 2>/dev/null | grep "$(date +%b\\ %d)" | wc -l | tr -d " "',
  ]);
  const sshFailedCount = leadingNumber(failedSsh);
  if (sshFailedCount !== null) {
    todayValues.ssh_failed = sshFailedCount;
  }
  const securityItems: ReportItem[] = [{ label: 'Failed SSH Attempts', value: failedSsh || '0' }];
  // The jail name is passed as an argument, and 2>&1 keeps fail2ban's own error text for the log.
  const bans = summarizeFail2banBans((jail) =>
    captureCommandStdout(
      'bash',
      ['-lc', 'fail2ban-client status "$1" 2>&1', 'fail2ban-status', jail],
      FAIL2BAN_STATUS_TIMEOUT_MS,
    ),
  );
  if (bans.currentlyBanned !== null && bans.totalBans !== null) {
    const bannedNow = leadingNumber(bans.currentlyBanned);
    const bansTotal = leadingNumber(bans.totalBans);
    if (bannedNow !== null && bansTotal !== null) {
      todayValues.banned_now = bannedNow;
      todayValues.bans_total = bansTotal;
    }
    securityItems.push({ label: 'Fail2ban Currently Banned', value: bans.currentlyBanned });
    securityItems.push({ label: 'Fail2ban Total Bans', value: bans.totalBans });
  }
  // When fail2ban is not running at all, leave the ban lines out (the system status row says so). When it is
  // running, or answered for some jail, a jail that cannot be read is a fault to show and log.
  const fail2banActive = captureCommandStdout('systemctl', ['is-active', 'fail2ban']) === 'active';
  if (bans.currentlyBanned !== null || fail2banActive) {
    for (const { jail, label, detail } of bans.unreadable) {
      securityItems.push({
        label: `Fail2ban ${label} jail`,
        value: 'unavailable - see the daily-report log',
        tone: 'warning',
      });
      logCollectorError(`fail2ban ${jail} jail`, detail);
    }
  }
  sections.push(section('SECURITY SUMMARY', securityItems));

  const certPath = '/etc/letsencrypt/live/murphys-laws.com/cert.pem';
  if (existsSync(certPath)) {
    const expiry = tryCommand('openssl', ['x509', '-enddate', '-noout', '-in', certPath]);
    const days = tryCommand('bash', [
      '-lc',
      `end=$(openssl x509 -enddate -noout -in ${certPath} | cut -d= -f2); echo $(( ($(date -d "$end" +%s 2>/dev/null || date -j -f '%b %d %T %Y %Z' "$end" +%s) - $(date +%s)) / 86400 ))`,
    ]);
    sections.push(
      section('SSL CERTIFICATE STATUS', [
        { label: 'Certificate Expiration', value: expiry.replace('notAfter=', '') },
        { label: 'Days Until Expiry', value: days || 'Unknown' },
        {
          label: 'Auto-renewal',
          value: tryCommand('bash', ['-lc', 'systemctl is-enabled certbot.timer 2>/dev/null || echo NOT ENABLED']),
        },
      ]),
    );
  }

  if (existsSync('/root/backups')) {
    const latestBackup = tryCommand('bash', [
      '-lc',
      'ls -t /root/backups/murphys_db_*.db 2>/dev/null | head -1',
    ]);
    const backupItems: ReportItem[] = [];
    if (latestBackup) {
      backupItems.push({ label: 'Latest backup file', value: path.basename(latestBackup) });
      backupItems.push({
        label: 'Backup size',
        value: tryCommand('du', ['-h', latestBackup]).split('\t')[0] ?? 'Unknown',
      });
      try {
        const backupStat = statSync(latestBackup);
        todayValues.backup_mb = Math.round((backupStat.size / 1024 / 1024) * 100) / 100;
        const hoursOld = Math.floor((Date.now() - backupStat.mtimeMs) / (1000 * 60 * 60));
        backupItems.push({
          label: 'Backup date',
          value: backupStat.mtime.toISOString().replace('T', ' ').slice(0, 19),
        });
        if (hoursOld > 48) {
          backupItems.push({
            value: `WARNING: Backup is ${hoursOld} hours old`,
            tone: 'warning',
          });
          summary.push({ label: 'Backups', value: `${hoursOld} hours old`, tone: 'warning' });
        }
      } catch (error) {
        logCollectorError('backup date', error);
        backupItems.push({ label: 'Backup date', value: 'Unknown' });
      }
    } else {
      backupItems.push({ value: 'No database backups found' });
    }
    const totalBackupKb = leadingNumber(tryCommand('du', ['-sk', '/root/backups']).split('\t')[0]);
    if (totalBackupKb !== null) {
      todayValues.backups_total_mb = Math.round((totalBackupKb / 1024) * 10) / 10;
    }
    backupItems.push({
      label: 'Total backup size',
      value: tryCommand('du', ['-sh', '/root/backups']).split('\t')[0] ?? 'Unknown',
    });
    const offsiteItem = offsiteBackupItem(BACKUP_LOG_PATH);
    backupItems.push(offsiteItem);
    if (offsiteItem.tone === 'warning') {
      summary.push({ label: 'Off-site backup', value: offsiteItem.value, tone: 'warning' });
    }
    sections.push(section('BACKUP STATUS', backupItems));
  }

  const rebootRequired = existsSync(rebootRequiredPath());
  sections.push(
    section('SYSTEM UPDATES', [
      { label: 'Kernel', value: tryCommand('uname', ['-r']) || 'Unknown' },
      {
        label: 'Reboot Required',
        value: rebootRequired ? 'YES' : 'No',
      },
      {
        label: 'Pending Updates',
        value:
          tryCommand('bash', ['-lc', "apt list --upgradable 2>/dev/null | grep -c upgradable || echo 0"]) ||
          '0',
      },
    ]),
  );

  try {
    const log = runShellJson<LogAnalyzerJson>(
      scriptPath(repoRoot, 'log-analyzer.sh'),
      ['--format', 'json'],
      // The analyzer is told the day, so its numbers and the label above them cannot disagree.
      { ...env, LOG_ANALYZER_DATE: nginxDayPrefix(logDay).slice(1, -1) },
    );
    sections.push(...mapLogSections(log, logDayLabel));
    logValues.attacks = log.summary.totalAttackAttempts;
    logValues.errors_4xx = log.summary.errors4xx;
    logValues.errors_5xx = log.summary.errors5xx;
    logValues.requests = log.summary.totalRequests;
    logStatusCodes = Object.fromEntries(log.statusCodes.map((row) => [String(row.code), row.count]));
    logIps = Object.fromEntries(log.topIps.map((row) => [row.ip, row.count]));
    if (log.summary.totalAttackAttempts > 0) {
      const served = log.summary.servedAttackAttempts ?? 0;
      summary.push({
        label: 'Security',
        value: `${log.summary.totalAttackAttempts} attack attempts on ${logDayLabel}${served > 0 ? `, ${served} answered with 2xx/3xx` : ''}`,
        tone: served > 0 ? 'critical' : 'warning',
      });
    }
  } catch (error) {
    logCollectorError('log analysis', error);
    sections.push(section('LOG ANALYSIS & ATTACK DETECTION', [{ value: 'Log analysis not available' }]));
  }

  if (dayOfWeek === 0) {
    try {
      const vuln = runShellJson<VulnerabilityJson>(
        scriptPath(repoRoot, 'vulnerability-scanner.sh'),
        ['--format', 'json'],
        env,
      );
      sections.push(mapVulnerabilitySection(vuln));
    } catch (error) {
      logCollectorError('vulnerability scan', error);
      sections.push(section('WEEKLY VULNERABILITY SCAN', [{ value: 'Vulnerability scan failed' }]));
    }
  }

  if (dayOfMonth === 1) {
    try {
      const cost = runShellJson<CostJson>(
        scriptPath(repoRoot, 'cost-optimization-report.sh'),
        ['--format', 'json', '--no-email'],
        env,
      );
      sections.push(mapCostSection(cost));
      sections.push(backupReminderSection());
    } catch (error) {
      logCollectorError('cost optimization report', error);
      sections.push(section('MONTHLY COST OPTIMIZATION REPORT', [{ value: 'Cost optimization report not available' }]));
    }
  }

  if (rebootRequired) {
    summary.push({ label: 'System', value: 'Restart needed', tone: 'warning' });
  }
  if (summary.length === 0) {
    summary.push({ label: 'System', value: 'Daily report generated', tone: 'success' });
  }

  recordHistoryAndAttachCharts(
    sections,
    { date, values: todayValues },
    {
      date: logDayLabel,
      values: logValues,
      fullDay: true,
      ...(logStatusCodes ? { statusCodes: logStatusCodes } : {}),
      ...(logIps ? { ips: logIps } : {}),
    },
    now,
  );

  return {
    date,
    subjectSuffix: subjectSuffixForDate(now, false),
    preview:
      'System Status | Database Metrics | Website Activity | Performance | Security | SSL Status | Backups',
    summary,
    ...(rebootRequired ? { restart: buildRestartSection(rebootPackages()) } : {}),
    sections,
  };
}

export function collectDailyReport(options: CollectOptions = {}): DailyReport {
  const now = options.now ?? new Date();
  if (options.mode === 'test-email') {
    return buildTestEmailReport(now);
  }
  const repoRoot = repoRootFromEnv(options.repoRoot);
  return collectLiveReport(now, repoRoot);
}

/**
 * Who gets the report: the test recipient for `--test-email` (which never falls back to the alert
 * address), otherwise ALERT_EMAIL, then EMAIL_TO.
 */
export function reportRecipient(env: NodeJS.ProcessEnv, testEmail: boolean): string | null {
  return testEmail ? env.DAILY_REPORT_TEST_RECIPIENT?.trim() || null : resolveAlertRecipient(env);
}

export interface RunCliOptions {
  env?: NodeJS.ProcessEnv;
  sendmailPath?: string;
}

export function runCli(args: string[], options: RunCliOptions = {}): void {
  const env = options.env ?? process.env;
  const testEmail = args.includes('--test-email');

  // Decide who gets it before collecting anything, so a missing recipient fails fast and loudly.
  const recipient = reportRecipient(env, testEmail);
  if (!recipient) {
    throw new Error(
      testEmail
        ? 'DAILY_REPORT_TEST_RECIPIENT must be set for --test-email'
        : 'No alert recipient. Set ALERT_EMAIL or EMAIL_TO (the admin address used for notices).',
    );
  }

  // One address or a comma-separated list; each is checked before anything is collected, so nothing odd
  // reaches sendmail's arguments.
  const recipients = parseRecipientList(recipient);

  const report = collectDailyReport({
    mode: testEmail ? 'test-email' : 'live',
    now: new Date(),
  });

  const from = env.FROM_EMAIL ?? DEFAULT_FROM;
  const { message } = buildMultipartMessage(report, { from, to: recipients.join(', ') });
  const sendmailPath = options.sendmailPath ?? 'sendmail';

  const result = spawnSync(sendmailPath, ['-t', ...recipients], {
    input: message,
    encoding: 'utf8',
    env,
  });
  if (result.error) {
    // sendmail could not be started at all (for example it is not installed): say why.
    throw new Error(`Could not run ${sendmailPath}: ${result.error.message} (PATH: ${env.PATH ?? 'not set'})`);
  }
  if (result.status !== 0) {
    throw new Error(result.stderr || `sendmail exited with code ${result.status ?? `signal ${result.signal}`}`);
  }
}

/** Settings the report needs from the server's `.env` files, because the cron launcher does not load them. */
const ENV_FILE_KEYS = ['BASE_URL', 'ALERT_EMAIL', 'EMAIL_TO'] as const;

/**
 * Reads `BASE_URL`, `ALERT_EMAIL` and `EMAIL_TO` from the files alert-email.sh reads: `$ALERT_ENV_FILE`
 * when set, then the root `.env` and `backend/.env` the API server uses. A non-blank value already in
 * `env` always wins, and earlier files win over later ones.
 */
export function loadConfigFromEnvFiles(repoRoot: string, env: NodeJS.ProcessEnv = process.env): void {
  fillEnvFromFiles(repoRoot, env, ENV_FILE_KEYS);
}

const isMain =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isMain) {
  loadConfigFromEnvFiles(repoRootFromEnv(process.env.REPO_ROOT));
  runCli(process.argv.slice(2));
}
