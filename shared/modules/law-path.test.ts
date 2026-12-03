import { describe, expect, it } from 'vitest';
import { lawPath } from './law-path.ts';

describe('lawPath', () => {
  it('uses the slug when the law has one', () => {
    expect(lawPath({ id: 2375, slug: 'greys-law' })).toBe('/law/greys-law');
  });

  it('falls back to the id for a missing, null, empty or blank slug', () => {
    expect(lawPath({ id: 2375 })).toBe('/law/2375');
    expect(lawPath({ id: 2375, slug: null })).toBe('/law/2375');
    expect(lawPath({ id: 2375, slug: '' })).toBe('/law/2375');
    expect(lawPath({ id: 2375, slug: '  ' })).toBe('/law/2375');
  });

  it('accepts a string id and encodes it', () => {
    expect(lawPath({ id: '42' })).toBe('/law/42');
    expect(lawPath({ id: '4 2' })).toBe('/law/4%202');
  });
});
