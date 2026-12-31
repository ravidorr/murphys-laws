/**
 * Daily history behind the charts in the Daily Status Report email.
 *
 * The access-log numbers (requests, bandwidth, errors, attacks, status codes, addresses) are whole UTC days: the
 * report, sent at 05:00 UTC, records them for the previous day and marks that record `fullDay`. The other numbers
 * are read when the report runs and are recorded for that day. Both are written to a small JSON file on every run;
 * earlier days are filled in, where the server still holds the data, from the hourly performance CSV and the rotated
 * nginx access logs. The text part of the email never reads any of this.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const HISTORY_DAYS = 30;
/** Days kept in the file: a little more than the chart window, so a late run loses nothing. */
const HISTORY_KEEP_DAYS = 45;
const TOP_IPS_KEPT = 20;
export const DEFAULT_HISTORY_FILE = '/var/log/performance-metrics/daily-report-history.json';

export type SeriesKey =
  | 'disk_free_gb'
  | 'frontend_ms'
  | 'api_ms'
  | 'db_ms'
  | 'memory_pct'
  | 'requests'
  | 'bandwidth_mb'
  | 'ssh_failed'
  | 'banned_now'
  | 'bans_total'
  | 'backup_mb'
  | 'backups_total_mb'
  | 'attacks'
  | 'errors_4xx'
  | 'errors_5xx';

export interface HistoryDay {
  /** UTC calendar day, `YYYY-MM-DD`. */
  date: string;
  values: Partial<Record<SeriesKey, number>>;
  /** Requests per HTTP status code that day. */
  statusCodes?: Record<string, number>;
  /** Requests per client address that day (the busiest ones only). */
  ips?: Record<string, number>;
  /** Set when the access-log numbers cover the whole day. */
  fullDay?: true;
}

/**
 * The values that come from the access log. A record without `fullDay` holds them for 00:00 to 05:00 only (the
 * report used to count the current day), so they are dropped on reading and the backfill recounts what it can.
 */
const ACCESS_LOG_KEYS: SeriesKey[] = ['requests', 'bandwidth_mb', 'attacks', 'errors_4xx', 'errors_5xx'];

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;

function isDay(value: unknown): value is string {
  return typeof value === 'string' && DAY_PATTERN.test(value);
}

function finiteNumbers(record: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (record && typeof record === 'object') {
    for (const [key, value] of Object.entries(record)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        out[key] = value;
      }
    }
  }
  return out;
}

/**
 * The days in the file. A missing file is an empty history. A file that cannot be read or parsed is moved aside to
 * `<file>.corrupt` (so the next write does not destroy it) and reported through `onProblem`; the history is then empty.
 */
export function readHistory(file: string, onProblem: (message: string) => void = () => {}): HistoryDay[] {
  if (!existsSync(file)) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) {
      throw new Error('the file does not hold a list of days');
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    try {
      renameSync(file, `${file}.corrupt`);
      onProblem(`${file} is not a valid history (${reason}); moved to ${file}.corrupt`);
    } catch (renameError) {
      onProblem(`${file} is not a valid history (${reason}) and could not be moved aside: ${String(renameError)}`);
    }
    return [];
  }
  const days: HistoryDay[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object' || !isDay((entry as HistoryDay).date)) {
      continue;
    }
    const raw = entry as HistoryDay;
    const day: HistoryDay = { date: raw.date, values: finiteNumbers(raw.values) as HistoryDay['values'] };
    if (raw.fullDay === true) {
      day.fullDay = true;
      if (raw.statusCodes) {
        day.statusCodes = finiteNumbers(raw.statusCodes);
      }
      if (raw.ips) {
        day.ips = finiteNumbers(raw.ips);
      }
    } else {
      for (const key of ACCESS_LOG_KEYS) {
        delete day.values[key];
      }
    }
    days.push(day);
  }
  return days;
}

/** Writes through a temporary file so a crash never leaves half a history behind. */
export function writeHistory(file: string, days: HistoryDay[]): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(days)}\n`);
  renameSync(temporary, file);
}

/**
 * Adds days to the history. For a day that exists, the new values win and values only the old record has stay,
 * so a live snapshot and a backfill of the same day complete each other. Days outside the kept window go.
 */
export function mergeDays(history: HistoryDay[], updates: HistoryDay[], today: string): HistoryDay[] {
  const byDate = new Map<string, HistoryDay>();
  for (const day of history) {
    byDate.set(day.date, day);
  }
  for (const update of updates) {
    const existing = byDate.get(update.date);
    const merged: HistoryDay = {
      date: update.date,
      values: { ...existing?.values, ...update.values },
    };
    // A day recorded again (a second run) replaces its breakdowns: joining counts from two windows would mix them.
    const statusCodes = update.statusCodes ?? existing?.statusCodes;
    const ips = update.ips ?? existing?.ips;
    if (statusCodes) {
      merged.statusCodes = statusCodes;
    }
    if (ips) {
      merged.ips = ips;
    }
    if (update.fullDay || existing?.fullDay) {
      merged.fullDay = true;
    }
    byDate.set(update.date, merged);
  }
  const oldest = shiftDay(today, -(HISTORY_KEEP_DAYS - 1));
  return [...byDate.values()]
    .filter((day) => day.date >= oldest && day.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function shiftDay(day: string, offset: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + offset * MS_PER_DAY).toISOString().slice(0, 10);
}

/** The chart window: `count` consecutive UTC days ending at `endDay`, oldest first. */
export function windowDays(endDay: string, count: number = HISTORY_DAYS): string[] {
  return Array.from({ length: count }, (_, index) => shiftDay(endDay, index - (count - 1)));
}

/** One value per window day, `null` where the history has none. */
export function seriesValues(history: HistoryDay[], days: string[], key: SeriesKey): Array<number | null> {
  const byDate = new Map(history.map((day) => [day.date, day]));
  return days.map((day) => byDate.get(day)?.values[key] ?? null);
}

/** One value per window day for a status code, `null` for a day with no breakdown at all. */
export function statusCodeValues(history: HistoryDay[], days: string[], code: string): Array<number | null> {
  const byDate = new Map(history.map((day) => [day.date, day]));
  return days.map((day) => {
    const codes = byDate.get(day)?.statusCodes;
    return codes ? (codes[code] ?? 0) : null;
  });
}

/**
 * One value per window day for an address. `null` when the day's list does not name it: the lists are the busiest
 * addresses only (10 live, 20 backfilled), so absence is not a count of zero.
 */
export function ipValues(history: HistoryDay[], days: string[], ip: string): Array<number | null> {
  const byDate = new Map(history.map((day) => [day.date, day]));
  return days.map((day) => {
    return byDate.get(day)?.ips?.[ip] ?? null;
  });
}

/** The leading integer of text such as `24 (SSH 1, scanners 23)`, or null. */
export function leadingNumber(text: string | null | undefined): number | null {
  const match = /^\s*(-?\d+(?:\.\d+)?)/.exec(text ?? '');
  return match ? Number(match[1]) : null;
}

export function topEntries(counts: Record<string, number>, limit: number = TOP_IPS_KEPT): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, limit),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Backfill from the hourly performance CSV
// ---------------------------------------------------------------------------------------------------------------

const PERFORMANCE_COLUMNS: Array<{ column: string; key: SeriesKey; reduce: 'mean' | 'last' }> = [
  { column: 'frontend_response_ms', key: 'frontend_ms', reduce: 'mean' },
  { column: 'api_response_ms', key: 'api_ms', reduce: 'mean' },
  { column: 'db_query_ms', key: 'db_ms', reduce: 'mean' },
  { column: 'memory_pressure_percent', key: 'memory_pct', reduce: 'mean' },
  { column: 'memory_percent', key: 'memory_pct', reduce: 'mean' },
  { column: 'disk_available_gb', key: 'disk_free_gb', reduce: 'last' },
];

/**
 * Per-day performance values from the hourly CSV files: the mean of the day's rows for the response times and
 * memory, the last row of the day for free disk. A column that is blank in a row (a failed probe) is skipped.
 */
export function performanceDaysFromCsv(csvTexts: string[]): HistoryDay[] {
  const byDay = new Map<string, Map<SeriesKey, number[]>>();
  for (const text of csvTexts) {
    const lines = text.trim().split('\n').filter(Boolean);
    if (lines.length < 2) {
      continue;
    }
    const header = lines[0].split(',');
    const columns = PERFORMANCE_COLUMNS.map((spec) => ({ ...spec, index: header.indexOf(spec.column) })).filter(
      (spec) => spec.index >= 0,
    );
    for (const line of lines.slice(1)) {
      const cells = line.split(',');
      const day = cells[0]?.slice(0, 10);
      if (!isDay(day)) {
        continue;
      }
      const perKey = byDay.get(day) ?? new Map<SeriesKey, number[]>();
      byDay.set(day, perKey);
      for (const { index, key } of columns) {
        const raw = cells[index]?.trim();
        const value = raw ? Number(raw) : Number.NaN;
        if (Number.isFinite(value)) {
          perKey.set(key, [...(perKey.get(key) ?? []), value]);
        }
      }
    }
  }
  const lastKeys = new Set(PERFORMANCE_COLUMNS.filter((spec) => spec.reduce === 'last').map((spec) => spec.key));
  return [...byDay.entries()].map(([date, perKey]) => {
    const values: HistoryDay['values'] = {};
    for (const [key, samples] of perKey) {
      values[key] = lastKeys.has(key)
        ? samples[samples.length - 1]
        : samples.reduce((sum, value) => sum + value, 0) / samples.length;
    }
    return { date, values };
  });
}

/** The mean of the newest `count` valid rows for each response-time and memory column: what the report prints. */
export function recentPerformanceMeans(csvText: string, count: number = 24): HistoryDay['values'] {
  const lines = csvText.trim().split('\n').filter(Boolean);
  if (lines.length < 2) {
    return {};
  }
  const header = lines[0].split(',');
  const values: HistoryDay['values'] = {};
  for (const { column, key, reduce } of PERFORMANCE_COLUMNS) {
    const index = header.indexOf(column);
    if (reduce !== 'mean' || index < 0) {
      continue;
    }
    const samples = lines
      .slice(-count)
      .map((line) => Number(line.split(',')[index]?.trim() || Number.NaN))
      .filter((value) => Number.isFinite(value));
    if (samples.length > 0) {
      values[key] = samples.reduce((sum, value) => sum + value, 0) / samples.length;
    }
  }
  return values;
}

// ---------------------------------------------------------------------------------------------------------------
// Backfill from the rotated nginx access logs
// ---------------------------------------------------------------------------------------------------------------

/**
 * The awk program that reads the access log lines (current and rotated, plain and gzipped) and counts each day.
 * Output lines: `D date requests bytes errors4xx errors5xx`, `S date code count`, `I date address count`.
 */
export const NGINX_BACKFILL_AWK = String.raw`
BEGIN {
  split("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec", names, " ")
  for (i = 1; i <= 12; i++) month[names[i]] = sprintf("%02d", i)
}
{
  stamp = substr($4, 2)
  if (length(stamp) < 17) next
  day = substr(stamp, 8, 4) "-" month[substr(stamp, 4, 3)] "-" substr(stamp, 1, 2)
  split($0, quoted, "\"")
  split(quoted[3], rest, " ")
  code = rest[1]
  if (code !~ /^[1-5][0-9][0-9]$/) next
  requests[day]++
  bytes[day] += (rest[2] + 0)
  if (code ~ /^4/) errors4[day]++
  if (code ~ /^5/) errors5[day]++
  codes[day SUBSEP code]++
  ips[day SUBSEP $1]++
}
END {
  for (d in requests) print "D", d, requests[d], bytes[d], errors4[d] + 0, errors5[d] + 0
  for (key in codes) { split(key, parts, SUBSEP); print "S", parts[1], parts[2], codes[key] }
  for (key in ips) if (ips[key] >= 10) { split(key, parts, SUBSEP); print "I", parts[1], parts[2], ips[key] }
}
`;

/** The shell pipeline (gzip -cdf reads plain and gzipped logs alike) that runs {@link NGINX_BACKFILL_AWK} over every access log. */
export function nginxBackfillCommand(accessLog: string): string {
  return `gzip -cdf ${shellQuote(accessLog)} ${shellQuote(accessLog)}.* 2>/dev/null | awk ${shellQuote(NGINX_BACKFILL_AWK)}`;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Days from the awk output. Days that are not in `days` are dropped (today is not complete yet). */
export function parseNginxBackfill(output: string, days: string[]): HistoryDay[] {
  const wanted = new Set(days);
  const byDay = new Map<string, HistoryDay>();
  const dayFor = (date: string): HistoryDay | null => {
    if (!wanted.has(date)) {
      return null;
    }
    let day = byDay.get(date);
    if (!day) {
      day = { date, values: {}, statusCodes: {}, ips: {}, fullDay: true };
      byDay.set(date, day);
    }
    return day;
  };
  for (const line of output.split('\n')) {
    const parts = line.trim().split(/\s+/);
    if (parts[0] === 'D' && parts.length === 6) {
      const [requests, bytes, errors4, errors5] = parts.slice(2).map(Number);
      if ([requests, bytes, errors4, errors5].every(Number.isFinite)) {
        const day = dayFor(parts[1]);
        if (day) {
          day.values.requests = requests;
          day.values.bandwidth_mb = Math.round((bytes / 1024 / 1024) * 100) / 100;
          day.values.errors_4xx = errors4;
          day.values.errors_5xx = errors5;
        }
      }
    } else if ((parts[0] === 'S' || parts[0] === 'I') && parts.length === 4 && Number.isFinite(Number(parts[3]))) {
      const day = dayFor(parts[1]);
      if (day) {
        const target = parts[0] === 'S' ? day.statusCodes! : day.ips!;
        target[parts[2]] = Number(parts[3]);
      }
    }
  }
  return [...byDay.values()].map((day) => ({ ...day, ips: topEntries(day.ips ?? {}) }));
}

// ---------------------------------------------------------------------------------------------------------------
// Backfill from the backup file names
// ---------------------------------------------------------------------------------------------------------------

/** Backup size per day, from `name size-in-bytes` lines of `murphys_db_YYYYMMDD_HHMMSS.db` files. */
export function backupDaysFromListing(listing: string, days: string[]): HistoryDay[] {
  const wanted = new Set(days);
  const found: HistoryDay[] = [];
  for (const line of listing.split('\n')) {
    const match = /^murphys_db_(\d{4})(\d{2})(\d{2})_\d{6}\.db\s+(\d+)$/.exec(line.trim());
    if (!match) {
      continue;
    }
    const date = `${match[1]}-${match[2]}-${match[3]}`;
    if (wanted.has(date)) {
      found.push({ date, values: { backup_mb: Math.round((Number(match[4]) / 1024 / 1024) * 100) / 100 } });
    }
  }
  return found;
}
