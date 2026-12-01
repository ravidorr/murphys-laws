// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renderLawEnrichmentSections } from '../src/utils/law-enrichment.ts';

// The static site generator runs these renderers in Node, with no `document`. The main test file runs in jsdom, where
// a renderer that quietly depended on the DOM would still pass, so this one runs without it.
describe('law enrichment sections in Node', () => {
  it('renders without a DOM, and escapes quotes in the attributes it writes', () => {
    expect(typeof document).toBe('undefined');

    const html = renderLawEnrichmentSections({
      origin_status: 'unknown',
      origin_summary: 'Said by "someone" & <others>.',
      sources: [{ label: 'A "quoted" source', url: 'https://example.com/a?x="1"&y=2' }]
    });

    expect(html).toContain('Said by &quot;someone&quot; &amp; &lt;others&gt;.');
    expect(html).toContain('href="https://example.com/a?x=&quot;1&quot;&amp;y=2"');
    expect(html).toContain('A &quot;quoted&quot; source');
  });
});
