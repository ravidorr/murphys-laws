import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATION_SQL = readFileSync(
  join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations', '029_add_law_origin_research_2.sql'),
  'utf8'
);

const POE_TEXT = 'Without obvious humor, parody of extremism is indistinguishable from sincere extremism.';
const OCCAM_TEXT = 'The simplest sufficient explanation is preferred.';
const REILLY_TEXT = 'Consumers gravitate toward larger shopping centers.';
const NINJA_TEXT =
  'In a movie, a single Ninja is an unstoppable, semi-immortal, and mysterious killing machine. As their number increases, the ninja becomes more of a fumbling idiot.';
const ALL_TEXTS = [POE_TEXT, OCCAM_TEXT, REILLY_TEXT, NINJA_TEXT];

type Db = ReturnType<typeof createMigratedDb>;

interface AnnotationRow {
  law_id: number;
  explanation: string;
  practical_example: string;
  source_label: string;
  source_url: string;
  reviewed_at: string;
  origin_status: string | null;
  origin_summary: string | null;
  origin_caveat: string | null;
  earliest_known: string | null;
  sources: string | null;
}

interface Source {
  label: string;
  url: string;
  supports: string;
}

describe('migration 029: origin research for four more laws', () => {
  let db: Db;
  let nextId = 300000;

  const addLaw = (text: string, status = 'published'): number => {
    const id = nextId++;
    db.prepare('INSERT INTO laws (id, text, status, first_seen_file_path) VALUES (?, ?, ?, ?)').run(id, text, status, `law-${id}.md`);
    return id;
  };
  /** A note as migration 016 wrote it: the five older columns only. */
  const addOldNote = (lawId: number): void => {
    db.prepare(
      "INSERT INTO law_annotations (law_id, explanation, practical_example, source_label, source_url, reviewed_at) VALUES (?, 'Kept explanation.', 'Kept example.', 'Kept label', 'https://example.com/kept', '2026-07-21')"
    ).run(lawId);
  };
  const annotation = (lawId: number): AnnotationRow | undefined =>
    db.prepare('SELECT * FROM law_annotations WHERE law_id = ?').get(lawId) as AnnotationRow | undefined;
  const count = (): number => (db.prepare('SELECT COUNT(*) AS n FROM law_annotations').get() as { n: number }).n;
  const sourcesOf = (row: AnnotationRow): Source[] => JSON.parse(row.sources!) as Source[];

  beforeEach(() => {
    db = createMigratedDb({ before: '029' });
    // A locally built archive database may hold some of these laws and lacks others: remove them so each test sets up its own.
    const marks = ALL_TEXTS.map(() => '?').join(', ');
    db.prepare(`DELETE FROM laws WHERE text IN (${marks})`).run(...ALL_TEXTS);
    db.prepare('DELETE FROM law_annotations WHERE law_id NOT IN (SELECT id FROM laws)').run();
  });
  afterEach(() => { db.close(); });

  it('adds the origin fields to a law that has an older note, and leaves that note exactly as it was', () => {
    const poe = addLaw(POE_TEXT);
    const occam = addLaw(OCCAM_TEXT);
    addOldNote(poe);
    addOldNote(occam);
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before);
    expect(annotation(poe)).toMatchObject({
      explanation: 'Kept explanation.',
      practical_example: 'Kept example.',
      source_label: 'Kept label',
      source_url: 'https://example.com/kept',
      origin_status: 'documented',
      reviewed_at: '2026-07-21'
    });
    expect(annotation(occam)).toMatchObject({
      explanation: 'Kept explanation.',
      practical_example: 'Kept example.',
      source_label: 'Kept label',
      source_url: 'https://example.com/kept',
      origin_status: 'disputed',
      reviewed_at: '2026-07-21'
    });
    expect(annotation(poe)?.origin_summary).toContain('Nathan Poe');
    expect(annotation(occam)?.origin_caveat).toContain('1852');
    expect(annotation(occam)?.origin_caveat).toContain('1649');
  });

  it('does not create a note for Poe\'s law or Occam\'s razor when they have none', () => {
    const poe = addLaw(POE_TEXT);
    const occam = addLaw(OCCAM_TEXT);
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before);
    expect(annotation(poe)).toBeUndefined();
    expect(annotation(occam)).toBeUndefined();
  });

  it('inserts a full note for Reilly\'s law and the inverse law of ninja', () => {
    const reilly = addLaw(REILLY_TEXT);
    const ninja = addLaw(NINJA_TEXT);
    const other = addLaw('Some other law that nobody has researched.');
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before + 2);
    expect(annotation(reilly)).toMatchObject({ origin_status: 'documented', reviewed_at: '2026-12-01' });
    expect(annotation(reilly)?.origin_summary).toContain('William J. Reilly');
    expect(annotation(reilly)?.earliest_known).toContain('1929');
    expect(annotation(ninja)).toMatchObject({ origin_status: 'unknown', reviewed_at: '2026-12-01' });
    expect(annotation(ninja)?.origin_summary).toContain('does not say who named it');
    expect(annotation(other)).toBeUndefined();
  });

  it('gives every law an https source link, labelled sources that say what they back up, and text within the field limits', () => {
    const laws = [addLaw(POE_TEXT), addLaw(OCCAM_TEXT), addLaw(REILLY_TEXT), addLaw(NINJA_TEXT)];
    addOldNote(laws[0]!);
    addOldNote(laws[1]!);

    db.exec(MIGRATION_SQL);

    for (const lawId of laws) {
      const row = annotation(lawId)!;
      expect(row.source_url).toMatch(/^https:\/\//);
      if (lawId === laws[2] || lawId === laws[3]) {
        // The limits are this repo's editorial convention for new text; the two older notes keep their own.
        expect(row.explanation.length).toBeLessThanOrEqual(400);
        expect(row.practical_example.length).toBeLessThanOrEqual(220);
      }
      expect(row.origin_summary!.length).toBeLessThanOrEqual(450);
      expect(row.origin_caveat!.length).toBeLessThanOrEqual(250);
      expect(row.earliest_known).not.toContain('\n');
      expect(row.earliest_known!.length).toBeLessThanOrEqual(250);
      const sources = sourcesOf(row);
      expect(sources.length).toBeGreaterThanOrEqual(2);
      expect(sources.length).toBeLessThanOrEqual(5);
      for (const source of sources) {
        expect(source.label).not.toBe('');
        expect(source.supports).not.toBe('');
        expect(source.url).toMatch(/^https:\/\//);
      }
    }
  });

  it('skips a law that is not published', () => {
    for (const text of ALL_TEXTS) addLaw(text, 'in_review');
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before);
  });

  it('does not touch an unpublished law that has an older note, and ignores an unpublished twin of a published law', () => {
    const poeDraft = addLaw(POE_TEXT, 'in_review');
    const occamDraft = addLaw(OCCAM_TEXT, 'rejected');
    addOldNote(poeDraft);
    addOldNote(occamDraft);
    const reilly = addLaw(REILLY_TEXT);
    addLaw(REILLY_TEXT, 'in_review');

    db.exec(MIGRATION_SQL);

    for (const lawId of [poeDraft, occamDraft]) {
      expect(annotation(lawId)).toMatchObject({ origin_status: null, reviewed_at: '2026-07-21' });
    }
    expect(annotation(reilly)?.origin_status).toBe('documented');
  });

  it('skips a law that the database does not have', () => {
    const before = count();

    db.exec(MIGRATION_SQL);

    expect(count()).toBe(before);
  });

  it.each([
    ['Poe\'s law', POE_TEXT, true],
    ['Occam\'s razor', OCCAM_TEXT, true],
    ['Reilly\'s law', REILLY_TEXT, false],
    ['the inverse law of ninja', NINJA_TEXT, false]
  ])('skips %s when two published laws share its text, and still annotates the others', (_name, text, hasOldNote) => {
    const first = addLaw(text);
    const second = addLaw(text);
    if (hasOldNote) {
      addOldNote(first);
      addOldNote(second);
    }
    const control = addLaw(text === REILLY_TEXT ? NINJA_TEXT : REILLY_TEXT);

    db.exec(MIGRATION_SQL);

    for (const lawId of [first, second]) {
      expect(annotation(lawId)?.origin_status ?? null).toBeNull();
      if (hasOldNote) expect(annotation(lawId)?.reviewed_at).toBe('2026-07-21');
    }
    expect(annotation(control)?.origin_status).not.toBeNull();
  });

  it.each(ALL_TEXTS.map((text) => [text.slice(0, 30), text] as const))(
    'matches the exact text only: a near match of "%s..." is left alone',
    (_name, text) => {
      for (const variant of [`${text} `, text.toLowerCase(), text.replace(/\.$/, '')]) {
        const lawId = addLaw(variant);
        addOldNote(lawId);
      }
      const researched = (): number => (db.prepare('SELECT COUNT(*) AS n FROM law_annotations WHERE origin_status IS NOT NULL').get() as { n: number }).n;
      const before = count();
      const researchedBefore = researched();

      db.exec(MIGRATION_SQL);

      expect(count()).toBe(before);
      expect(researched()).toBe(researchedBefore);
    }
  );

  it('does not overwrite a note that Reilly\'s law or the ninja law already has', () => {
    const reilly = addLaw(REILLY_TEXT);
    const ninja = addLaw(NINJA_TEXT);
    addOldNote(reilly);
    addOldNote(ninja);

    db.exec(MIGRATION_SQL);

    for (const lawId of [reilly, ninja]) {
      expect(annotation(lawId)).toMatchObject({ explanation: 'Kept explanation.', origin_status: null, reviewed_at: '2026-07-21' });
    }
  });

  it('works on the laws and 016 notes that the migrations themselves seed, and adds exactly one note', () => {
    const seeded = createMigratedDb({ before: '029' });
    try {
      const noteOf = (text: string): AnnotationRow | undefined =>
        seeded.prepare('SELECT a.* FROM law_annotations a JOIN laws l ON l.id = a.law_id WHERE l.status = ? AND l.text = ?').get('published', text) as AnnotationRow | undefined;
      const poeBefore = noteOf(POE_TEXT)!;
      const occamBefore = noteOf(OCCAM_TEXT)!;
      expect(noteOf(REILLY_TEXT)).toBeUndefined();
      const total = (seeded.prepare('SELECT COUNT(*) AS n FROM law_annotations').get() as { n: number }).n;

      seeded.exec(MIGRATION_SQL);

      const kept = ['explanation', 'practical_example', 'source_label', 'source_url', 'reviewed_at'] as const;
      for (const [text, before, status] of [[POE_TEXT, poeBefore, 'documented'], [OCCAM_TEXT, occamBefore, 'disputed']] as const) {
        const after = noteOf(text)!;
        for (const column of kept) expect(after[column]).toBe(before[column]);
        expect(after.reviewed_at).toBe(before.reviewed_at);
        expect(after.reviewed_at).not.toBe('2026-12-01');
        expect(after.origin_status).toBe(status);
      }
      expect(noteOf(REILLY_TEXT)?.origin_status).toBe('documented');
      // The ninja law is not seeded by any migration (it only exists in the production archive), so it adds none here.
      expect((seeded.prepare('SELECT COUNT(*) AS n FROM law_annotations').get() as { n: number }).n).toBe(total + 1);
    } finally {
      seeded.close();
    }
  });
});
