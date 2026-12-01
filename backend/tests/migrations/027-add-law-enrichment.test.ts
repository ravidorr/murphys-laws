import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATION_SQL = readFileSync(
  join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations', '027_add_law_enrichment.sql'),
  'utf8'
);

const GREY_TEXT = 'Any sufficiently advanced incompetence is indistinguishable from malice.';
const HANLON_TEXT = 'Never attribute to malice that which is adequately explained by stupidity.';

type Db = ReturnType<typeof createMigratedDb>;

interface AnnotationRow {
  law_id: number;
  origin_status: string | null;
  origin_summary: string | null;
  origin_caveat: string | null;
  earliest_known: string | null;
  sources: string | null;
  source_url: string;
  reviewed_at: string;
}

describe('migration 027: law enrichment', () => {
  let db: Db;
  let nextId = 200000;

  const addLaw = (text: string, status = 'published'): number => {
    const id = nextId++;
    db.prepare('INSERT INTO laws (id, text, status, first_seen_file_path) VALUES (?, ?, ?, ?)').run(id, text, status, `law-${id}.md`);
    return id;
  };
  const annotation = (lawId: number): AnnotationRow | undefined =>
    db.prepare('SELECT * FROM law_annotations WHERE law_id = ?').get(lawId) as AnnotationRow | undefined;

  beforeEach(() => {
    db = createMigratedDb({ before: '027' });
    // The archive import (migration 007) already holds a Grey's law. Remove the two pilot laws so each test sets up its own.
    db.prepare('DELETE FROM laws WHERE text IN (?, ?)').run(GREY_TEXT, HANLON_TEXT);
    db.prepare('DELETE FROM law_annotations WHERE law_id NOT IN (SELECT id FROM laws)').run();
  });
  afterEach(() => { db.close(); });

  it('adds the five optional origin columns and leaves the existing annotations as they were', () => {
    const lawId = addLaw('Reviewed law text here.');
    db.prepare("INSERT INTO law_annotations VALUES (?, 'E', 'P', 'S', 'https://example.com/s', '2026-07-21')").run(lawId);

    db.exec(MIGRATION_SQL);

    const columns = (db.prepare("SELECT name FROM pragma_table_info('law_annotations')").all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual([
      'law_id', 'explanation', 'practical_example', 'source_label', 'source_url', 'reviewed_at',
      'origin_status', 'origin_summary', 'origin_caveat', 'earliest_known', 'sources'
    ]);
    expect(annotation(lawId)).toMatchObject({ origin_status: null, origin_summary: null, origin_caveat: null, earliest_known: null, sources: null });
  });

  it('accepts only the three origin statuses, and only sources that are JSON', () => {
    db.exec(MIGRATION_SQL);
    const lawId = addLaw('Another reviewed law text.');
    const insert = (status: string | null, sources: string | null) =>
      db.prepare("INSERT INTO law_annotations (law_id, explanation, practical_example, source_label, source_url, reviewed_at, origin_status, sources) VALUES (?, 'E', 'P', 'S', 'https://example.com/s', '2026-12-01', ?, ?)").run(lawId, status, sources);

    for (const status of ['documented', 'disputed', 'unknown', null]) {
      db.prepare('DELETE FROM law_annotations WHERE law_id = ?').run(lawId);
      expect(() => insert(status, '[]')).not.toThrow();
    }
    expect(() => insert('verified', null)).toThrow(/CHECK constraint/);
    db.prepare('DELETE FROM law_annotations WHERE law_id = ?').run(lawId);
    expect(() => insert('unknown', 'not json')).toThrow(/CHECK constraint/);
  });

  it('annotates Grey\'s law and Hanlon\'s razor by their text, with labelled https sources', () => {
    const grey = addLaw(GREY_TEXT);
    const hanlon = addLaw(HANLON_TEXT);
    const other = addLaw('Some other law that nobody has researched.');

    db.exec(MIGRATION_SQL);

    expect(annotation(grey)).toMatchObject({ origin_status: 'unknown', earliest_known: null, reviewed_at: '2026-12-01' });
    expect(annotation(hanlon)).toMatchObject({ origin_status: 'documented', reviewed_at: '2026-12-01' });
    expect(annotation(hanlon)?.earliest_known).toContain('Heinlein');
    expect(annotation(hanlon)?.origin_summary).toContain('Robert J. Hanlon');
    expect(annotation(other)).toBeUndefined();

    for (const lawId of [grey, hanlon]) {
      const row = annotation(lawId)!;
      expect(row.source_url).toMatch(/^https:\/\//);
      const sources = JSON.parse(row.sources!) as Array<{ label: string; url: string; supports: string }>;
      expect(sources.length).toBeGreaterThanOrEqual(2);
      for (const source of sources) {
        expect(source.label).not.toBe('');
        expect(source.supports).not.toBe('');
        expect(source.url).toMatch(/^https:\/\//);
      }
    }
  });

  const count = () => (db.prepare('SELECT COUNT(*) AS n FROM law_annotations').get() as { n: number }).n;

  it('skips a law that is not published', () => {
    addLaw(GREY_TEXT, 'in_review');
    addLaw(HANLON_TEXT, 'rejected');
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before);
  });

  it('skips a law that the database does not have', () => {
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before);
  });

  it('skips a law that two published laws share, and still annotates the other one', () => {
    addLaw(HANLON_TEXT);
    addLaw(HANLON_TEXT);
    const grey = addLaw(GREY_TEXT);
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before + 1);
    expect(annotation(grey)?.origin_status).toBe('unknown');
  });

  it('annotates the Grey\'s law that the archive import creates, and adds exactly one annotation', () => {
    const fresh = createMigratedDb({ before: '027' });
    try {
      const before = (fresh.prepare('SELECT COUNT(*) AS n FROM law_annotations').get() as { n: number }).n;
      fresh.exec(MIGRATION_SQL);
      const after = (fresh.prepare('SELECT COUNT(*) AS n FROM law_annotations').get() as { n: number }).n;
      expect(after).toBe(before + 1);
      const grey = fresh.prepare('SELECT a.origin_status FROM law_annotations a JOIN laws l ON l.id = a.law_id WHERE l.text = ?').get(GREY_TEXT) as { origin_status: string };
      expect(grey.origin_status).toBe('unknown');
    } finally {
      fresh.close();
    }
  });

  it('replaces an editorial note that one of the two laws already has', () => {
    const hanlon = addLaw(HANLON_TEXT);
    db.prepare("INSERT INTO law_annotations (law_id, explanation, practical_example, source_label, source_url, reviewed_at) VALUES (?, 'Hand-written', 'Hand-written', 'Old source', 'https://example.com/old', '2026-01-01')").run(hanlon);

    db.exec(MIGRATION_SQL);

    expect(annotation(hanlon)).toMatchObject({ origin_status: 'documented', reviewed_at: '2026-12-01', source_url: 'https://quoteinvestigator.com/2016/12/30/not-malice/' });
  });

  it('is part of the full migration set', () => {
    const full = createMigratedDb();
    try {
      const columns = (full.prepare("SELECT name FROM pragma_table_info('law_annotations')").all() as { name: string }[]).map((c) => c.name);
      expect(columns).toContain('origin_status');
      expect(columns).toContain('sources');
    } finally {
      full.close();
    }
  });
});
