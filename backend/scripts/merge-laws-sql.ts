/**
 * SQL that review-laws.ts runs to delete the law a merge removes.
 *
 * The script reaches the database through the sqlite3 CLI, which by default starts every connection with foreign keys off.
 * Without the pragma the delete would leave the law's category links, relations, annotations and law-of-the-day rows
 * behind (issue 525). Its votes and attributions are not at risk: mergeLaws moves them to the kept law first. The pragma and the delete go in one call because each CLI call is its own connection, and the pragma is
 * per connection. Every foreign key to laws(id) is ON DELETE CASCADE, so the delete cannot fail on a child row.
 *
 * The merged-away law's own category links are dropped, not moved: the kept law keeps the categories it already has.
 */
export const DELETE_MERGED_LAW_SQL = 'PRAGMA foreign_keys = ON; DELETE FROM laws WHERE id = ?';
