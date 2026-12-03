import { describe, expect, it } from 'vitest';
import { FRONT_MATTER_FIELDS, parseFrontMatter, quoteIfNeeded, serializeFrontMatter, type TranslationFrontMatter } from './front-matter.ts';

const sample: TranslationFrontMatter = {
  locale: 'es', slug: 'examples', source_file: 'examples.md', source_hash: 'abc', source_version: '1.2.0',
  translated_by: 'Agency', reviewed_by: 'pending', reviewed_on: '', native_reviewed_by: 'Native', native_reviewed_on: '2026-12-02', title: 'Ejemplos: leyes', description: 'It\'s a "quoted" one'
};

describe('front matter', () => {
  it('parses keys and body, including quoted values', () => {
    const doc = parseFrontMatter('---\nlocale: es\ntitle: "A: b \\"c\\""\ndescription: \'It\'\'s\'\nreviewed_on:\n---\n# Body\n');
    expect(doc.hasFrontMatter).toBe(true);
    expect(doc.data).toEqual({ locale: 'es', title: 'A: b "c"', description: "It's", reviewed_on: '' });
    expect(doc.body).toBe('# Body\n');
  });

  it('accepts a BOM, CRLF and a document that ends at the closing fence', () => {
    expect(parseFrontMatter('﻿---\r\nlocale: es\r\n---').data).toEqual({ locale: 'es' });
  });

  it('reports a document without front matter and ignores lines that are not keys', () => {
    expect(parseFrontMatter('# Just text')).toEqual({ data: {}, body: '# Just text', hasFrontMatter: false });
    expect(parseFrontMatter('---\nnot a key\nlocale: es\n---\n').data).toEqual({ locale: 'es' });
  });

  it('round-trips every field through serialize and parse', () => {
    const written = serializeFrontMatter(sample);
    expect(written.split('\n').slice(1, 1 + FRONT_MATTER_FIELDS.length).map((line) => line.split(':')[0])).toEqual([...FRONT_MATTER_FIELDS]);
    expect(parseFrontMatter(`${written}Body`).data).toEqual(sample);
  });

  it('leaves the native reader out of a page that has none', () => {
    const { native_reviewed_by: _by, native_reviewed_on: _on, ...draft } = sample;
    const written = serializeFrontMatter(draft);
    expect(written).not.toContain('native_reviewed');
    expect(parseFrontMatter(`${written}Body`).data).toEqual(draft);
  });

  it('quotes values that would be misread', () => {
    const tricky = { ...sample, title: '- dash', description: 'two\nlines', translated_by: 'true', source_version: 'a #b' };
    const back = parseFrontMatter(serializeFrontMatter(tricky)).data;
    expect(back['title']).toBe('- dash');
    expect(back['description']).toBe('two lines');
    expect(back['translated_by']).toBe('true');
    expect(back['source_version']).toBe('a #b');
  });
});

describe('quoteIfNeeded', () => {
  it('quotes what a plain front matter value could not hold', () => {
    for (const plain of ['es', 'examples/work', '1.2.0', '2026-12-20', "Murphy's Law Examples", 'Ana López', 'C#sharp']) {
      expect(quoteIfNeeded(plain)).toBe(plain);
    }
    expect(quoteIfNeeded('Ana: López')).toBe('"Ana: López"');
    expect(quoteIfNeeded('a "quoted" word # not')).toBe('"a \\"quoted\\" word # not"');
    expect(quoteIfNeeded('back\\slash: x')).toBe('"back\\\\slash: x"');
    expect(quoteIfNeeded('Problème #451')).toBe('"Problème #451"');
    expect(quoteIfNeeded('Attention:')).toBe('"Attention:"');
    expect(quoteIfNeeded('no')).toBe('"no"');
    expect(quoteIfNeeded('# hash')).toBe('"# hash"');
    expect(quoteIfNeeded('two\nlines')).toBe('"two lines"');
    expect(quoteIfNeeded('trailing ')).toBe('"trailing "');
    expect(quoteIfNeeded('')).toBe('""');
  });
});
