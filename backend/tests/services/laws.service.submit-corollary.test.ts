import { beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { LawService } from '../../src/services/laws.service.ts';
import { AdminLawService } from '../../src/services/admin-laws.service.ts';
import { LawRelationError } from '../../src/services/law-relations.service.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

type Db = InstanceType<typeof Database>;

const PARENT = 'A red light turns green right after you stop watching it.';
const ONE = 'The engine restarts slowly when someone behind you is honking.';
const TWO = 'The green lasts just long enough for you to miss it.';

describe('LawService.submitCorollary (real migrated schema)', () => {
  let db: Db;
  let laws: LawService;
  let parentId: number;

  const insertLaw = (text: string, status: string) =>
    (db.prepare("INSERT INTO laws (title, text, status, first_seen_file_path) VALUES (NULL, ?, ?, 'test') RETURNING id").get(text, status) as { id: number }).id;
  const link = (childId: number, toId: number) =>
    db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type, note) VALUES (?, ?, 'COROLLARY_OF', NULL)").run(childId, toId);
  const row = (id: number) => db.prepare('SELECT * FROM laws WHERE id = ?').get(id) as Record<string, unknown>;
  const attributions = (id: number) => db.prepare('SELECT name, contact_type, contact_value FROM attributions WHERE law_id = ?').all(id);
  const categoriesOf = (id: number) => (db.prepare('SELECT category_id FROM law_categories WHERE law_id = ?').all(id) as { category_id: number }[]).map((r) => r.category_id);
  const relationsTo = (id: number) => db.prepare("SELECT from_law_id, relation_type, note FROM law_relations WHERE to_law_id = ?").all(id);
  const failure = (run: () => unknown): LawRelationError => {
    try {
      run();
    } catch (error) {
      if (error instanceof LawRelationError) return error;
      throw error;
    }
    throw new Error('expected a LawRelationError');
  };

  beforeEach(() => {
    db = createMigratedDb();
    db.exec('DELETE FROM law_relations');
    laws = new LawService(db);
    parentId = insertLaw(PARENT, 'published');
  });

  it('creates the corollary in review, linked to the law, with the law\'s categories', () => {
    const category = (db.prepare('SELECT id FROM categories LIMIT 1').get() as { id: number }).id;
    db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(parentId, category);

    const submitted = laws.submitCorollary({ parentId, title: ' Ignition ', text: ONE, author: null, email: null });

    expect(submitted).toEqual({ id: expect.any(Number), parentText: PARENT });
    expect(row(submitted.id)).toMatchObject({ status: 'in_review', first_seen_file_path: 'web-corollary', text: ONE, title: 'Ignition' });
    expect(relationsTo(parentId)).toEqual([{ from_law_id: submitted.id, relation_type: 'COROLLARY_OF', note: 'Ignition' }]);
    expect(categoriesOf(submitted.id)).toEqual([category]);
    expect(attributions(submitted.id)).toEqual([]);
  });

  it('keeps the submitter\'s name and address on the corollary itself', () => {
    const submitted = laws.submitCorollary({ parentId, title: null, text: ONE, author: 'Ann', email: 'ann@example.com' });
    expect(attributions(submitted.id)).toEqual([{ name: 'Ann', contact_type: 'email', contact_value: 'ann@example.com' }]);
  });

  it('credits an address with no name as Anonymous, and a name with no address by name only', () => {
    const withEmail = laws.submitCorollary({ parentId, title: null, text: ONE, author: null, email: 'ann@example.com' });
    expect(attributions(withEmail.id)).toEqual([{ name: 'Anonymous', contact_type: 'email', contact_value: 'ann@example.com' }]);
    const nameOnly = laws.submitCorollary({ parentId, title: null, text: TWO, author: 'Bob' });
    expect(attributions(nameOnly.id)).toEqual([{ name: 'Bob', contact_type: 'text', contact_value: null }]);
  });

  it.each([
    ['an unknown law', () => 99999],
    ['a law still in review', () => insertLaw('Toast always lands on the buttered side down.', 'in_review')],
    ['a rejected law', () => insertLaw('Toast always lands on the buttered side down.', 'rejected')],
  ])('answers with the same not-found message for %s, so an id reveals nothing about unpublished laws', (_label, makeId) => {
    const error = failure(() => laws.submitCorollary({ parentId: makeId(), title: null, text: ONE }));
    expect(error.code).toBe('PARENT_NOT_FOUND');
    expect(error.message).toBe("We couldn't find this law.");
  });

  it('refuses a corollary for a law that is itself a corollary', () => {
    const child = insertLaw(ONE, 'published');
    link(child, parentId);
    expect(failure(() => laws.submitCorollary({ parentId: child, title: null, text: TWO })).code).toBe('PARENT_IS_COROLLARY');
  });

  it('refuses text that repeats the law, ignoring case and spacing', () => {
    const error = failure(() => laws.submitCorollary({ parentId, title: null, text: PARENT.toUpperCase().replace(/ /g, '  ') }));
    expect(error.code).toBe('DUPLICATE_COROLLARY');
  });

  it.each(['published', 'in_review'])('refuses text that repeats a %s corollary of the law', (status) => {
    link(insertLaw(ONE, status), parentId);
    expect(failure(() => laws.submitCorollary({ parentId, title: null, text: ONE.toLowerCase() })).code).toBe('DUPLICATE_COROLLARY');
  });

  it('accepts text that only a rejected corollary used before', () => {
    link(insertLaw(ONE, 'rejected'), parentId);
    expect(laws.submitCorollary({ parentId, title: null, text: ONE }).id).toEqual(expect.any(Number));
  });

  it('refuses a sixth live corollary, with nothing left behind', () => {
    for (let i = 0; i < 5; i += 1) link(insertLaw(`Live corollary number ${i} of the red light.`, i % 2 ? 'published' : 'in_review'), parentId);
    const before = (db.prepare('SELECT COUNT(*) AS n FROM laws').get() as { n: number }).n;

    expect(failure(() => laws.submitCorollary({ parentId, title: null, text: ONE })).code).toBe('TOO_MANY_COROLLARIES');
    expect((db.prepare('SELECT COUNT(*) AS n FROM laws').get() as { n: number }).n).toBe(before);
  });

  it('does not let rejected corollaries use up the five slots', () => {
    for (let i = 0; i < 5; i += 1) link(insertLaw(`Turned away corollary number ${i} of the red light.`, 'rejected'), parentId);
    const submitted = laws.submitCorollary({ parentId, title: null, text: ONE });
    expect(row(submitted.id)).toMatchObject({ status: 'in_review' });
  });

  it('shows up in the review queue as its own card, and goes live on its law once approved', async () => {
    const admin = new AdminLawService(db);
    const submitted = laws.submitCorollary({ parentId, title: null, text: ONE, author: 'Ann' });

    const queue = admin.listLaws({ status: 'in_review', q: '', limit: 50, offset: 0 });
    expect(queue.data.map((law) => law.id)).toContain(submitted.id);
    expect(queue.total).toBe(1);

    expect(admin.updateLaw(submitted.id, { status: 'published' })).toMatchObject({ outcome: 'updated' });
    const page = (await laws.getLaw(parentId)) as unknown as { corollaries: { id: number }[] };
    expect(page.corollaries.map((c) => c.id)).toEqual([submitted.id]);
  });
});
