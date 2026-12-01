-- Migration 028: law slugs are permanent, and the laws that have none are easy to find.
--
-- Step 1 of moving law pages from /law/<id> to /law/<slug>. Every published law gets a slug, but the SLUGS ARE NOT
-- WRITTEN HERE: SQLite cannot fold accents or collapse punctuation the way src/utils/law-slug.ts does, and a second
-- implementation in SQL would drift from it. The slugs are assigned by `assignPublishedLawSlugs` (src/utils/law-slug.ts),
-- which the migration runner (scripts/migration-runner.ts, called by scripts/migrate.ts) runs after the SQL migrations (so production assigns its own at the next deploy), which
-- scripts/build-sqlite.ts runs after importing the archive, and which the admin approve and split paths call (a law published by hand is caught by the next migrate).
-- It only ever fills a NULL slug, so it is safe to run again and never changes an existing one (migration 016 finds
-- 25 laws by their migration-007 slugs). A collision gets -2, -3, ... in id order; ids differ between databases, so
-- the suffix of a new collision may differ between a local build and production, which does not matter because each
-- database assigns its slugs once and they are then fixed.
--
-- What this migration adds is the guard that makes "fixed" true: a slug that is set cannot be changed or cleared. A
-- slug is the law's URL and will be linked from emails, feeds and other sites, so a rename must be a deliberate
-- future migration (that drops this trigger and keeps the old slug), never a side effect of an update.
CREATE TRIGGER IF NOT EXISTS laws_slug_immutable
BEFORE UPDATE OF slug ON laws
WHEN OLD.slug IS NOT NULL AND NEW.slug IS NOT OLD.slug
BEGIN
  SELECT RAISE(ABORT, 'law slugs are permanent: a slug that is set cannot be changed');
END;

-- Lets the "published laws without a slug" lookup that runs after every publish and every migrate read only those
-- laws, not the whole table. Laws in review or rejected are left out of the index on purpose: they never have a slug.
CREATE INDEX IF NOT EXISTS idx_laws_without_slug ON laws(id) WHERE slug IS NULL AND status = 'published';
