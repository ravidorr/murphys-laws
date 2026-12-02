import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parsePage, renderPage } from './segments.ts';

/** Renders a page back with each segment's own source markdown. */
function selfRender(markdown: string): string {
  const { skeleton, segments } = parsePage(markdown);
  const byId = new Map<string, string>();
  for (const segment of segments) {
    const html = segment.xml;
    byId.set(
      segment.id,
      html
        .replace(/<bpt id="\d+" ctype="link">\[<\/bpt>/g, '[')
        .replace(/<ept id="\d+">([^<]*)<\/ept>/g, '$1')
        .replace(/<g id="\d+" ctype="bold">(.*?)<\/g>/g, '**$1**')
        .replace(/<ph id="\d+" ctype="[^"]+">([^<]*)<\/ph>/g, '$1')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&'),
    );
  }
  return renderPage(skeleton, byId);
}

describe('parsePage', () => {
  const page = [
    '# Title with `code` and **bold**',
    '',
    'First paragraph',
    'continues here with [a link](/x).',
    '',
    '## Section',
    '- item one',
    '  - nested item',
    '* star item',
    '1. numbered',
    '10) paren numbered',
    '',
    '> quoted line one',
    '> quoted line two',
    '',
    '```ts',
    '# not a heading',
    'const x = 1;',
    '```',
    '',
    '~~~',
    'unclosed fence',
  ].join('\n');

  it('splits a page into skeleton and segments, and rebuilds it byte for byte', () => {
    const { segments } = parsePage(page);
    assert.deepEqual(segments.map((s) => s.kind), ['heading', 'paragraph', 'heading', 'list-item', 'list-item', 'list-item', 'list-item', 'list-item', 'quote']);
    assert.equal(selfRender(page), page);
  });

  it('records the nearest heading as context and numbers ids', () => {
    const { segments } = parsePage(page);
    assert.equal(segments[0]!.id, 'u0001');
    assert.equal(segments[1]!.heading, 'Title with code and bold');
    assert.equal(segments[3]!.heading, 'Section');
  });

  it('keeps fences, blank lines, html blocks and table rules out of the segments', () => {
    const text = '<iframe src="x"\n  title="y"></iframe>\n\n| Method | Endpoint |\n|--------|----------|\n| GET | `/api/v1/laws` |\n| `POST` | 42 |\n';
    const { segments, skeleton } = parsePage(text);
    assert.deepEqual(segments.map((s) => s.xml), ['Method', 'Endpoint', 'GET']);
    assert.equal(selfRender(text), text);
    assert.ok(skeleton.some((item) => typeof item === 'object' && item.k === 'table-cell'));
  });

  it('handles table rows without a closing pipe, escaped pipes and pipes in code', () => {
    const text = '| a \\| b | `x|y` word | tail\n';
    const { segments } = parsePage(text);
    assert.equal(segments.length, 3);
    assert.equal(selfRender(text), text);
  });

  it('keeps indentation, trailing spaces and untranslatable quote blocks', () => {
    const text = '  indented paragraph  \n\n> 123\n> 456\n\nno newline at end';
    assert.equal(selfRender(text), text);
    assert.equal(parsePage(text).segments.length, 2);
  });

  it('keeps empty list items and headings verbatim', () => {
    assert.equal(selfRender('- \n# \n'), '- \n# \n');
    assert.equal(parsePage('- \n# \n').segments.length, 0);
  });

  it('normalises line endings', () => {
    assert.equal(selfRender('a line\r\nanother\r\n'), 'a line\nanother\n');
  });

  it('restores the quote prefix on every line of a translated quote', () => {
    const { skeleton } = parsePage('> one\n> two\n');
    assert.equal(renderPage(skeleton, new Map([['u0001', 'uno\ndos']])), '> uno\n> dos\n');
  });

  it('throws when a segment has no text', () => {
    const { skeleton } = parsePage('Hello there\n');
    assert.throws(() => renderPage(skeleton, new Map()), /No text for segment u0001/);
  });

  it('treats an empty document', () => {
    assert.deepEqual(parsePage(''), { skeleton: [''], segments: [] });
  });
});
