import type Database from 'better-sqlite3';

/**
 * Law URL slugs: one rule, shared by the backfill, the publish paths and the add-laws generator.
 *
 * A slug is `^[a-z0-9]+(-[a-z0-9]+)*$`, chosen once and never changed (the database refuses to rewrite one, see
 * migration 028), because it will become the law's URL.
 */

/** Longest slug stem, cut at a word boundary. A uniqueness suffix (`-2`) may add a few characters. */
export const MAX_SLUG_LENGTH = 60;

/** Titles that say nothing about the law ("Corollary", "Comment 2"): the slug comes from the text instead. */
const GENERIC_TITLE = /^(corollary|comment)(\s+\d+)?$/i;

/** Words a cut-off slug should not end on. */
const DANGLING_WORDS = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'for', 'and', 'or', 'but', 'is', 'are', 'it', 'its', 'will', 'be', 'by', 'with', 'that', 'than', 'as']);

/** Letters that do not decompose under Unicode normalisation. */
const LETTER_FOLDS: Record<string, string> = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', đ: 'd', ð: 'd', ł: 'l', þ: 'th', ı: 'i' };

/** Straight and curly apostrophes, grave and acute accents used as one: dropped, so "Gall's" becomes "galls". */
const APOSTROPHES = /['‘’ʼ`´]/g;

/**
 * Deterministic slug for a piece of text: lowercase, apostrophes dropped, accents folded to ASCII, every other run of
 * characters outside `a-z0-9` becomes one `-`, no leading or trailing `-`, cut at a word boundary to MAX_SLUG_LENGTH.
 * Returns '' when nothing usable is left. A purely numeric result is prefixed with `law-`, so a slug can never be
 * mistaken for a law id in a `/law/<id-or-slug>` URL.
 */
export function slugify(input: string | null | undefined): string {
  if (!input) return '';
  // Apostrophes go first: normalising would turn an acute accent used as one into a space and a combining mark.
  const folded = input
    .replace(APOSTROPHES, '')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[ßæœøđðłþı]/g, (letter) => LETTER_FOLDS[letter]!);
  const words = folded.split(/[^a-z0-9]+/).filter(Boolean);
  const kept: string[] = [];
  let length = 0;
  for (const word of words) {
    const next = length + (kept.length ? 1 : 0) + word.length;
    if (next > MAX_SLUG_LENGTH && kept.length) {
      // Cut here: a stem that ends on "the" or "of" reads as broken, so drop those too.
      while (kept.length > 1 && DANGLING_WORDS.has(kept[kept.length - 1]!)) kept.pop();
      break;
    }
    kept.push(word);
    length = next;
  }
  const slug = kept.join('-').slice(0, MAX_SLUG_LENGTH);
  return /^\d+$/.test(slug) ? `law-${slug}` : slug;
}

/** The title when it names the law, otherwise ''. */
function nameOf(title: string | null): string {
  const trimmed = title?.trim() ?? '';
  return trimmed && !GENERIC_TITLE.test(trimmed) ? trimmed : '';
}

/** The slug a title alone gives, '' for a missing or generic one. */
export function titleSlug(title: string | null | undefined): string {
  return slugify(nameOf(title ?? null));
}

/**
 * The slug a law would like, before uniqueness: its title, or for a missing or generic title the opening words of
 * its text, or `law-<id>` when neither holds a letter or digit.
 */
export function lawSlugBase(law: { id: number; title: string | null; text: string | null }): string {
  return titleSlug(law.title) || slugify(law.text) || `law-${law.id}`;
}

/**
 * Words a slug may never be: they are, or may become, fixed routes next to `/api/v1/laws/{id-or-slug}` and `/law/...`
 * (`random`, `duplicates` and `suggestions` already are), so a law with one as its slug could not be reached by it.
 * A slug is permanent, so this has to hold from the first one. Such a base takes `-2` like any other collision.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  'random', 'duplicates', 'suggestions', 'related', 'vote', 'votes', 'search', 'new', 'submit', 'admin', 'api', 'feed', 'category', 'categories',
]);

/** `base`, or the first of `base-2`, `base-3`, ... that no law has. */
export function uniqueLawSlug(db: Database.Database, base: string): string {
  const taken = db.prepare('SELECT 1 FROM laws WHERE slug = ?');
  let slug = base;
  for (let n = 2; RESERVED_SLUGS.has(slug) || taken.get(slug); n++) slug = `${base}-${n}`;
  return slug;
}

interface SlugCandidate {
  id: number;
  title: string | null;
  text: string | null;
}

/**
 * Gives every published law that has no slug one, and returns how many it gave. Laws that already have a slug are
 * never touched, so it is safe to run again: after the first run it finds nothing.
 *
 * - Only published laws get one. A submission in review or a rejected one may never be shown, and its text is not
 *   final, so it takes a slug when it is published: the admin approve and split paths call this, and so does the local `scripts/review-laws.ts` tool when it publishes a law.
 *   Every `npm run migrate` also catches a law whose status was set to published directly in SQL.
 * - Laws with a real title are named first, then the rest, each group in id order, so a title is not pushed to
 *   `-2` by an untitled law's opening words, and the result for a given database does not depend on anything else.
 * - Ids differ between databases (the archive build numbers laws differently from production), so a collision can
 *   get a different suffix in another database. That is fine: each database assigns once and the slug is then
 *   fixed, and production assigns its own in its own deploy.
 */
export function assignPublishedLawSlugs(db: Database.Database): number {
  const pending = db
    .prepare("SELECT id, title, text FROM laws WHERE slug IS NULL AND status = 'published' ORDER BY id")
    .all() as SlugCandidate[];
  if (pending.length === 0) return 0;
  const named = pending.filter((law) => nameOf(law.title) !== '');
  const unnamed = pending.filter((law) => nameOf(law.title) === '');
  const setSlug = db.prepare('UPDATE laws SET slug = ? WHERE id = ? AND slug IS NULL');
  let assigned = 0;
  for (const law of [...named, ...unnamed]) {
    assigned += setSlug.run(uniqueLawSlug(db, lawSlugBase(law)), law.id).changes;
  }
  return assigned;
}

/** What a `/law/<id-or-slug>` URL or `/api/v1/laws/<id-or-slug>` path names: a law id, or a law slug. */
export type LawRef = { id: number } | { slug: string };

/** Longest reference accepted before it is looked up: a slug stem plus a uniqueness suffix, with room to spare. */
const MAX_REF_LENGTH = MAX_SLUG_LENGTH + 20;

const SLUG_SHAPE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The value `LawService.getLaw` takes for a parsed reference: the id as a number, or the slug. */
export function lawRefValue(ref: LawRef): number | string {
  return 'id' in ref ? ref.id : ref.slug;
}

/**
 * Reads a law reference. All digits is an id (`0123` is law 123, as it always was); ids keep working forever. Anything
 * else must have the shape of a slug and is lowercased, so `/law/Greys-Law` finds the law `greys-law`. A slug can never
 * be all digits (`slugify` prefixes `law-`), so the two readings never collide. Returns null for what can be neither:
 * `0`, a negative number, a decimal, a space, an accent, a slash, a slug that is far too long.
 */
export function parseLawRef(raw: unknown): LawRef | null {
  if (typeof raw === 'number') return Number.isInteger(raw) && raw > 0 ? { id: raw } : null;
  if (typeof raw !== 'string' || raw === '' || raw.length > MAX_REF_LENGTH) return null;
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    return Number.isSafeInteger(id) && id > 0 ? { id } : null;
  }
  const slug = raw.toLowerCase();
  return SLUG_SHAPE.test(slug) ? { slug } : null;
}
