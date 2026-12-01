-- Who checked the text of a law's editorial note and origin research.
--
-- The law page prints reviewed_at as "Reviewed <date>". That is true for the notes a person reviewed on 2026-07-21
-- (migration 016), and false for the text an assistant wrote on 2026-12-01 (migrations 027 and 029) that no person has
-- checked. Two optional columns say which text is still unchecked; reviewed_at is not changed.
--   editorial_assistant_written_at  the day an assistant wrote the explanation and practical example, while no person
--                                   has checked them. NULL: a person reviewed them, and the page says "Reviewed".
--   origin_assistant_written_at     the same for the origin text and sources. NULL: nothing to flag.
-- When a person checks a text, set its column to NULL and the page changes with no code change.
--
-- A new migration that adds assistant-written text must set the column for it, or the page will not flag it.
-- Laws are found by exact text, and only when exactly one published law has it (ids and titles differ between
-- environments). A database without that law, or without its note, is left unchanged; running this twice changes nothing.
-- Nothing reports a law that was not found, so after the deploy check the production counts, which must be 6 and 4:
--   SELECT COUNT(*) FROM law_annotations WHERE origin_assistant_written_at IS NOT NULL;
--   SELECT COUNT(*) FROM law_annotations WHERE editorial_assistant_written_at IS NOT NULL;
--   SELECT law_id FROM law_annotations WHERE reviewed_at = '2026-12-01' AND editorial_assistant_written_at IS NULL;  -- no rows
-- A law whose text was edited after 027 or 029 would not match here; the last query finds it.
-- INSERT OR REPLACE on a law_annotations row empties both columns, so a later migration that re-inserts one of these
-- laws must set them again (a test fails for any later migration that writes law_annotations without naming them).
ALTER TABLE law_annotations ADD COLUMN editorial_assistant_written_at TEXT;
ALTER TABLE law_annotations ADD COLUMN origin_assistant_written_at TEXT;

-- Editorial note and origin text both written by an assistant: Grey's law, Hanlon's razor (027), Reilly's law and the
-- inverse law of ninja (029).
UPDATE law_annotations
SET editorial_assistant_written_at = '2026-12-01', origin_assistant_written_at = '2026-12-01'
WHERE law_id IN (
  SELECT id FROM laws l
  WHERE l.status = 'published'
    AND l.text IN (
      'Any sufficiently advanced incompetence is indistinguishable from malice.',
      'Never attribute to malice that which is adequately explained by stupidity.',
      'Consumers gravitate toward larger shopping centers.',
      'In a movie, a single Ninja is an unstoppable, semi-immortal, and mysterious killing machine. As their number increases, the ninja becomes more of a fumbling idiot.'
    )
    AND (SELECT COUNT(*) FROM laws d WHERE d.status = 'published' AND d.text = l.text) = 1
);

-- Only the origin text written by an assistant: Poe's law and Occam's razor keep the explanation and example a person
-- reviewed on 2026-07-21.
UPDATE law_annotations
SET origin_assistant_written_at = '2026-12-01'
WHERE law_id IN (
  SELECT id FROM laws l
  WHERE l.status = 'published'
    AND l.text IN (
      'Without obvious humor, parody of extremism is indistinguishable from sincere extremism.',
      'The simplest sufficient explanation is preferred.'
    )
    AND (SELECT COUNT(*) FROM laws d WHERE d.status = 'published' AND d.text = l.text) = 1
);
