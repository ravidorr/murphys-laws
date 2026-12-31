/**
 * Table-cell charts for the HTML part of the Daily Status Report.
 *
 * Email clients drop scripts, SVG and often images, so each chart is a table: a bar is an empty cell with a bottom
 * border, and the status-class stack uses fixed-height divs. The design
 * (36px bars scaled from zero, today in ink, missing days pale, a text summary under every chart) follows the
 * UX review recorded in the report design spec. The plain-text email never uses any of this.
 */

export type ChartUnit = 'count' | 'ms' | 'percent' | 'gb' | 'mb';

export interface ChartThreshold {
  /** `above` marks days over `limit`, `below` marks days under it. */
  direction: 'above' | 'below';
  limit: number;
  tone: 'warning' | 'critical';
}

/** What a chart calls its newest day; `today` when not given. */
export type LatestDay = 'today' | 'yesterday';

export type ChartSpec =
  | {
      kind: 'bars';
      /** One UTC day per value, oldest first; the last one is the newest (today unless `latest` says otherwise). */
      days: string[];
      values: Array<number | null>;
      unit: ChartUnit;
      /** Fixed top of the scale (100 for percentages); otherwise the largest value. */
      fixedMax?: number;
      threshold?: ChartThreshold;
      latest?: LatestDay;
    }
  | { kind: 'stacked'; days: string[]; codes: Array<Array<{ code: string; count: number }> | null>; latest?: LatestDay }
  | { kind: 'multi'; days: string[]; rows: Array<{ label: string; values: Array<number | null> }>; latest?: LatestDay };

const BAR_COLOR = '#777';
const TODAY_COLOR = '#111';
const MUTED = '#4b5563';
const MISSING_COLOR = '#eee';
const TONE_COLORS = { warning: '#a16207', critical: '#b91c1c' } as const;
const ZERO_COLOR = '#555';
const PLOT_HEIGHT = 36;
const SMALL_PLOT_HEIGHT = 20;
const MIN_POINTS = 3;
const STEADY_BAND = 0.05;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LABEL_STYLE = `font-size:11px;line-height:14px;color:${MUTED};`;
const CELL = 'font-size:0;line-height:0;';

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function group(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

export function formatChartValue(value: number, unit: ChartUnit): string {
  switch (unit) {
    case 'ms':
      return `${group(value)} ms`;
    case 'percent':
      return `${value.toFixed(1)}%`;
    case 'gb':
      return `${value.toFixed(value % 1 === 0 ? 0 : 1)} GB`;
    case 'mb':
      return `${value.toFixed(value >= 100 ? 0 : 1)} MB`;
    case 'count':
      return group(value);
  }
}

export function formatChartDay(day: string): string {
  return `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`;
}

function present(values: Array<number | null>): number[] {
  return values.filter((value): value is number => value !== null);
}

/** Index of the first day that has data; interior gaps after it are "missing", gaps before it are "no history". */
function firstPresent(values: Array<number | null>): number {
  return values.findIndex((value) => value !== null);
}

export interface ChartSummary {
  /** The statistics without the lead-in, such as `min 1, max 4, today 3`. */
  body: string;
  text: string;
  min: number;
  max: number;
  today: number | null;
  breachDays: number;
}

/** The sentence under every chart: the data for screen readers, images-off clients and Outlook. */
export function summarizeSeries(
  values: Array<number | null>,
  unit: ChartUnit,
  threshold?: ChartThreshold,
  latest: LatestDay = 'today',
): ChartSummary | null {
  const points = present(values);
  if (points.length === 0) {
    return null;
  }
  const min = Math.min(...points);
  const max = Math.max(...points);
  const today = values[values.length - 1];
  const first = firstPresent(values);
  const missing = values.slice(first).filter((value) => value === null).length;
  const history = values.length - first;
  const fmt = (value: number): string => formatChartValue(value, unit);

  let body: string;
  if (max === 0) {
    body = `0 on all ${points.length} days`;
  } else if (min === max) {
    body = `steady at ${fmt(max)}`;
  } else {
    body = `min ${fmt(min)}, max ${fmt(max)}, ${today === null ? `${latest} n/a` : `${latest} ${fmt(today)}`}`;
    const prior = present(values.slice(0, -1)).slice(-7);
    if (today !== null && prior.length > 0) {
      const mean = prior.reduce((sum, value) => sum + value, 0) / prior.length;
      if (mean > 0) {
        const change = (today - mean) / mean;
        body +=
          Math.abs(change) <= STEADY_BAND
            ? ', trend steady vs prior 7-day average'
            : `, trend ${change > 0 ? 'up' : 'down'} ${Math.round(Math.abs(change) * 100)}% vs prior 7-day average`;
      }
    }
  }

  const breachDays = threshold
    ? points.filter((value) => (threshold.direction === 'above' ? value > threshold.limit : value < threshold.limit)).length
    : 0;
  if (threshold && breachDays > 0) {
    body += `, ${threshold.direction} ${fmt(threshold.limit)} on ${breachDays} ${breachDays === 1 ? 'day' : 'days'}`;
  }
  if (missing > 0) {
    body += `, ${missing} ${missing === 1 ? 'day' : 'days'} missing`;
  }
  if (first > 0) {
    body += `, ${history} ${history === 1 ? 'day' : 'days'} of history`;
  }
  return { body, text: `Last ${values.length} days: ${body}.`, min, max, today: today ?? null, breachDays };
}

interface Cell {
  height: number;
  color: string;
}

/**
 * One bar is an empty cell whose bottom border is the bar: it sits on the baseline of a row that stretches to the
 * plot height, and costs about 45 bytes. Runs of equal neighbours (a flat or all-zero series) share one cell.
 */
function cellsHtml(cells: Cell[]): string {
  const out: string[] = [];
  for (let index = 0; index < cells.length; ) {
    let end = index + 1;
    while (end < cells.length && cells[end].height === cells[index].height && cells[end].color === cells[index].color) {
      end++;
    }
    const { height, color } = cells[index];
    const span = end - index > 1 ? ` colspan="${end - index}"` : '';
    out.push(`<td${span} style="border-bottom:${height}px solid ${color}"></td>`);
    index = end;
  }
  return out.join('');
}

function chartTable(cells: Cell[], plot: number): string {
  return `<table role="presentation" aria-hidden="true" cellpadding="0" cellspacing="1" width="100%" style="${CELL}"><tr style="height:${plot}px">${cellsHtml(cells)}</tr></table>`;
}

/** A slot for a day without data: pale inside the series, empty before the first day with data. */
function gapCell(plot: number, interior: boolean): Cell {
  return interior ? { height: plot, color: MISSING_COLOR } : { height: 0, color: 'transparent' };
}

function barsTable(
  values: Array<number | null>,
  plot: number,
  max: number,
  colorFor: (value: number, index: number) => string,
): string {
  const first = firstPresent(values);
  const cells = values.map((value, index) => {
    if (value === null) {
      return gapCell(plot, first >= 0 && index > first);
    }
    if (value <= 0) {
      return { height: 1, color: ZERO_COLOR };
    }
    const height = Math.max(2, Math.round((value / max) * plot));
    return { height: Math.min(height, plot), color: colorFor(value, index) };
  });
  return chartTable(cells, plot);
}

function dateRow(days: string[], values: Array<number | null>, latest: LatestDay = 'today'): string {
  const first = Math.max(0, firstPresent(values));
  return `<tr><td style="border-top:1px solid ${MUTED};padding:2px 0 0 0;${LABEL_STYLE}">${esc(formatChartDay(days[first]))}</td><td align="right" style="border-top:1px solid ${MUTED};padding:2px 0 0 0;${LABEL_STYLE}">${esc(formatChartDay(days[days.length - 1]))} &middot; ${latest}</td></tr>`;
}

function wrap(inner: string): string {
  return `<tr><td colspan="2" style="padding:2px 0 8px 0;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${inner}</table></td></tr>`;
}

function renderBars(spec: Extract<ChartSpec, { kind: 'bars' }>): string {
  const points = present(spec.values);
  if (points.length === 0) {
    return '';
  }
  const summary = summarizeSeries(spec.values, spec.unit, spec.threshold, spec.latest)!;
  if (points.length < MIN_POINTS) {
    return wrap(`<tr><td colspan="2" style="padding:0;${LABEL_STYLE}">${esc(summary.text)}</td></tr>`);
  }
  const max = spec.fixedMax ?? summary.max;
  const { threshold } = spec;
  const colorFor = (value: number, index: number): string => {
    if (threshold && (threshold.direction === 'above' ? value > threshold.limit : value < threshold.limit)) {
      return TONE_COLORS[threshold.tone];
    }
    return index === spec.values.length - 1 ? TODAY_COLOR : BAR_COLOR;
  };
  const first = Math.max(0, firstPresent(spec.values));
  const span = `${formatChartDay(spec.days[first])} to ${formatChartDay(spec.days[spec.days.length - 1])}`;
  return wrap(
    [
      `<tr><td colspan="2" style="padding:2px 0 0 0;">${barsTable(spec.values, PLOT_HEIGHT, max > 0 ? max : 1, colorFor)}</td></tr>`,
      `<tr><td colspan="2" style="border-top:1px solid ${MUTED};padding:2px 0 0 0;${LABEL_STYLE}">${esc(span)} (${spec.latest ?? 'today'}): ${esc(summary.body)}.</td></tr>`,
    ].join(''),
  );
}

export interface StackSegment {
  label: string;
  color: string;
  counts: Array<number | null>;
}

const STACK_CLASSES: Array<{ digit: string; color: string }> = [
  { digit: '2', color: '#111' },
  { digit: '3', color: '#999' },
  { digit: '4', color: TONE_COLORS.warning },
  { digit: '5', color: TONE_COLORS.critical },
];

/** The stack layers, bottom to top: the 2xx, 3xx, 4xx and 5xx classes. Each day is null when it has no breakdown. */
export function stackSegments(codes: Array<Array<{ code: string; count: number }> | null>): StackSegment[] {
  return STACK_CLASSES.map(({ digit, color }) => ({
    label: `${digit}xx`,
    color,
    counts: codes.map((day) =>
      day ? day.filter(({ code }) => code.startsWith(digit)).reduce((total, { count }) => total + count, 0) : null,
    ),
  }));
}

function stackColumn(heights: number[], segments: StackSegment[]): string {
  const divs: string[] = [];
  for (let index = segments.length - 1; index >= 0; index--) {
    if (heights[index] > 0) {
      divs.push(`<div style="height:${heights[index]}px;background:${segments[index].color}"></div>`);
    }
  }
  return `<td valign="bottom">${divs.join('')}</td>`;
}

function renderStacked(spec: Extract<ChartSpec, { kind: 'stacked' }>): string {
  const segments = stackSegments(spec.codes);
  const dayTotals = spec.codes.map((_, index) =>
    segments.some((segment) => segment.counts[index] === null)
      ? null
      : segments.reduce((total, segment) => total + (segment.counts[index] ?? 0), 0),
  );
  if (present(dayTotals).length < MIN_POINTS) {
    return '';
  }
  const first = firstPresent(dayTotals);
  const cells = spec.codes.map((_, index) => {
    const total = dayTotals[index];
    if (total === null) {
      const gap = gapCell(PLOT_HEIGHT, first >= 0 && index > first);
      return `<td><div style="height:${gap.height}px;background:${gap.color}"></div></td>`;
    }
    if (total === 0) {
      return `<td valign="bottom"><div style="height:1px;background:${ZERO_COLOR}"></div></td>`;
    }
    // Cumulative rounding keeps the stack at the full plot height and gives every non-empty layer 1px at least.
    let used = 0;
    let cumulative = 0;
    const heights = segments.map((segment) => {
      const count = segment.counts[index] ?? 0;
      cumulative += count;
      const edge = Math.round((cumulative / total) * PLOT_HEIGHT);
      const height = count > 0 ? Math.max(1, edge - used) : 0;
      used += height;
      return height;
    });
    // A 1px minimum per layer can push a column past the plot; trim the tallest layers back.
    for (let excess = heights.reduce((sum, height) => sum + height, 0) - PLOT_HEIGHT; excess > 0; excess--) {
      heights[heights.indexOf(Math.max(...heights))]--;
    }
    return stackColumn(heights, segments);
  });
  const totalCount = present(dayTotals).reduce((sum, value) => sum + value, 0);
  const legend = segments
    .map((segment, index) => {
      const count = segment.counts.reduce<number>((sum, value) => sum + (value ?? 0), 0);
      const share = totalCount > 0 ? Math.round((count / totalCount) * 100) : 0;
      return `<tr><td width="1%" style="width:1%;padding:2px 6px 2px 0;"><div style="width:10px;height:10px;background:${segment.color}"></div></td><td style="padding:2px 0;${LABEL_STYLE}">${index + 1} &middot; ${segment.label} &middot; ${group(count)} &middot; ${share}%</td></tr>`;
    })
    .join('');
  return wrap(
    [
      `<tr><td colspan="2" style="padding:2px 0 0 0;"><table role="presentation" aria-hidden="true" cellpadding="0" cellspacing="1" width="100%" style="${CELL}"><tr>${cells.join('')}</tr></table></td></tr>`,
      dateRow(spec.days, dayTotals, spec.latest),
      `<tr><td colspan="2" style="padding:2px 0 0 0;${LABEL_STYLE}">Share of requests by status class, bottom to top: 1 to ${segments.length}. Days since ${esc(formatChartDay(spec.days[first]))}.</td></tr>`,
      `<tr><td colspan="2" style="padding:2px 0 0 0;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${legend}</table></td></tr>`,
    ].join(''),
  );
}

function renderMulti(spec: Extract<ChartSpec, { kind: 'multi' }>): string {
  const rows = spec.rows.filter((row) => present(row.values).length >= MIN_POINTS);
  if (rows.length === 0) {
    return '';
  }
  const max = Math.max(1, ...rows.flatMap((row) => present(row.values)));
  const body = rows
    .map((row, index) => {
      const points = present(row.values);
      const total = points.reduce((sum, value) => sum + value, 0);
      const peak = Math.max(...points);
      return `<tr><td width="30%" valign="middle" style="width:30%;padding:3px 8px 3px 0;font-family:'Courier New',Courier,monospace;font-size:12px;line-height:16px;color:#111827;">${index + 1} &middot; ${esc(row.label)}</td><td valign="bottom" style="padding:3px 0;">${barsTable(row.values, SMALL_PLOT_HEIGHT, max, (_value, at) => (at === row.values.length - 1 ? TODAY_COLOR : BAR_COLOR))}</td><td width="18%" align="right" valign="middle" style="width:18%;padding:3px 0 3px 8px;${LABEL_STYLE}">${group(total)} total<br>peak ${group(peak)}</td></tr>`;
    })
    .join('');
  const first = rows.map((row) => firstPresent(row.values)).filter((index) => index >= 0);
  const start = Math.min(...first);
  return wrap(
    [
      `<tr><td colspan="2" style="${LABEL_STYLE}">Requests per day for ${spec.latest ?? 'today'}&#39;s top ${rows.length} addresses, all on the same scale</td></tr>`,
      `<tr><td colspan="2"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${body}</table></td></tr>`,
      `<tr><td style="${LABEL_STYLE}">${esc(formatChartDay(spec.days[start]))}</td><td align="right" style="${LABEL_STYLE}">${esc(formatChartDay(spec.days[spec.days.length - 1]))} &middot; ${spec.latest ?? 'today'}</td></tr>`,
    ].join(''),
  );
}

/** The `<tr>` for a chart, or an empty string when there is too little history to draw one. */
export function renderChart(spec: ChartSpec): string {
  switch (spec.kind) {
    case 'bars':
      return renderBars(spec);
    case 'stacked':
      return renderStacked(spec);
    case 'multi':
      return renderMulti(spec);
  }
}
