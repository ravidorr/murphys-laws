import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '../../scripts/migration-runner.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATIONS_DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations');
const MIGRATION_FILE = '032_delete_orphan_law_categories.sql';
const MIGRATION_SQL = readFileSync(join(MIGRATIONS_DIR, MIGRATION_FILE), 'utf8');

type Db = ReturnType<typeof createMigratedDb>;

const insertLaw = (db: Db, id: number): void => {
  db.prepare('INSERT INTO laws (id, text, status, first_seen_file_path) VALUES (?, ?, ?, ?)').run(id, `Law ${id} text goes here.`, 'published', `${id}.md`);
};
// A category the migrations do not seed, so the tests own it.
const CATEGORY_ID = 900001;
const insertCategory = (db: Db): void => {
  db.prepare('INSERT INTO categories (id, title, slug) VALUES (?, ?, ?)').run(CATEGORY_ID, 'Test category', 'test-category');
};
const link = (db: Db, lawId: number, categoryId: number, position: number): void => {
  db.prepare('INSERT INTO law_categories (law_id, category_id, position) VALUES (?, ?, ?)').run(lawId, categoryId, position);
};
const links = (db: Db): string[] =>
  (db.prepare('SELECT law_id, category_id, position FROM law_categories ORDER BY id').all() as Array<{ law_id: number; category_id: number; position: number }>)
    .map((r) => `${r.law_id}/${r.category_id}/${r.position}`);

describe('migration 032: delete orphan law_categories', () => {
  let db: Db;

  beforeEach(() => {
    db = createMigratedDb({ before: '032' });
    // Orphans come from deletes made through the sqlite3 CLI, which does not enforce foreign keys; better-sqlite3 enforces
    // them by default, so turn them off to build the same state.
    db.exec('PRAGMA foreign_keys = OFF');
    insertCategory(db);
  });
  afterEach(() => { db.close(); });

  it('deletes a category link whose law is missing', () => {
    link(db, 100001, CATEGORY_ID, 3);
    db.exec(MIGRATION_SQL);
    expect(links(db)).toEqual([]);
  });

  it('keeps links of existing laws, whatever their status, and leaves the laws alone', () => {
    insertLaw(db, 100001);
    insertLaw(db, 100002);
    db.prepare("UPDATE laws SET status = 'rejected' WHERE id = 100002").run();
    link(db, 100001, CATEGORY_ID, 1);
    link(db, 100002, CATEGORY_ID, 2);
    link(db, 100009, CATEGORY_ID, 3); // an orphan next to the valid rows
    db.exec(MIGRATION_SQL);
    expect(links(db)).toEqual([`100001/${CATEGORY_ID}/1`, `100002/${CATEGORY_ID}/2`]);
    expect((db.prepare('SELECT COUNT(*) AS n FROM laws WHERE id IN (100001, 100002)').get() as { n: number }).n).toBe(2);
  });

  it('applies to an empty table', () => {
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
    expect(links(db)).toEqual([]);
  });

  it('is safe to run twice: the second run changes nothing', () => {
    insertLaw(db, 100001);
    link(db, 100001, CATEGORY_ID, 1);
    link(db, 100008, CATEGORY_ID, 2); // orphan
    db.exec(MIGRATION_SQL);
    const afterFirst = links(db);
    expect(afterFirst).toEqual([`100001/${CATEGORY_ID}/1`]);
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
    expect(links(db)).toEqual(afterFirst);
  });
});

// Production applies migrations through the real runner: the sqlite3 CLI, wrapped in the runner's own transaction, with
// foreign keys not enforced. This applies 032 that way, on a database already migrated up to 031.
describe('migration 032 through the migration runner', () => {
  let directory: string;
  let migrationsDir: string;
  let dbFile: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'migration-032-test-'));
    migrationsDir = join(directory, 'migrations');
    mkdirSync(migrationsDir);
    dbFile = join(directory, 'test.db');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && f < MIGRATION_FILE)) {
      copyFileSync(join(MIGRATIONS_DIR, file), join(migrationsDir, file));
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it('removes only the orphans, records itself, and is skipped on the next run', () => {
    migrate(dbFile, migrationsDir);

    const seed = new Database(dbFile);
    seed.pragma('foreign_keys = OFF');
    insertCategory(seed);
    insertLaw(seed, 100001);
    link(seed, 100001, CATEGORY_ID, 1);
    link(seed, 100003, CATEGORY_ID, 2);
    link(seed, 100004, CATEGORY_ID, 3);
    seed.close();

    copyFileSync(join(MIGRATIONS_DIR, MIGRATION_FILE), join(migrationsDir, MIGRATION_FILE));
    migrate(dbFile, migrationsDir);
    migrate(dbFile, migrationsDir);

    const check = new Database(dbFile, { readonly: true });
    try {
      expect(links(check)).toEqual([`100001/${CATEGORY_ID}/1`]);
      const applied = (check.prepare('SELECT filename FROM schema_migrations WHERE filename = ?').all(MIGRATION_FILE) as Array<{ filename: string }>);
      expect(applied).toHaveLength(1);
    } finally {
      check.close();
    }
  });
});
