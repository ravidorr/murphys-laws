import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assignPublishedLawSlugs } from '../../src/utils/law-slug.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATION_SQL = readFileSync(
  join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations', '028_law_slug_immutable.sql'),
  'utf8'
);

type Db = ReturnType<typeof createMigratedDb>;
interface SlugRow { id: number; slug: string | null; status: string; title: string | null }

describe('migration 028 and the law slug backfill', () => {
  let db: Db;
  beforeEach(() => { db = createMigratedDb(); });
  afterEach(() => { db.close(); });

  const all = (): SlugRow[] => db.prepare('SELECT id, slug, status, title FROM laws ORDER BY id').all() as SlugRow[];

  /** Laws as the archive build leaves them: published, no slug, many without a title, some with a generic one. */
  const importArchive = (): void => {
    const insert = db.prepare("INSERT INTO laws (slug, title, text, status, first_seen_file_path, first_seen_line_number) VALUES (NULL, ?, ?, ?, 'archive.md', ?)");
    let line = 1;
    const add = (title: string | null, text: string, status = 'published'): void => { insert.run(title, text, status, line++); };
    add("Zed's law.", 'Any sufficiently advanced incompetence is indistinguishable from malice.');
    add(null, 'The last man entering an elevator going up goes to the lowest floor.');
    add('Corollary', 'The last man entering an elevator going up goes to the lowest floor, twice.');
    add('Comment', 'The last man entering an elevator going up goes to the lowest floor, twice.');
    add("Qux's law", 'It always takes longer than you expect.');
    add('Gell‑Mann amnesia effect', 'Read a story about your field and it is wrong, then trust the next one.');
    add(null, '1984');
    add('Draft', 'Not approved yet.', 'in_review');
  };

  it('the guard: after migrations and the backfill every published law has a unique, well-formed slug', () => {
    importArchive();
    assignPublishedLawSlugs(db);
    const rows = all().filter((row) => row.status === 'published');
    expect(rows.length).toBeGreaterThan(100);
    const slugs = rows.map((row) => row.slug);
    expect(slugs.every((slug) => slug !== null && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug === slug.toLowerCase())).toBe(true);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs.some((slug) => /^\d+$/.test(slug!))).toBe(false);
    expect(all().find((row) => row.status === 'in_review')?.slug).toBeNull();
  });

  it('never changes a slug that exists: the migration-007 laws and the 25 reviewed laws keep theirs', () => {
    const before = new Map(all().filter((row) => row.slug !== null).map((row) => [row.id, row.slug]));
    expect(before.size).toBeGreaterThanOrEqual(98);
    for (const slug of ['brookss-law', 'chekhovs-gun', 'conways-law', 'sir-arthur-charles-clarke-third-law']) {
      expect([...before.values()]).toContain(slug);
    }
    importArchive();
    assignPublishedLawSlugs(db);
    for (const [id, slug] of before) expect(all().find((row) => row.id === id)?.slug).toBe(slug);
  });

  it('gives sensible slugs for the archive shapes', () => {
    importArchive();
    assignPublishedLawSlugs(db);
    const bySlug = new Map(all().map((row) => [row.title, row.slug]));
    expect(bySlug.get("Zed's law.")).toBe('zeds-law');
    expect(bySlug.get("Qux's law")).toBe('quxs-law');
    expect(bySlug.get('Gell‑Mann amnesia effect')).toBe('gell-mann-amnesia-effect');
    expect(all().filter((row) => row.title === 'Corollary' || row.title === 'Comment').map((row) => row.slug)).toEqual([
      'the-last-man-entering-an-elevator-going-up-goes-2',
      'the-last-man-entering-an-elevator-going-up-goes-3',
    ]);
  });

  it('the immutability trigger refuses to change or clear a slug, but sets a missing one and allows other updates', () => {
    db.prepare("INSERT INTO laws (slug, title, text, first_seen_file_path) VALUES (NULL, 'A', 'a', 't1')").run();
    const id = (db.prepare("SELECT id FROM laws WHERE first_seen_file_path = 't1'").get() as { id: number }).id;
    db.prepare('UPDATE laws SET slug = ? WHERE id = ?').run('first', id);
    expect(() => db.prepare('UPDATE laws SET slug = ? WHERE id = ?').run('second', id)).toThrow(/permanent/);
    expect(() => db.prepare('UPDATE laws SET slug = NULL WHERE id = ?').run(id)).toThrow(/permanent/);
    db.prepare('UPDATE laws SET slug = ?, title = ? WHERE id = ?').run('first', 'B', id); // the same slug again is not a change
    db.prepare('UPDATE laws SET title = ? WHERE id = ?').run('C', id);
    expect((db.prepare('SELECT slug, title FROM laws WHERE id = ?').get(id) as SlugRow).slug).toBe('first');
  });

  it('the backfill leaves updated_at alone (it feeds feeds and lastmod)', () => {
    importArchive();
    const before = db.prepare('SELECT id, updated_at FROM laws ORDER BY id').all();
    assignPublishedLawSlugs(db);
    expect(db.prepare('SELECT id, updated_at FROM laws ORDER BY id').all()).toEqual(before);
  });

  it('is safe to apply twice', () => {
    expect(() => db.exec(MIGRATION_SQL)).not.toThrow();
  });
});
