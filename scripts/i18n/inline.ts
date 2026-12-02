/**
 * Inline markdown <-> XLIFF 1.2 inline elements.
 *
 * Markdown syntax never reaches a translator as text: code spans, `{{ARCHIVE_SIZE}}`, inline HTML and bare URLs
 * become `<ph>`, links become a `<bpt>`/`<ept>` pair that carries the `[` and the `](url)`, and bold and italics
 * become `<g>`. Only the words between the tags are translatable.
 */

/** A node of a parsed XML document or fragment. */
export type XmlNode = { text: string } | { tag: string; attrs: Record<string, string>; children: XmlNode[] };

export type PhKind = 'code' | 'placeholder' | 'html' | 'url';
export type GKind = 'bold' | 'italic' | 'bold-us' | 'italic-us';

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'ph'; kind: PhKind; raw: string }
  | { t: 'g'; kind: GKind; children: Inline[] }
  | { t: 'link'; children: Inline[]; close: string };

const G_MARKERS: Record<GKind, string> = { bold: '**', italic: '*', 'bold-us': '__', 'italic-us': '_' };
const G_CTYPES: Record<GKind, string> = { bold: 'bold', italic: 'italic', 'bold-us': 'x-bold-us', 'italic-us': 'x-italic-us' };
const PH_CTYPES: Record<PhKind, string> = { code: 'x-code', placeholder: 'x-placeholder', html: 'x-html', url: 'x-url' };

const PLACEHOLDER = /^\{\{[A-Z_]+\}\}/;
const HTML_TAG = /^<\/?[A-Za-z][^>]*>|^<https?:\/\/[^>\s]+>/;
const URL_AT = /^https?:\/\/[^\s<>)\]]+/;
const WORD = /[\p{L}\p{N}]/u;

/** The index just past the code span opening at `from`, or -1 when the backtick run never closes. */
function codeSpanEnd(s: string, from: number): number {
  let run = 0;
  while (s[from + run] === '`') run += 1;
  let at = from + run;
  while (at < s.length) {
    if (s[at] !== '`') {
      at += 1;
      continue;
    }
    let len = 0;
    while (s[at + len] === '`') len += 1;
    if (len === run) return at + len;
    at += len;
  }
  return -1;
}

/** Index of the bracket that closes the `open` at `from`, skipping code spans and escapes, or -1. */
function matching(s: string, from: number, open: string, close: string): number {
  let depth = 0;
  for (let i = from; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === '\\') {
      i += 1;
    } else if (ch === '`') {
      const end = codeSpanEnd(s, i);
      if (end !== -1) i = end - 1;
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Index of the next `marker` at or after `from` outside code spans, or -1. */
function findMarker(s: string, from: number, marker: string): number {
  for (let i = from; i < s.length; i += 1) {
    const ch = s[i]!;
    if (ch === '\\') {
      i += 1;
    } else if (ch === '`') {
      const end = codeSpanEnd(s, i);
      if (end !== -1) i = end - 1;
    } else if (s.startsWith(marker, i)) {
      return i;
    }
  }
  return -1;
}

function pushText(nodes: Inline[], text: string): void {
  const last = nodes[nodes.length - 1];
  if (last && last.t === 'text') last.v += text;
  else nodes.push({ t: 'text', v: text });
}

/** Parses an emphasis span opening at `i`; returns the node and the index after it, or null when it is plain text. */
function parseEmphasis(s: string, i: number): [Inline, number] | null {
  const ch = s[i]!;
  const double = s[i + 1] === ch;
  const marker = double ? ch + ch : ch;
  const start = i + marker.length;
  if (start >= s.length || /\s/.test(s[start]!)) return null;
  if (ch === '_' && i > 0 && WORD.test(s[i - 1]!)) return null;
  let from = start;
  for (;;) {
    const close = findMarker(s, from, marker);
    if (close === -1) return null;
    const next = s[close + marker.length];
    // A single marker must not be the first half of a doubled one, and an underscore must end its word.
    const doubled = !double && next === ch;
    const intraword = ch === '_' && next !== undefined && WORD.test(next);
    if (close > start && !/\s/.test(s[close - 1]!) && !doubled && !intraword) {
      const kind: GKind = ch === '*' ? (double ? 'bold' : 'italic') : double ? 'bold-us' : 'italic-us';
      return [{ t: 'g', kind, children: parseInline(s.slice(start, close)) }, close + marker.length];
    }
    from = close + (doubled ? 2 : marker.length);
  }
}

/** Parses a link opening at `i` (a `[`). */
function parseLink(s: string, i: number): [Inline, number] | null {
  const close = matching(s, i, '[', ']');
  if (close === -1 || s[close + 1] !== '(') return null;
  const end = matching(s, close + 1, '(', ')');
  if (end === -1) return null;
  return [{ t: 'link', children: parseInline(s.slice(i + 1, close)), close: s.slice(close, end + 1) }, end + 1];
}

export function parseInline(s: string): Inline[] {
  const nodes: Inline[] = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    const rest = s.slice(i);
    let hit: [Inline, number] | null = null;
    if (ch === '\\') {
      pushText(nodes, s.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (ch === '`') {
      const end = codeSpanEnd(s, i);
      if (end !== -1) hit = [{ t: 'ph', kind: 'code', raw: s.slice(i, end) }, end];
    } else if (ch === '{') {
      const m = PLACEHOLDER.exec(rest);
      if (m) hit = [{ t: 'ph', kind: 'placeholder', raw: m[0] }, i + m[0].length];
    } else if (ch === '<') {
      const m = HTML_TAG.exec(rest);
      if (m) hit = [{ t: 'ph', kind: 'html', raw: m[0] }, i + m[0].length];
    } else if (ch === 'h') {
      const m = URL_AT.exec(rest);
      if (m) {
        const raw = m[0].replace(/[.,;:!?]+$/, '');
        hit = [{ t: 'ph', kind: 'url', raw }, i + raw.length];
      }
    } else if (ch === '[') {
      hit = parseLink(s, i);
    } else if (ch === '*' || ch === '_') {
      hit = parseEmphasis(s, i);
    }
    if (hit) {
      nodes.push(hit[0]);
      i = hit[1];
    } else {
      pushText(nodes, ch);
      i += 1;
    }
  }
  return nodes;
}

const PLAIN_PLACEHOLDER = /^(?:\{\{[A-Z_]+\}\}|\{[A-Za-z0-9_]+\}|%\d?\$?[sd])/;

/** Plain text (page titles, meta descriptions, chrome strings): only the `{name}`/`%s` placeholders are protected. */
export function parsePlain(s: string): Inline[] {
  const nodes: Inline[] = [];
  let i = 0;
  while (i < s.length) {
    const m = s[i] === '{' || s[i] === '%' ? PLAIN_PLACEHOLDER.exec(s.slice(i)) : null;
    if (m) {
      nodes.push({ t: 'ph', kind: 'placeholder', raw: m[0] });
      i += m[0].length;
    } else {
      pushText(nodes, s[i]!);
      i += 1;
    }
  }
  return nodes;
}

/** Back to markdown. */
export function renderInline(nodes: readonly Inline[]): string {
  return nodes
    .map((node) => {
      if (node.t === 'text') return node.v;
      if (node.t === 'ph') return node.raw;
      if (node.t === 'g') return `${G_MARKERS[node.kind]}${renderInline(node.children)}${G_MARKERS[node.kind]}`;
      return `[${renderInline(node.children)}${node.close}`;
    })
    .join('');
}

/** Whether a segment has any words to translate (a cell of only code, numbers or URLs does not). */
export function hasTranslatableText(nodes: readonly Inline[]): boolean {
  return nodes.some((node) => {
    if (node.t === 'text') return /\p{L}/u.test(node.v);
    if (node.t === 'ph') return false;
    return hasTranslatableText(node.children);
  });
}

/** `escapeXml` for attribute values too. */
export function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** The tags of one segment, keyed by id: what a translator may move but never change. */
export type TagTable = Map<string, TagInfo>;
export type TagInfo =
  | { element: 'ph'; ctype: string; raw: string }
  | { element: 'g'; ctype: string; marker: string }
  | { element: 'bpt'; ctype: string; raw: string }
  | { element: 'ept'; ctype: string; raw: string };

export interface InlineXml {
  xml: string;
  tags: TagTable;
}

/** XLIFF inline XML for a segment, with ids numbered from 1 in document order. */
export function toXliffInline(nodes: readonly Inline[]): InlineXml {
  const tags: TagTable = new Map();
  let next = 1;
  const walk = (list: readonly Inline[]): string =>
    list
      .map((node) => {
        if (node.t === 'text') return escapeXml(node.v);
        const id = String(next);
        next += 1;
        if (node.t === 'ph') {
          const ctype = PH_CTYPES[node.kind];
          tags.set(id, { element: 'ph', ctype, raw: node.raw });
          return `<ph id="${id}" ctype="${ctype}">${escapeXml(node.raw)}</ph>`;
        }
        if (node.t === 'g') {
          const ctype = G_CTYPES[node.kind];
          tags.set(id, { element: 'g', ctype, marker: G_MARKERS[node.kind] });
          return `<g id="${id}" ctype="${ctype}">${walk(node.children)}</g>`;
        }
        tags.set(id, { element: 'bpt', ctype: 'link', raw: '[' });
        tags.set(`${id}/end`, { element: 'ept', ctype: '', raw: node.close });
        return `<bpt id="${id}" ctype="link">[</bpt>${walk(node.children)}<ept id="${id}">${escapeXml(node.close)}</ept>`;
      })
      .join('');
  const xml = walk(nodes);
  return { xml, tags };
}


const VOID_HTML = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr']);

/** Whether a sequence of inline HTML tags opens and closes in order (autolinks, void and self-closing tags are skipped). */
function htmlPairsBalanced(tags: readonly string[]): boolean {
  const open: string[] = [];
  for (const raw of tags) {
    const m = /^<(\/)?([A-Za-z][\w-]*)(?![\w:-])/.exec(raw);
    if (!m || raw.endsWith('/>') || VOID_HTML.has(m[2]!.toLowerCase())) continue;
    if (!m[1]) open.push(m[2]!);
    else if (open.pop() !== m[2]) return false;
  }
  return open.length === 0;
}

/**
 * Checks a translated segment against its source: the same tags, each once, and each link's `<bpt>` before its
 * `<ept>` inside the same parent (a link must not straddle bold or italics). XML parsing already guarantees that
 * `<g>` is properly nested. Tag content is not compared: the markdown always comes from the source. Returns the
 * problems found.
 */
export function validateTags(sourceTags: TagTable, target: readonly XmlNode[]): string[] {
  const problems: string[] = [];
  const htmlInTargetOrder: string[] = [];
  const seen = new Set<string>();
  const bptParent = new Map<string, readonly XmlNode[]>();
  const openLinks: string[] = [];
  const visit = (nodes: readonly XmlNode[]): void => {
    for (const node of nodes) {
      if (!('tag' in node)) continue;
      const id = node.attrs.id ?? '';
      const key = node.tag === 'ept' ? `${id}/end` : id;
      const expected = sourceTags.get(key);
      if (!expected || expected.element !== node.tag) {
        problems.push(`unexpected <${node.tag} id="${id}">`);
      } else if (seen.has(key)) {
        problems.push(`<${node.tag} id="${id}"> appears more than once`);
      } else {
        seen.add(key);
        if (node.tag === 'ph' && expected.ctype === 'x-html') htmlInTargetOrder.push((expected as { raw: string }).raw);
        if (node.tag === 'bpt') {
          bptParent.set(id, nodes);
          openLinks.push(id);
        }
        if (node.tag === 'ept') {
          if (bptParent.get(id) !== nodes) problems.push(`<ept id="${id}"> is not after its <bpt> in the same place`);
          else if (openLinks.pop() !== id) problems.push(`<ept id="${id}"> overlaps another link`);
        }
      }
      if (node.tag !== 'g' && node.children.some((child) => 'tag' in child)) problems.push(`<${node.tag} id="${id}"> must not contain other tags`);
      visit(node.children);
    }
  };
  visit(target);
  const htmlInSourceOrder = [...sourceTags.values()].flatMap((tag) => (tag.element === 'ph' && tag.ctype === 'x-html' ? [tag.raw] : []));
  if (htmlPairsBalanced(htmlInSourceOrder) && !htmlPairsBalanced(htmlInTargetOrder)) {
    problems.push('inline HTML tags are out of order (a closing tag before its opening tag)');
  }
  for (const key of sourceTags.keys()) {
    if (!seen.has(key)) problems.push(`missing ${key.endsWith('/end') ? 'closing tag of ' : 'tag '}id="${key.replace('/end', '')}"`);
  }
  return problems;
}

const RISK_CHARS = ['<', '>', '[', ']', '*', '`'];
const URL_START = /https?:\/\/|www\./gi;
const LINE_START = /^[ \t]*(?:#{1,6}[ \t]|[-+*>][ \t]?|\d+[.)][ \t])/gm;

/** How often each markdown-significant character, and each line-start construct, occurs in a text. */
function riskCounts(text: string): number[] {
  return [...RISK_CHARS.map((char) => text.split(char).length - 1), (text.match(LINE_START) ?? []).length, (text.match(URL_START) ?? []).length];
}

/** How many times a text ending in `!` sits right before a link opening: Markdown would turn that link into an image. */
function bangLinks(nodes: readonly XmlNode[]): number {
  return nodes.reduce((count, node, at) => {
    const next = nodes[at + 1];
    const bang = 'text' in node && node.text.endsWith('!') && next !== undefined && 'tag' in next && next.tag === 'bpt';
    return count + (bang ? 1 : 0) + ('tag' in node ? bangLinks(node.children) : 0);
  }, 0);
}

/** Text that ends in an odd run of backslashes right before a tag: the backslash would escape the syntax restored there. */
function escapesBeforeTag(nodes: readonly XmlNode[], closedByTag = false): number {
  let count = 0;
  nodes.forEach((node, at) => {
    if ('tag' in node) {
      if (node.tag === 'g') count += escapesBeforeTag(node.children, true);
      return;
    }
    const next = nodes[at + 1];
    if ((next ? 'tag' in next : closedByTag) && /(?<!\\)(?:\\\\)*\\$/.test(node.text)) count += 1;
  });
  return count;
}

/**
 * Problems of a target that would put markdown or HTML into the page that the source text does not have: a
 * translator may not add `<`, `>`, brackets, `*`, backticks or a heading, list or quote start, because the page is
 * rendered with raw HTML allowed. Also refuses empty emphasis and empty link text. Run on parsed nodes.
 */
export function syntaxProblems(source: readonly XmlNode[], target: readonly XmlNode[]): string[] {
  const problems: string[] = [];
  const have = riskCounts(translatableText(source));
  const got = riskCounts(translatableText(target));
  got.forEach((count, index) => {
    if (count <= have[index]!) return;
    if (index < RISK_CHARS.length) problems.push(`the text adds a "${RISK_CHARS[index]}" that the source does not have`);
    else if (index === RISK_CHARS.length) problems.push('the text adds a heading, list or quote start that the source does not have');
    else problems.push('the text adds a web address that the source does not have');
  });
  if (bangLinks(target) > bangLinks(source)) problems.push('the text puts "!" right before a link, which would turn the link into an image');
  if (escapesBeforeTag(target) > escapesBeforeTag(source)) problems.push('the text puts a backslash right before a tag, which would disable that tag\'s markdown');
  const visit = (nodes: readonly XmlNode[]): void => {
    nodes.forEach((node, at) => {
      if (!('tag' in node)) return;
      if (node.tag === 'g' && translatableText(node.children).trim() === '' && !node.children.some((child) => 'tag' in child)) {
        problems.push(`<g id="${node.attrs.id}"> is empty`);
      }
      if (node.tag === 'bpt') {
        const next = nodes[at + 1];
        if (!next || ('tag' in next && next.tag === 'ept')) problems.push(`link text of id="${node.attrs.id}" is empty`);
      }
      visit(node.children);
    });
  };
  visit(target);
  return problems;
}

/** Markdown for a validated target. The tags' syntax always comes from the source, never from the target. */
export function targetToMarkdown(sourceTags: TagTable, target: readonly XmlNode[]): string {
  return target
    .map((node) => {
      if ('text' in node) return node.text;
      const id = node.attrs.id!;
      if (node.tag === 'ph') return (sourceTags.get(id) as { raw: string }).raw;
      if (node.tag === 'bpt') return (sourceTags.get(id) as { raw: string }).raw;
      if (node.tag === 'ept') return (sourceTags.get(`${id}/end`) as { raw: string }).raw;
      const marker = (sourceTags.get(id) as { marker: string }).marker;
      const inner = targetToMarkdown(sourceTags, node.children);
      const lead = /^\s*/.exec(inner)![0];
      const trail = /\s*$/.exec(inner.slice(lead.length))![0];
      return `${lead}${marker}${inner.slice(lead.length, inner.length - trail.length)}${marker}${trail}`;
    })
    .join('');
}

const MARKER_BY_CTYPE = new Map(Object.entries(G_CTYPES).map(([kind, ctype]) => [ctype, G_MARKERS[kind as GKind]]));

/** The words a translator can write: text nodes, also inside `<g>`, but never the contents of protected placeholders. */
export const translatableText = (nodes: readonly XmlNode[]): string =>
  nodes.map((node) => ('text' in node ? node.text : node.tag === 'g' ? translatableText(node.children) : '')).join('');

const textOf = (nodes: readonly XmlNode[]): string => nodes.map((node) => ('text' in node ? node.text : textOf(node.children))).join('');

/** The tag table of a parsed `<source>`. */
export function tagsFromXml(source: readonly XmlNode[]): TagTable {
  const tags: TagTable = new Map();
  const visit = (nodes: readonly XmlNode[]): void => {
    for (const node of nodes) {
      if (!('tag' in node)) continue;
      const id = node.attrs.id ?? '';
      const ctype = node.attrs.ctype ?? '';
      if (node.tag === 'g') {
        tags.set(id, { element: 'g', ctype, marker: MARKER_BY_CTYPE.get(ctype) ?? '' });
      } else if (node.tag === 'ept') {
        tags.set(`${id}/end`, { element: 'ept', ctype, raw: textOf(node.children) });
      } else {
        tags.set(id, { element: node.tag as 'ph' | 'bpt', ctype, raw: textOf(node.children) });
      }
      visit(node.children);
    }
  };
  visit(source);
  return tags;
}
