import { describe, it, expect, beforeEach } from 'vitest';
import type Database from 'better-sqlite3';
import { createMigratedDb } from '../helpers/migrated-db.ts';
import { ConsentCountService, isConsentChoiceAnswer } from '../../src/services/consent-counts.service.ts';

type Row = { day: string; choice: string; count: number };

describe('isConsentChoiceAnswer', () => {
  it('accepts only the counted values', () => {
    for (const value of ['shown', 'both', 'analytics', 'advertising', 'none']) expect(isConsentChoiceAnswer(value)).toBe(true);
    expect(isConsentChoiceAnswer('accepted')).toBe(true);
    expect(isConsentChoiceAnswer('rejected')).toBe(true);
    for (const value of ['ACCEPTED', 'yes', '', null, undefined, 1, true, {}]) {
      expect(isConsentChoiceAnswer(value)).toBe(false);
    }
  });
});

describe('ConsentCountService', () => {
  let db: InstanceType<typeof Database>;
  let service: ConsentCountService;
  const rows = () => db.prepare('SELECT day, choice, count FROM consent_choice_counts ORDER BY day, choice').all() as Row[];

  beforeEach(() => {
    db = createMigratedDb();
    service = new ConsentCountService(db);
  });

  it('keeps one count per UTC day and answer, and nothing else', () => {
    const dayOne = Date.UTC(2026, 11, 2, 23, 59, 59);
    const dayTwo = Date.UTC(2026, 11, 3, 0, 0, 1);
    service.record('accepted', dayOne);
    service.record('accepted', dayOne);
    service.record('rejected', dayOne);
    service.record('rejected', dayTwo);
    expect(rows()).toEqual([
      { day: '2026-12-02', choice: 'accepted', count: 2 },
      { day: '2026-12-02', choice: 'rejected', count: 1 },
      { day: '2026-12-03', choice: 'rejected', count: 1 },
    ]);
    const columns = (db.prepare('PRAGMA table_info(consent_choice_counts)').all() as { name: string }[]).map((c) => c.name);
    expect(columns).toEqual(['day', 'choice', 'count']);
  });

  it('counts on the current day by default', () => {
    service.record('rejected');
    expect(rows()).toEqual([{ day: new Date().toISOString().slice(0, 10), choice: 'rejected', count: 1 }]);
  });

  it('refuses an answer the table does not know', () => {
    expect(() => service.record('maybe' as never, 0)).toThrow();
  });
});
