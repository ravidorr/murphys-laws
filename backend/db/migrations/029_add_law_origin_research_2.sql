-- Origin research for four more laws, on the columns that migration 027 added to law_annotations. This file depends
-- only on 027, not on any other pending migration.
--
-- Every law is found by its exact text, and only when exactly one published law has that text: ids and titles differ
-- between environments, so neither is a safe key. A database without that law, with two of it, or (for the two
-- UPDATEs) without its older note is left unchanged, and nothing reports that, so after a deploy check that each law
-- below has an origin_status.
--   Updated (they already have a migration 016 note, which is kept): Poe's law, Occam's razor. The UPDATE sets only
--     the origin columns and reviewed_at, never explanation, practical_example, source_label or source_url.
--   Inserted (no note yet; skipped if one exists): Reilly's law of retail gravitation, the inverse law of ninja.
-- Grey's law and Hanlon's razor (migration 027) are not changed here.
--
-- reviewed_at: the two updated laws keep the reviewed_at, explanation, practical_example, source_label and source_url
-- that a person reviewed on 2026-07-21, so they do not look re-reviewed; only their origin text is new. For the two
-- inserted laws reviewed_at is 2026-12-01, the date the text was written and its sources read (the convention from
-- migration 027), not the date a person verified it. The law page prints reviewed_at as "Reviewed <date>" for a note
-- without a marker; migration 030 marks these laws as written by an assistant, and the page labels them so.
-- Statuses: Poe's law and Reilly's law 'documented' (Reilly's rests on secondary sources, and its caveat says so),
-- Occam's razor 'disputed' (the usual wording is not Ockham's, and the two sources we cite give different dates for the
-- name: 1852 for the term, 1649 for a Latin coinage claim), the ninja law 'unknown'.

UPDATE law_annotations
SET
  origin_status = 'documented',
  origin_summary = 'Credited to Nathan Poe, who posted it in August 2005 in a Christian Forums thread on creationism, after another member remarked that a winking smiley was what kept a post from being read as serious. His wording named creationists; the version recorded here, about extremism in general, reflects how the idea has since been widened.',
  origin_caveat = 'The post gave the law its name, not the idea: Wikipedia cites a 1983 Usenet etiquette post warning that satire without a smiley may be taken as sincere.',
  earliest_known = 'Nathan Poe''s post in the thread "Big contradictions in the evolution theory", Christian Forums, August 2005 (archived copy). It is about creationists, not extremism in general.',
  sources = '[{"label":"Archived thread page, Christian Forums","url":"https://web.archive.org/web/20170114124412/http://www.christianforums.com/threads/big-contradictions-in-the-evolution-theory.1962980/page-3","supports":"Shows Nathan Poe''s post of 10 August 2005, written in reply to a remark about a winking smiley, and that it names creationists."},{"label":"Poe''s law, Wikipedia","url":"https://en.wikipedia.org/wiki/Poe%27s_law","supports":"Describes the 2005 origin, says the original statement was about creationism and was later generalised to extremism, and cites the 1983 Usenet advice."}]'
WHERE law_id = (
  SELECT id FROM laws
  WHERE status = 'published'
    AND text = 'Without obvious humor, parody of extremism is indistinguishable from sincere extremism.'
    AND (SELECT COUNT(*) FROM laws WHERE status = 'published' AND text = 'Without obvious humor, parody of extremism is indistinguishable from sincere extremism.') = 1
);

UPDATE law_annotations
SET
  origin_status = 'disputed',
  origin_summary = 'Named after the medieval philosopher William of Ockham. The Stanford Encyclopedia of Philosophy says the sentiment is certainly his but the popular wording is nowhere in his texts; Wikipedia traces that wording to John Punch''s 1639 commentary on Duns Scotus, who called it a common axiom of the scholastics.',
  origin_caveat = 'Sources differ on the name: the Internet Encyclopedia of Philosophy gives 1852 as the first known use of "Occam''s razor", Wikipedia reports Libert Froidmont claiming to have coined the Latin phrase in 1649. The idea is older than Ockham.',
  earliest_known = 'Ockham''s own closest statements, in his commentary on the Sentences, use different Latin wording than the popular form (as cited by Wikipedia); the popular wording is first found in Punch, 1639, who calls it a common scholastic axiom.',
  sources = '[{"label":"William of Ockham, Stanford Encyclopedia of Philosophy","url":"https://plato.stanford.edu/entries/ockham/","supports":"Says the razor sentiment is certainly Ockham''s, that the usual formulation is nowhere in his texts, and which conditions he allowed for positing more entities."},{"label":"William of Ockham, Internet Encyclopedia of Philosophy","url":"https://iep.utm.edu/ockham/","supports":"Says Ockham did not invent the principle or call it a razor, and gives 1852 (Sir William Hamilton) as the first known use of the term."},{"label":"Occam''s razor, Wikipedia","url":"https://en.wikipedia.org/wiki/Occam%27s_razor","supports":"Traces the usual Latin wording to John Punch (1639), reports Libert Froidmont claiming to have coined the Latin name in 1649, and lists earlier forms of the principle."}]'
WHERE law_id = (
  SELECT id FROM laws
  WHERE status = 'published'
    AND text = 'The simplest sufficient explanation is preferred.'
    AND (SELECT COUNT(*) FROM laws WHERE status = 'published' AND text = 'The simplest sufficient explanation is preferred.') = 1
);

INSERT INTO law_annotations
  (law_id, explanation, practical_example, source_label, source_url, reviewed_at, origin_status, origin_summary, origin_caveat, earliest_known, sources)
SELECT
  id,
  'Reilly proposed that a larger town draws shoppers from farther away than a smaller one, and that the pull weakens with distance, as gravity does. The wording recorded here keeps only the first half: it gives no sense of how far or by how much, which his formula does.',
  'A town of 100,000 lies 50 km from one of 10,000. Under Reilly''s formula, shoppers are split evenly at a point nearer the smaller town, so the larger town''s trade area reaches past the midpoint.',
  'Reilly''s law of retail gravitation (Wikipedia)',
  'https://en.wikipedia.org/wiki/Reilly%27s_law_of_retail_gravitation',
  '2026-12-01',
  'documented',
  'Credited to William J. Reilly, who set it out in The Law of Retail Gravitation (1931), after an earlier study, Methods for the Study of Retail Relationships (1929, Austin, Texas). He modelled a town''s pull on shoppers on Newton''s law of gravitation, with the size of the town standing in for mass.',
  'We could not read either work, so the titles and dates come from Wikipedia; a 1978 journal paper and a transport-geography text agree on the 1931 date. Wikipedia notes that gravity-style models were older than Reilly''s.',
  'William J. Reilly, Methods for the Study of Retail Relationships, 1929, then The Law of Retail Gravitation, 1931 (as cited by Wikipedia).',
  '[{"label":"Reilly''s law of retail gravitation, Wikipedia","url":"https://en.wikipedia.org/wiki/Reilly%27s_law_of_retail_gravitation","supports":"Names Reilly, the 1929 and 1931 works, the analogy with Newton''s law, and the older gravity-style models (Carey 1858, Young 1924)."},{"label":"Reilly''s Law, The Geography of Transport Systems","url":"https://transportgeography.org/contents/methods/market-area-analysis/reilly-law-retail/","supports":"Dates the law to 1931 and explains the point of indifference between two towns, weighted by their population."},{"label":"Batty (1978), Reilly''s challenge, RePEc","url":"https://ideas.repec.org/a/sae/envira/v10y1978i2p185-219.html","supports":"A journal paper that reformulates Reilly''s 1931 law, showing the dating in the scholarly literature."}]'
FROM laws
WHERE status = 'published'
  AND text = 'Consumers gravitate toward larger shopping centers.'
  AND (SELECT COUNT(*) FROM laws WHERE status = 'published' AND text = 'Consumers gravitate toward larger shopping centers.') = 1
  AND id NOT IN (SELECT law_id FROM law_annotations);

INSERT INTO law_annotations
  (law_id, explanation, practical_example, source_label, source_url, reviewed_at, origin_status, origin_summary, origin_caveat, earliest_known, sources)
SELECT
  id,
  'In screen fiction, a fighter who is deadly alone looks easy to beat once many of them arrive together: the more there are, the weaker each seems. TV Tropes puts it down to storytelling convenience, since a hero needs a fair fight and a crowd of faceless extras is easy to defeat one after another.',
  'In an action film, the lone assassin in the first act is far more dangerous than the twenty identical ones sent after the hero in the last fight.',
  'Conservation of Ninjutsu, TV Tropes',
  'https://tvtropes.org/pmwiki/pmwiki.php/Main/ConservationOfNinjutsu',
  '2026-12-01',
  'unknown',
  'The idea is a recognised screen trope, which TV Tropes lists as Conservation of Ninjutsu and also calls the Inverse Ninja Law. The page describes the pattern and gives many examples, but does not say who named it or when.',
  'TV Tropes is a user-edited wiki and names no originator, so we cannot say who first described the pattern or when. The films and shows it lists are examples, not the source of the idea.',
  'The name Inverse Ninja Law appears on the Guild Wars wiki for a game effect that was active in May 2012. That is the earliest dated use of the name we found, not of the idea.',
  '[{"label":"Conservation of Ninjutsu, TV Tropes","url":"https://tvtropes.org/pmwiki/pmwiki.php/Main/ConservationOfNinjutsu","supports":"Describes the pattern, lists Inverse Ninja Law as an alternative title, and gives no originator or date."},{"label":"Inverse Ninja Law, Guild Wars Wiki","url":"https://wiki.guildwars.com/wiki/Inverse_Ninja_Law","supports":"Shows the name in use for a game effect that was in effect from 3 to 31 May 2012."}]'
FROM laws
WHERE status = 'published'
  AND text = 'In a movie, a single Ninja is an unstoppable, semi-immortal, and mysterious killing machine. As their number increases, the ninja becomes more of a fumbling idiot.'
  AND (SELECT COUNT(*) FROM laws WHERE status = 'published' AND text = 'In a movie, a single Ninja is an unstoppable, semi-immortal, and mysterious killing machine. As their number increases, the ninja becomes more of a fumbling idiot.') = 1
  AND id NOT IN (SELECT law_id FROM law_annotations);
