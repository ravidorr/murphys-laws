-- Migration 035: count how often the consent bar is shown, and which groups a first answer allowed.
--
-- 'shown' counts page loads that showed the bar. A first answer is 'both', 'analytics', 'advertising' or 'none'.
-- 'accepted' and 'rejected' (analytics only, changed answers included) stay: rows from before this migration,
-- and requests from copies of the app cached before it, use them. SQLite cannot change a CHECK, so the table is
-- rebuilt under the same name.

CREATE TABLE consent_choice_counts_new (
  day TEXT NOT NULL,
  choice TEXT NOT NULL CHECK (choice IN ('shown', 'both', 'analytics', 'advertising', 'none', 'accepted', 'rejected')),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, choice)
);
INSERT INTO consent_choice_counts_new (day, choice, count) SELECT day, choice, count FROM consent_choice_counts;
DROP TABLE consent_choice_counts;
ALTER TABLE consent_choice_counts_new RENAME TO consent_choice_counts;
