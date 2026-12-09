import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DELETE_MERGED_LAW_SQL } from '../../scripts/merge-laws-sql.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MERGED_AWAY = 100001;
const KEPT = 100002;
const CATEGORY_ID = 900001;

// review-laws.ts runs its SQL through the sqlite3 CLI, whose connections start with foreign keys off. These tests run the
// real CLI against a file database so they prove what the script does, not what better-sqlite3 would do.
describe('DELETE_MERGED_LAW_SQL', () => {
  let directory: string;
  let dbFile: string;

  const count = (table: string, lawId: number): number => {
    const column = table === 'laws' ? 'id' : table === 'law_relations' ? 'from_law_id' : 'law_id';
    const rows = JSON.parse(
      execFileSync('sqlite3', ['-json', '-readonly', dbFile, `SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ${lawId}`], { encoding: 'utf8' })
    ) as Array<{ n: number }>;
    return rows[0].n;
  };
  const run = (sql: string): void => {
    execFileSync('sqlite3', ['-json', dbFile, sql.replace('?', String(MERGED_AWAY))], { encoding: 'utf8' });
  };

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'merge-laws-sql-test-'));
    dbFile = join(directory, 'test.db');
    const db = createMigratedDb({ path: dbFile });
    db.exec(`
      INSERT INTO categories (id, title, slug) VALUES (${CATEGORY_ID}, 'Test category', 'test-category');
      INSERT INTO laws (id, text, status, first_seen_file_path) VALUES (${MERGED_AWAY}, 'Merged away law text.', 'published', 'a.md');
      INSERT INTO laws (id, text, status, first_seen_file_path) VALUES (${KEPT}, 'Kept law text goes here.', 'published', 'b.md');
      INSERT INTO law_categories (law_id, category_id, position) VALUES (${MERGED_AWAY}, ${CATEGORY_ID}, 1), (${KEPT}, ${CATEGORY_ID}, 2);
      INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (${MERGED_AWAY}, ${KEPT}, 'COROLLARY_OF');
    `);
    db.close();
  });
  afterEach(() => { rmSync(directory, { recursive: true, force: true }); });

  it('control: a plain DELETE through the CLI leaves the orphans the issue describes', () => {
    run('DELETE FROM laws WHERE id = ?');
    expect(count('laws', MERGED_AWAY)).toBe(0);
    expect(count('law_categories', MERGED_AWAY)).toBe(1);
    expect(count('law_relations', MERGED_AWAY)).toBe(1);
  });

  it('deletes the law and cascades to its category links and relations', () => {
    run(DELETE_MERGED_LAW_SQL);
    expect(count('laws', MERGED_AWAY)).toBe(0);
    expect(count('law_categories', MERGED_AWAY)).toBe(0);
    expect(count('law_relations', MERGED_AWAY)).toBe(0);
  });

  it('leaves the kept law and its category link alone', () => {
    run(DELETE_MERGED_LAW_SQL);
    expect(count('laws', KEPT)).toBe(1);
    expect(count('law_categories', KEPT)).toBe(1);
  });
});
