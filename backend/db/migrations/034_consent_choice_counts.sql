-- Migration 034: anonymous daily counts of the answers to the consent bar.
--
-- Analytics only starts after a visitor allows it, so visits from visitors who refuse it are not recorded by any
-- analytics service. Comparing these counts with the server's page views shows what share of visits analytics can
-- still record. One row per UTC day and answer, holding only a count: no visitor ID, IP address, cookie or page
-- is stored. 'accepted' means the visitor allowed "Analytics and diagnostics"; 'rejected' means they did not.

CREATE TABLE IF NOT EXISTS consent_choice_counts (
  day TEXT NOT NULL,
  choice TEXT NOT NULL CHECK (choice IN ('accepted', 'rejected')),
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, choice)
);
