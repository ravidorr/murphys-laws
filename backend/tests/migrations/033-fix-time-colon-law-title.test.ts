import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATIONS_DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations');
const MIGRATION_SQL = readFileSync(join(MIGRATIONS_DIR, '033_fix_time_colon_law_title.sql'), 'utf8');

type Db = ReturnType<typeof createMigratedDb>;

const CUT_TITLE = 'In designing any type of construction, no overall dimension can be totaled correctly after 4';
const CUT_TEXT = '30 p.m. on Friday.';
const FULL_TEXT = 'In designing any type of construction, no overall dimension can be totaled correctly after 4:30 p.m. on Friday.';
const SLUG = 'in-designing-any-type-of-construction-no-overall-dimension';

const insertLaw = (db: Db, id: number, title: string | null, text: string, slug: string | null = null): void => {
  db.prepare('INSERT INTO laws (id, slug, title, text, status, first_seen_file_path) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, slug, title, text, 'published', `${id}.md`);
};
const row = (db: Db, id: number): { title: string | null; text: string; slug: string | null } =>
  db.prepare('SELECT title, text, slug FROM laws WHERE id = ?').get(id) as { title: string | null; text: string; slug: string | null };

const OFFICE_CASES = [
  {
    title: 'Your security guard will insist you leave by 7',
    cut: '00 on the day you must stay till 10:00 to meet an important deadline. Sent by Indian Dreamer.',
    full: 'Your security guard will insist you leave by 7:00 on the day you must stay till 10:00 to meet an important deadline. Sent by Indian Dreamer.',
  },
  {
    title: 'After a hard day of work, when starting your car at 11',
    cut: "00 pm to leave the office, you'll realize you've run out of gas. Sent by Indian Dreamer.",
    full: "After a hard day of work, when starting your car at 11:00 pm to leave the office, you'll realize you've run out of gas. Sent by Indian Dreamer.",
  },
];

const ALL_CASES = [{ title: CUT_TITLE, cut: CUT_TEXT, full: FULL_TEXT }, ...OFFICE_CASES];

describe('migration 033: restore the laws cut at the colon of a time', () => {
  let db: Db;

  beforeEach(() => { db = createMigratedDb({ before: '033' }); });
  afterEach(() => { db.close(); });

  it('clears the title, restores the full sentence and keeps the slug', () => {
    insertLaw(db, 100001, CUT_TITLE, CUT_TEXT, SLUG);
    db.exec(MIGRATION_SQL);
    expect(row(db, 100001)).toEqual({ title: null, text: FULL_TEXT, slug: SLUG });
  });

  it.each(OFFICE_CASES)('restores the office law cut after "$title"', ({ title, cut, full }) => {
    insertLaw(db, 100001, title, cut, 'office-law');
    db.exec(MIGRATION_SQL);
    expect(row(db, 100001)).toEqual({ title: null, text: full, slug: 'office-law' });
  });

  it('keeps the full-text index in step', () => {
    insertLaw(db, 100001, CUT_TITLE, CUT_TEXT);
    db.exec(MIGRATION_SQL);
    const hits = (term: string): number[] =>
      (db.prepare('SELECT rowid FROM laws_fts WHERE laws_fts MATCH ?').all(term) as Array<{ rowid: number }>).map((r) => r.rowid);
    expect(hits('"p.m. on Friday"')).toEqual([100001]);
    expect(hits('dimension')).toEqual([100001]);
  });

  it('leaves other laws alone, including one that only shares the title or the text', () => {
    insertLaw(db, 100001, CUT_TITLE, 'Some other ending.');
    insertLaw(db, 100002, 'Another title', CUT_TEXT);
    insertLaw(db, 100003, null, FULL_TEXT);
    db.exec(MIGRATION_SQL);
    expect(row(db, 100001)).toMatchObject({ title: CUT_TITLE, text: 'Some other ending.' });
    expect(row(db, 100002)).toMatchObject({ title: 'Another title', text: CUT_TEXT });
    expect(row(db, 100003)).toMatchObject({ title: null, text: FULL_TEXT });
  });

  it.each(ALL_CASES)('leaves a law with the cut title but another text alone: $title', ({ title }) => {
    insertLaw(db, 100001, title, 'Some other ending.');
    db.exec(MIGRATION_SQL);
    expect(row(db, 100001)).toMatchObject({ title, text: 'Some other ending.' });
  });

  it.each(ALL_CASES)('leaves a law with the cut text but another title alone: $cut', ({ cut }) => {
    insertLaw(db, 100001, 'Another title', cut);
    db.exec(MIGRATION_SQL);
    expect(row(db, 100001)).toMatchObject({ title: 'Another title', text: cut });
  });

  it('applies to a database without the laws', () => {
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
  });

  it('is safe to run twice: the second run changes nothing', () => {
    ALL_CASES.forEach(({ title, cut }, i) => insertLaw(db, 100001 + i, title, cut));
    db.exec(MIGRATION_SQL);
    const snapshot = (): unknown => db.prepare('SELECT id, title, text, slug, updated_at FROM laws ORDER BY id').all();
    const after = snapshot();
    db.exec(MIGRATION_SQL);
    expect(snapshot()).toEqual(after);
    ALL_CASES.forEach(({ full }, i) => expect(row(db, 100001 + i)).toMatchObject({ title: null, text: full }));
  });
});
