/**
 * The address of a law page: `/law/<slug>` once the law has its permanent slug, `/law/<id>` before it has one
 * (a law set to published directly in SQL waits for the next `npm run migrate`) and for a record cached before slugs existed,
 * such as an old favorite in the reader's browser. `/law/<id>` keeps answering for ever, so either form resolves.
 * Keep this module free of imports so every package can load it.
 */

/** What names a law page: the id always, the slug when there is one. */
export interface LawPathInput {
  id: number | string;
  slug?: string | null;
}

/** `/law/<slug>` for a law that has a slug, `/law/<id>` for one that has not. Slugs are URL-safe by construction. */
export function lawPath(law: LawPathInput): string {
  const slug = typeof law.slug === 'string' ? law.slug.trim() : '';
  return `/law/${slug || encodeURIComponent(String(law.id))}`;
}
