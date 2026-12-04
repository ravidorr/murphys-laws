-- Migration 031: the analytics visitor behind a pending daily-email subscription.
--
-- The confirmation page is rendered by the server with no analytics script, so the server sends Novus the
-- "subscription confirmed" Track Event itself. `visitor_id` is the random id the signup form's browser uses
-- for Novus, sent only when the visitor allowed analytics. It is kept until the address confirms and then
-- cleared, so a confirmed subscription keeps no link to an analytics visitor. NULL when the browser sent none.

ALTER TABLE email_subscriptions ADD COLUMN visitor_id TEXT;
