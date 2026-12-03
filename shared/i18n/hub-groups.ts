/**
 * The groups of a language hub (/<code>) and the order of the pages in them: defined once, for every locale. A group
 * is shown with its pages in this order; a locale that lacks some pages shows the others, and a group with none of its
 * pages shows nothing, heading included. `headingKey` is a chrome string key. A `tiles` group is a grid of cards; a
 * `links` group is a plain list of links, for the pages about the site itself.
 */
export interface HubGroup {
  id: string;
  headingKey: string;
  kind: 'tiles' | 'links';
  slugs: readonly string[];
}

export const HUB_GROUPS: readonly HubGroup[] = [
  { id: 'guides', headingKey: 'hub.group_guides', kind: 'tiles', slugs: ['origin-story', 'why-murphys-law-feels-true', 'murphys-law-vs-sods-law', 'cranes-law', 'murphys-law-project-management'] },
  { id: 'examples', headingKey: 'nav.examples', kind: 'tiles', slugs: ['examples', 'examples/work', 'examples/travel', 'examples/tech', 'examples/everyday-life'] },
  { id: 'collections', headingKey: 'hub.group_collections', kind: 'tiles', slugs: ['best-murphys-laws', 'funniest-murphys-laws', 'murphys-laws-about-work', 'murphys-laws-about-technology'] },
  { id: 'about', headingKey: 'footer.about', kind: 'links', slugs: ['about', 'developers', 'contact', 'privacy', 'terms'] }
];

export interface HubGroupItems<T> {
  group: HubGroup;
  items: T[];
}

/**
 * The records of a locale arranged in the groups of `HUB_GROUPS`, in group order and, inside a group, in the order of the group's `slugs`.
 * Groups with no record are left out. A record whose slug is in no group is an error, so a new page cannot silently
 * be missing from the hub.
 */
export function groupHubRecords<T extends { slug: string }>(records: readonly T[], groups: readonly HubGroup[] = HUB_GROUPS): HubGroupItems<T>[] {
  const known = new Set(groups.flatMap((group) => group.slugs));
  const stray = records.filter((record) => !known.has(record.slug)).map((record) => record.slug);
  if (stray.length > 0) throw new Error(`The language hub has no group for: ${stray.join(', ')} (add it to HUB_GROUPS in shared/i18n/hub-groups.ts)`);
  return groups
    .map((group) => ({ group, items: group.slugs.flatMap((slug) => records.filter((record) => record.slug === slug)) }))
    .filter(({ items }) => items.length > 0);
}
