import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import Database from 'better-sqlite3';
import { LawService, buildFtsMatchQuery, buildFtsRankingQueries } from '../../src/services/laws.service.ts';
import { VoteService } from '../../src/services/votes.service.ts';
import { OPENAPI_SPEC } from '../../src/openapi.ts';

function enableFts(db: InstanceType<typeof Database>): void {
  db.exec(`
    CREATE VIRTUAL TABLE laws_fts USING fts5(title, text, content='laws', content_rowid='id');
    CREATE TRIGGER laws_fts_ai AFTER INSERT ON laws WHEN NEW.status = 'published' BEGIN
      INSERT INTO laws_fts(rowid, title, text) VALUES (NEW.id, NEW.title, NEW.text);
    END;
  `);
}

describe('LawService', () => {
  let db: InstanceType<typeof Database>;
  let lawService: LawService;

  beforeEach(() => {
    // Use in-memory database for testing
    db = new Database(':memory:');

    // Create schema
    db.exec(`
      CREATE TABLE laws (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT UNIQUE,
        title TEXT,
        text TEXT NOT NULL,
        status TEXT DEFAULT 'published',
        first_seen_file_path TEXT,
        first_seen_line_number INTEGER,
        created_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
        updated_at TEXT DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      );
      
      CREATE TABLE attributions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        law_id INTEGER,
        name TEXT,
        contact_type TEXT,
        contact_value TEXT,
        note TEXT,
        FOREIGN KEY(law_id) REFERENCES laws(id)
      );
      
      CREATE TABLE votes (
        law_id INTEGER,
        vote_type TEXT,
        voter_identifier TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (law_id, voter_identifier)
      );
      
      CREATE TABLE categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT UNIQUE,
        title TEXT,
        description TEXT,
        law_context TEXT
      );
      
      CREATE TABLE law_categories (
        law_id INTEGER,
        category_id INTEGER,
        PRIMARY KEY (law_id, category_id)
      );

      CREATE TABLE law_of_the_day_history (
        law_id INTEGER,
        featured_date DATE,
        PRIMARY KEY (law_id, featured_date)
      );

      CREATE TABLE law_relations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_law_id INTEGER NOT NULL,
        to_law_id INTEGER NOT NULL,
        relation_type TEXT NOT NULL,
        note TEXT,
        FOREIGN KEY (from_law_id) REFERENCES laws(id),
        FOREIGN KEY (to_law_id) REFERENCES laws(id)
      );
    `);

    lawService = new LawService(db);
  });

  it('should list published laws', async () => {
    db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
    db.prepare("INSERT INTO laws (text, status) VALUES ('Law 2', 'in_review')").run();

    const result = await lawService.listLaws({ limit: 10, offset: 0 });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].text).toBe('Law 1');
    expect(result.total).toBe(1);
  });

  it('should return total 0 and empty data when no laws match', async () => {
    const result = await lawService.listLaws({ limit: 10, offset: 0 });
    expect(result.data).toEqual([]);
    expect(result.total).toBe(0);
  });

  it('should filter laws by search query', async () => {
    db.prepare("INSERT INTO laws (text, status) VALUES ('Apple', 'published')").run();
    db.prepare("INSERT INTO laws (text, status) VALUES ('Banana', 'published')").run();

    const result = await lawService.listLaws({ limit: 10, offset: 0, q: 'App' });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].text).toBe('Apple');
  });

  it('builds escaped prefix terms from multi-word and punctuated searches', () => {
    expect(buildFtsMatchQuery('Technology, failure!')).toBe('"technology"* OR "failure"*');
    expect(buildFtsMatchQuery('a --')).toBe('');
  });

  it('builds phrase and all-words ranking queries only for multi-word searches', () => {
    expect(buildFtsRankingQueries('If a thing, fail!')).toEqual({
      phrase: '"if a thing fail"*',
      allWords: '"if"* AND "thing"* AND "fail"*',
    });
    expect(buildFtsRankingQueries('technology')).toBeNull();
    expect(buildFtsRankingQueries('')).toBeNull();
  });

  it('ranks laws with the exact phrase, then all the words, ahead of laws with only some of them', async () => {
    enableFts(db);
    const oneWord = Number(db.prepare("INSERT INTO laws (title, text) VALUES ('Toast', 'Toast toast toast always lands badly')").run().lastInsertRowid);
    const allWords = Number(db.prepare("INSERT INTO laws (title, text) VALUES ('Breakfast', 'The buttered side is the side the toast lands on')").run().lastInsertRowid);
    const phrase = Number(db.prepare("INSERT INTO laws (title, text) VALUES ('Jennings', 'Buttered toast always lands face down')").run().lastInsertRowid);

    const result = await lawService.listLaws({ q: 'buttered toast', sort: 'relevance', limit: 10, offset: 0 });

    expect(result.total).toBe(3);
    expect(result.data.map((law) => law.id)).toEqual([phrase, allWords, oneWord]);
  });

  it('uses FTS prefixes and relevance ranking while preserving category filters', async () => {
    enableFts(db);
    const tech = Number(db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run().lastInsertRowid);
    const other = Number(db.prepare("INSERT INTO categories (slug, title) VALUES ('other', 'Other')").run().lastInsertRowid);
    const titleMatch = Number(db.prepare("INSERT INTO laws (title, text) VALUES ('Technology failure', 'A deployment stopped')").run().lastInsertRowid);
    const textMatch = Number(db.prepare("INSERT INTO laws (title, text) VALUES ('Deployment', 'A technology failure stopped work')").run().lastInsertRowid);
    const excluded = Number(db.prepare("INSERT INTO laws (title, text) VALUES ('Technology failure', 'Outside category')").run().lastInsertRowid);
    db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(titleMatch, tech);
    db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(textMatch, tech);
    db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(excluded, other);

    const result = await lawService.listLaws({ q: 'techn fail', categoryId: tech, sort: 'relevance', limit: 10, offset: 0 });

    expect(result.total).toBe(2);
    expect(result.data.map((law) => law.id)).toEqual([titleMatch, textMatch]);
    expect(result.data[0]).toMatchObject({ category_id: tech, category_slug: 'tech', category_name: 'Technology' });
  });

  it('falls back to LIKE when FTS is unavailable', async () => {
    db.prepare("INSERT INTO laws (title, text) VALUES ('Technology failure', 'A deployment stopped')").run();
    const result = await lawService.listLaws({ q: 'technology failure', sort: 'relevance', limit: 10, offset: 0 });
    expect(result.data).toHaveLength(1);
  });

  it('falls back to LIKE when an existing FTS index cannot execute a query', async () => {
    db.prepare("INSERT INTO laws (title, text) VALUES ('Technology failure', 'A deployment stopped')").run();
    db.exec('CREATE TABLE laws_fts (value TEXT)');

    const result = await lawService.listLaws({ q: 'technology failure', sort: 'relevance', limit: 10, offset: 0 });

    expect(result.data).toHaveLength(1);
    expect(result.data[0].title).toBe('Technology failure');
  });

  it('treats unavailable optional SQLite tables as absent', () => {
    const localThis = {
      unavailableDb: {
        prepare: () => {
          throw new Error('SQLite metadata unavailable');
        },
      },
    };
    const service = new LawService(localThis.unavailableDb as unknown as InstanceType<typeof Database>);
    const privateService = service as unknown as {
      hasFtsIndex: () => boolean;
      annotationColumns: () => Set<string>;
    };

    expect(privateService.hasFtsIndex()).toBe(false);
    expect(privateService.annotationColumns().size).toBe(0);
  });

  it('disables a failing FTS index and retries the search with LIKE', async () => {
    enableFts(db);
    db.prepare("INSERT INTO laws (title, text) VALUES ('Technology failure', 'A deployment stopped')").run();
    const originalPrepare = db.prepare.bind(db);
    let failedFtsQuery = false;
    vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
      if (!failedFtsQuery && sql.includes('laws_fts MATCH ?')) {
        failedFtsQuery = true;
        throw new Error('FTS query failed');
      }
      return originalPrepare(sql);
    }) as InstanceType<typeof Database>['prepare']);

    const result = await lawService.listLaws({
      q: 'technology failure',
      sort: 'relevance',
      limit: 10,
      offset: 0,
    });

    expect(result.data).toHaveLength(1);
    expect(result.data[0].title).toBe('Technology failure');
  });

  it('propagates database failures when a non-FTS query fails', async () => {
    vi.spyOn(db, 'prepare').mockImplementation((() => {
      throw new Error('Database unavailable');
    }) as InstanceType<typeof Database>['prepare']);

    await expect(lawService.listLaws({ limit: 10, offset: 0 })).rejects.toThrow('Database unavailable');
  });

  it('uses zero as the total when the count query returns no row', async () => {
    db.prepare("INSERT INTO laws (text, status) VALUES ('Published law', 'published')").run();
    const originalPrepare = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
      if (sql.startsWith('SELECT COUNT(1) AS total')) {
        return { get: () => undefined } as ReturnType<InstanceType<typeof Database>['prepare']>;
      }
      return originalPrepare(sql);
    }) as InstanceType<typeof Database>['prepare']);

    const result = await lawService.listLaws({ limit: 10, offset: 0 });

    expect(result.data).toHaveLength(1);
    expect(result.total).toBe(0);
  });

  it('gets a published law by slug, in any case, and the same law as by id', async () => {
    const info = db.prepare("INSERT INTO laws (title, text, slug, status) VALUES ('Grey''s Law', 'Law 1', 'greys-law', 'published')").run();
    const id = Number(info.lastInsertRowid);

    const bySlug = await lawService.getLaw('greys-law');
    expect(bySlug?.id).toBe(id);
    expect((await lawService.getLaw('Greys-Law'))?.id).toBe(id);
    expect((await lawService.getLaw(String(id)))).toEqual(await lawService.getLaw(id));
    expect(bySlug?.category_ids).toEqual([]);
  });

  it('finds the id behind a published slug without loading the law', async () => {
    const info = db.prepare("INSERT INTO laws (title, text, slug, status) VALUES ('Grey''s Law', 'Law 1', 'greys-law', 'published')").run();
    db.prepare("INSERT INTO laws (title, text, slug, status) VALUES ('Pending', 'Waiting', 'pending-law', 'in_review')").run();
    expect(await lawService.getLawIdBySlug('Greys-Law')).toBe(Number(info.lastInsertRowid));
    expect(await lawService.getLawIdBySlug('pending-law')).toBeUndefined();
    expect(await lawService.getLawIdBySlug('no-such-law')).toBeUndefined();
  });

  it('does not find an unpublished law, an unknown slug or a malformed reference', async () => {
    db.prepare("INSERT INTO laws (title, text, slug, status) VALUES ('Pending', 'Waiting', 'pending-law', 'in_review')").run();
    db.prepare("INSERT INTO laws (title, text, status) VALUES ('No slug', 'Hand published', 'published')").run();

    expect(await lawService.getLaw('pending-law')).toBeUndefined();
    expect(await lawService.getLaw('no-such-law')).toBeUndefined();
    expect(await lawService.getLaw('random')).toBeUndefined();
    expect(await lawService.getLaw('not a slug')).toBeUndefined();
    expect(await lawService.getLaw(0)).toBeUndefined();
  });

  it('should get a single law by id', async () => {
    const info = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
    const id = Number(info.lastInsertRowid);

    const law = await lawService.getLaw(id);
    expect(law).toBeDefined();
    expect(law!.text).toBe('Law 1');
    expect(law!.created_at).toBeTruthy();
    expect(law!.updated_at).toBeTruthy();
  });

  it('returns a reviewed editorial object only when an annotation exists', async () => {
    const annotated = Number(db.prepare("INSERT INTO laws (text) VALUES ('Annotated law')").run().lastInsertRowid);
    const plain = Number(db.prepare("INSERT INTO laws (text) VALUES ('Plain law')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT,
      source_label TEXT, source_url TEXT, reviewed_at TEXT
    )`);
    db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?)').run(
      annotated, 'Explanation', 'Example', 'Source', 'https://example.com/source', '2026-07-21'
    );

    expect((await lawService.getLaw(annotated))?.editorial).toEqual({
      explanation: 'Explanation', practical_example: 'Example', source_label: 'Source',
      source_url: 'https://example.com/source', reviewed_at: '2026-07-21'
    });
    expect((await lawService.getLaw(plain))?.editorial).toBeUndefined();
  });

  it('returns the origin fields and sources of an enriched law, and leaves out empty ones', async () => {
    const enriched = Number(db.prepare("INSERT INTO laws (text) VALUES ('Enriched law')").run().lastInsertRowid);
    const partial = Number(db.prepare("INSERT INTO laws (text) VALUES ('Partly enriched law')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT,
      origin_status TEXT, origin_summary TEXT, origin_caveat TEXT, earliest_known TEXT, sources TEXT
    )`);
    const insert = db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    insert.run(
      enriched, 'Explanation', 'Example', 'Source', 'https://example.com/source', '2026-12-01',
      'documented', 'Summary', 'Caveat', 'Earliest',
      JSON.stringify([
        { label: 'First', url: 'https://example.com/1', supports: 'The date' },
        { label: 'Second', url: 'https://example.com/2' },
        { label: 'No url' },
        'not an object',
        null
      ])
    );
    insert.run(partial, 'Explanation', 'Example', 'Source', 'https://example.com/source', '2026-12-01', 'unknown', '', null, null, 'not json');

    expect((await lawService.getLaw(enriched))?.editorial).toEqual({
      explanation: 'Explanation', practical_example: 'Example', source_label: 'Source', source_url: 'https://example.com/source',
      reviewed_at: '2026-12-01', origin_status: 'documented', origin_summary: 'Summary', origin_caveat: 'Caveat', earliest_known: 'Earliest',
      sources: [
        { label: 'First', url: 'https://example.com/1', supports: 'The date' },
        { label: 'Second', url: 'https://example.com/2' }
      ]
    });
    expect((await lawService.getLaw(partial))?.editorial).toEqual({
      explanation: 'Explanation', practical_example: 'Example', source_label: 'Source', source_url: 'https://example.com/source',
      reviewed_at: '2026-12-01', origin_status: 'unknown'
    });
  });

  it('returns the assistant-written days of migration 030 only when they are set', async () => {
    const unchecked = Number(db.prepare("INSERT INTO laws (text) VALUES ('Unchecked law')").run().lastInsertRowid);
    const checked = Number(db.prepare("INSERT INTO laws (text) VALUES ('Checked law')").run().lastInsertRowid);
    const blank = Number(db.prepare("INSERT INTO laws (text) VALUES ('Blank law')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT,
      editorial_assistant_written_at TEXT, origin_assistant_written_at TEXT
    )`);
    const insert = db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    insert.run(unchecked, 'E', 'P', 'S', 'https://example.com/s', '2026-12-01', '2026-12-01', '2026-12-01');
    insert.run(checked, 'E', 'P', 'S', 'https://example.com/s', '2026-07-21', null, '2026-12-01');
    insert.run(blank, 'E', 'P', 'S', 'https://example.com/s', '2026-07-21', '  ', null);

    expect((await lawService.getLaw(unchecked))?.editorial).toMatchObject({ editorial_assistant_written_at: '2026-12-01', origin_assistant_written_at: '2026-12-01' });
    const reviewed = (await lawService.getLaw(checked))?.editorial;
    expect(reviewed).toMatchObject({ origin_assistant_written_at: '2026-12-01' });
    expect(reviewed).not.toHaveProperty('editorial_assistant_written_at');
    expect(Object.keys((await lawService.getLaw(blank))?.editorial as object).sort()).toEqual(['explanation', 'practical_example', 'reviewed_at', 'source_label', 'source_url']);
  });

  it('works on a table from migration 027 that does not have the columns of migration 030 yet', async () => {
    const lawId = Number(db.prepare("INSERT INTO laws (text) VALUES ('Law before 030')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT,
      origin_status TEXT, origin_summary TEXT, origin_caveat TEXT, earliest_known TEXT, sources TEXT
    )`);
    db.prepare('INSERT INTO law_annotations (law_id, explanation, practical_example, source_label, source_url, reviewed_at, origin_status) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(lawId, 'E', 'P', 'S', 'https://example.com/s', '2026-12-01', 'unknown');

    const editorial = (await lawService.getLaw(lawId))?.editorial;

    expect(editorial).toMatchObject({ origin_status: 'unknown' });
    expect(editorial).not.toHaveProperty('editorial_assistant_written_at');
    expect(editorial).not.toHaveProperty('origin_assistant_written_at');
  });

  it('reads only the annotation columns a database has: a table from migration 016 gives the five base fields', async () => {
    const lawId = Number(db.prepare("INSERT INTO laws (text) VALUES ('Older database law')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT
    )`);
    db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?)').run(lawId, 'E', 'P', 'S', 'https://example.com/s', '2026-07-21');

    const editorial = (await lawService.getLaw(lawId))?.editorial;

    expect(Object.keys(editorial as object).sort()).toEqual(['explanation', 'practical_example', 'reviewed_at', 'source_label', 'source_url']);
  });

  it('reads the origin columns a partly migrated table has and skips the ones it lacks', async () => {
    const lawId = Number(db.prepare("INSERT INTO laws (text) VALUES ('Partly migrated law')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT,
      origin_status TEXT, sources TEXT
    )`);
    db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      lawId, 'E', 'P', 'S', 'https://example.com/s', '2026-12-01', 'disputed', JSON.stringify([{ label: 'A', url: 'https://example.com/a' }])
    );

    expect((await lawService.getLaw(lawId))?.editorial).toEqual({
      explanation: 'E', practical_example: 'P', source_label: 'S', source_url: 'https://example.com/s', reviewed_at: '2026-12-01',
      origin_status: 'disputed', sources: [{ label: 'A', url: 'https://example.com/a' }]
    });
  });

  it('leaves out blank and unusable origin values instead of sending them', async () => {
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT,
      origin_status TEXT, origin_summary TEXT, origin_caveat TEXT, earliest_known TEXT, sources TEXT
    )`);
    const insert = db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    const base = ['E', 'P', 'S', 'https://example.com/s', '2026-12-01'] as const;
    const cases: Array<[string, unknown[]]> = [
      ['whitespace only', ['unknown', '   ', '\n', null, null]],
      ['only unusable sources', ['unknown', null, null, null, JSON.stringify([{ label: 'No url' }, { url: 'https://example.com/no-label' }, 7])]],
      ['sources that are an object', ['unknown', null, null, null, JSON.stringify({ label: 'A', url: 'https://example.com/a' })]],
      ['sources that are a number', ['unknown', null, null, null, '5']],
      ['an empty list of sources', ['unknown', null, null, null, '[]']]
    ];
    for (const [name, origin] of cases) {
      const lawId = Number(db.prepare('INSERT INTO laws (text) VALUES (?)').run(`Law with ${name}`).lastInsertRowid);
      insert.run(lawId, ...base, ...origin);

      const editorial = (await lawService.getLaw(lawId))?.editorial as Record<string, unknown>;

      expect(Object.keys(editorial), name).toEqual(['explanation', 'practical_example', 'source_label', 'source_url', 'reviewed_at', 'origin_status']);
    }
  });

  it('returns exactly the editorial fields the OpenAPI spec documents', async () => {
    const lawId = Number(db.prepare("INSERT INTO laws (text) VALUES ('Fully enriched law')").run().lastInsertRowid);
    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT,
      origin_status TEXT, origin_summary TEXT, origin_caveat TEXT, earliest_known TEXT, sources TEXT,
      editorial_assistant_written_at TEXT, origin_assistant_written_at TEXT
    )`);
    db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      lawId, 'E', 'P', 'S', 'https://example.com/s', '2026-12-01', 'documented', 'Summary', 'Caveat', 'Earliest',
      JSON.stringify([{ label: 'A', url: 'https://example.com/a', supports: 'B' }]), '2026-12-01', '2026-12-01'
    );
    const schemas = (OPENAPI_SPEC.components as unknown as { schemas: Record<string, { properties: Record<string, { properties?: Record<string, unknown> }> }> }).schemas;
    const documented = Object.keys(schemas.Law.properties.editorial.properties ?? {}).sort();

    expect(Object.keys((await lawService.getLaw(lawId))?.editorial as object).sort()).toEqual(documented);
  });

  it('marks the listed laws that have an editorial note, and no others', async () => {
    const annotated = Number(db.prepare("INSERT INTO laws (text) VALUES ('Annotated law')").run().lastInsertRowid);
    db.prepare("INSERT INTO laws (text) VALUES ('Plain law')").run();

    const without = await lawService.listLaws({ limit: 10, offset: 0 });
    expect(without.data.map((law) => 'has_editorial' in law)).toEqual([false, false]);

    db.exec(`CREATE TABLE law_annotations (
      law_id INTEGER PRIMARY KEY, explanation TEXT, practical_example TEXT, source_label TEXT, source_url TEXT, reviewed_at TEXT
    )`);
    db.prepare('INSERT INTO law_annotations VALUES (?, ?, ?, ?, ?, ?)').run(annotated, 'E', 'P', 'S', 'https://example.com/s', '2026-07-21');

    const withTable = await lawService.listLaws({ limit: 10, offset: 0 });
    const flags = Object.fromEntries(withTable.data.map((law) => [law.text, 'has_editorial' in law ? law.has_editorial : 'absent']));
    expect(flags).toEqual({ 'Annotated law': true, 'Plain law': 'absent' });

    // A search query builds a different WHERE clause over the same select, and the flag must survive it
    const searched = await lawService.listLaws({ limit: 10, offset: 0, q: 'Annotated' });
    expect(searched.data.map((law) => [law.text, law.has_editorial])).toEqual([['Annotated law', true]]);
  });

  it('should submit a new law', async () => {
    const { id: lawId } = await lawService.submitLaw({
      title: 'New Law',
      text: 'Everything that can go wrong...',
      author: 'Murphy',
      email: 'murphy@example.com',
      categoryId: null
    });

    const law = db.prepare('SELECT * FROM laws WHERE id = ?').get(lawId) as { status: string; text: string } | undefined;
    expect(law).toBeDefined();
    expect(law!.status).toBe('in_review');
    expect(law!.text).toBe('Everything that can go wrong...');

    const attribution = db.prepare('SELECT * FROM attributions WHERE law_id = ?').get(lawId) as { name: string; contact_value: string } | undefined;
    expect(attribution!.name).toBe('Murphy');
    expect(attribution!.contact_value).toBe('murphy@example.com');
  });

  it('should filter laws by category', async () => {
    const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
    const categoryId = Number(catInfo.lastInsertRowid);

    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Law', 'published')").run();
    db.prepare("INSERT INTO laws (text, status) VALUES ('Other Law', 'published')").run();

    db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);

    const result = await lawService.listLaws({ limit: 10, offset: 0, categoryId });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].text).toBe('Tech Law');
  });

  it('should filter laws by attribution', async () => {
    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
    const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 2', 'published')").run();

    db.prepare("INSERT INTO attributions (law_id, name) VALUES (?, 'Murphy')").run(law1.lastInsertRowid);
    db.prepare("INSERT INTO attributions (law_id, name) VALUES (?, 'Einstein')").run(law2.lastInsertRowid);

    const result = await lawService.listLaws({ limit: 10, offset: 0, attribution: 'Mur' });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].text).toBe('Law 1');
  });

  it('should get law of the day (first time)', async () => {
    db.prepare("INSERT INTO laws (text, status) VALUES ('Daily Law', 'published')").run();

    const result = await lawService.getLawOfTheDay();
    expect(result).toBeDefined();
    expect(result!.law).toBeDefined();
    expect(result!.featured_date).toBeDefined();
  });

  it('should get law of the day (from history)', async () => {
    const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Historical Law', 'published')").run();
    const today = new Date().toISOString().split('T')[0];

    db.prepare('INSERT INTO law_of_the_day_history (law_id, featured_date) VALUES (?, ?)').run(lawInfo.lastInsertRowid, today);

    const result = await lawService.getLawOfTheDay();
    expect(result!.law.text).toBe('Historical Law');
    expect(result!.law).toHaveProperty('slug', null);
  });

  it('should filter laws by category slug', async () => {
    const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
    const categoryId = Number(catInfo.lastInsertRowid);

    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Law', 'published')").run();
    db.prepare("INSERT INTO laws (text, status) VALUES ('Other Law', 'published')").run();

    db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);

    const result = await lawService.listLaws({ limit: 10, offset: 0, categorySlug: 'tech' });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].text).toBe('Tech Law');
  });

  it('should submit law with category', async () => {
    const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
    const categoryId = Number(catInfo.lastInsertRowid);

    const { id: lawId } = await lawService.submitLaw({
      title: 'Categorized Law',
      text: 'Text',
      author: '',
      email: '',
      categoryId
    });

    const rel = db.prepare('SELECT * FROM law_categories WHERE law_id = ?').get(lawId) as { category_id: number };
    expect(rel.category_id).toBe(categoryId);
  });

  it('does not persist a law when its category does not exist', async () => {
    await expect(lawService.submitLaw({
      title: 'Invalid category',
      text: 'This submission must roll back completely.',
      author: '',
      email: '',
      categoryId: 999999,
    })).rejects.toThrow('Invalid category ID');

    expect(db.prepare("SELECT COUNT(*) AS count FROM laws WHERE title = 'Invalid category'").get()).toEqual({ count: 0 });
  });

  it('should submit law with author only (no email) and set contact_type text', async () => {
    const { id: lawId } = await lawService.submitLaw({
      title: 'T',
      text: 'Author only law',
      author: 'Anonymous Human',
      email: '',
      categoryId: null
    });

    const attribution = db.prepare('SELECT * FROM attributions WHERE law_id = ?').get(lawId) as { name: string; contact_type: string; contact_value: string | null };
    expect(attribution).toBeDefined();
    expect(attribution.name).toBe('Anonymous Human');
    expect(attribution.contact_type).toBe('text');
    expect(attribution.contact_value).toBeNull();
  });

  it('uses Anonymous as the attribution name when only an email is submitted', async () => {
    const { id: lawId } = await lawService.submitLaw({
      title: 'Email only',
      text: 'An email-only submission preserves contact details privately.',
      email: 'submitter@example.com',
    });

    expect(db.prepare('SELECT name, contact_type, contact_value FROM attributions WHERE law_id = ?').get(lawId)).toEqual({
      name: 'Anonymous',
      contact_type: 'email',
      contact_value: 'submitter@example.com',
    });
  });

  it('finds duplicate candidates by shared terms', async () => {
    db.prepare("INSERT INTO laws (title, text, status) VALUES ('Backup Law', 'The backup you need is the one you forgot to test', 'published')").run();
    db.prepare("INSERT INTO laws (title, text, status) VALUES ('Line Law', 'The line you choose is always slowest', 'published')").run();

    const duplicates = await lawService.findDuplicateCandidates({ text: 'The backup you need failed before it was tested', limit: 5 }) as Array<{ title: string }>;

    expect(duplicates[0]!.title).toBe('Backup Law');
  });

  it('names the permanent slug of each duplicate candidate', async () => {
    db.prepare("INSERT INTO laws (title, slug, text, status) VALUES ('Backup Law', 'backup-law', 'The backup you need is the one you forgot to test', 'published')").run();

    const duplicates = await lawService.findDuplicateCandidates({ text: 'The backup you need failed before it was tested', limit: 5 }) as Array<{ slug: string | null }>;

    expect(duplicates[0]!.slug).toBe('backup-law');
  });

  it('ranks exact duplicate ties by votes and then newest id', async () => {
    const text = 'The exact duplicate law always fails';
    const oldest = Number(db.prepare("INSERT INTO laws (title, text, status) VALUES ('Oldest', ?, 'published')").run(text).lastInsertRowid);
    const voted = Number(db.prepare("INSERT INTO laws (title, text, status) VALUES ('Voted', ?, 'published')").run(text).lastInsertRowid);
    const newest = Number(db.prepare("INSERT INTO laws (title, text, status) VALUES ('Newest', ?, 'published')").run(text).lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter-1')").run(voted);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter-2')").run(newest);

    const duplicates = await lawService.findDuplicateCandidates({ text, limit: 5 }) as Array<{ id: number; match_type: string }>;

    expect(duplicates.map(({ id }) => id)).toEqual([newest, voted, oldest]);
    expect(duplicates.every(({ match_type }) => match_type === 'exact')).toBe(true);
  });

  it('scores fuzzy duplicate candidates without titles', async () => {
    db.prepare("INSERT INTO laws (text, status) VALUES ('The backup failed during deployment', 'published')").run();

    const duplicates = await lawService.findDuplicateCandidates({ text: 'The backup failed before deployment', limit: 5 }) as Array<{ title: string | null }>;

    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]!.title).toBeNull();
  });

  it('rejects unrelated duplicate candidates with only one shared significant term', async () => {
    db.prepare("INSERT INTO laws (title, text, status) VALUES ('Backup Law', 'The backup you need is the one you forgot to test', 'published')").run();

    const duplicates = await lawService.findDuplicateCandidates({ text: 'The backup failed before the deploy', limit: 5 });

    expect(duplicates).toEqual([]);
  });

  it('finds duplicate candidates with short fallback terms', async () => {
    db.prepare("INSERT INTO laws (title, text, status) VALUES ('Tiny Law', 'tiny phrase match', 'published')").run();

    const duplicates = await lawService.findDuplicateCandidates({ text: 'tiny phrase', limit: 5 }) as Array<{ title: string }>;

    expect(duplicates[0]!.title).toBe('Tiny Law');
  });

  it('uses the normalized input as a fallback duplicate search term when no words qualify', async () => {
    await expect(lawService.findDuplicateCandidates({ text: '---', limit: 5 })).resolves.toEqual([]);
  });

  it('should submit law without author and without categoryId', async () => {
    const { id: lawId } = await lawService.submitLaw({
      title: '',
      text: 'Anon Law',
      author: '',
      email: '',
      categoryId: null
    });

    const law = db.prepare('SELECT * FROM laws WHERE id = ?').get(lawId) as { text: string };
    expect(law.text).toBe('Anon Law');

    const attribution = db.prepare('SELECT * FROM attributions WHERE law_id = ?').get(lawId);
    expect(attribution).toBeUndefined();

    const category = db.prepare('SELECT * FROM law_categories WHERE law_id = ?').get(lawId);
    expect(category).toBeUndefined();
  });

  it('should fallback to recently featured law if no fresh laws available', async () => {
    // 1. Insert a law
    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
    
    // 2. Mark it as featured yesterday
    const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
    db.prepare('INSERT INTO law_of_the_day_history (law_id, featured_date) VALUES (?, ?)').run(law1.lastInsertRowid, yesterday);
    
    // 3. Try to get law of day (candidates query will fail, fallback should run)
    const result = await lawService.getLawOfTheDay();
    expect(result!.law.id).toBe(Number(law1.lastInsertRowid));
  });

  it('should return null if no published laws at all', async () => {
    const result = await lawService.getLawOfTheDay();
    expect(result).toBeNull();
  });

  it('returns null when the selected law can no longer be read', async () => {
    db.prepare("INSERT INTO laws (text, status) VALUES ('Transient law', 'published')").run();
    vi.spyOn(lawService, 'getLaw').mockResolvedValue(undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(lawService.getLawOfTheDay()).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('picked law 1 could not be read'));
  });

  it('keeps an unreadable pick as an empty answer for 5 seconds only', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
    db.prepare("INSERT INTO laws (text, status) VALUES ('Transient law', 'published')").run();
    const getLaw = vi.spyOn(lawService, 'getLaw').mockResolvedValue(undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await lawService.getLawOfTheDay();
    vi.setSystemTime(new Date('2026-11-25T10:00:04Z'));
    await lawService.getLawOfTheDay();
    expect(getLaw).toHaveBeenCalledTimes(1);

    vi.setSystemTime(new Date('2026-11-25T10:00:06Z'));
    await lawService.getLawOfTheDay();
    expect(getLaw).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  describe('getLawOfTheDay cache', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('answers a repeat call from memory without querying the database again', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      db.prepare("INSERT INTO laws (text, status) VALUES ('Cached Law', 'published')").run();
      const getLaw = vi.spyOn(lawService, 'getLaw');
      const select = vi.spyOn(lawService, 'selectLawOfTheDay');

      const first = await lawService.getLawOfTheDay();
      vi.setSystemTime(new Date('2026-11-25T10:00:30Z'));
      const second = await lawService.getLawOfTheDay();

      expect(second).toBe(first);
      expect(first!.featured_date).toBe('2026-11-25');
      expect(select).toHaveBeenCalledTimes(1);
      expect(getLaw).toHaveBeenCalledTimes(1);
    });

    it('reloads after the time limit for changes the revalidation cannot see', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      const lawId = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('Old text', 'published')").run().lastInsertRowid);
      expect((await lawService.getLawOfTheDay())!.law.text).toBe('Old text');

      // updated_at is left alone, as when a category or editorial note changes
      db.prepare("UPDATE laws SET text = 'New text' WHERE id = ?").run(lawId);
      vi.setSystemTime(new Date('2026-11-25T10:00:59Z'));
      expect((await lawService.getLawOfTheDay())!.law.text).toBe('Old text');

      vi.setSystemTime(new Date('2026-11-25T10:01:01Z'));
      expect((await lawService.getLawOfTheDay())!.law.text).toBe('New text');
    });

    it('shows a vote, a changed vote and a removed vote from VoteService on the featured law at once', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      const votes = new VoteService(db, () => lawService.invalidateLawOfTheDay());
      const lawId = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('Voted Law', 'published')").run().lastInsertRowid);
      expect((await lawService.getLawOfTheDay())!.law).toMatchObject({ upvotes: 0, downvotes: 0 });

      await votes.vote(lawId, 'up', 'v1');
      vi.setSystemTime(new Date('2026-11-25T10:00:01Z'));
      expect((await lawService.getLawOfTheDay())!.law).toMatchObject({ upvotes: 1, downvotes: 0 });

      await votes.vote(lawId, 'down', 'v1');
      vi.setSystemTime(new Date('2026-11-25T10:00:02Z'));
      expect((await lawService.getLawOfTheDay())!.law).toMatchObject({ upvotes: 0, downvotes: 1 });

      await votes.removeVote(lawId, 'v1');
      vi.setSystemTime(new Date('2026-11-25T10:00:03Z'));
      expect((await lawService.getLawOfTheDay())!.law).toMatchObject({ upvotes: 0, downvotes: 0 });
    });

    it('reloads after a vote on any other law too (a corollary vote changes the payload)', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      const votes = new VoteService(db, () => lawService.invalidateLawOfTheDay());
      db.prepare("INSERT INTO laws (text, status) VALUES ('Featured', 'published')").run();
      const otherId = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('Other', 'published')").run().lastInsertRowid);
      const getLaw = vi.spyOn(lawService, 'getLaw');
      const first = await lawService.getLawOfTheDay();
      expect(await lawService.getLawOfTheDay()).toBe(first);
      expect(getLaw).toHaveBeenCalledTimes(1);

      await votes.vote(otherId, 'up', 'v1');
      vi.setSystemTime(new Date('2026-11-25T10:00:05Z'));
      expect(await lawService.getLawOfTheDay()).toEqual(first);
      expect(getLaw).toHaveBeenCalledTimes(2);
    });

    it('computes the UTC date whatever the process time zone is', async () => {
      const zone = process.env.TZ;
      process.env.TZ = 'Asia/Tokyo';
      try {
        // 23:30 UTC is already the next day (08:30) in Tokyo
        vi.useFakeTimers({ now: new Date('2026-11-25T23:30:00Z') });
        db.prepare("INSERT INTO laws (text, status) VALUES ('Zone Law', 'published')").run();
        expect((await lawService.getLawOfTheDay())!.featured_date).toBe('2026-11-25');
      } finally {
        if (zone === undefined) delete process.env.TZ;
        else process.env.TZ = zone;
      }
    });

    it('drops the entry at once when the featured law is edited', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      const lawId = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('First Law', 'published')").run().lastInsertRowid);
      expect((await lawService.getLawOfTheDay())!.law.id).toBe(lawId);

      db.prepare("UPDATE laws SET text = 'First Law, edited', updated_at = '2030-01-01T00:00:00.000Z' WHERE id = ?").run(lawId);
      vi.setSystemTime(new Date('2026-11-25T10:00:10Z'));
      expect((await lawService.getLawOfTheDay())!.law.text).toBe('First Law, edited');
    });

    it('drops the entry at once when the featured law is rejected', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      const lawId = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('First Law', 'published')").run().lastInsertRowid);
      db.prepare("INSERT INTO laws (text, status) VALUES ('Second Law', 'published')").run();
      expect((await lawService.getLawOfTheDay())!.law.id).toBe(lawId);

      db.prepare("UPDATE laws SET status = 'rejected' WHERE id = ?").run(lawId);
      vi.setSystemTime(new Date('2026-11-25T10:00:20Z'));
      expect((await lawService.getLawOfTheDay())!.law.text).toBe('Second Law');
    });

    it('never serves yesterday\'s law after midnight UTC, even inside the time limit', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T23:59:30Z') });
      const monday = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('A Law', 'published')").run().lastInsertRowid);
      db.prepare("INSERT INTO laws (text, status) VALUES ('B Law', 'published')").run();
      const before = await lawService.getLawOfTheDay();
      expect(before).toMatchObject({ featured_date: '2026-11-25' });
      expect(before!.law.id).toBe(monday);
      const select = vi.spyOn(lawService, 'selectLawOfTheDay');

      // Only the date is asserted after midnight: the pick itself depends on SQLite's real clock (the 365-day window)
      vi.setSystemTime(new Date('2026-11-26T00:00:05Z'));
      const after = await lawService.getLawOfTheDay();
      expect(after!.featured_date).toBe('2026-11-26');
      expect(select).toHaveBeenCalledWith('2026-11-26');
    });

    it('keeps an empty answer only briefly, so the first published law shows up quickly', async () => {
      vi.useFakeTimers({ now: new Date('2026-11-25T10:00:00Z') });
      expect(await lawService.getLawOfTheDay()).toBeNull();

      db.prepare("INSERT INTO laws (text, status) VALUES ('New Law', 'published')").run();
      vi.setSystemTime(new Date('2026-11-25T10:00:04Z'));
      expect(await lawService.getLawOfTheDay()).toBeNull();

      vi.setSystemTime(new Date('2026-11-25T10:00:06Z'));
      expect((await lawService.getLawOfTheDay())!.law.text).toBe('New Law');
    });
  });

  it('should return null for getLaw when law not found', async () => {
    const law = await lawService.getLaw(999);
    expect(law).toBeUndefined();
  });

  it('should return attributions without contact_value or contact_type (privacy)', async () => {
    const info = db.prepare("INSERT INTO laws (text, status) VALUES ('Law with attribution', 'published')").run();
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO attributions (law_id, name, contact_type, contact_value, note) VALUES (?, 'Jane', 'email', 'jane@example.com', 'Austin')").run(id);

    const law = await lawService.getLaw(id);
    expect(law).toBeDefined();
    expect(Array.isArray(law!.attributions)).toBe(true);
    expect((law as any).attributions).toHaveLength(1);
    const att = (law as any).attributions[0];
    expect(att.name).toBe('Jane');
    expect(att.note).toBe('Austin');
    expect(att).not.toHaveProperty('contact_value');
    expect(att).not.toHaveProperty('contact_type');
  });

  it('should sort laws by score (default)', async () => {
    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
    const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 2', 'published')").run();
    const law3 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 3', 'published')").run();

    // Law 2 gets 3 upvotes, Law 1 gets 1 upvote, Law 3 gets 0
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter1')").run(law2.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter2')").run(law2.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter3')").run(law2.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter1')").run(law1.lastInsertRowid);

    const result = await lawService.listLaws({ limit: 10, offset: 0, sort: 'score', order: 'desc' });
    expect(result.data[0].text).toBe('Law 2'); // 3 upvotes
    expect(result.data[1].text).toBe('Law 1'); // 1 upvote
    expect(result.data[2].text).toBe('Law 3'); // 0 upvotes
  });

  it('should sort laws by upvotes descending', async () => {
    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
    const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 2', 'published')").run();

    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter1')").run(law2.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter2')").run(law2.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter1')").run(law1.lastInsertRowid);

    const result = await lawService.listLaws({ limit: 10, offset: 0, sort: 'upvotes', order: 'desc' });
    expect(result.data[0].text).toBe('Law 2'); // 2 upvotes
    expect(result.data[1].text).toBe('Law 1'); // 1 upvote
  });

  it('should sort laws by created_at ascending (oldest first)', async () => {
    // Insert with explicit timestamps
    db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Oldest', 'published', '2020-01-01T00:00:00Z')").run();
    db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Middle', 'published', '2022-01-01T00:00:00Z')").run();
    db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Newest', 'published', '2024-01-01T00:00:00Z')").run();

    const result = await lawService.listLaws({ limit: 10, offset: 0, sort: 'created_at', order: 'asc' });
    expect(result.data[0].text).toBe('Oldest');
    expect(result.data[1].text).toBe('Middle');
    expect(result.data[2].text).toBe('Newest');
  });

  it('pages laws that share a created_at without skipping or repeating one (the site build reads every law this way)', async () => {
    for (let index = 1; index <= 5; index += 1) {
      db.prepare("INSERT INTO laws (text, status, created_at) VALUES (?, 'published', '2025-08-09T16:15:37.301Z')").run(`Tied ${index}`);
    }

    const pages = [];
    for (const offset of [0, 2, 4]) {
      pages.push(...(await lawService.listLaws({ limit: 2, offset, sort: 'created_at', order: 'asc' })).data);
    }

    const ids = pages.map((law: { id: number }) => law.id);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toEqual([...ids].sort((a: number, b: number) => b - a));
  });

  it('should sort laws by created_at descending (newest first)', async () => {
    db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Oldest', 'published', '2020-01-01T00:00:00Z')").run();
    db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Newest', 'published', '2024-01-01T00:00:00Z')").run();

    const result = await lawService.listLaws({ limit: 10, offset: 0, sort: 'created_at', order: 'desc' });
    expect(result.data[0].text).toBe('Newest');
    expect(result.data[1].text).toBe('Oldest');
  });

  it('should sort laws by last_voted_at descending', async () => {
    const law1 = db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Law 1', 'published', '2020-01-01T00:00:00Z')").run();
    const law2 = db.prepare("INSERT INTO laws (text, status, created_at) VALUES ('Law 2', 'published', '2020-01-01T00:00:00Z')").run();

    // Law 1 was voted on more recently
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier, created_at) VALUES (?, 'up', 'voter1', '2024-01-01T00:00:00Z')").run(law1.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier, created_at) VALUES (?, 'up', 'voter1', '2022-01-01T00:00:00Z')").run(law2.lastInsertRowid);

    const result = await lawService.listLaws({ limit: 10, offset: 0, sort: 'last_voted_at', order: 'desc' });
    expect(result.data[0].text).toBe('Law 1'); // More recent vote
    expect(result.data[1].text).toBe('Law 2');
  });

  it('should default to score desc when no sort specified', async () => {
    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Low Score', 'published')").run();
    const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('High Score', 'published')").run();

    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter1')").run(law2.lastInsertRowid);
    db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter2')").run(law2.lastInsertRowid);

    // No sort parameter
    const result = await lawService.listLaws({ limit: 10, offset: 0 });
    expect(result.data[0].text).toBe('High Score');
  });

  it('should exclude corollaries when excludeCorollaries is true', async () => {
    const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Parent Law', 'published')").run();
    const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Corollary Law', 'published')").run();
    const id1 = Number(law1.lastInsertRowid);
    const id2 = Number(law2.lastInsertRowid);
    db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (?, ?, 'COROLLARY_OF')").run(id2, id1);

    const result = await lawService.listLaws({ limit: 10, offset: 0, excludeCorollaries: true });
    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe(id1);
    expect(result.data[0].text).toBe('Parent Law');
    expect(result.total).toBe(1);
  });

  it('should throw error when law insert fails', async () => {
    // Mock db.prepare to return a statement that returns null from get()
    const originalPrepare = db.prepare.bind(db);
    vi.spyOn(db, 'prepare').mockImplementation(((sql: string) => {
      if (sql.includes('INSERT INTO laws')) {
        return {
          get: () => null,
          run: () => ({ changes: 0 }),
        } as ReturnType<InstanceType<typeof Database>['prepare']>;
      }
      return originalPrepare(sql);
    }) as InstanceType<typeof Database>['prepare']);

    await expect(lawService.submitLaw({
      title: 'Test',
      text: 'Test text',
      author: '',
      email: '',
      categoryId: null
    })).rejects.toThrow('Failed to insert law');
  });

  describe('suggestions', () => {
    beforeEach(() => {
      // Insert test laws
      db.prepare("INSERT INTO laws (text, title, status) VALUES ('Test law about computers', 'Computer Law', 'published')").run();
      db.prepare("INSERT INTO laws (text, status) VALUES ('Another test law', 'published')").run();
      db.prepare("INSERT INTO laws (text, status) VALUES ('Computer programming tips', 'published')").run();
      db.prepare("INSERT INTO laws (text, status) VALUES ('Unrelated law', 'published')").run();
      db.prepare("INSERT INTO laws (text, status) VALUES ('Draft law', 'draft')").run();
    });

    it('should return suggestions for matching query', async () => {
      const result = await lawService.suggestions({ q: 'test', limit: 10 });
      expect(result.data).toBeDefined();
      expect(result.data.length).toBeGreaterThan(0);
      expect(result.data[0]).toHaveProperty('id');
      expect(result.data[0]).toHaveProperty('text');
    });

    it('names the permanent slug of each suggested law (null until one is assigned)', async () => {
      db.prepare("UPDATE laws SET slug = 'computer-law' WHERE title = 'Computer Law'").run();
      const result = await lawService.suggestions({ q: 'computers', limit: 10 }) as { data: { title: string | null; slug: string | null }[] };
      expect(result.data.find((row) => row.title === 'Computer Law')?.slug).toBe('computer-law');
      const bare = await lawService.suggestions({ q: 'Another test', limit: 10 }) as { data: { slug: string | null }[] };
      expect(bare.data[0]).toHaveProperty('slug', null);
    });

    it('should prioritize text matches over title matches', async () => {
      const result = await lawService.suggestions({ q: 'computer', limit: 10 });
      expect(result.data.length).toBeGreaterThan(0);
      // First result should be the one with "computer" in text, not just title
      const firstLaw = result.data[0] as { text: string };
      expect(firstLaw.text.toLowerCase()).toContain('computer');
    });

    it('should respect limit parameter', async () => {
      const result = await lawService.suggestions({ q: 'law', limit: 2 });
      expect(result.data.length).toBeLessThanOrEqual(2);
    });

    it('should cap limit at 20', async () => {
      const result = await lawService.suggestions({ q: 'law', limit: 100 });
      expect(result.data.length).toBeLessThanOrEqual(20);
    });

    it('should return empty array for query shorter than 2 characters', async () => {
      const result = await lawService.suggestions({ q: 'a', limit: 10 });
      expect(result.data).toEqual([]);
    });

    it('should return empty array for empty query', async () => {
      const result = await lawService.suggestions({ q: '', limit: 10 });
      expect(result.data).toEqual([]);
    });

    it('should return empty array for no matches', async () => {
      const result = await lawService.suggestions({ q: 'nonexistentquery12345', limit: 10 });
      expect(result.data).toEqual([]);
    });

    it('should only return published laws', async () => {
      const result = await lawService.suggestions({ q: 'draft', limit: 10 });
      // Should not include the draft law
      const draftLaw = (result.data as { text: string }[]).find(law => law.text.includes('Draft'));
      expect(draftLaw).toBeUndefined();
    });

    it('should handle special characters in query', async () => {
      db.prepare("INSERT INTO laws (text, status) VALUES ('Law with % special chars', 'published')").run();
      const result = await lawService.suggestions({ q: '% special', limit: 10 });
      expect(result.data.length).toBeGreaterThan(0);
    });

    it('should sort by score when multiple matches', async () => {
      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('High score law', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Low score law', 'published')").run();
      
      // Add votes to law1
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter1')").run(law1.lastInsertRowid);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'voter2')").run(law1.lastInsertRowid);

      const result = await lawService.suggestions({ q: 'score', limit: 10 });
      expect(result.data.length).toBeGreaterThan(0);
      // Higher scored law should appear first
      expect((result.data[0] as { text: string }).text).toBe('High score law');
    });
  });

  describe('corollaries', () => {
    function insertLaw(text: string, status = 'published', title: string | null = null): number {
      return Number(db.prepare('INSERT INTO laws (title, text, status) VALUES (?, ?, ?)').run(title, text, status).lastInsertRowid);
    }
    function link(childId: number, parentId: number): void {
      db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (?, ?, 'COROLLARY_OF')").run(childId, parentId);
    }

    it('getLaw returns published corollaries in link order with votes', async () => {
      const parent = insertLaw('Parent law text');
      const first = insertLaw('First corollary text', 'published', 'First');
      const second = insertLaw('Second corollary text');
      link(second, parent);
      link(first, parent);
      db.prepare("UPDATE laws SET slug = 'first' WHERE id = ?").run(first);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'a')").run(first);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'down', 'b')").run(first);

      const law = await lawService.getLaw(parent);
      expect(law?.corollaries).toEqual([
        { id: second, slug: null, title: null, text: 'Second corollary text', upvotes: 0, downvotes: 0 },
        { id: first, slug: 'first', title: 'First', text: 'First corollary text', upvotes: 1, downvotes: 1 }
      ]);
      expect(law?.corollary_of).toBeNull();
    });

    it('getLaw hides unpublished corollaries', async () => {
      const parent = insertLaw('Parent law text');
      const hidden = insertLaw('Hidden corollary', 'in_review');
      const rejected = insertLaw('Rejected corollary', 'rejected');
      link(hidden, parent);
      link(rejected, parent);

      expect((await lawService.getLaw(parent))?.corollaries).toEqual([]);
    });

    it('getLaw returns an empty corollaries list for a law without any', async () => {
      const law = await lawService.getLaw(insertLaw('Plain law'));
      expect(law?.corollaries).toEqual([]);
      expect(law?.corollary_of).toBeNull();
    });

    it('getLaw returns corollary_of for a corollary whose parent is published', async () => {
      const parent = insertLaw('Parent law text', 'published', 'Parent title');
      const child = insertLaw('Child corollary text', 'published', 'Corollary');
      link(child, parent);

      const law = await lawService.getLaw(child);
      expect(law?.corollary_of).toEqual({ id: parent, slug: null, title: 'Parent title', text: 'Parent law text' });
      expect(law?.corollaries).toEqual([]);
    });

    it('getLaw returns corollary_of null when the parent is not published', async () => {
      const parent = insertLaw('Parent law text', 'in_review');
      const child = insertLaw('Child corollary text');
      link(child, parent);

      expect((await lawService.getLaw(child))?.corollary_of).toBeNull();
    });

    it('getLaw and listLaws use the first published parent when a child is linked to two', async () => {
      const draftParent = insertLaw('Draft parent text', 'in_review');
      const parent = insertLaw('Published parent text');
      const child = insertLaw('Child corollary text');
      link(child, draftParent);
      link(child, parent);

      expect((await lawService.getLaw(child))?.corollary_of).toMatchObject({ id: parent });
      const { data } = await lawService.listLaws({ limit: 10, offset: 0 });
      expect(data.find((row) => row.id === child)?.corollary_of_id).toBe(parent);
    });

    it('listLaws rows carry corollary_of_id when the parent is published', async () => {
      const parent = insertLaw('Parent law text');
      const child = insertLaw('Child corollary text');
      link(child, parent);

      const { data } = await lawService.listLaws({ limit: 10, offset: 0 });
      const byId = new Map(data.map((row) => [row.id, row]));
      expect(byId.get(child)?.corollary_of_id).toBe(parent);
      expect(byId.get(parent)?.corollary_of_id).toBeNull();
    });

    it('listLaws leaves corollary_of_id null when the parent is not published', async () => {
      const parent = insertLaw('Parent law text', 'in_review');
      const child = insertLaw('Child corollary text');
      link(child, parent);

      const { data } = await lawService.listLaws({ limit: 10, offset: 0 });
      expect(data).toHaveLength(1);
      expect(data[0].corollary_of_id).toBeNull();
    });

    it('listLaws counts a child once even when it is linked twice', async () => {
      const parent = insertLaw('Parent law text');
      const child = insertLaw('Child corollary text');
      link(child, parent);
      link(child, parent);

      const { data, total } = await lawService.listLaws({ limit: 10, offset: 0 });
      expect(total).toBe(2);
      expect(data).toHaveLength(2);
    });

    it('excludeCorollaries keeps a child whose parent is not published', async () => {
      const parent = insertLaw('Parent law text', 'in_review');
      const child = insertLaw('Child corollary text');
      link(child, parent);

      const { data, total } = await lawService.listLaws({ limit: 10, offset: 0, excludeCorollaries: true });
      expect(data.map((row) => row.id)).toEqual([child]);
      expect(total).toBe(1);
    });
  });

  describe('getLaw with categories', () => {
    it('should return category_id and category_ids for law with categories', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = Number(catInfo.lastInsertRowid);

      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Law', 'published')").run();
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, categoryId);

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));
      expect(law).toBeDefined();
      expect(law!.category_id).toBe(categoryId);
      expect(law!.category_ids).toEqual([categoryId]);
    });

    it('should return multiple category_ids for law with multiple categories', async () => {
      const cat1 = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const cat2 = db.prepare("INSERT INTO categories (slug, title) VALUES ('humor', 'Humor')").run();

      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Multi-Category Law', 'published')").run();
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, cat1.lastInsertRowid);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, cat2.lastInsertRowid);

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));
      expect(law).toBeDefined();
      expect(law!.category_id).toBe(Number(cat1.lastInsertRowid));
      expect(law!.category_ids).toHaveLength(2);
      expect(law!.category_ids).toContain(Number(cat1.lastInsertRowid));
      expect(law!.category_ids).toContain(Number(cat2.lastInsertRowid));
    });

    it('should return null category_id and empty category_ids for law without categories', async () => {
      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('No Category Law', 'published')").run();

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));
      expect(law).toBeDefined();
      expect(law!.category_id).toBeNull();
      expect(law!.category_ids).toEqual([]);
    });

    it('should return category_context when category has law_context', async () => {
      const catInfo = db.prepare(
        "INSERT INTO categories (slug, title, law_context) VALUES ('tech', 'Technology', 'In tech, things break when you need them most.')"
      ).run();
      const categoryId = Number(catInfo.lastInsertRowid);

      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Law', 'published')").run();
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, categoryId);

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));
      expect(law).toBeDefined();
      expect(law!.category_slug).toBe('tech');
      expect(law!.category_name).toBe('Technology');
      expect(law!.category_context).toBe('In tech, things break when you need them most.');
    });

    it('should not set category_context when category law_context is empty', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title, law_context) VALUES ('tech', 'Technology', '')").run();
      const categoryId = Number(catInfo.lastInsertRowid);

      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Law', 'published')").run();
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, categoryId);

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));
      expect(law).toBeDefined();
      expect(law!.category_slug).toBe('tech');
      expect(law!.category_context).toBeUndefined();
    });

    it('should not set category_context when category law_context is null', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title, law_context) VALUES ('tech', 'Technology', NULL)").run();
      const categoryId = Number(catInfo.lastInsertRowid);

      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Law', 'published')").run();
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, categoryId);

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));
      expect(law).toBeDefined();
      expect(law!.category_slug).toBe('tech');
      expect(law!.category_context).toBeUndefined();
    });

    it('returns category ids even when the primary category has been deleted', async () => {
      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('Orphaned Category Law', 'published')").run();
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawInfo.lastInsertRowid, 999);

      const law = await lawService.getLaw(Number(lawInfo.lastInsertRowid));

      expect(law!.category_ids).toEqual([999]);
      expect(law!.category_slug).toBeUndefined();
      expect(law!.category_name).toBeUndefined();
    });
  });

  describe('getRelatedLaws', () => {
    it('should return empty array when law has no categories', async () => {
      const lawInfo = db.prepare("INSERT INTO laws (text, status) VALUES ('No Category Law', 'published')").run();

      const related = await lawService.getRelatedLaws(Number(lawInfo.lastInsertRowid));
      expect(related).toEqual([]);
    });

    it('should return related laws from same category', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 1', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 2', 'published')").run();
      const law3 = db.prepare("INSERT INTO laws (text, status) VALUES ('Law 3', 'published')").run();

      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law2.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law3.lastInsertRowid, categoryId);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid)) as { text: string }[];
      expect(related).toHaveLength(2);
      expect(related.map(r => r.text)).toContain('Law 2');
      expect(related.map(r => r.text)).toContain('Law 3');
    });

    it('names the permanent slug of each related law', async () => {
      const categoryId = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run().lastInsertRowid;
      const ids = ['one', 'two'].map((word) => Number(db.prepare("INSERT INTO laws (text, slug, status) VALUES (?, ?, 'published')").run(`Law ${word}`, `law-${word}`).lastInsertRowid));
      for (const id of ids) db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(id, categoryId);

      const related = await lawService.getRelatedLaws(ids[0]!) as { id: number; slug: string }[];
      expect(related).toEqual([expect.objectContaining({ id: ids[1], slug: 'law-two' })]);

      const bare = Number(db.prepare("INSERT INTO laws (text, status) VALUES ('Hand published', 'published')").run().lastInsertRowid);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(bare, categoryId);
      const withBare = await lawService.getRelatedLaws(ids[0]!) as { id: number; slug: string | null }[];
      expect(withBare.find((row) => row.id === bare)?.slug).toBeNull();
    });

    it('should exclude the current law from results', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current Law', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Related Law', 'published')").run();

      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law2.lastInsertRowid, categoryId);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid)) as { text: string; id: number }[];
      expect(related).toHaveLength(1);
      expect(related[0].text).toBe('Related Law');
      expect(related.map(r => r.id)).not.toContain(Number(law1.lastInsertRowid));
    });

    it('should respect limit parameter', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current', 'published')").run();
      for (let i = 2; i <= 10; i++) {
        const lawN = db.prepare(`INSERT INTO laws (text, status) VALUES ('Law ${i}', 'published')`).run();
        db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawN.lastInsertRowid, categoryId);
      }
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid), { limit: 3 });
      expect(related).toHaveLength(3);
    });

    it('should sort by score descending', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Low Score', 'published')").run();
      const law3 = db.prepare("INSERT INTO laws (text, status) VALUES ('High Score', 'published')").run();

      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law2.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law3.lastInsertRowid, categoryId);

      // High Score gets 3 upvotes, Low Score gets 1
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'v1')").run(law3.lastInsertRowid);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'v2')").run(law3.lastInsertRowid);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'v3')").run(law3.lastInsertRowid);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'v1')").run(law2.lastInsertRowid);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid)) as { text: string }[];
      expect(related[0].text).toBe('High Score');
      expect(related[1].text).toBe('Low Score');
    });

    it('should only return published laws', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Published', 'published')").run();
      const law3 = db.prepare("INSERT INTO laws (text, status) VALUES ('In Review', 'in_review')").run();

      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law2.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law3.lastInsertRowid, categoryId);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid)) as { text: string }[];
      expect(related).toHaveLength(1);
      expect(related[0].text).toBe('Published');
    });

    describe('without votes', () => {
      let ids: number[];

      beforeEach(() => {
        const categoryId = db.prepare("INSERT INTO categories (slug, title) VALUES ('misc', 'Miscellaneous')").run().lastInsertRowid;
        ids = [];
        for (let i = 1; i <= 30; i++) {
          const id = Number(db.prepare("INSERT INTO laws (text, status) VALUES (?, 'published')").run(`Law ${i}`).lastInsertRowid);
          db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(id, categoryId);
          ids.push(id);
        }
      });

      const relatedIds = async (lawId: number, limit = 3): Promise<number[]> =>
        ((await lawService.getRelatedLaws(lawId, { limit })) as { id: number }[]).map((r) => r.id);

      it('gives the same laws on every request for the same page', async () => {
        const first = await relatedIds(ids[0]!);
        expect(first).toHaveLength(3);
        expect(await relatedIds(ids[0]!)).toEqual(first);
      });

      it('does not give every page the newest laws', async () => {
        const newest = [...ids].reverse().slice(0, 3);
        const lists = await Promise.all(ids.slice(0, 10).map((id) => relatedIds(id)));
        expect(new Set(lists.map((list) => list.join(','))).size).toBeGreaterThan(5);
        expect(lists.filter((list) => list.join(',') === newest.join(',')).length).toBeLessThan(3);
      });

      it('ranks an upvoted law ahead of the id-dependent tie-break order', async () => {
        const upvoted = ids[4]!;
        db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'v1')").run(upvoted);
        for (const id of [ids[0]!, ids[10]!, ids[20]!]) {
          expect((await relatedIds(id))[0]).toBe(upvoted);
        }
      });
    });

    describe('corollaries', () => {
      let categoryId: number;

      beforeEach(() => {
        categoryId = Number(db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run().lastInsertRowid);
      });

      const insertLaw = (text: string, status = 'published'): number => {
        const id = Number(db.prepare('INSERT INTO laws (text, status) VALUES (?, ?)').run(text, status).lastInsertRowid);
        db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(id, categoryId);
        return id;
      };
      const markCorollary = (child: number, parent: number): void => {
        db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (?, ?, 'COROLLARY_OF')").run(child, parent);
      };
      const upvote = (lawId: number, voter = 'v1'): void => {
        db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', ?)").run(lawId, voter);
      };
      const relatedIds = async (lawId: number, options?: { limit: number }): Promise<number[]> =>
        ((await lawService.getRelatedLaws(lawId, options)) as { id: number }[]).map((r) => r.id);

      it('should not return corollaries', async () => {
        const current = insertLaw('Current');
        const standalone = insertLaw('Standalone');
        const parent = insertLaw('Parent');
        markCorollary(insertLaw('Child corollary'), parent);
        // A relation that is not a corollary does not hide a law
        const commented = insertLaw('Commented law');
        db.prepare("INSERT INTO law_relations (from_law_id, to_law_id, relation_type) VALUES (?, ?, 'COMMENT_ON')").run(commented, standalone);

        expect((await relatedIds(current)).sort((a, b) => a - b)).toEqual([standalone, parent, commented]);
      });

      it('should not return corollaries even when they have the most votes', async () => {
        const current = insertLaw('Current');
        const parent = insertLaw('Parent');
        const child = insertLaw('Popular corollary');
        markCorollary(child, parent);
        upvote(child);

        expect(await relatedIds(current)).toEqual([parent]);
      });

      it('should not let corollaries use up the limit', async () => {
        const current = insertLaw('Current');
        const parent = insertLaw('Parent');
        const standalone = [insertLaw('Standalone 1'), insertLaw('Standalone 2'), insertLaw('Standalone 3')];
        for (const name of ['A', 'B', 'C']) {
          const child = insertLaw(`Popular corollary ${name}`);
          markCorollary(child, parent);
          upvote(child, `voter-${name}`);
        }

        const related = await relatedIds(current, { limit: 3 });
        expect(related).toHaveLength(3);
        expect(related.every((id) => id === parent || standalone.includes(id))).toBe(true);
      });

      it('should list the parent but not the sibling corollaries on a corollary page', async () => {
        const parent = insertLaw('Parent');
        const current = insertLaw('Corollary');
        const sibling = insertLaw('Sibling corollary');
        const standalone = insertLaw('Standalone');
        markCorollary(current, parent);
        markCorollary(sibling, parent);

        expect((await relatedIds(current)).sort((a, b) => a - b)).toEqual([parent, standalone]);
      });

      it('should still return a corollary whose parent is not published', async () => {
        const current = insertLaw('Current');
        const underReview = insertLaw('Corollary of a law in review');
        const underRejected = insertLaw('Corollary of a rejected law');
        markCorollary(underReview, insertLaw('Parent in review', 'in_review'));
        markCorollary(underRejected, insertLaw('Rejected parent', 'rejected'));

        expect((await relatedIds(current)).sort((a, b) => a - b)).toEqual([underReview, underRejected]);
      });

      it('should not return a corollary that has one published parent and one unpublished parent', async () => {
        const current = insertLaw('Current');
        const publishedParent = insertLaw('Published parent');
        const child = insertLaw('Corollary of two laws');
        markCorollary(child, publishedParent);
        markCorollary(child, insertLaw('Parent in review', 'in_review'));

        expect(await relatedIds(current)).toEqual([publishedParent]);
      });
    });

    it('should handle laws with multiple categories', async () => {
      const cat1 = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const cat2 = db.prepare("INSERT INTO categories (slug, title) VALUES ('humor', 'Humor')").run();

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (text, status) VALUES ('Tech Only', 'published')").run();
      const law3 = db.prepare("INSERT INTO laws (text, status) VALUES ('Humor Only', 'published')").run();

      // Current law is in both categories
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, cat1.lastInsertRowid);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, cat2.lastInsertRowid);
      // Tech Only in tech category
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law2.lastInsertRowid, cat1.lastInsertRowid);
      // Humor Only in humor category
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law3.lastInsertRowid, cat2.lastInsertRowid);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid)) as { text: string }[];
      expect(related).toHaveLength(2);
      expect(related.map(r => r.text)).toContain('Tech Only');
      expect(related.map(r => r.text)).toContain('Humor Only');
    });

    it('should return a law in several of the current law\'s categories once', async () => {
      const cat1 = Number(db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run().lastInsertRowid);
      const cat2 = Number(db.prepare("INSERT INTO categories (slug, title) VALUES ('humor', 'Humor')").run().lastInsertRowid);
      const insertLaw = (text: string, categories: number[]): number => {
        const id = Number(db.prepare("INSERT INTO laws (text, status) VALUES (?, 'published')").run(text).lastInsertRowid);
        for (const category of categories) db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(id, category);
        return id;
      };
      const current = insertLaw('Current', [cat1, cat2]);
      const shared = insertLaw('In both categories', [cat1, cat2]);
      const techOnly = insertLaw('Tech only', [cat1]);
      const humorOnly = insertLaw('Humor only', [cat2]);

      const related = (await lawService.getRelatedLaws(current)) as { id: number }[];
      expect(related.map((r) => r.id).sort((a, b) => a - b)).toEqual([shared, techOnly, humorOnly]);
      expect(await lawService.getRelatedLaws(current, { limit: 2 })).toHaveLength(2);
    });

    it('should return laws with upvotes and downvotes fields', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current', 'published')").run();
      const law2 = db.prepare("INSERT INTO laws (title, text, status) VALUES ('Related Title', 'Related Text', 'published')").run();

      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law2.lastInsertRowid, categoryId);

      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'up', 'v1')").run(law2.lastInsertRowid);
      db.prepare("INSERT INTO votes (law_id, vote_type, voter_identifier) VALUES (?, 'down', 'v2')").run(law2.lastInsertRowid);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid)) as { id: number; title: string; text: string; upvotes: number; downvotes: number; score: number }[];
      expect(related).toHaveLength(1);
      expect(related[0].id).toBe(Number(law2.lastInsertRowid));
      expect(related[0].title).toBe('Related Title');
      expect(related[0].text).toBe('Related Text');
      expect(related[0].upvotes).toBe(1);
      expect(related[0].downvotes).toBe(1);
      expect(related[0].score).toBe(0);
    });

    it('should use default limit of 5', async () => {
      const catInfo = db.prepare("INSERT INTO categories (slug, title) VALUES ('tech', 'Technology')").run();
      const categoryId = catInfo.lastInsertRowid;

      const law1 = db.prepare("INSERT INTO laws (text, status) VALUES ('Current', 'published')").run();
      for (let i = 2; i <= 10; i++) {
        const lawN = db.prepare(`INSERT INTO laws (text, status) VALUES ('Law ${i}', 'published')`).run();
        db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(lawN.lastInsertRowid, categoryId);
      }
      db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)').run(law1.lastInsertRowid, categoryId);

      const related = await lawService.getRelatedLaws(Number(law1.lastInsertRowid));
      expect(related).toHaveLength(5);
    });
  });

  describe('getRandomLaw', () => {
    it('should return a published law', async () => {
      db.prepare("INSERT INTO laws (text, status) VALUES ('Random Law', 'published')").run();

      const law = await lawService.getRandomLaw();
      expect(law).toBeDefined();
      expect(law!.text).toBe('Random Law');
    });

    it('names the permanent slug of the random law', async () => {
      db.prepare("INSERT INTO laws (text, slug, status) VALUES ('Random Law', 'random-law', 'published')").run();

      expect((await lawService.getRandomLaw())!.slug).toBe('random-law');
    });

    it('reports a null slug for a law that has none yet', async () => {
      db.prepare("INSERT INTO laws (text, status) VALUES ('Hand published', 'published')").run();

      expect((await lawService.getRandomLaw())!.slug).toBeNull();
    });

    it('should return undefined when no published laws exist', async () => {
      db.prepare("INSERT INTO laws (text, status) VALUES ('Draft Law', 'in_review')").run();

      const law = await lawService.getRandomLaw();
      expect(law).toBeUndefined();
    });

    it('should only return published laws', async () => {
      db.prepare("INSERT INTO laws (text, status) VALUES ('Published', 'published')").run();
      db.prepare("INSERT INTO laws (text, status) VALUES ('In Review', 'in_review')").run();
      db.prepare("INSERT INTO laws (text, status) VALUES ('Rejected', 'rejected')").run();

      const results = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const law = await lawService.getRandomLaw();
        if (law) results.add(law.text as string);
      }

      expect(results.has('Published')).toBe(true);
      expect(results.has('In Review')).toBe(false);
      expect(results.has('Rejected')).toBe(false);
    });

    it('should return a law with attributions field', async () => {
      const info = db.prepare("INSERT INTO laws (text, status) VALUES ('Law With Attr', 'published')").run();
      db.prepare("INSERT INTO attributions (law_id, name) VALUES (?, 'Murphy')").run(info.lastInsertRowid);

      const law = await lawService.getRandomLaw();
      expect(law).toBeDefined();
      expect(Array.isArray(law!.attributions)).toBe(true);
      expect((law!.attributions as { name: string }[])[0].name).toBe('Murphy');
    });
  });
});
