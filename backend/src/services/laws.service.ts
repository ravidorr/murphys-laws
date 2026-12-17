import type Database from 'better-sqlite3';
import { safeParseJsonArray } from '../utils/helpers.ts';
import { parseLawRef } from '../utils/law-slug.ts';
import { sameText } from '../utils/corollary-input.ts';
import {
  getCorollaries,
  getCorollaryOf,
  createCorollaryChildren,
  COROLLARY_RELATION,
  WEB_COROLLARY_PATH,
  LawRelationError,
  type CorollaryChildInput,
  type RelatedLaw
} from './law-relations.service.ts';
import { isUsefulDuplicateMatch, scoreDuplicateSimilarity } from '../../../shared/modules/duplicate-similarity.ts';

type Db = InstanceType<typeof Database>;

const LAW_OF_DAY_CACHE_TTL_MS = 60 * 1000;
const LAW_OF_DAY_EMPTY_CACHE_TTL_MS = 5 * 1000;

/**
 * Appended to a query over `laws l` to leave out corollaries: laws that are the "from" side of a COROLLARY_OF
 * relation whose parent is published. A corollary under an unpublished parent has no page to point at, so it stays
 * an ordinary law (the same published-parent rule that sets corollary_of_id).
 */
const EXCLUDE_PUBLISHED_COROLLARIES = ` AND NOT EXISTS (SELECT 1 FROM law_relations r JOIN laws p ON p.id = r.to_law_id WHERE r.from_law_id = l.id AND r.relation_type = '${COROLLARY_RELATION}' AND p.status = 'published')`;

export interface ListLawsParams {
  limit: number;
  offset: number;
  q?: string;
  categoryId?: number | null;
  categorySlug?: string | null;
  attribution?: string;
  sort?: string;
  order?: string;
  /** When true, exclude laws that are corollaries (from_law_id in law_relations with COROLLARY_OF) */
  excludeCorollaries?: boolean;
}

/** Law shape returned by getLaw / getLawOfTheDay; compatible with IFeedLawService */
export interface LawRow {
  id: number;
  /** Permanent URL slug; null only for a law set to published directly in SQL that the next migrate has not reached yet. */
  slug?: string | null;
  title?: string | null;
  text: string;
  [key: string]: unknown;
}

interface CountRow {
  total: number;
}

interface ListLawRow {
  id: number;
  slug?: string | null;
  title?: string | null;
  text: string;
  file_path?: string | null;
  line_number?: number | null;
  created_at: string;
  attributions: string;
  upvotes: number;
  downvotes: number;
  score: number;
  last_voted_at: string;
  category_id?: number | null;
  category_slug?: string | null;
  category_name?: string | null;
  has_editorial?: number;
  [key: string]: unknown;
}

interface ListedLawRow {
  [key: string]: unknown;
  id: number;
  title?: string | null;
  text: string;
  attributions: unknown[];
}

interface LawDbRow {
  id: number;
  title?: string | null;
  text: string;
  attributions: string | unknown[];
  upvotes: number;
  downvotes: number;
  category_ids?: number[];
  category_id?: number | null;
  [key: string]: unknown;
}

/** A corollary as the law page lists it. */
interface CorollaryCard {
  id: number;
  slug: string | null;
  title: string | null;
  text: string;
  upvotes: number;
  downvotes: number;
}

interface LawCategoryRow {
  category_id: number;
}

interface LawOfTheDayHistoryRow {
  law_id: number;
}

/** The day's pick as `selectLawOfTheDay` reports it; `created` is false when the pick was already there. */
export interface LawOfTheDayPick {
  lawId: number;
  featuredDate: string;
  created: boolean;
}

interface EditorialRow {
  explanation: string;
  practical_example: string;
  source_label: string;
  source_url: string;
  reviewed_at: string;
  // The origin columns of migration 027: absent from the row of a database that has not run it yet.
  origin_status?: string | null;
  origin_summary?: string | null;
  origin_caveat?: string | null;
  earliest_known?: string | null;
  sources?: string | null;
  // The columns of migration 030: absent from the row of a database that has not run it yet.
  editorial_assistant_written_at?: string | null;
  origin_assistant_written_at?: string | null;
}

/** A source behind a law's origin text: what it is and what it backs up. */
interface EditorialSource {
  label: string;
  url: string;
  supports?: string;
}

/** The editorial object the API returns: the five fields of migration 016, and each origin field the law has. */
interface EditorialPayload {
  explanation: string;
  practical_example: string;
  source_label: string;
  source_url: string;
  reviewed_at: string;
  origin_status?: string;
  origin_summary?: string;
  origin_caveat?: string;
  earliest_known?: string;
  sources?: EditorialSource[];
  editorial_assistant_written_at?: string;
  origin_assistant_written_at?: string;
}

/** The optional origin columns migration 027 added to law_annotations that hold plain text, in the order the API lists them. */
const ORIGIN_TEXT_COLUMNS = ['origin_status', 'origin_summary', 'origin_caveat', 'earliest_known'] as const;

/** The columns of migration 030: the day an assistant wrote text that no person has checked yet. */
const ASSISTANT_WRITTEN_COLUMNS = ['editorial_assistant_written_at', 'origin_assistant_written_at'] as const;

/**
 * The editorial object the API returns: the fields of migration 016, plus each origin field the law has. A field
 * that is blank, and a source without a string label and url, is left out rather than sent as null or half a record.
 */
function toEditorial(row: EditorialRow): EditorialPayload {
  const editorial: EditorialPayload = {
    explanation: row.explanation,
    practical_example: row.practical_example,
    source_label: row.source_label,
    source_url: row.source_url,
    reviewed_at: row.reviewed_at
  };
  for (const column of ORIGIN_TEXT_COLUMNS) {
    const value = row[column];
    if (typeof value === 'string' && value.trim() !== '') editorial[column] = value;
  }
  for (const column of ASSISTANT_WRITTEN_COLUMNS) {
    const value = row[column];
    if (typeof value === 'string' && value.trim() !== '') editorial[column] = value;
  }
  const sources = safeParseJsonArray<Partial<EditorialSource>>(row.sources).filter(
    (source): source is EditorialSource => typeof source?.label === 'string' && typeof source.url === 'string'
  );
  if (sources.length > 0) editorial.sources = sources;
  return editorial;
}

interface CandidateRow {
  id: number;
}

interface InsertLawResult {
  id: number;
}

export interface SuggestionsParams {
  q?: string;
  limit?: number;
}

function tokenizeSearchQuery(query: string): string[] {
  return query
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function buildFtsMatchQuery(query: string): string {
  const tokens = tokenizeSearchQuery(query)
    .filter((token) => token.length >= 2)
    .slice(0, 10);
  return [...new Set(tokens)]
    .map((token) => `"${token.replace(/"/g, '""')}"*`)
    .join(' OR ');
}

/**
 * FTS queries that rank a multi-word search: the exact phrase (every typed word in order, the last one as a prefix)
 * and all the typed words in any order. The match query links the words with OR so a search still finds laws that
 * hold only some of them; these put the laws that hold the phrase, then all the words, ahead of them. Null for a
 * one-word search, where there is nothing to rank by.
 */
export function buildFtsRankingQueries(query: string): { phrase: string; allWords: string } | null {
  const phraseTokens = tokenizeSearchQuery(query).slice(0, 10);
  if (phraseTokens.length < 2) return null;
  const phrase = `"${phraseTokens.join(' ').replace(/"/g, '""')}"*`;
  const allWords = buildFtsMatchQuery(query).split(' OR ').join(' AND ');
  return { phrase, allWords };
}

export interface SubmitLawParams {
  title: string | null;
  text: string;
  author?: string | null;
  email?: string | null;
  categoryId?: number | null;
  /** Corollaries submitted with the law. They are created in review next to it and are not published until it is. */
  corollaries?: CorollaryChildInput[];
}

export interface SubmittedLaw {
  id: number;
  corollaries: RelatedLaw[];
}

export interface SubmitCorollaryParams {
  /** The published law the corollary is for. */
  parentId: number;
  title: string | null;
  text: string;
  author?: string | null;
  email?: string | null;
}

export interface SubmittedCorollary {
  id: number;
  /** The parent's text, for the moderator's notification. */
  parentText: string;
}

export class LawService {
  private db: Db;
  private ftsDisabled = false;

  private lawOfDayCache: { date: string; value: { law: LawRow; featured_date: string } | null; expires: number } | null = null;

  constructor(db: Db) {
    this.db = db;
  }

  private hasFtsIndex(): boolean {
    if (this.ftsDisabled) return false;
    try {
      return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'laws_fts'").get());
    } catch {
      return false;
    }
  }

  /** The columns of law_annotations, or none when the table does not exist (a database older than migration 016). */
  private annotationColumns(): Set<string> {
    try {
      const rows = this.db.prepare("SELECT name FROM pragma_table_info('law_annotations')").all() as { name: string }[];
      return new Set(rows.map((row) => row.name));
    } catch {
      return new Set();
    }
  }

  async listLaws(params: ListLawsParams): Promise<{ data: ListedLawRow[]; total: number }> {
    const { limit, offset, q = '', categoryId = null, categorySlug = null, attribution = '', sort = 'score', order = 'desc', excludeCorollaries = false } = params;
    // Marks the laws that carry an editorial note, so the build can fetch only those in full. A database older than
    // migration 016 has no such table, and then no law has one.
    const hasEditorialSql = this.annotationColumns().size > 0
      ? 'EXISTS(SELECT 1 FROM law_annotations an WHERE an.law_id = l.id)'
      : '0';
    const baseSelect = `
      SELECT
        l.id,
        l.slug,
        l.title,
        l.text,
        l.first_seen_file_path AS file_path,
        l.first_seen_line_number AS line_number,
        l.created_at,
        COALESCE((
          SELECT json_group_array(json_object(
            'name', a.name,
            'note', a.note
          )) FROM attributions a WHERE a.law_id = l.id
        ), '[]') AS attributions,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0) AS downvotes,
        (COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) -
         COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0)) AS score,
        COALESCE((SELECT MAX(v.created_at) FROM votes v WHERE v.law_id = l.id), l.created_at) AS last_voted_at,
        (SELECT c.id FROM law_categories lc JOIN categories c ON c.id = lc.category_id WHERE lc.law_id = l.id ORDER BY c.id LIMIT 1) AS category_id,
        (SELECT c.slug FROM law_categories lc JOIN categories c ON c.id = lc.category_id WHERE lc.law_id = l.id ORDER BY c.id LIMIT 1) AS category_slug,
        (SELECT c.title FROM law_categories lc JOIN categories c ON c.id = lc.category_id WHERE lc.law_id = l.id ORDER BY c.id LIMIT 1) AS category_name,
        (SELECT r.to_law_id FROM law_relations r JOIN laws p ON p.id = r.to_law_id
          WHERE r.from_law_id = l.id AND r.relation_type = '${COROLLARY_RELATION}' AND p.status = 'published'
          ORDER BY r.id LIMIT 1) AS corollary_of_id,
        ${hasEditorialSql} AS has_editorial
      FROM laws l
      WHERE l.status = 'published'`;

    const hasQ = q && q.length > 0;
    const hasCategory = categoryId !== null && !isNaN(categoryId);
    const hasCategorySlug = categorySlug && categorySlug.length > 0;
    const hasAttribution = attribution && attribution.length > 0;
    const ftsQuery = buildFtsMatchQuery(q);
    const useFts = Boolean(hasQ && ftsQuery && this.hasFtsIndex());
    const ftsRanking = useFts && sort === 'relevance' ? buildFtsRankingQueries(q) : null;

    const like = `%${q}%`;
    const attributionLike = `%${attribution}%`;

    // Build parameter arrays
    const countParams = [];
    const listParams = [];

    let where = excludeCorollaries ? EXCLUDE_PUBLISHED_COROLLARIES : '';
    let countWhere = "WHERE l.status = 'published'" + (excludeCorollaries ? EXCLUDE_PUBLISHED_COROLLARIES : '');

    if (hasQ) {
      if (useFts) {
        where += " AND l.id IN (SELECT rowid FROM laws_fts WHERE laws_fts MATCH ?)";
        countWhere += " AND l.id IN (SELECT rowid FROM laws_fts WHERE laws_fts MATCH ?)";
        countParams.push(ftsQuery);
        listParams.push(ftsQuery);
      } else {
        where += " AND (l.text LIKE ? OR COALESCE(l.title,'') LIKE ?)";
        countWhere += " AND (l.text LIKE ? OR COALESCE(l.title,'') LIKE ?)";
        countParams.push(like, like);
        listParams.push(like, like);
      }
    }

    if (hasCategory) {
      where += " AND EXISTS (SELECT 1 FROM law_categories lc WHERE lc.law_id = l.id AND lc.category_id = ?)";
      countWhere += " AND EXISTS (SELECT 1 FROM law_categories lc WHERE lc.law_id = l.id AND lc.category_id = ?)";
      countParams.push(categoryId);
      listParams.push(categoryId);
    }

    if (hasCategorySlug) {
      const slugCondition = " AND EXISTS (SELECT 1 FROM law_categories lc JOIN categories c ON lc.category_id = c.id WHERE lc.law_id = l.id AND c.slug = ?)";
      where += slugCondition;
      countWhere += slugCondition;
      countParams.push(categorySlug);
      listParams.push(categorySlug);
    }

    if (hasAttribution) {
      where += " AND EXISTS (SELECT 1 FROM attributions a WHERE a.law_id = l.id AND a.name LIKE ?)";
      countWhere += " AND EXISTS (SELECT 1 FROM attributions a WHERE a.law_id = l.id AND a.name LIKE ?)";
      countParams.push(attributionLike);
      listParams.push(attributionLike);
    }

    // Build ORDER BY clause based on sort parameter
    const orderDirection = order === 'asc' ? 'ASC' : 'DESC';
    // A multi-word search lists laws with the exact phrase first, then laws with all the words, then the rest.
    const phraseFirst = ftsRanking
      ? `CASE WHEN l.id IN (SELECT rowid FROM laws_fts WHERE laws_fts MATCH ?) THEN 0 WHEN l.id IN (SELECT rowid FROM laws_fts WHERE laws_fts MATCH ?) THEN 1 ELSE 2 END ASC, `
      : '';
    let orderBy;
    switch (sort) {
      case 'relevance':
        orderBy = useFts
          ? `${phraseFirst}(SELECT bm25(laws_fts, 5.0, 1.0) FROM laws_fts WHERE rowid = l.id AND laws_fts MATCH ?) ASC, score DESC, l.id DESC`
          : `score DESC, upvotes DESC, l.id DESC`;
        break;
      case 'upvotes':
        orderBy = `upvotes ${orderDirection}, l.id DESC`;
        break;
      case 'created_at':
        orderBy = `l.created_at ${orderDirection}, l.id DESC`;
        break;
      case 'last_voted_at':
        orderBy = `last_voted_at ${orderDirection}, l.id DESC`;
        break;
      case 'score':
      default:
        orderBy = `score ${orderDirection}, upvotes DESC, l.id DESC`;
        break;
    }

    const countSql = `SELECT COUNT(1) AS total FROM laws l ${countWhere};`;
    const listSql = `${baseSelect}${where}\nORDER BY ${orderBy}\nLIMIT ? OFFSET ?;`;

    try {
      const countStmt = this.db.prepare(countSql);
      const countResult = countStmt.get(...countParams) as CountRow | undefined;
      const total = countResult ? countResult.total : 0;

      if (ftsRanking) listParams.push(ftsRanking.phrase, ftsRanking.allWords);
      if (sort === 'relevance' && useFts) listParams.push(ftsQuery);
      listParams.push(limit, offset);
      const listStmt = this.db.prepare(listSql);
      const rows = listStmt.all(...listParams) as ListLawRow[];

      const data = rows.map(({ has_editorial: hasEditorial, ...r }: ListLawRow) => ({
        ...r,
        attributions: safeParseJsonArray(r.attributions),
        ...(hasEditorial ? { has_editorial: true } : {}),
      }));

      return { data, total };
    } catch (error) {
      if (useFts) {
        this.ftsDisabled = true;
        return this.listLaws(params);
      }
      throw error;
    }
  }

  /** The id of the published law that has this slug, without loading the law: the cheap step before an id-keyed cache. */
  async getLawIdBySlug(slug: string): Promise<number | undefined> {
    const row = this.db.prepare("SELECT id FROM laws WHERE slug = ? AND status = 'published' LIMIT 1").get(slug.toLowerCase()) as { id: number } | undefined;
    return row?.id;
  }

  /**
   * One published law, by id or by slug (`getLaw(2375)`, `getLaw('2375')`, `getLaw('greys-law')`). A reference that is
   * neither an id nor a slug, a slug no law has and a law that is not published all give undefined.
   */
  async getLaw(ref: number | string): Promise<LawRow | undefined> {
    const parsed = parseLawRef(ref);
    if (!parsed) return undefined;
    const sql = `
      SELECT
        l.id,
        l.slug,
        l.title,
        l.text,
        l.first_seen_file_path AS file_path,
        l.first_seen_line_number AS line_number,
        l.created_at,
        l.updated_at,
        COALESCE((
          SELECT json_group_array(json_object(
            'name', a.name,
            'note', a.note
          )) FROM attributions a WHERE a.law_id = l.id
        ), '[]') AS attributions,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0) AS downvotes
      FROM laws l
      WHERE ${'id' in parsed ? 'l.id' : 'l.slug'} = ? AND l.status = 'published'
      LIMIT 1;
    `;
    const stmt = this.db.prepare(sql);
    const law = stmt.get('id' in parsed ? parsed.id : parsed.slug) as LawDbRow | undefined;

    if (law) {
      const id = law.id;
      law.attributions = safeParseJsonArray(law.attributions);

      // Add category IDs and primary category slug/title for context copy
      const categoriesStmt = this.db.prepare(`
        SELECT category_id FROM law_categories WHERE law_id = ? ORDER BY category_id ASC
      `);
      const categories = categoriesStmt.all(id) as LawCategoryRow[];
      law.category_ids = categories.map((c: LawCategoryRow) => c.category_id);
      const primaryCategoryId = law.category_ids[0] ?? null;
      law.category_id = primaryCategoryId;

      if (primaryCategoryId !== null) {
        const catStmt = this.db.prepare('SELECT slug, title, law_context FROM categories WHERE id = ?');
        const cat = catStmt.get(primaryCategoryId) as { slug: string; title: string; law_context?: string | null } | undefined;
        if (cat) {
          law.category_slug = cat.slug;
          law.category_name = cat.title;
          if (cat.law_context !== undefined && cat.law_context !== null && cat.law_context !== '') {
            law.category_context = cat.law_context;
          }
        }
      }


      law.corollaries = this.getCorollariesWithVotes(id);
      law.corollary_of = getCorollaryOf(this.db, id);

      const annotationColumns = this.annotationColumns();
      if (annotationColumns.size > 0) {
        // A database that has migration 016 but not 027 or 030 lacks those columns: read only those it has.
        const originColumns = [...ORIGIN_TEXT_COLUMNS, 'sources', ...ASSISTANT_WRITTEN_COLUMNS].filter((column) => annotationColumns.has(column));
        const editorial = this.db.prepare(`
          SELECT explanation, practical_example, source_label, source_url, reviewed_at${originColumns.map((column) => `, ${column}`).join('')}
          FROM law_annotations WHERE law_id = ?
        `).get(id) as EditorialRow | undefined;
        if (editorial) law.editorial = toEditorial(editorial);
      }
    }

    return law as LawRow | undefined;
  }

  /** Published corollaries of a published parent, with the vote counts the law page shows on each card. */
  private getCorollariesWithVotes(parentId: number): CorollaryCard[] {
    const children = getCorollaries(this.db, parentId);
    if (children.length === 0) return [];
    const placeholders = children.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT law_id,
                SUM(vote_type = 'up') AS upvotes,
                SUM(vote_type = 'down') AS downvotes
         FROM votes WHERE law_id IN (${placeholders}) GROUP BY law_id`
      )
      .all(...children.map((child) => child.id)) as { law_id: number; upvotes: number; downvotes: number }[];
    const votes = new Map(rows.map((row) => [row.law_id, row]));
    return children.map((child) => ({
      id: child.id,
      slug: child.slug ?? null,
      title: child.title,
      text: child.text,
      upvotes: votes.get(child.id)?.upvotes ?? 0,
      downvotes: votes.get(child.id)?.downvotes ?? 0
    }));
  }

  async getRandomLaw(): Promise<LawRow | undefined> {
    const sql = `
      SELECT
        l.id,
        l.slug,
        l.title,
        l.text,
        l.first_seen_file_path AS file_path,
        l.first_seen_line_number AS line_number,
        COALESCE((
          SELECT json_group_array(json_object(
            'name', a.name,
            'note', a.note
          )) FROM attributions a WHERE a.law_id = l.id
        ), '[]') AS attributions,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0) AS downvotes
      FROM laws l
      WHERE l.status = 'published'
      ORDER BY RANDOM()
      LIMIT 1;
    `;
    const stmt = this.db.prepare(sql);
    const law = stmt.get() as LawDbRow | undefined;

    if (law) {
      law.attributions = safeParseJsonArray(law.attributions);
    }

    return law as LawRow | undefined;
  }

  async getRelatedLaws(lawId: number, { limit = 5 }: { limit?: number } = {}) {
    // 1. Get category IDs for this law
    const categoriesStmt = this.db.prepare(`
      SELECT category_id FROM law_categories WHERE law_id = ?
    `);
    const categories = categoriesStmt.all(lawId) as LawCategoryRow[];

    if (categories.length === 0) {
      return [];
    }

    const categoryIds = categories.map((c: LawCategoryRow) => c.category_id);

    // 2. Fetch related laws from same categories, excluding the current law and every corollary of a published law.
    // A law page lists its own corollaries in their own section, and other laws' corollaries read oddly under an
    // unrelated law.
    // Sort by score, then upvotes. Many laws have no votes, so ties are common: the tie is broken by a fixed pattern
    // that depends on the current law's id, so each page gets its own mix instead of the newest laws on every page.
    // The mix stays the same until votes or the published laws change.
    const placeholders = categoryIds.map(() => '?').join(',');
    const sql = `
      SELECT DISTINCT
        l.id,
        l.slug,
        l.title,
        l.text,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0) AS downvotes,
        (COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) -
         COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0)) AS score
      FROM laws l
      JOIN law_categories lc ON lc.law_id = l.id
      WHERE lc.category_id IN (${placeholders})
        AND l.id != ?
        AND l.status = 'published'${EXCLUDE_PUBLISHED_COROLLARIES}
      ORDER BY score DESC, upvotes DESC, ((l.id + ?) * 2654435761) % 4294967296, l.id DESC
      LIMIT ?
    `;

    const stmt = this.db.prepare(sql);
    return stmt.all(...categoryIds, lawId, lawId, limit);
  }

  /** The law featured for a UTC day: the newest pick whose law is still published, if any. */
  private findFeaturedLawId(featuredDate: string): number | undefined {
    // Ignore a stale pick whose law was unpublished (e.g. rejected by a moderator) so a new one is chosen.
    const existingStmt = this.db.prepare(`
      SELECT h.law_id
      FROM law_of_the_day_history h
      JOIN laws l ON l.id = h.law_id
      WHERE h.featured_date = ? AND l.status = 'published'
      ORDER BY h.rowid DESC
      LIMIT 1
    `);
    const existingLaw = existingStmt.get(featuredDate) as LawOfTheDayHistoryRow | undefined;
    return existingLaw?.law_id;
  }

  /**
   * Makes sure a Law of the Day is picked for a UTC day (default: today) and reports it, or returns null when no
   * law is published. The API calls it on a request and the daily cron script calls it at midnight, so two
   * processes can run it at once: the check and the insert share one immediate transaction, which takes the
   * database's write lock before the check, so exactly one of them picks and the other finds that pick.
   * `created` tells which one it was.
   *
   * A corollary is never picked: both the one-year candidate query and the fallback leave out corollaries of a
   * published law (EXCLUDE_PUBLISHED_COROLLARIES), so a corollary cannot win even when every other law was featured
   * in the last year. A corollary that is left out always has a published parent that is not itself a corollary
   * (the one-level rule), so that parent stays eligible and the pool is empty only when no law is
   * published. That case is unchanged: null, and the cron script logs an error and exits 1. A pick already recorded for the day is not re-examined, so a corollary
   * recorded before this rule existed stays that day's law until the next UTC day.
   */
  selectLawOfTheDay(featuredDate: string = new Date().toISOString().split('T')[0]): LawOfTheDayPick | null {
    // A pick that already exists is the common case and must not need the write lock.
    const existingLawId = this.findFeaturedLawId(featuredDate);
    if (existingLawId !== undefined) {
      return { lawId: existingLawId, featuredDate, created: false };
    }

    const pick = this.db.transaction((): LawOfTheDayPick | null => {
      // Checked again under the lock: another process may have picked since the check above.
      const pickedMeanwhile = this.findFeaturedLawId(featuredDate);
      if (pickedMeanwhile !== undefined) {
        return { lawId: pickedMeanwhile, featuredDate, created: false };
      }

      let lawId: number;

      const candidatesStmt = this.db.prepare(`
        SELECT l.id,
               COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes
        FROM laws l
        WHERE l.status = 'published'${EXCLUDE_PUBLISHED_COROLLARIES}
          AND l.id NOT IN (
            SELECT law_id
            FROM law_of_the_day_history
            WHERE featured_date > date('now', '-365 days')
          )
        ORDER BY upvotes DESC, l.text ASC
        LIMIT 1
      `);
      const candidates = candidatesStmt.all() as CandidateRow[];

      if (candidates.length === 0) {
        const fallbackStmt = this.db.prepare(`
          SELECT l.id,
                 COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes
          FROM laws l
          WHERE l.status = 'published'${EXCLUDE_PUBLISHED_COROLLARIES}
          ORDER BY upvotes DESC, l.text ASC
          LIMIT 1
        `);
        const fallbackCandidates = fallbackStmt.all() as CandidateRow[];

        if (fallbackCandidates.length === 0) {
          return null;
        }

        lawId = fallbackCandidates[0].id;
      } else {
        lawId = candidates[0].id;
      }

      const insertStmt = this.db.prepare(`
        INSERT INTO law_of_the_day_history (law_id, featured_date)
        VALUES (?, ?)
      `);
      insertStmt.run(lawId, featuredDate);
      return { lawId, featuredDate, created: true };
    });

    return pick.immediate();
  }

  /**
   * The Law of the Day with its full law payload. Every request used to run the pick lookup plus the ten or so
   * queries of getLaw (votes, attributions, categories, corollaries, annotations), though the pick is the same all
   * day, so the answer is kept in process per UTC day. The entry is dropped when the UTC date changes (checked on
   * every call, so a new day's law is never served from yesterday's entry), after LAW_OF_DAY_CACHE_TTL_MS, and
   * when `invalidateLawOfTheDay` is called (VoteService after any vote, AdminLawService after any moderator write,
   * which also covers corollaries, attributions, categories and annotations). A change made by another process can
   * lag up to the time limit, unless it bumps the law's own `updated_at` (see cachedPickIsCurrent). The 60 seconds
   * stack with the response's Cache-Control minute (max-age is counted from the response, with no Age header), so
   * another viewer can see data up to about two minutes old. The returned object is shared between callers: treat it
   * as read-only. An empty answer (no published law yet, or the pick unreadable) is kept
   * only LAW_OF_DAY_EMPTY_CACHE_TTL_MS, so the first law published is picked up quickly.
   */
  async getLawOfTheDay(): Promise<{ law: LawRow; featured_date: string } | null> {
    const now = Date.now();
    const today = new Date(now).toISOString().split('T')[0];
    const cached = this.lawOfDayCache;
    if (cached && cached.date === today && cached.expires > now && this.cachedPickIsCurrent(cached.value)) return cached.value;

    const value = await this.loadLawOfTheDay(today);
    this.lawOfDayCache = {
      date: today,
      value,
      expires: now + (value ? LAW_OF_DAY_CACHE_TTL_MS : LAW_OF_DAY_EMPTY_CACHE_TTL_MS)
    };
    return value;
  }

  /**
   * One primary-key lookup that tells whether the cached law is still published and unedited: a safety net for a
   * change made behind this service's back (another process, a script) that bumps the law's `updated_at`. In the API
   * process, VoteService and AdminLawService call `invalidateLawOfTheDay` themselves. An empty entry has no law to check.
   */
  private cachedPickIsCurrent(value: { law: LawRow; featured_date: string } | null): boolean {
    if (!value) return true;
    const row = this.db
      .prepare("SELECT updated_at FROM laws WHERE id = ? AND status = 'published'")
      .get(value.law.id) as { updated_at: string } | undefined;
    return row !== undefined && row.updated_at === value.law.updated_at;
  }

  /**
   * Forgets the cached Law of the Day so the next call reads it again. Called after a vote is cast, changed or removed
   * (any law: a vote on a corollary changes the payload too) and after a moderator changes a law, so a visitor who
   * has just voted sees the new counts at once.
   */
  invalidateLawOfTheDay(): void {
    this.lawOfDayCache = null;
  }

  private async loadLawOfTheDay(featuredDate: string): Promise<{ law: LawRow; featured_date: string } | null> {
    const pick = this.selectLawOfTheDay(featuredDate);
    if (!pick) return null;

    const law = await this.getLaw(pick.lawId);
    if (!law) {
      // A pick that cannot be read (unpublished between the two lookups) would otherwise look like "no laws at all".
      console.warn(`Law of the Day ${featuredDate}: picked law ${pick.lawId} could not be read`);
      return null;
    }
    return { law, featured_date: pick.featuredDate };
  }

  async suggestions({ q, limit = 10 }: SuggestionsParams = {}) {
    if (!q || q.trim().length < 2) {
      return { data: [] };
    }

    const searchTerm = `%${q.trim()}%`;
    const maxLimit = Math.min(limit, 20);

    // Optimized query for autocomplete - only return essential fields
    // Prioritize text matches over title matches, then sort by score
    const sql = `
      SELECT
        l.id,
        l.slug,
        l.text,
        l.title,
        (COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) -
         COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0)) AS score
      FROM laws l
      WHERE l.status = 'published'
        AND (l.text LIKE ? OR COALESCE(l.title,'') LIKE ?)
      ORDER BY
        CASE WHEN l.text LIKE ? THEN 1 ELSE 2 END,
        score DESC,
        l.id DESC
      LIMIT ?;
    `;

    const stmt = this.db.prepare(sql);
    const rows = stmt.all(searchTerm, searchTerm, searchTerm, maxLimit);

    return { data: rows };
  }

  async findDuplicateCandidates({ text, limit = 5 }: { text: string; limit?: number }) {
    const normalized = text.trim().toLowerCase();
    const words = normalized
      .replace(/[^\w\s'-]/g, ' ')
      .split(/\s+/)
      .filter((word) => word.length >= 4)
      .slice(0, 5);
    const terms = words.length > 0 ? words : [normalized.slice(0, 24)];
    const where = terms.map(() => "(LOWER(l.text) LIKE ? OR LOWER(COALESCE(l.title, '')) LIKE ?)").join(' OR ');
    const params = terms.flatMap((term) => [`%${term}%`, `%${term}%`]);
    const stmt = this.db.prepare(`
      SELECT
        l.id,
        l.slug,
        l.title,
        l.text,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'up'), 0) AS upvotes,
        COALESCE((SELECT COUNT(*) FROM votes v WHERE v.law_id = l.id AND v.vote_type = 'down'), 0) AS downvotes
      FROM laws l
      WHERE l.status = 'published' AND (${where})
      ORDER BY upvotes DESC, l.id DESC
      LIMIT ?;
    `);
    const candidateLimit = Math.min(Math.max(limit * 10, 20), 50);
    const candidates = stmt.all(...params, candidateLimit) as Array<{ id: number; slug?: string | null; title?: string | null; text: string; upvotes: number; downvotes: number }>;
    return candidates
      .map((candidate) => {
        const textMatch = scoreDuplicateSimilarity(text, candidate.text);
        const match = textMatch.match_type === 'exact'
          ? textMatch
          : scoreDuplicateSimilarity(text, `${candidate.title || ''} ${candidate.text}`.trim());
        return { ...candidate, ...match };
      })
      .filter(isUsefulDuplicateMatch)
      .sort((a, b) => b.similarity - a.similarity || b.upvotes - a.upvotes || b.id - a.id)
      .slice(0, limit);
  }

  async submitLaw({ title, text, author, email, categoryId, corollaries = [] }: SubmitLawParams): Promise<SubmittedLaw> {
    if (categoryId) {
      const category = this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId);
      if (!category) {
        throw new Error('Invalid category ID');
      }
    }

    const submit = this.db.transaction(() => {
      const insertLawSql = `
        INSERT INTO laws (title, text, status, first_seen_file_path)
        VALUES (?, ?, 'in_review', 'web-submission')
        RETURNING id;
      `;

      const insertLawStmt = this.db.prepare(insertLawSql);
      const lawResult = insertLawStmt.get(title, text) as InsertLawResult | undefined;

      if (!lawResult) {
        throw new Error('Failed to insert law');
      }

      const lawId = lawResult.id;

      if (author || email) {
        const contactType = email ? 'email' : 'text';
        const contactValue = email || null;
        const name = author || 'Anonymous';
        const insertAttrStmt = this.db.prepare(`
          INSERT INTO attributions (law_id, name, contact_type, contact_value)
          VALUES (?, ?, ?, ?);
        `);
        insertAttrStmt.run(lawId, name, contactType, contactValue);
      }

      if (categoryId) {
        const insertCatStmt = this.db.prepare('INSERT INTO law_categories (law_id, category_id) VALUES (?, ?)');
        insertCatStmt.run(lawId, categoryId);
      }

      // The corollaries join the parent's transaction (a savepoint), so a failing one leaves no law behind. They are
      // credited by name only: the address belongs to the parent, so no corollary can trigger a thank-you.
      const children = createCorollaryChildren(this.db, lawId, corollaries, {
        status: 'in_review',
        categoryIds: categoryId ? [categoryId] : [],
        submitterName: author || (email ? 'Anonymous' : null)
      });

      return { id: lawId, corollaries: children };
    });

    try {
      return submit();
    } catch (error) {
      if (error instanceof LawRelationError) {
        throw new Error(error.message, { cause: error });
      }
      throw error;
    }
  }
  /**
   * Adds one corollary, in review, to a law that is already published. Anyone may call it, so it is stricter than the
   * corollaries that travel with a new law:
   * - an unknown law and an unpublished one both answer "We couldn't find this law." (PARENT_NOT_FOUND), so an id says nothing
   *   about the laws still in review;
   * - a text that repeats the law or one of its live corollaries (in review or published) is refused;
   * - the five-corollary limit counts live corollaries only, so rejected ones cannot fill someone else's law;
   * - the corollary starts with the law's categories and carries the submitter's name and address.
   * Throws LawRelationError for every rule above, so callers map the code with LAW_RELATION_ERROR_STATUS.
   */
  submitCorollary({ parentId, title, text, author, email }: SubmitCorollaryParams): SubmittedCorollary {
    return this.db.transaction((): SubmittedCorollary => {
      const parent = this.db.prepare('SELECT id, text, status FROM laws WHERE id = ?').get(parentId) as
        | { id: number; text: string; status: string }
        | undefined;
      if (!parent || parent.status !== 'published') {
        throw new LawRelationError('PARENT_NOT_FOUND', "We couldn't find this law.");
      }

      const key = sameText(text);
      const liveSiblings = this.db
        .prepare(
          `SELECT c.text FROM law_relations r JOIN laws c ON c.id = r.from_law_id
           WHERE r.to_law_id = ? AND r.relation_type = ? AND c.status != 'rejected'`
        )
        .all(parentId, COROLLARY_RELATION) as { text: string }[];
      if (key === sameText(parent.text) || liveSiblings.some((sibling) => sameText(sibling.text) === key)) {
        throw new LawRelationError('DUPLICATE_COROLLARY', 'This corollary repeats the law or one already listed for it.');
      }

      const categoryIds = (this.db.prepare('SELECT category_id FROM law_categories WHERE law_id = ?').all(parentId) as { category_id: number }[])
        .map((row) => row.category_id);
      const [child] = createCorollaryChildren(this.db, parentId, [{ title, text }], {
        status: 'in_review',
        categoryIds,
        submitterName: author || (email ? 'Anonymous' : null),
        submitterEmail: email,
        countRejected: false,
        filePath: WEB_COROLLARY_PATH
      });
      return { id: child.id, parentText: parent.text };
    })();
  }
}
