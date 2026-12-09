-- Migration 032: delete law_categories rows whose law_id no longer exists in laws (issue 525).
--
-- law_categories declares ON DELETE CASCADE on law_id, but SQLite's own default is off, so a connection enforces foreign
-- keys only if its driver or the caller turns them on. better-sqlite3 (the API) does by default; the sqlite3 CLI does not.
-- review-laws.ts (mergeLaws) deleted the merged-away law through the CLI, so its category row stayed behind. Migration 024
-- cleaned up law_relations after the same leak.
--
-- On production, PRAGMA foreign_key_check (2026-12-09) listed exactly 22 violations, all law_categories.law_id pointing at
-- laws: law ids 82, 848, 929, 1140, 1699, 1719, 1735, 1917, 1919, 1920, 1933, 1943, 1963, 2001, 2143, 2160, 2213, 2220,
-- 2227, 2231, 2255 and 2263. attributions, law_relations, votes, law_of_the_day_history and law_annotations had none.
--
-- Nothing visible changes: category listings and counts join through laws, so no query reads an orphan, and laws.id is
-- AUTOINCREMENT, so a deleted id is never reused. They are dead rows that only PRAGMA foreign_key_check reports, and they
-- would be counted by any future code that reads law_categories without joining laws.
--
-- The condition names the missing law, not a list of ids, so it clears any orphan. Re-running is a no-op because the
-- second pass finds nothing to delete.
DELETE FROM law_categories
WHERE NOT EXISTS (SELECT 1 FROM laws WHERE laws.id = law_categories.law_id);
