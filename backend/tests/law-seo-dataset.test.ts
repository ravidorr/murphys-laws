import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { buildUniqueLawSeo, type LawSeoInput } from '../../shared/modules/law-seo.ts';

// The law pages' title and description limits, pinned over every published law of the archive as `npm run build:db`
// builds it (backend/murphys.db, read-only). `npm run ci:backend` builds the database before its tests, so CI always
// runs this; elsewhere it is skipped until the database exists.
const DB_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../murphys.db');
const haveDatabase = existsSync(DB_PATH);

function publishedLaws(): LawSeoInput[] {
  const db = new Database(DB_PATH, { readonly: true });
  try {
    return db.prepare("SELECT id, title, text FROM laws WHERE status = 'published' ORDER BY id").all() as LawSeoInput[];
  } finally {
    db.close();
  }
}

describe('law page title and description over the whole archive', () => {
  it.runIf(!haveDatabase && Boolean(process.env['CI']))('has the database it needs in CI', () => {
    expect(haveDatabase).toBe(true);
  });

  describe.runIf(haveDatabase)('every published law', () => {
    // Vitest runs a skipped suite's callback while collecting tests, so do not open a missing database here
    const laws = haveDatabase ? publishedLaws() : [];
    const seoById = buildUniqueLawSeo(laws);
    const all = [...seoById.values()];

    it('covers the archive', () => {
      // A truncated database must not pass: the archive holds well over 2,000 published laws
      expect(laws.length).toBeGreaterThan(2000);
      expect(seoById.size).toBe(laws.length);
    });

    it('keeps every title within 55 characters and every description within 120', () => {
      expect(all.filter((seo) => seo.title.length > 55).map((seo) => seo.title)).toEqual([]);
      expect(all.filter((seo) => seo.description.length > 120).map((seo) => seo.description)).toEqual([]);
      expect(all.filter((seo) => seo.title.trim() === '' || seo.description.trim() === '')).toEqual([]);
    });

    it('gives every law its own title and its own description', () => {
      expect(new Set(all.map((seo) => seo.title)).size).toBe(laws.length);
      expect(new Set(all.map((seo) => seo.description)).size).toBe(laws.length);
    });

    it('never ends a cut on punctuation, an unclosed bracket or quote, or a space before the ellipsis', () => {
      // A law whose own text ends in an ellipsis is shown as written, not cut by us
      const cuts = laws
        .filter((law) => !/\.\.\.["')]?\s*$/.test(law.text ?? ''))
        .flatMap((law) => [seoById.get(String(law.id))!.title, seoById.get(String(law.id))!.description])
        .filter((value) => value.endsWith('...'));
      expect(cuts.length).toBeGreaterThan(0);
      for (const cut of cuts) {
        const kept = cut.slice(0, -3);
        expect(kept, cut).not.toMatch(/[\s.,;:!?([{"'\u201C\u2018\u2013\u2014-]$/);
        expect(kept.split(' ').pop(), cut).not.toMatch(/^(?:a|an|the|of|to|and|or|but|in|on|at|for|with|by|from|into|as|than|that|is|are|was|will|can)$/i);
        expect(kept.split('(').length, cut).toBeLessThanOrEqual(kept.split(')').length);
        expect((kept.match(/"/g) ?? []).length % 2, cut).toBe(0);
      }
    });

    it('leaves no trace of the old category tail', () => {
      expect(all.filter((seo) => /category\.$|Law from the/.test(seo.description) && seo.description !== "A Murphy's Law from the Murphy's Law Archive.")).toEqual([]);
    });

    // On 2025-12-03 the database builds 65 id-tagged titles and 44 id-tagged descriptions of 2,465; the bounds are 3% and 2%
    it('uses the id disambiguator on few laws and keeps the site name where it fits', () => {
      expect(all.filter((seo) => / #\d+(?: - Murphy's Law Archive)?$/.test(seo.title)).length).toBeLessThan(laws.length * 0.03);
      expect(all.filter((seo) => / \(Law #\d+\)$/.test(seo.description)).length).toBeLessThan(laws.length * 0.02);
      expect(all.some((seo) => seo.title.endsWith(" - Murphy's Law Archive"))).toBe(true);
    });
  });
});
