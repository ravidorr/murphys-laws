import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assignPublishedLawSlugs, lawRefValue, lawSlugBase, parseLawRef, MAX_SLUG_LENGTH, slugify, titleSlug, uniqueLawSlug } from '../../src/utils/law-slug.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const SLUG_FORMAT = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe('slugify', () => {
  it.each([
    ["Gall's law", 'galls-law'],
    ['Gall´s law', 'galls-law'],
    ['Bhaskar Tatwawadi’s Law', 'bhaskar-tatwawadis-law'],
    ['Hubble-Lemaître Law', 'hubble-lemaitre-law'],
    ['Gell‑Mann amnesia effect', 'gell-mann-amnesia-effect'],
    ['Straße Œuvre Ørsted Łódź', 'strasse-oeuvre-orsted-lodz'],
    ['  Mrs. Murphy\'s   Law!! ', 'mrs-murphys-law'],
    ['Alder\'s razor (Newton\'s flaming laser sword)', 'alders-razor-newtons-flaming-laser-sword'],
    ['A/B  testing', 'a-b-testing'],
  ])('%s -> %s', (input, expected) => {
    expect(slugify(input)).toBe(expected);
  });

  it('returns an empty string when nothing usable is left', () => {
    for (const input of [null, undefined, '', '   ', '???', '—…—', '日本語']) expect(slugify(input)).toBe('');
  });

  it('prefixes a purely numeric slug so it can never look like a law id', () => {
    expect(slugify('1984')).toBe('law-1984');
    expect(slugify('1984!')).toBe('law-1984');
    expect(slugify('1984 rule')).toBe('1984-rule');
  });

  it('cuts at a word boundary, drops a dangling small word and stays inside the limit', () => {
    const slug = slugify('No matter how long or hard you shop for an item, it will be sold somewhere cheaper after buying it.');
    expect(slug).toBe('no-matter-how-long-or-hard-you-shop-for-an-item');
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug).toMatch(SLUG_FORMAT);
  });

  it('keeps a lone first word that is longer than the limit, cut to the limit', () => {
    expect(slugify('x'.repeat(100))).toBe('x'.repeat(MAX_SLUG_LENGTH));
  });

  it('does not strip dangling words that end the text uncut', () => {
    expect(slugify('what goes up must come down to')).toBe('what-goes-up-must-come-down-to');
  });

  it('is deterministic', () => {
    expect(slugify("Qux's law")).toBe(slugify("Qux's law"));
  });
});

describe('titleSlug', () => {
  it('slugs a real title and gives nothing for a missing or generic one', () => {
    expect(titleSlug("Hanlon's razor")).toBe('hanlons-razor');
    for (const title of [null, undefined, '', 'Corollary', 'Comment 2']) expect(titleSlug(title)).toBe('');
  });
});

describe('lawSlugBase', () => {
  it('uses the title when it names the law', () => {
    expect(lawSlugBase({ id: 1, title: "Zed's law", text: 'Something else entirely.' })).toBe('zeds-law');
  });

  it.each([null, '', '  ', 'Corollary', 'corollary 2', 'Comment', 'Comment 12', '???'])('falls back to the text for the title %j', (title) => {
    expect(lawSlugBase({ id: 1, title, text: 'If you are late, the bus will be on time.' })).toBe('if-you-are-late-the-bus-will-be-on-time');
  });

  it('keeps a title that merely starts with a generic word', () => {
    expect(lawSlugBase({ id: 1, title: 'Corollary to Murphy', text: 'x y z' })).toBe('corollary-to-murphy');
  });

  it('falls back to law-<id> when neither title nor text has a letter or digit', () => {
    expect(lawSlugBase({ id: 42, title: null, text: '!!!' })).toBe('law-42');
    expect(lawSlugBase({ id: 43, title: null, text: null })).toBe('law-43');
  });
});

describe('assigning slugs', () => {
  let db: ReturnType<typeof createMigratedDb>;
  beforeEach(() => { db = createMigratedDb(); });
  afterEach(() => { db.close(); });

  const add = (title: string | null, text: string, status = 'published', slug: string | null = null): number =>
    Number(db.prepare("INSERT INTO laws (slug, title, text, status, first_seen_file_path) VALUES (?, ?, ?, ?, 'test')").run(slug, title, text, status).lastInsertRowid);
  const slugOf = (id: number): string | null => (db.prepare('SELECT slug FROM laws WHERE id = ?').get(id) as { slug: string | null }).slug;

  it('uniqueLawSlug returns the base when free and the first free suffix otherwise', () => {
    expect(uniqueLawSlug(db, 'zzz-free')).toBe('zzz-free');
    add(null, 'x', 'published', 'zzz-taken');
    add(null, 'x', 'published', 'zzz-taken-2');
    expect(uniqueLawSlug(db, 'zzz-taken')).toBe('zzz-taken-3');
  });

  it('never gives a reserved word as a slug: such a law takes -2', () => {
    const id = add('Random', 'A law named like a route.');
    assignPublishedLawSlugs(db);
    expect(slugOf(id)).toBe('random-2');
    expect(uniqueLawSlug(db, 'suggestions')).toBe('suggestions-2');
  });

  it('gives published laws without a slug one, in id order, with -2/-3 on a collision', () => {
    const first = add("Qux's law", 'It always takes longer than you expect.');
    const second = add("Qux's law", 'Another wording.');
    const third = add("Qux's law", 'And a third.');
    expect(assignPublishedLawSlugs(db)).toBe(3);
    expect([first, second, third].map(slugOf)).toEqual(['quxs-law', 'quxs-law-2', 'quxs-law-3']);
  });

  it('names titled laws before untitled ones, so a title is not pushed to -2 by a text-derived slug', () => {
    const untitled = add(null, "Zed's law");
    const titled = add("Zed's law", 'Something else.');
    assignPublishedLawSlugs(db);
    expect(slugOf(titled)).toBe('zeds-law');
    expect(slugOf(untitled)).toBe('zeds-law-2');
  });

  it('derives the slug from the text for missing and generic titles, and law-<id> when there is nothing', () => {
    const a = add(null, 'The last man entering an elevator goes to the lowest floor.');
    const b = add('Corollary', 'The last man entering an elevator goes to the lowest floor, again.');
    const c = add('Comment 3', '***');
    assignPublishedLawSlugs(db);
    expect(slugOf(a)).toBe('the-last-man-entering-an-elevator-goes-to-the-lowest-floor');
    expect(slugOf(b)).toBe('the-last-man-entering-an-elevator-goes-to-the-lowest-floor-2');
    expect(slugOf(c)).toBe(`law-${c}`);
  });

  it('leaves laws that are not published, and laws that already have a slug, alone', () => {
    const review = add('In review', 'x', 'in_review');
    const rejected = add('Rejected', 'x', 'rejected');
    const kept = add('Kept', 'x', 'published', 'old-slug');
    expect(assignPublishedLawSlugs(db)).toBe(0);
    expect([review, rejected].map(slugOf)).toEqual([null, null]);
    expect(slugOf(kept)).toBe('old-slug');
  });

  it('is idempotent: a second run changes nothing', () => {
    add('One', 'x');
    add(null, 'two words');
    expect(assignPublishedLawSlugs(db)).toBe(2);
    const before = db.prepare('SELECT id, slug FROM laws ORDER BY id').all();
    expect(assignPublishedLawSlugs(db)).toBe(0);
    expect(db.prepare('SELECT id, slug FROM laws ORDER BY id').all()).toEqual(before);
  });

  it('never gives a numeric slug', () => {
    const id = add(null, '2375');
    assignPublishedLawSlugs(db);
    expect(slugOf(id)).toBe('law-2375');
  });
});

describe('parseLawRef', () => {
  it('reads all digits as an id, leading zeros included', () => {
    expect(parseLawRef('2375')).toEqual({ id: 2375 });
    expect(parseLawRef('0123')).toEqual({ id: 123 });
    expect(parseLawRef(7)).toEqual({ id: 7 });
  });

  it('reads anything else with the shape of a slug as a slug, lowercased', () => {
    expect(parseLawRef('greys-law')).toEqual({ slug: 'greys-law' });
    expect(parseLawRef('Greys-Law')).toEqual({ slug: 'greys-law' });
    expect(parseLawRef('law-123')).toEqual({ slug: 'law-123' });
    expect(parseLawRef('1e3')).toEqual({ slug: '1e3' });
  });

  it('never reads a slug the backfill produces as an id', () => {
    expect(parseLawRef(slugify('123'))).toEqual({ slug: 'law-123' });
  });

  it.each(['', '0', '00', '-1', '1.5', 'a b', 'a_b', 'a--b', '-a', 'a-', 'grey\u2019s', 'x/y', 'x'.repeat(81), '9'.repeat(30)])('rejects %j', (raw) => {
    expect(parseLawRef(raw)).toBeNull();
  });

  it.each([0, -1, 1.5, NaN, null, undefined, {}])('rejects the non-reference %j', (raw) => {
    expect(parseLawRef(raw)).toBeNull();
  });

  it('gives getLaw the id as a number and the slug as text', () => {
    expect(lawRefValue({ id: 5 })).toBe(5);
    expect(lawRefValue({ slug: 'a-b' })).toBe('a-b');
  });
});
