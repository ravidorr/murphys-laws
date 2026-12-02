import { hasTranslatableText, parseInline, renderInline, toXliffInline, type TagTable } from './inline.ts';

/**
 * Splits a markdown page into a skeleton (everything a translator never sees: fences, table rules, list markers,
 * blank lines) and translatable segments (headings, paragraphs, list items, quote blocks and table cells).
 * Rendering the skeleton with each segment's own markdown reproduces the page.
 */
export type SkeletonItem = string | { u: string; k: SegmentKind; cp?: string };

export const SEGMENT_KINDS = ['heading', 'paragraph', 'list-item', 'quote', 'table-cell'] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];

export interface Segment {
  id: string;
  kind: SegmentKind;
  /** The inline XML of the source text. */
  xml: string;
  tags: TagTable;
  /** The nearest heading above the segment, as plain text. */
  heading: string;
}

export interface ParsedPage {
  skeleton: SkeletonItem[];
  segments: Segment[];
}

const FENCE = /^\s*(`{3,}|~{3,})/;
const HTML_BLOCK = /^\s*(?:<!--|<\/?(?:iframe|div|script|pre|style|figure|details|summary|img)\b)/i;
const HEADING = /^(#{1,6}[ \t]+)(.*)$/;
const LIST_ITEM = /^(\s*(?:[-*+]|\d+[.)])[ \t]+)(.*)$/;
const QUOTE = /^(\s*>[ \t]?)(.*)$/;
const TABLE_ROW = /^\s*\|/;
const TABLE_RULE = /^\s*\|?[\s:|-]*-[\s:|-]*\|?\s*$/;

function isBlockStart(line: string): boolean {
  return (
    line.trim() === '' ||
    FENCE.test(line) ||
    HTML_BLOCK.test(line) ||
    HEADING.test(line) ||
    LIST_ITEM.test(line) ||
    QUOTE.test(line) ||
    TABLE_ROW.test(line)
  );
}

/** Positions of the unescaped `|` of a table row that are outside code spans. */
function pipePositions(line: string): number[] {
  const positions: number[] = [];
  let inCode = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === '\\') i += 1;
    else if (ch === '`') inCode = !inCode;
    else if (ch === '|' && !inCode) positions.push(i);
  }
  return positions;
}

export function parsePage(markdown: string): ParsedPage {
  const text = markdown.replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const skeleton: SkeletonItem[] = [];
  const segments: Segment[] = [];
  let heading = '';

  const verbatim = (raw: string): void => {
    const last = skeleton[skeleton.length - 1];
    if (typeof last === 'string') skeleton[skeleton.length - 1] = last + raw;
    else skeleton.push(raw);
  };
  const eol = (index: number): void => {
    if (index < lines.length - 1) verbatim('\n');
  };

  /** Adds `raw` as a segment when it has words to translate, else keeps it verbatim. */
  const addSegment = (kind: SegmentKind, raw: string, cp?: string): void => {
    const lead = /^\s*/.exec(raw)![0];
    const trail = raw.length > lead.length ? /\s*$/.exec(raw)![0] : '';
    const body = raw.slice(lead.length, raw.length - trail.length);
    const nodes = parseInline(body);
    if (!hasTranslatableText(nodes)) {
      verbatim(cp === undefined ? raw : raw.replace(/\n/g, `\n${cp}`));
      return;
    }
    const id = `u${String(segments.length + 1).padStart(4, '0')}`;
    const { xml, tags } = toXliffInline(nodes);
    segments.push({ id, kind, xml, tags, heading });
    verbatim(lead);
    skeleton.push(cp === undefined ? { u: id, k: kind } : { u: id, k: kind, cp });
    verbatim(trail);
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = FENCE.exec(line);
    if (fence) {
      let end = lines.length - 1;
      for (let at = i + 1; at < lines.length; at += 1) {
        if (lines[at]!.trimStart().startsWith(fence[1]!)) {
          end = at;
          break;
        }
      }
      for (let at = i; at <= end; at += 1) {
        verbatim(lines[at]!);
        eol(at);
      }
      i = end + 1;
      continue;
    }
    if (line.trim() === '') {
      verbatim(line);
      eol(i);
      i += 1;
      continue;
    }
    if (HTML_BLOCK.test(line)) {
      // An HTML block runs to the next blank line and is never translated.
      let end = i;
      while (end + 1 < lines.length && lines[end + 1]!.trim() !== '') end += 1;
      for (let at = i; at <= end; at += 1) {
        verbatim(lines[at]!);
        eol(at);
      }
      i = end + 1;
      continue;
    }
    if (TABLE_ROW.test(line)) {
      if (TABLE_RULE.test(line)) {
        verbatim(line);
      } else {
        const pipes = pipePositions(line);
        let from = 0;
        for (let p = 0; p < pipes.length; p += 1) {
          verbatim(line.slice(from, pipes[p]! + 1));
          from = pipes[p]! + 1;
          const to = p + 1 < pipes.length ? pipes[p + 1]! : line.length;
          const cell = line.slice(from, to);
          const lead = /^\s*/.exec(cell)![0];
          const trail = /\s*$/.exec(cell.slice(lead.length))![0];
          const body = cell.slice(lead.length, cell.length - trail.length);
          verbatim(lead);
          if (body) addSegment('table-cell', body);
          verbatim(trail);
          from = to;
        }
        verbatim(line.slice(from));
      }
      eol(i);
      i += 1;
      continue;
    }
    const head = HEADING.exec(line);
    if (head) {
      verbatim(head[1]!);
      addSegment('heading', head[2]!);
      heading = renderInline(parseInline(head[2]!)).replace(/[*_`]/g, '');
      eol(i);
      i += 1;
      continue;
    }
    const quote = QUOTE.exec(line);
    const item = quote ? null : LIST_ITEM.exec(line);
    const first = quote ?? item;
    const prefix = first ? first[1]! : '';
    const body: string[] = [first ? first[2]! : line];
    let end = i;
    if (quote) {
      while (end + 1 < lines.length && QUOTE.test(lines[end + 1]!)) {
        end += 1;
        body.push(QUOTE.exec(lines[end]!)![2]!);
      }
    } else {
      while (end + 1 < lines.length && !isBlockStart(lines[end + 1]!)) {
        end += 1;
        body.push(lines[end]!);
      }
    }
    verbatim(prefix);
    const kind: SegmentKind = quote ? 'quote' : item ? 'list-item' : 'paragraph';
    addSegment(kind, body.join('\n'), quote ? prefix : undefined);
    eol(end);
    i = end + 1;
  }
  return { skeleton, segments };
}

/** The page's markdown, given the markdown of every segment (by id). */
export function renderPage(skeleton: readonly SkeletonItem[], markdownById: ReadonlyMap<string, string>): string {
  return skeleton
    .map((item) => {
      if (typeof item === 'string') return item;
      const md = markdownById.get(item.u);
      if (md === undefined) throw new Error(`No text for segment ${item.u}`);
      return item.cp === undefined ? md : md.replace(/\n/g, `\n${item.cp}`);
    })
    .join('');
}
