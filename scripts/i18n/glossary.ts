import { readFileSync } from 'node:fs';
import { load } from 'js-yaml';
import { BATCH_LOCALES } from './locales.ts';

export type TermStatus = 'confirmed' | 'needs-confirmation';

export interface GlossaryTerm {
  id: string;
  en: string;
  context: string;
  translations: Record<string, { text?: string; status: TermStatus }>;
}

export interface Glossary {
  doNotTranslate: string[];
  terms: GlossaryTerm[];
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads and validates `glossary.yml`. Every term must say something about every batch locale. */
export function loadGlossary(file: string): Glossary {
  const raw = load(readFileSync(file, 'utf8'));
  if (!isRecord(raw) || !Array.isArray(raw.do_not_translate) || !Array.isArray(raw.terms)) {
    throw new Error(`${file}: expected "do_not_translate" and "terms" lists`);
  }
  if (!raw.do_not_translate.every((name: unknown) => typeof name === 'string' && name.trim() !== '')) {
    throw new Error(`${file}: every do_not_translate entry must be a non-empty string`);
  }
  const doNotTranslate = raw.do_not_translate as string[];
  const terms = raw.terms.map((entry: unknown): GlossaryTerm => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.en !== 'string' || !isRecord(entry.translations)) {
      throw new Error(`${file}: every term needs "id", "en" and "translations"`);
    }
    const translations: GlossaryTerm['translations'] = {};
    for (const { code } of BATCH_LOCALES) {
      const item = entry.translations[code];
      if (!isRecord(item) || (item.status !== 'confirmed' && item.status !== 'needs-confirmation')) {
        throw new Error(`${file}: term "${entry.id}" has no valid status for locale "${code}"`);
      }
      if (item.status === 'confirmed' && (typeof item.text !== 'string' || item.text.trim() === '')) {
        throw new Error(`${file}: term "${entry.id}" is confirmed for "${code}" but has no text`);
      }
      translations[code] = typeof item.text === 'string' ? { text: item.text, status: item.status } : { status: item.status };
    }
    return { id: entry.id, en: entry.en, context: typeof entry.context === 'string' ? entry.context : '', translations };
  });
  const ids = terms.map((term) => term.id);
  const duplicate = ids.find((id, at) => ids.indexOf(id) !== at);
  if (duplicate) throw new Error(`${file}: term id "${duplicate}" appears more than once`);
  return { doNotTranslate, terms };
}

const csvCell = (value: string): string => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** One row per term and locale, plus one per do-not-translate name and locale (target = source). */
export function glossaryCsv(glossary: Glossary): string {
  const rows: string[][] = [['term_id', 'source_en', 'locale', 'target', 'status', 'note']];
  for (const term of glossary.terms) {
    for (const { code } of BATCH_LOCALES) {
      const item = term.translations[code]!;
      rows.push([term.id, term.en, code, item.text ?? '', item.status, term.context]);
    }
  }
  for (const name of glossary.doNotTranslate) {
    for (const { code } of BATCH_LOCALES) rows.push(['do-not-translate', name, code, name, 'do-not-translate', 'Keep exactly as written']);
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}

/** The glossary as prompt text for one locale. */
export function glossaryPrompt(glossary: Glossary, localeCode: string): string {
  const lines = ['Do not translate (keep exactly as written):', ...glossary.doNotTranslate.map((name) => `- ${name}`), '', 'Fixed renderings:'];
  for (const term of glossary.terms) {
    const item = term.translations[localeCode];
    const text = item?.text;
    if (text) lines.push(`- ${term.en} => ${text}${item.status === 'needs-confirmation' ? ' (proposal: use it, the reviewer will confirm)' : ''}`);
    else lines.push(`- ${term.en} => no fixed rendering yet; translate it consistently (${term.context})`);
  }
  return lines.join('\n');
}
