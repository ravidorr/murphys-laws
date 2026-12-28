import { beforeEach, describe, expect, it } from 'vitest';
import type Database from 'better-sqlite3';
import { LawService } from '../../src/services/laws.service.ts';
import { AdminLawService } from '../../src/services/admin-laws.service.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

type Db = InstanceType<typeof Database>;

// A corollary a visitor adds to a published law is reviewed on its own card: nothing that happens to its parent may
// publish it, and restoring a rejected corollary must not take a law past the maximum.
describe('moderation of visitor corollaries (real migrated schema)', () => {
  let db: Db;
  let laws: LawService;
  let admin: AdminLawService;
  let parentId: number;

  const insertLaw = (text: string, status: string) =>
    (db.prepare("INSERT INTO laws (title, text, status, first_seen_file_path) VALUES (NULL, ?, ?, 'test') RETURNING id").get(text, status) as { id: number }).id;
  const link = (childId: number, toId: number) =>
    db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type, note) VALUES (?, ?, 'COROLLARY_OF', NULL)").run(childId, toId);
  const statusOf = (id: number) => (db.prepare('SELECT status FROM laws WHERE id = ?').get(id) as { status: string }).status;
  const submit = (text: string) => laws.submitCorollary({ parentId, title: '', text, author: '', email: '' }).id;

  beforeEach(() => {
    db = createMigratedDb();
    laws = new LawService(db);
    admin = new AdminLawService(db);
    parentId = insertLaw('A red light turns green right after you stop watching it.', 'published');
  });

  it('does not publish a pending visitor corollary when its parent is approved again', () => {
    const pending = submit('The engine restarts slowly when someone behind you is honking.');
    expect(admin.updateLaw(parentId, { status: 'in_review' }).outcome).toBe('updated');
    expect(admin.updateLaw(parentId, { status: 'published' }).outcome).toBe('updated');
    expect(statusOf(pending)).toBe('in_review');
    // It is approved on its own card
    expect(admin.updateLaw(pending, { status: 'published' }).outcome).toBe('updated');
    expect(statusOf(pending)).toBe('published');
  });

  it('still publishes the corollaries that were sent together with their law', () => {
    const together = insertLaw('A corollary that travels with its law, reviewed with it.', 'in_review');
    link(together, parentId);
    admin.updateLaw(parentId, { status: 'in_review' });
    admin.updateLaw(parentId, { status: 'published' });
    expect(statusOf(together)).toBe('published');
  });

  it('refuses to restore a rejected corollary when its law already has five live ones', () => {
    const rejected = submit('A corollary that a moderator turned away at first.');
    admin.updateLaw(rejected, { status: 'rejected' });
    for (let i = 1; i <= 5; i++) {
      const id = submit(`Live corollary number ${i} of this law is here.`);
      admin.updateLaw(id, { status: 'published' });
    }
    const result = admin.updateLaw(rejected, { status: 'published' });
    expect(result).toEqual({ outcome: 'parent_full', parentId });
    expect(statusOf(rejected)).toBe('rejected');
  });

  it('answers a conflict, not a refusal, when the page that asked for the restore is out of date', () => {
    const rejected = submit('A corollary that a moderator turned away at first.');
    admin.updateLaw(rejected, { status: 'rejected' });
    for (let i = 1; i <= 5; i++) admin.updateLaw(submit(`Live corollary number ${i} of this law is here.`), { status: 'published' });
    expect(admin.updateLaw(rejected, { status: 'published', expectedUpdatedAt: '2000-01-01 00:00:00' }).outcome).toBe('conflict');
  });

  it('restores a rejected corollary when there is room', () => {
    const rejected = submit('A corollary that a moderator turned away at first.');
    admin.updateLaw(rejected, { status: 'rejected' });
    expect(admin.updateLaw(rejected, { status: 'published' }).outcome).toBe('updated');
  });

  it('lets a rejected law that is not a corollary come back', () => {
    const plain = insertLaw('A plain law that was rejected and is now restored.', 'rejected');
    expect(admin.updateLaw(plain, { status: 'in_review' }).outcome).toBe('updated');
  });

  it('keeps a waiting visitor corollary as a card of its own, even when its law is in review again', () => {
    const pending = submit('The engine restarts slowly when someone behind you is honking.');
    admin.updateLaw(parentId, { status: 'in_review' });
    const queue = admin.listLaws({ status: 'in_review', q: '', limit: 25, offset: 0 });
    expect(queue.data.map((law: { id: number }) => law.id).sort()).toEqual([parentId, pending].sort());
    // The law's card does not list it, so "Approve all" never names a corollary it would leave in review
    const parentCard = queue.data.find((law: { id: number }) => law.id === parentId) as { children?: unknown[] };
    expect(parentCard.children).toBeUndefined();
    expect(queue.counts.in_review).toBe(2);
  });

  it('nests a visitor corollary under its law once it is approved', () => {
    const live = submit('The engine restarts slowly when someone behind you is honking.');
    admin.updateLaw(live, { status: 'published' });
    const card = admin.listLaws({ status: 'published', q: '', limit: 25, offset: 0 }).data.find((law: { id: number }) => law.id === parentId) as { children?: { id: number }[] };
    expect(card.children?.map((child) => child.id)).toEqual([live]);
  });

  it('puts an approved visitor corollary back with its law after the law is taken down and approved again', () => {
    const corollary = submit('The engine restarts slowly when someone behind you is honking.');
    admin.updateLaw(corollary, { status: 'published' });
    admin.updateLaw(parentId, { status: 'in_review' });
    expect(statusOf(corollary)).toBe('in_review');
    admin.updateLaw(parentId, { status: 'published' });
    expect(statusOf(corollary)).toBe('published');
    const card = admin.listLaws({ status: 'published', q: '', limit: 25, offset: 0 }).data.find((law: { id: number }) => law.id === parentId) as { children?: { id: number }[] };
    expect(card.children?.map((child) => child.id)).toEqual([corollary]);
  });

  it('takes an approved visitor corollary down with its law and rejects a waiting one with it', () => {
    const approved = submit('The engine restarts slowly when someone behind you is honking.');
    admin.updateLaw(approved, { status: 'published' });
    const waiting = submit('The green lasts just long enough for you to miss it.');
    admin.updateLaw(parentId, { status: 'rejected' });
    expect(statusOf(approved)).toBe('rejected');
    expect(statusOf(waiting)).toBe('rejected');
  });

  it('refuses to restore a rejected corollary to review when its law is full, and answers the page that is out of date with a conflict', () => {
    const rejected = submit('A corollary that a moderator turned away at first.');
    admin.updateLaw(rejected, { status: 'rejected' });
    for (let i = 1; i <= 5; i++) admin.updateLaw(submit(`Live corollary number ${i} of this law is here.`), { status: 'published' });
    expect(admin.updateLaw(rejected, { status: 'in_review' })).toEqual({ outcome: 'parent_full', parentId });
    const updatedAt = (db.prepare('SELECT updated_at FROM laws WHERE id = ?').get(rejected) as { updated_at: string }).updated_at;
    expect(admin.updateLaw(rejected, { status: 'published', expectedUpdatedAt: updatedAt })).toEqual({ outcome: 'parent_full', parentId });
  });

  it('shows a waiting visitor corollary under the all and rejected filters as the right kind of card', () => {
    const waiting = submit('The engine restarts slowly when someone behind you is honking.');
    const all = admin.listLaws({ status: 'all', q: '', limit: 25, offset: 0 });
    expect(all.data.map((law: { id: number }) => law.id)).toContain(waiting);
    const rejectedTab = admin.listLaws({ status: 'rejected', q: '', limit: 25, offset: 0 });
    expect(rejectedTab.data).toHaveLength(0);
    admin.updateLaw(waiting, { status: 'rejected' });
    expect(admin.listLaws({ status: 'rejected', q: '', limit: 25, offset: 0 }).data.map((law: { id: number }) => law.id)).toEqual([waiting]);
  });

  const cardOf = (id: number, status: 'in_review' | 'published' = 'in_review') =>
    admin.listLaws({ status, q: '', limit: 25, offset: 0 }).data.find((law: { id: number }) => law.id === id);

  it('names the parent on a corollary card, and on the card returned by an update', () => {
    const pending = submit('The engine restarts slowly when someone behind you is honking.');
    const parent = { id: parentId, slug: null, title: null, text: 'A red light turns green right after you stop watching it.', status: 'published' };
    expect(cardOf(pending)?.parent).toEqual(parent);
    const result = admin.updateLaw(pending, { status: 'published' });
    expect(result.outcome === 'updated' && result.law.parent).toMatchObject({ id: parentId });
  });

  it('gives a law that is not a corollary no parent', () => {
    expect(cardOf(parentId, 'published')).not.toHaveProperty('parent');
  });

  it('shows the unpublished parent first when an imported corollary has several', () => {
    const child = insertLaw('A corollary that was linked to two laws by an import.', 'in_review');
    const hidden = insertLaw('A second law that has been rejected since.', 'rejected');
    link(child, parentId);
    link(child, hidden);
    expect(cardOf(child)?.parent).toMatchObject({ id: hidden, status: 'rejected' });
  });
});
