import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LawService } from '../../src/services/laws.service.ts';
import { createMigratedDb } from '../helpers/migrated-db.ts';

const MIGRATIONS_DIR = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..'), 'db', 'migrations');
const sql = (name: string): string => readFileSync(join(MIGRATIONS_DIR, name), 'utf8');
const MIGRATION_030 = sql('030_add_assistant_written_markers.sql');

const GREY = 'Any sufficiently advanced incompetence is indistinguishable from malice.';
const HANLON = 'Never attribute to malice that which is adequately explained by stupidity.';
const POE = 'Without obvious humor, parody of extremism is indistinguishable from sincere extremism.';
const OCCAM = 'The simplest sufficient explanation is preferred.';
const REILLY = 'Consumers gravitate toward larger shopping centers.';
const NINJA =
  'In a movie, a single Ninja is an unstoppable, semi-immortal, and mysterious killing machine. As their number increases, the ninja becomes more of a fumbling idiot.';
const BOTH = [GREY, HANLON, REILLY, NINJA];
const ORIGIN_ONLY = [POE, OCCAM];

type Db = ReturnType<typeof createMigratedDb>;

interface Row {
  law_id: number;
  reviewed_at: string;
  origin_status: string | null;
  editorial_assistant_written_at: string | null;
  origin_assistant_written_at: string | null;
}

describe('migration 030: assistant-written markers', () => {
  let db: Db;
  let nextId = 400000;

  const addLaw = (text: string, status = 'published'): number => {
    const id = nextId++;
    db.prepare('INSERT INTO laws (id, text, status, first_seen_file_path) VALUES (?, ?, ?, ?)').run(id, text, status, `law-${id}.md`);
    return id;
  };
  /** A note a person reviewed on 2026-07-21, as migration 016 wrote it. */
  const addReviewedNote = (lawId: number): void => {
    db.prepare(
      "INSERT INTO law_annotations (law_id, explanation, practical_example, source_label, source_url, reviewed_at) VALUES (?, 'Explanation.', 'Example.', 'Label', 'https://example.com/s', '2026-07-21')"
    ).run(lawId);
  };
  const row = (lawId: number): Row => db.prepare('SELECT * FROM law_annotations WHERE law_id = ?').get(lawId) as Row;

  /** The state of production before 030: the older laws with reviewed notes, then 027 and 029 applied to the six researched laws. */
  const seed = (): { ids: Record<string, number>; older: number[] } => {
    const ids: Record<string, number> = {};
    for (const text of [...BOTH, ...ORIGIN_ONLY]) ids[text] = addLaw(text);
    const older = [addLaw('An older law one.'), addLaw('An older law two.')];
    for (const lawId of [ids[POE]!, ids[OCCAM]!, ...older]) addReviewedNote(lawId);
    db.exec(sql('027_add_law_enrichment.sql'));
    db.exec(sql('029_add_law_origin_research_2.sql'));
    return { ids, older };
  };

  beforeEach(() => {
    db = createMigratedDb({ before: '027' });
    const texts = [...BOTH, ...ORIGIN_ONLY];
    db.prepare(`DELETE FROM laws WHERE text IN (${texts.map(() => '?').join(', ')})`).run(...texts);
    db.prepare('DELETE FROM law_annotations WHERE law_id NOT IN (SELECT id FROM laws)').run();
  });
  afterEach(() => { db.close(); });

  it('adds both columns, empty for every existing note', () => {
    const { older } = seed();
    expect(db.prepare("SELECT COUNT(*) AS n FROM pragma_table_info('law_annotations') WHERE name IN ('editorial_assistant_written_at', 'origin_assistant_written_at')").get()).toEqual({ n: 0 });

    db.exec(MIGRATION_030);

    for (const lawId of older) expect(row(lawId)).toMatchObject({ editorial_assistant_written_at: null, origin_assistant_written_at: null });
  });

  it('flags the editorial note and origin of Grey, Hanlon, Reilly and the ninja law, and only the origin of Poe and Occam', () => {
    const { ids } = seed();
    db.exec(MIGRATION_030);

    for (const text of BOTH) {
      expect(row(ids[text]!)).toMatchObject({ editorial_assistant_written_at: '2026-12-01', origin_assistant_written_at: '2026-12-01' });
    }
    for (const text of ORIGIN_ONLY) {
      expect(row(ids[text]!)).toMatchObject({ editorial_assistant_written_at: null, origin_assistant_written_at: '2026-12-01', reviewed_at: '2026-07-21' });
    }
  });

  it('does not change reviewed_at of any law', () => {
    const { ids } = seed();
    const before = db.prepare('SELECT law_id, reviewed_at FROM law_annotations ORDER BY law_id').all();
    db.exec(MIGRATION_030);
    expect(db.prepare('SELECT law_id, reviewed_at FROM law_annotations ORDER BY law_id').all()).toEqual(before);
    expect(row(ids[GREY]!).reviewed_at).toBe('2026-12-01');
  });

  it('flags exactly the laws that have origin research, so no law touched by 027 or 029 is left looking reviewed', () => {
    seed();
    db.exec(MIGRATION_030);

    const withOrigin = db.prepare('SELECT law_id FROM law_annotations WHERE origin_status IS NOT NULL ORDER BY law_id').all();
    const flagged = db.prepare('SELECT law_id FROM law_annotations WHERE origin_assistant_written_at IS NOT NULL ORDER BY law_id').all();
    expect(withOrigin).toHaveLength(6);
    expect(flagged).toEqual(withOrigin);
    expect(db.prepare("SELECT COUNT(*) AS n FROM law_annotations WHERE reviewed_at = '2026-12-01' AND editorial_assistant_written_at IS NULL").get()).toEqual({ n: 0 });
  });

  it('is idempotent: running its updates again changes nothing', () => {
    seed();
    db.exec(MIGRATION_030);
    const before = db.prepare('SELECT * FROM law_annotations ORDER BY law_id').all();

    db.exec(MIGRATION_030.split('\n').filter((line) => !line.startsWith('ALTER TABLE')).join('\n'));

    expect(db.prepare('SELECT * FROM law_annotations ORDER BY law_id').all()).toEqual(before);
  });

  it('leaves a law alone when two published laws share its text, when it is not published, or when it has no note', () => {
    db.exec(sql('027_add_law_enrichment.sql'));
    const a = addLaw(GREY);
    const b = addLaw(GREY);
    const draft = addLaw(HANLON, 'in_review');
    const noNote = addLaw(REILLY);
    for (const lawId of [a, b, draft]) addReviewedNote(lawId);

    db.exec(MIGRATION_030);

    for (const lawId of [a, b, draft]) expect(row(lawId)).toMatchObject({ editorial_assistant_written_at: null, origin_assistant_written_at: null });
    expect(db.prepare('SELECT * FROM law_annotations WHERE law_id = ?').get(noNote)).toBeUndefined();
  });

  it('reaches the API: each researched law answers with the markers it should, an older law with none', async () => {
    const { ids, older } = seed();
    db.exec(MIGRATION_030);
    const service = new LawService(db as never);
    const editorial = async (lawId: number) => (await service.getLaw(lawId))?.editorial as Record<string, unknown>;

    for (const text of BOTH) {
      expect(await editorial(ids[text]!)).toMatchObject({ editorial_assistant_written_at: '2026-12-01', origin_assistant_written_at: '2026-12-01' });
    }
    for (const text of ORIGIN_ONLY) {
      const note = await editorial(ids[text]!);
      expect(note).toMatchObject({ reviewed_at: '2026-07-21', origin_assistant_written_at: '2026-12-01' });
      expect(note).not.toHaveProperty('editorial_assistant_written_at');
    }
    const reviewed = await editorial(older[0]!);
    expect(reviewed).toMatchObject({ reviewed_at: '2026-07-21' });
    expect(reviewed).not.toHaveProperty('editorial_assistant_written_at');
    expect(reviewed).not.toHaveProperty('origin_assistant_written_at');
  });

  it('names exactly the laws that migrations 027 and 029 researched, so a typo in its texts cannot pass', () => {
    const researched = [...sql('027_add_law_enrichment.sql').matchAll(/^ {2}AND text = '((?:[^']|'')+)'$/gm), ...sql('029_add_law_origin_research_2.sql').matchAll(/^ {2}(?: {2})?AND text = '((?:[^']|'')+)'$/gm)]
      .map((match) => match[1]!.replace(/''/g, "'"));
    expect(new Set(researched)).toEqual(new Set([...BOTH, ...ORIGIN_ONLY]));
    for (const text of researched) expect(MIGRATION_030.replace(/''/g, "'")).toContain(`'${text}'`);
  });

  it('is followed by no migration that writes law_annotations without naming the assistant-written columns', () => {
    const later = readdirSync(MIGRATIONS_DIR).filter((file) => file.endsWith('.sql') && file > '030_');
    for (const file of later) {
      const text = sql(file);
      if (/\b(INSERT|UPDATE|REPLACE)\b[^;]*law_annotations/i.test(text)) {
        expect(text, `${file} writes law_annotations: set editorial_assistant_written_at and origin_assistant_written_at (NULL when a person checked the text)`).toMatch(/editorial_assistant_written_at[\s\S]*origin_assistant_written_at|origin_assistant_written_at[\s\S]*editorial_assistant_written_at/);
      }
    }
  });
});
