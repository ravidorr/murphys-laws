import { mkdirSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { writeFileAtomic } from './fs.ts';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { hashSourceText } from '../../shared/i18n/source-hash.ts';
import { parsePlain, toXliffInline, type Inline } from './inline.ts';
import { BATCH_LOCALES, findLocale } from './locales.ts';
import { PAGE_META } from './page-meta.ts';
import { parsePage } from './segments.ts';
import { buildXliff, META_NOTE_PREFIX, type XliffDocument, type XliffFile, type XliffUnit } from './xliff.ts';

export const SOURCE_LANGUAGE = 'en';
export const CHROME_FILE = 'chrome.json';

/** An English page, parsed once and shared by every locale's file. */
export interface SourcePage {
  slug: string;
  file: string;
  hash: string;
  version: string;
  xliff: XliffFile;
}

export interface ExportInput {
  contentDir: string;
  /** English chrome strings (key -> English text); null when they do not exist yet. */
  chrome: Record<string, string> | null;
}

const asUnit = (id: string, nodes: Inline[], notes: string[]): XliffUnit => ({
  id,
  source: toXliffInline(nodes).xml,
  target: '',
  state: '',
  notes,
});

export function readChromeStrings(chromePath: string): Record<string, string> | null {
  if (!existsSync(chromePath)) return null;
  const parsed: unknown = JSON.parse(readFileSync(chromePath, 'utf8'));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${chromePath} must be a JSON object of key -> English string`);
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') throw new Error(`${chromePath}: "${key}" is not a string (only a flat key -> string map is supported)`);
  }
  return parsed as Record<string, string>;
}

export function loadSourcePages(contentDir: string): SourcePage[] {
  const known = new Set(PAGE_META.map((page) => page.file));
  const unlisted = readdirSync(contentDir).filter((name) => name.endsWith('.md') && !known.has(name));
  if (unlisted.length > 0) {
    throw new Error(`No page title/description for ${unlisted.join(', ')}: add them to scripts/i18n/page-meta.ts`);
  }
  const metadata = JSON.parse(readFileSync(path.join(contentDir, 'metadata.json'), 'utf8')) as Record<string, { version?: string }>;
  return PAGE_META.map((meta) => {
    const markdown = readFileSync(path.join(contentDir, meta.file), 'utf8');
    const version = metadata[meta.slug]?.version;
    if (!version) throw new Error(`metadata.json has no version for "${meta.slug}"`);
    const { skeleton, segments } = parsePage(markdown);
    const hash = hashSourceText(markdown);
    const exportMeta = { slug: meta.slug, source_file: meta.file, source_hash: hash, source_version: version };
    const units: XliffUnit[] = [
      asUnit('meta.title', parsePlain(meta.title), ['Page title: shown in the browser tab and in search results. Keep it about as short as the English.']),
      asUnit('meta.description', parsePlain(meta.description), ['Meta description: shown under the title in search results. Keep it under about 155 characters.']),
      ...segments.map((segment): XliffUnit => ({
        id: segment.id,
        source: segment.xml,
        target: '',
        state: '',
        notes: [segment.heading ? `${segment.kind} under "${segment.heading}"` : segment.kind],
      })),
    ];
    return {
      slug: meta.slug,
      file: meta.file,
      hash,
      version,
      xliff: {
        original: meta.file,
        datatype: 'x-markdown',
        props: Object.entries(exportMeta),
        skeleton: JSON.stringify(skeleton),
        notes: [
          `Page "${meta.slug}". Follow the glossary: do not translate the names in its do-not-translate list.`,
          `${META_NOTE_PREFIX}${JSON.stringify(exportMeta)}`,
        ],
        units,
      },
    };
  });
}

export function chromeFile(chrome: Record<string, string>): XliffFile {
  const entries = Object.entries(chrome);
  return {
    original: CHROME_FILE,
    datatype: 'x-json',
    props: [['source_hash', createHash('sha256').update(JSON.stringify(entries)).digest('hex')]],
    skeleton: null,
    notes: ['Interface strings. Keep {placeholders} and %s exactly as they are.'],
    units: entries.map(([key, value]) => asUnit(`chrome.${key}`, parsePlain(value), [`Interface string "${key}"`])),
  };
}

export function buildLocaleDocument(localeCode: string, pages: readonly SourcePage[], chrome: Record<string, string> | null): XliffDocument {
  const locale = findLocale(localeCode);
  return {
    sourceLanguage: SOURCE_LANGUAGE,
    targetLanguage: locale.xliffLanguage,
    files: [...pages.map((page) => page.xliff), ...(chrome ? [chromeFile(chrome)] : [])],
  };
}

/** Writes `<code>.xlf` for each locale to `outDir`; returns the paths written. */
export function exportXliff(input: ExportInput, outDir: string, localeCodes: readonly string[] = BATCH_LOCALES.map((l) => l.code)): string[] {
  for (const code of localeCodes) findLocale(code);
  const pages = loadSourcePages(input.contentDir);
  mkdirSync(outDir, { recursive: true });
  return localeCodes.map((code) => {
    const target = path.join(outDir, `${code}.xlf`);
    writeFileAtomic(target, buildXliff(buildLocaleDocument(code, pages, input.chrome)));
    return target;
  });
}
