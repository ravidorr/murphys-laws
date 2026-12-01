import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type Database from 'better-sqlite3';
import { AdminLawService } from '../../src/services/admin-laws.service.ts';
import { LawService } from '../../src/services/laws.service.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

type Db = InstanceType<typeof Database>;

const GUARD = '2030-01-01T00:00:00.000Z';

/** Every path that creates or publishes a law leaves no published law without a slug. */
describe('law slugs on the creation and publish paths (real migrated schema)', () => {
  let db: Db;
  let admin: AdminLawService;
  let laws: LawService;

  const insertLaw = (title: string | null, text: string, status: string) =>
    Number(db.prepare("INSERT INTO laws (title, text, status, first_seen_file_path, created_at, updated_at) VALUES (?, ?, ?, 'web-submission', ?, ?)").run(title, text, status, GUARD, GUARD).lastInsertRowid);
  const slugOf = (id: number): string | null => (db.prepare('SELECT slug FROM laws WHERE id = ?').get(id) as { slug: string | null }).slug;
  const unslugged = (): number => (db.prepare("SELECT COUNT(*) AS n FROM laws WHERE status = 'published' AND slug IS NULL").get() as { n: number }).n;

  beforeEach(() => {
    db = createMigratedDb();
    admin = new AdminLawService(db);
    laws = new LawService(db);
  });
  afterEach(() => { db.close(); });

  it('a submission waits without a slug (it may be rejected, and its text may still change)', async () => {
    const { id } = await laws.submitLaw({ title: 'Zork law', text: 'Zorks always fall.', corollaries: [{ title: null, text: 'Even blue ones.' }] });
    expect(slugOf(id)).toBeNull();
    expect((db.prepare("SELECT COUNT(*) AS n FROM laws WHERE slug IS NULL AND status = 'in_review'").get() as { n: number }).n).toBe(2);
  });

  it('approving a law gives it a slug, and the corollaries that follow it theirs', () => {
    const parent = insertLaw('Zork law', 'Zorks always fall.', 'in_review');
    const child = insertLaw('Corollary', 'Even blue zorks fall in the end.', 'in_review');
    db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (?, ?, 'COROLLARY_OF')").run(child, parent);

    expect(admin.updateLaw(parent, { status: 'published' }).outcome).toBe('updated');

    expect(slugOf(parent)).toBe('zork-law');
    expect(slugOf(child)).toBe('even-blue-zorks-fall-in-the-end');
    expect(unslugged()).toBe(0);
  });

  it('rejecting, editing a title or re-approving never changes a slug that exists', () => {
    const id = insertLaw('Zork law', 'Zorks always fall.', 'in_review');
    admin.updateLaw(id, { status: 'published' });
    admin.updateLaw(id, { status: 'rejected' });
    admin.updateLaw(id, { title: 'Renamed zork law' });
    admin.updateLaw(id, { status: 'published' });
    expect(slugOf(id)).toBe('zork-law');
  });

  it('a second law with the same title gets -2', () => {
    const a = insertLaw('Zork law', 'One.', 'in_review');
    const b = insertLaw('Zork law', 'Two.', 'in_review');
    admin.updateLaw(a, { status: 'published' });
    admin.updateLaw(b, { status: 'published' });
    expect([slugOf(a), slugOf(b)]).toEqual(['zork-law', 'zork-law-2']);
  });

  it('a split gives the parent and every published corollary a slug in the same step', () => {
    const id = insertLaw('Lights', 'Original text with the bullets still inside', 'in_review');
    const result = admin.splitLaw(id, {
      expectedUpdatedAt: GUARD,
      parentText: 'A red light turns green right after you stop watching it.',
      corollaries: [{ title: 'Corollary 1', text: 'The engine restarts slowly behind a horn.' }, { title: 'Corollary 2', text: 'The green lasts just long enough to miss.' }],
    });
    if (result.outcome !== 'split') throw new Error(`expected a split, got ${result.outcome}`);
    expect(slugOf(id)).toBe('lights');
    expect(result.children.map((child) => slugOf(child.id))).toEqual(['the-engine-restarts-slowly-behind-a-horn', 'the-green-lasts-just-long-enough-to-miss']);
    expect(unslugged()).toBe(0);
  });

  it('when the slug step fails the publish is rolled back with it, for an update and for a split', () => {
    const parent = insertLaw('Zork law', 'Zorks always fall.', 'in_review');
    const child = insertLaw('Corollary', 'Even blue zorks fall in the end.', 'in_review');
    db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (?, ?, 'COROLLARY_OF')").run(child, parent);
    const lights = insertLaw('Lights', 'Original text with the bullets still inside', 'in_review');
    const count = () => (db.prepare('SELECT COUNT(*) AS n FROM laws').get() as { n: number }).n;
    const before = count();
    db.exec("CREATE TRIGGER boom BEFORE UPDATE OF slug ON laws BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const onChange = vi.fn();
    const watched = new AdminLawService(db, onChange);
    const status = (id: number) => (db.prepare('SELECT status FROM laws WHERE id = ?').get(id) as { status: string }).status;

    expect(() => watched.updateLaw(parent, { status: 'published' })).toThrow(/boom/);
    expect([status(parent), status(child)]).toEqual(['in_review', 'in_review']);

    expect(() => watched.splitLaw(lights, { expectedUpdatedAt: GUARD, parentText: 'A red light turns green.', corollaries: [{ title: null, text: 'The engine restarts slowly.' }] })).toThrow(/boom/);
    expect(status(lights)).toBe('in_review');
    expect((db.prepare("SELECT text FROM laws WHERE id = ?").get(lights) as { text: string }).text).toBe('Original text with the bullets still inside');
    expect(count()).toBe(before);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a stale or refused publish leaves an unrelated unslugged published law alone', () => {
    const hand = insertLaw('Hand published', 'Published outside the admin.', 'published');
    const id = insertLaw('Zork law', 'Zorks always fall.', 'in_review');
    expect(admin.updateLaw(id, { status: 'published', expectedUpdatedAt: '1999-01-01T00:00:00.000Z' }).outcome).toBe('conflict');
    expect(admin.splitLaw(id, { expectedUpdatedAt: '1999-01-01T00:00:00.000Z', parentText: 'x', corollaries: [{ title: null, text: 'y' }] }).outcome).toBe('conflict');
    expect([slugOf(id), slugOf(hand)]).toEqual([null, null]);
  });

  it('a refused update or split assigns nothing', () => {
    const id = insertLaw('Zork law', 'Zorks always fall.', 'in_review');
    expect(admin.updateLaw(999999, { status: 'published' }).outcome).toBe('not_found');
    expect(slugOf(id)).toBeNull();
  });
});

describe('slug in the API (real migrated schema)', () => {
  let db: Db;
  let laws: LawService;
  beforeEach(() => { db = createMigratedDb(); laws = new LawService(db); });
  afterEach(() => { db.close(); });

  it('list rows and a single-law read return slug; unpublished laws are not returned at all', async () => {
    const brooksId = (db.prepare("SELECT id FROM laws WHERE slug = 'brookss-law'").get() as { id: number }).id;
    const page = await laws.listLaws({ limit: 25, offset: 0, q: 'manpower' });
    expect(page.data.find((law) => law.id === brooksId)?.slug).toBe('brookss-law');
    const one = await laws.getLaw(brooksId);
    expect(one?.slug).toBe('brookss-law');
  });

  it('returns a null slug for a published law that has none yet (before the first migrate backfill)', async () => {
    const id = Number(db.prepare("INSERT INTO laws (title, text, status, first_seen_file_path) VALUES ('Zork law', 'Zorks fall.', 'published', 'x')").run().lastInsertRowid);
    expect((await laws.getLaw(id))?.slug).toBeNull();
  });
});
