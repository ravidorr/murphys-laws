-- Migration 033: restore three laws that were cut at the colon of a time ("4:30", "7:00", "11:00").
--
-- scripts/build-sqlite.ts cut a law's text at the first colon and called the part before it the title. The colon in a
-- time was taken for that separator, so these laws were stored with a title that stops before the minutes and a text that
-- starts with them. The Law of the Day email of 2026-12-15 showed the first one: the subject and heading cut after "4",
-- and "30 p.m. on Friday." alone under them.
--
-- The importer no longer splits at a colon between digits (splitTitleAndBody). This puts the affected laws right: no
-- title, and the whole sentence as the text, which is what the same line gets when imported now. Of the 2367 lines of
-- the archive these are the only three that differ.
--
-- Slugs are left alone: they are permanent (migration 028) and already linked, and in emails, by the slug the cut title
-- gave them. So the slugs of the two office laws (`...leave-by-7`, `...at-11`) differ on purpose from those of a database
-- built fresh from the archive, which are taken from the full text.
--
-- Each statement matches the exact cut title and text, so a law corrected by hand, or a database that never had the cut
-- version, is not touched, and a second run finds nothing to change. The full-text index follows through its update
-- triggers (migrations 015 and 019; 019 replaced the update triggers 015 created).
UPDATE laws
SET title = NULL,
    text = 'In designing any type of construction, no overall dimension can be totaled correctly after 4:30 p.m. on Friday.',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE title = 'In designing any type of construction, no overall dimension can be totaled correctly after 4'
  AND text = '30 p.m. on Friday.';

UPDATE laws
SET title = NULL,
    text = 'Your security guard will insist you leave by 7:00 on the day you must stay till 10:00 to meet an important deadline. Sent by Indian Dreamer.',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE title = 'Your security guard will insist you leave by 7'
  AND text = '00 on the day you must stay till 10:00 to meet an important deadline. Sent by Indian Dreamer.';

UPDATE laws
SET title = NULL,
    text = 'After a hard day of work, when starting your car at 11:00 pm to leave the office, you''ll realize you''ve run out of gas. Sent by Indian Dreamer.',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE title = 'After a hard day of work, when starting your car at 11'
  AND text = '00 pm to leave the office, you''ll realize you''ve run out of gas. Sent by Indian Dreamer.';
