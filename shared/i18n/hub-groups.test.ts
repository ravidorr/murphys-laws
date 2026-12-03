import { describe, expect, it } from 'vitest';
import { groupHubRecords, HUB_GROUPS, type HubGroup } from './hub-groups.ts';

const groups: HubGroup[] = [
  { id: 'a', headingKey: 'k.a', kind: 'tiles', slugs: ['one', 'two'] },
  { id: 'b', headingKey: 'k.b', kind: 'links', slugs: ['three'] }
];

describe('groupHubRecords', () => {
  it('arranges records in group order, then the order listed in the group, and drops empty groups', () => {
    const result = groupHubRecords([{ slug: 'three' }, { slug: 'two' }, { slug: 'one' }], groups);
    expect(result.map(({ group, items }) => [group.id, items.map((i) => i.slug)])).toEqual([['a', ['one', 'two']], ['b', ['three']]]);
    expect(groupHubRecords([{ slug: 'three' }], groups).map(({ group }) => group.id)).toEqual(['b']);
    expect(groupHubRecords([], groups)).toEqual([]);
  });

  it('refuses a record that no group lists', () => {
    expect(() => groupHubRecords([{ slug: 'one' }, { slug: 'zzz' }], groups)).toThrow('no group for: zzz');
  });

  it('uses the hub groups by default, with every slug in one group only', () => {
    const slugs = HUB_GROUPS.flatMap((group) => group.slugs);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(groupHubRecords([{ slug: 'about' }, { slug: 'origin-story' }]).map(({ group }) => group.id)).toEqual(['guides', 'about']);
  });
});
