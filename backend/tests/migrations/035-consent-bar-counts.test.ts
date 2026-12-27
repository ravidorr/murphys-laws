import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONSENT_COUNT_VALUES, ConsentCountService } from '../../src/services/consent-counts.service.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATIONS_DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations');
const MIGRATION_SQL = readFileSync(join(MIGRATIONS_DIR, '035_consent_bar_counts.sql'), 'utf8');

describe('migration 035: count consent bar showings and the groups a first answer allowed', () => {
  let db: ReturnType<typeof createMigratedDb>;
  const rows = () => db.prepare('SELECT day, choice, count FROM consent_choice_counts ORDER BY day, choice').all();
  const insert = (day: string, choice: string, count: number) =>
    db.prepare('INSERT INTO consent_choice_counts (day, choice, count) VALUES (?, ?, ?)').run(day, choice, count);

  beforeEach(() => { db = createMigratedDb({ before: '035' }); });
  afterEach(() => { db.close(); });

  it('keeps the rows counted before it', () => {
    insert('2026-12-20', 'accepted', 13);
    insert('2026-12-20', 'rejected', 4);
    insert('2026-12-21', 'accepted', 7);
    const before = rows();
    db.exec(MIGRATION_SQL);
    expect(rows()).toEqual(before);
  });

  it('then records every value the API accepts and still rejects any other', () => {
    db.exec(MIGRATION_SQL);
    const service = new ConsentCountService(db);
    CONSENT_COUNT_VALUES.forEach((choice) => service.record(choice, Date.UTC(2026, 11, 27)));
    expect(rows()).toHaveLength(CONSENT_COUNT_VALUES.length);
    expect(() => insert('2026-12-27', 'maybe', 1)).toThrow(/CHECK constraint/);
  });
});
