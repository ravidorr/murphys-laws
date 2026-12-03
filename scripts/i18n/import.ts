import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './fs.ts';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import { parsePlain, syntaxProblems, tagsFromXml, targetToMarkdown, toXliffInline, validateTags, type XmlNode } from './inline.ts';
import { BATCH_LOCALES } from './locales.ts';
import { CHROME_FILE, chromeFile } from './export.ts';
import { formatChromeJson, placeholdersOf } from '../../shared/i18n/chrome.ts';
import { CHROME_SOURCES_FILE, chromeSourceHashes } from '../../shared/i18n/chrome-files.ts';
import { PAGE_META } from './page-meta.ts';
import { parsePage, renderPage, SEGMENT_KINDS, type SkeletonItem } from './segments.ts';
import { parseFragment } from './xml.ts';
import { fileMeta, parseXliff, type XliffFile, type XliffUnit } from './xliff.ts';

export interface ImportOptions {
  /** Where `<code>/<source_file>` pages and `<code>/chrome.json` are written (`shared/content-i18n`). */
  outDir: string;
  /** The English pages, to find out whether they changed since the export. */
  contentDir: string;
  translatedBy: string;
  reviewedBy: string;
  reviewedOn: string;
  /** The English chrome strings: a returned chrome file must have exactly these keys and sources (omit to skip the check). */
  chromeEnglish?: Record<string, string>;
  /** Write pages whose English changed since the export (otherwise they are refused and nothing is written). */
  allowStale?: boolean;
}

export interface Refusal {
  file: string;
  reasons: string[];
}

export interface StalePage {
  file: string;
  reason: string;
}

export interface ImportReport {
  locale: string;
  written: string[];
  refused: Refusal[];
  /** English pages that no longer match the hash recorded in the XLIFF at export time. */
  stale: StalePage[];
  /** Units a translation tool left at needs-review-translation (imported, but nobody confirmed them). */
  unconfirmed: number;
  /** Pages imported with the skeleton rebuilt from the English page because the returned one had been changed. */
  warnings: string[];
}

const REFUSED_STATES = new Set(['needs-translation', 'new', 'needs-adaptation', 'needs-l10n', 'needs-review-adaptation', 'needs-review-l10n']);
const SOURCE_FILE = /^[A-Za-z0-9][\w-]*\.md$/;
const KINDS = new Set<string>(SEGMENT_KINDS);
const UNCONFIRMED_STATE = 'needs-review-translation';

/**
 * A front matter value, quoted when a plain one would be misread. The same rule as `serializeFrontMatter` in
 * `shared/i18n/front-matter.ts` (plumbing PR #470); import that function instead once the PR is merged.
 */
export function quoteIfNeeded(value: string): string {
  return value === '' || /^[\s'"[{>|*&!%@`#-]|[:#]\s|\s#|:$|\s$|^(?:true|false|null|yes|no|~)$/i.test(value) || /\n/.test(value)
    ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`
    : value;
}

interface Translated {
  text: string;
  kind: string;
}

/** A form of parsed XML that ignores attribute order, so a tool may reorder attributes of a source tag. */
function canonical(nodes: readonly XmlNode[]): string {
  return JSON.stringify(
    nodes.map((node) => ('text' in node ? node.text : [node.tag, Object.entries(node.attrs).sort(([a], [b]) => a.localeCompare(b)), canonical(node.children)])),
  );
}

/** Validates and renders one unit's target. Returns the markdown, or the reasons it was refused. */
function translate(
  unit: XliffUnit | undefined,
  id: string,
  kind: string,
  expectedSource?: string,
): { ok: true; value: Translated } | { ok: false; reasons: string[] } {
  if (!unit) return { ok: false, reasons: [`${id}: missing from the file`] };
  if (REFUSED_STATES.has(unit.state)) return { ok: false, reasons: [`${id}: state is ${unit.state}`] };
  if (unit.target.trim() === '') return { ok: false, reasons: [`${id}: empty target`] };
  if (expectedSource !== undefined && canonical(parseFragment(unit.source)) !== canonical(parseFragment(expectedSource))) {
    return { ok: false, reasons: [`${id}: the <source> differs from the English page that was exported (or a link or spacing in that page changed since)`] };
  }
  const source = parseFragment(unit.source);
  const tags = tagsFromXml(source);
  if ([...tags.values()].some((tag) => tag.element !== 'g' && tag.raw === '')) {
    return { ok: false, reasons: [`${id}: a placeholder in the <source> is empty (the tool dropped its content)`] };
  }
  const target = parseFragment(unit.target);
  const problems = [...validateTags(tags, target), ...syntaxProblems(source, target)];
  if (problems.length > 0) return { ok: false, reasons: problems.map((problem) => `${id}: ${problem}`) };
  let text = targetToMarkdown(tags, target);
  text = (unit.source.includes('\n') ? text : text.replace(/\s*\n\s*/g, ' ')).trim();
  if (kind === 'table-cell' && /(?<!\\)\|/.test(text)) return { ok: false, reasons: [`${id}: a table cell must not contain "|"`] };
  return { ok: true, value: { text, kind } };
}

function frontMatter(fields: [string, string][]): string {
  return `---\n${fields.map(([key, value]) => (value === '' ? `${key}:` : `${key}: ${quoteIfNeeded(value)}`)).join('\n')}\n---\n`;
}

function skeletonIsWellFormed(skeleton: unknown): skeleton is SkeletonItem[] {
  if (!Array.isArray(skeleton)) return false;
  const ids = new Set<string>();
  for (const item of skeleton as unknown[]) {
    if (typeof item === 'string') continue;
    const unit = item as { u?: unknown; k?: unknown; cp?: unknown };
    if (typeof unit !== 'object' || unit === null || typeof unit.u !== 'string' || ids.has(unit.u) || !KINDS.has(String(unit.k))) return false;
    if (unit.cp !== undefined && typeof unit.cp !== 'string') return false;
    ids.add(unit.u);
  }
  return true;
}

function importPage(file: XliffFile, localeCode: string, options: ImportOptions, report: ImportReport): void {
  const reasons: string[] = [];
  const meta = fileMeta(file);
  const { slug, source_file: sourceFile, source_hash: sourceHash, source_version: sourceVersion } = meta;
  if (!slug || !sourceFile || !sourceHash || !sourceVersion) {
    report.refused.push({ file: file.original, reasons: ['the export properties (slug, source_file, source_hash, source_version) are missing'] });
    return;
  }
  if (!SOURCE_FILE.test(sourceFile)) {
    report.refused.push({ file: file.original, reasons: [`source_file "${sourceFile}" is not a plain file name`] });
    return;
  }
  const sourcePath = path.join(options.contentDir, sourceFile);
  const english = existsSync(sourcePath) ? readFileSync(sourcePath, 'utf8') : null;
  const fresh = english !== null && hashSourceText(english) === sourceHash ? parsePage(english) : null;
  let skeleton: SkeletonItem[];
  try {
    skeleton = JSON.parse(file.skeleton ?? '') as SkeletonItem[];
  } catch {
    // The tool dropped the skeleton. While the English page is unchanged, parsing it again gives the same skeleton and ids.
    if (!fresh) {
      report.refused.push({ file: file.original, reasons: ['the skeleton is missing or damaged and the English page changed since the export'] });
      return;
    }
    skeleton = fresh.skeleton;
  }
  const expected = new Map(fresh?.segments.map((segment) => [segment.id, segment.xml]));
  const pageMeta = fresh ? PAGE_META.find((page) => page.file === sourceFile) : undefined;
  if (pageMeta) {
    expected.set('meta.title', toXliffInline(parsePlain(pageMeta.title)).xml);
    expected.set('meta.description', toXliffInline(parsePlain(pageMeta.description)).xml);
  }
  if (fresh) {
    if (JSON.stringify(skeleton) !== JSON.stringify(fresh.skeleton)) {
      // The skeleton holds only code, HTML and structure that nobody translates, so the English page's own is the safe one.
      report.warnings.push(`${file.original}: the returned skeleton differs from the exported one (a tool changed code, HTML or structure); the English page's skeleton was used`);
      skeleton = fresh.skeleton;
    }
  } else if (!skeletonIsWellFormed(skeleton)) {
    report.refused.push({ file: file.original, reasons: ['the skeleton is damaged (and the English page changed, so it cannot be rebuilt)'] });
    return;
  }
  const known = new Set(['meta.title', 'meta.description', ...skeleton.flatMap((item) => (typeof item === 'string' ? [] : [item.u]))]);
  const strays = file.units.filter((unit) => !known.has(unit.id)).map((unit) => `${unit.id}: not part of this page`);
  const duplicates = file.units.filter((unit, at) => file.units.findIndex((other) => other.id === unit.id) !== at).map((unit) => `${unit.id}: appears more than once`);
  if (strays.length + duplicates.length > 0) {
    report.refused.push({ file: file.original, reasons: [...strays, ...duplicates] });
    return;
  }
  const byId = new Map(file.units.map((unit) => [unit.id, unit]));
  const markdown = new Map<string, string>();
  const checked = (id: string, kind: string): string => {
    const result = translate(byId.get(id), id, kind, expected.get(id));
    if (!result.ok) {
      reasons.push(...result.reasons);
      return '';
    }
    if (byId.get(id)!.state === UNCONFIRMED_STATE) report.unconfirmed += 1;
    return result.value.text;
  };
  const title = checked('meta.title', 'meta');
  const description = checked('meta.description', 'meta');
  for (const item of skeleton) {
    if (typeof item !== 'string') markdown.set(item.u, checked(item.u, item.k));
  }
  if (reasons.length > 0) {
    report.refused.push({ file: file.original, reasons });
    return;
  }

  const body = renderPage(skeleton, markdown).replace(/^\n+/, '');
  const staleReason = english === null ? 'no longer exists in shared/content' : fresh ? '' : 'changed since the export (its hash differs from the one in the XLIFF)';
  if (staleReason) {
    report.stale.push({ file: sourceFile, reason: staleReason });
    if (!options.allowStale) {
      report.refused.push({ file: file.original, reasons: [`the English page ${staleReason}; nothing was written (use --allow-stale to import it anyway and review it)`] });
      return;
    }
  }

  const target = path.join(options.outDir, localeCode, sourceFile);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileAtomic(
    target,
    `${frontMatter([
      ['locale', localeCode],
      ['slug', slug],
      ['source_file', sourceFile],
      ['source_hash', sourceHash],
      ['source_version', sourceVersion],
      ['translated_by', options.translatedBy],
      ['reviewed_by', options.reviewedBy],
      ['reviewed_on', options.reviewedOn],
      ['title', title],
      ['description', description],
    ])}\n${body}`,
  );
  report.written.push(target);
}

function importChrome(file: XliffFile, localeCode: string, options: ImportOptions, report: ImportReport): void {
  const reasons: string[] = [];
  const strings: Record<string, string> = {};
  const ids = file.units.map((unit) => unit.id);
  for (const id of ids.filter((id, at) => ids.indexOf(id) !== at)) reasons.push(`${id}: appears more than once`);
  const english = options.chromeEnglish ? new Map(chromeFile(options.chromeEnglish).units.map((unit) => [unit.id, unit.source])) : null;
  if (english) {
    const wanted = new Set(english.keys());
    for (const id of wanted) if (!ids.includes(id)) reasons.push(`${id}: missing from the file`);
    for (const id of ids) if (!wanted.has(id)) reasons.push(`${id}: not an English chrome string`);
  }
  for (const unit of file.units) {
    const result = translate(unit, unit.id, 'chrome', english?.get(unit.id));
    if (!result.ok) reasons.push(...result.reasons);
    else {
      const key = unit.id.replace(/^chrome\./, '');
      strings[key] = result.value.text;
      const wanted = options.chromeEnglish?.[key];
      if (wanted !== undefined && placeholdersOf(result.value.text).join() !== placeholdersOf(wanted).join()) reasons.push(`${unit.id}: does not keep the {placeholders} of the English text`);
      if (unit.state === UNCONFIRMED_STATE) report.unconfirmed += 1;
    }
  }
  if (reasons.length > 0) {
    report.refused.push({ file: file.original, reasons });
    return;
  }
  const target = path.join(options.outDir, localeCode, CHROME_FILE);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileAtomic(target, formatChromeJson(strings));
  report.written.push(target);
  if (options.chromeEnglish) {
    // Each string records the English it was made from, so a later English edit makes just that string stale
    const sources = target.replace(/chrome\.json$/, CHROME_SOURCES_FILE);
    writeFileAtomic(sources, formatChromeJson(chromeSourceHashes(options.chromeEnglish)));
    report.written.push(sources);
  } else {
    // An older sidecar would vouch for strings it was not made from
    rmSync(target.replace(/chrome\.json$/, CHROME_SOURCES_FILE), { force: true });
    report.warnings.push(`${file.original}: no chrome.en.json, so ${CHROME_SOURCES_FILE} was removed and the strings count as stale`);
  }
}

/** Imports one returned XLIFF document (all pages of one locale). */
export function importXliff(xml: string, options: ImportOptions): ImportReport {
  const doc = parseXliff(xml);
  const locale = BATCH_LOCALES.find((entry) => entry.xliffLanguage.toLowerCase() === doc.targetLanguage.toLowerCase());
  if (!locale) throw new Error(`Unknown target-language "${doc.targetLanguage}"`);
  const report: ImportReport = { locale: locale.code, written: [], refused: [], stale: [], unconfirmed: 0, warnings: [] };
  const seen = new Set<string>();
  for (const file of doc.files) {
    if (seen.has(file.original)) {
      report.refused.push({ file: file.original, reasons: ['the file appears more than once in the document'] });
      continue;
    }
    seen.add(file.original);
    if (file.original === CHROME_FILE) importChrome(file, locale.code, options, report);
    else importPage(file, locale.code, options, report);
  }
  if (options.chromeEnglish && !seen.has(CHROME_FILE)) {
    report.refused.push({ file: CHROME_FILE, reasons: ['the chrome strings are missing from the returned document'] });
  }
  return report;
}
