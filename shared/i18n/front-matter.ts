/**
 * Front matter of a translated page (shared/content-i18n/<code>/<file>.md). One schema, shared by the check
 * script, the static site generator and the XLIFF import:
 *
 *   locale, slug, source_file, source_hash, source_version, translated_by, reviewed_by (pending | name),
 *   reviewed_on (YYYY-MM-DD or empty), native_reviewed_by and native_reviewed_on (the native speaker who read the page;
 *   optional, required once the locale is live), title, description
 *
 * reviewed_by stays the translation service's own QA; the native reader is recorded beside it, never instead of it.
 */

export const FRONT_MATTER_FIELDS = [
  'locale', 'slug', 'source_file', 'source_hash', 'source_version',
  'translated_by', 'reviewed_by', 'reviewed_on', 'native_reviewed_by', 'native_reviewed_on', 'title', 'description'
] as const;

/** Fields that may be empty; every other field must carry a value. */
export const OPTIONAL_FRONT_MATTER_FIELDS: readonly string[] = ['reviewed_on', 'native_reviewed_by', 'native_reviewed_on'];

export type FrontMatterField = typeof FRONT_MATTER_FIELDS[number];
/** The native reader's fields are left out of a page that has none, so a draft page carries no empty lines for them. */
export type TranslationFrontMatter = Record<Exclude<FrontMatterField, 'native_reviewed_by' | 'native_reviewed_on'>, string> &
  Partial<Record<'native_reviewed_by' | 'native_reviewed_on', string>>;

export interface ParsedDocument {
  /** Every key found, including unknown ones, so a check can report them. */
  data: Record<string, string>;
  body: string;
  /** False when the document does not open with a front matter block. */
  hasFrontMatter: boolean;
}

function unquote(value: string): string {
  const quote = value[0];
  if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) {
    const inner = value.slice(1, -1);
    return quote === '"' ? inner.replace(/\\(["\\])/g, '$1') : inner.replace(/''/g, "'");
  }
  return value;
}

export function parseFrontMatter(raw: string): ParsedDocument {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (!match) return { data: {}, body: text, hasFrontMatter: false };
  const data: Record<string, string> = {};
  for (const line of match[1]!.split('\n')) {
    const entry = line.match(/^([A-Za-z_][\w-]*):[ \t]*(.*)$/);
    if (entry) data[entry[1]!] = unquote(entry[2]!.trim());
  }
  return { data, body: text.slice(match[0].length), hasFrontMatter: true };
}

/** A front matter value, quoted when a plain one would be misread (a comment start, a trailing colon, a reserved word). */
export function quoteIfNeeded(value: string): string {
  return value === '' || /^[\s'"[{>|*&!%@`#-]|[:#]\s|\s#|:$|\s$|^(?:true|false|null|yes|no|~)$/i.test(value) || /\n/.test(value)
    ? `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')}"`
    : value;
}

/** Writes the front matter block for a translated page in the schema's field order. */
export function serializeFrontMatter(data: TranslationFrontMatter): string {
  const lines = FRONT_MATTER_FIELDS.flatMap((field) => {
    const value = data[field];
    if (value === undefined) return [];
    return [value === '' ? `${field}:` : `${field}: ${quoteIfNeeded(value)}`];
  });
  return `---\n${lines.join('\n')}\n---\n`;
}
