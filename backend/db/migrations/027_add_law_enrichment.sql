-- Origin and source detail for laws that have an editorial note, on top of the note from migration 016.
--
-- All five columns are optional: a law page shows an "Origin and history" section only for a law that has some
-- origin text (a status, summary, earliest source or caveat), and a "Sources" section only for a law that has
-- sources. A law without any of them keeps the page it has.
--   origin_status   'documented' (a source names who and when), 'disputed' (sources disagree) or 'unknown'
--                   (no source we checked names one). 'unknown' is stated on the page instead of being left blank.
--   origin_summary  who said it, where and when, as far as the sources show.
--   origin_caveat   why the origin is uncertain, or what the archive could not find.
--   earliest_known  the earliest source we found, with how close it is to the wording the archive records.
--   sources         JSON array of {"label", "url", "supports"}: what each source is and what it backs up.
ALTER TABLE law_annotations ADD COLUMN origin_status TEXT CHECK (origin_status IS NULL OR origin_status IN ('documented', 'disputed', 'unknown'));
ALTER TABLE law_annotations ADD COLUMN origin_summary TEXT;
ALTER TABLE law_annotations ADD COLUMN origin_caveat TEXT;
ALTER TABLE law_annotations ADD COLUMN earliest_known TEXT;
ALTER TABLE law_annotations ADD COLUMN sources TEXT CHECK (sources IS NULL OR json_valid(sources));

-- Origin research for Grey's law and Hanlon's razor. A law is found by its exact text, and only when exactly one published
-- law has that text: titles differ between environments (the archive import calls Grey's law "Grey's law.") and
-- ids differ too, so neither is a safe key. A database without that law, or with two of it, gets no row, and
-- nothing reports that: after a deploy, check that both laws have an origin_status.
-- reviewed_at is the date the text was written and its sources read, not the date a person verified it.
-- Migration 030 marks these two laws as written by an assistant, so the page does not call them "Reviewed".
INSERT OR REPLACE INTO law_annotations
  (law_id, explanation, practical_example, source_label, source_url, reviewed_at, origin_status, origin_summary, origin_caveat, earliest_known, sources)
SELECT
  id,
  'It borrows the shape of Clarke''s third law. Clarke says advanced technology can look like magic; this says enough incompetence can look like malice, so a harmful result is not proof that someone meant harm.',
  'A team blames a saboteur for a failed release, then finds that one setting in the build pipeline was wrong.',
  'Clarke''s three laws (Wikipedia)',
  'https://en.wikipedia.org/wiki/Clarke%27s_three_laws',
  '2026-12-01',
  'unknown',
  'The wording is listed as a variant of Clarke''s third law, and Wikipedia''s article on Hanlon''s razor presents it as a humorous parallel to that law. The sources we found do not say who first wrote it or when.',
  'We have not found a source that names who first said it, so we do not guess.',
  NULL,
  '[{"label":"Clarke''s three laws, Wikipedia","url":"https://en.wikipedia.org/wiki/Clarke%27s_three_laws","supports":"Lists the wording as a variant of Clarke''s third law and cites Philip Gooden''s 2015 book Skyscrapers, Hemlines and the Eddie Murphy Rule (page 83)."},{"label":"Hanlon''s razor, Wikipedia","url":"https://en.wikipedia.org/wiki/Hanlon%27s_razor","supports":"Presents the wording as a humorous parallel to Clarke''s third law and names no originator."}]'
FROM laws
WHERE status = 'published'
  AND text = 'Any sufficiently advanced incompetence is indistinguishable from malice.'
  AND (SELECT COUNT(*) FROM laws WHERE status = 'published' AND text = 'Any sufficiently advanced incompetence is indistinguishable from malice.') = 1;

INSERT OR REPLACE INTO law_annotations
  (law_id, explanation, practical_example, source_label, source_url, reviewed_at, origin_status, origin_summary, origin_caveat, earliest_known, sources)
SELECT
  id,
  'Before assuming that someone meant harm, check whether carelessness, confusion or a plain mistake explains what happened. It is a rule of thumb for reading bad outcomes, not a claim that bad intent never exists.',
  'A colleague does not answer your email. Before taking it as a snub, check your spam folder and their calendar.',
  'Quote Investigator',
  'https://quoteinvestigator.com/2016/12/30/not-malice/',
  '2026-12-01',
  'documented',
  'The wording is credited to Robert J. Hanlon, who submitted it to Arthur Bloch for Murphy''s Law Book Two: More Reasons Why Things Go Wrong! (1980), where it was printed as Hanlon''s razor. Quote Investigator describes Hanlon as a computer programmer in Scranton, Pennsylvania.',
  'The 1980 book is the first print of this exact wording that we found, not of the idea: similar remarks are older, and neither source we checked says whether Hanlon knew of them.',
  'Robert A. Heinlein, "Logic of Empire", Astounding Science Fiction, March 1941: a similar remark about villainy and stupidity, not the same wording.',
  '[{"label":"Quote Investigator","url":"https://quoteinvestigator.com/2016/12/30/not-malice/","supports":"Credits Robert J. Hanlon and the 1980 book, and cites Heinlein''s 1941 story as a similar earlier remark."},{"label":"Hanlon''s razor, Wikipedia","url":"https://en.wikipedia.org/wiki/Hanlon%27s_razor","supports":"Names the 1980 book, notes that it gave no indication of who Hanlon was, and cites Heinlein''s 1941 story."}]'
FROM laws
WHERE status = 'published'
  AND text = 'Never attribute to malice that which is adequately explained by stupidity.'
  AND (SELECT COUNT(*) FROM laws WHERE status = 'published' AND text = 'Never attribute to malice that which is adequately explained by stupidity.') = 1;
