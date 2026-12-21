import { describe, expect, it } from 'vitest';
import {
  hasLawOriginSection,
  lawContactPath,
  renderEditorialNoteFooter,
  ORIGIN_STATUS_LABELS,
  renderLawEnrichmentSections,
  renderLawOriginSection,
  renderLawSourcesSection
} from '../src/utils/law-enrichment.ts';

describe('law enrichment sections', () => {
  const full = {
    origin_status: 'documented' as const,
    origin_summary: 'Credited to <Someone> in a 1980 book.',
    earliest_known: 'A 1941 story, with similar wording.',
    origin_caveat: 'The idea is older than the wording.',
    sources: [
      { label: 'First source', url: 'https://example.com/one', supports: 'The 1980 credit.' },
      { label: 'Second source', url: 'https://example.com/two' }
    ]
  };

  it('renders nothing for a law without origin research', () => {
    for (const empty of [undefined, null, {}, { origin_summary: '  ', origin_caveat: '', earliest_known: ' ', sources: [] }]) {
      expect(renderLawOriginSection(empty)).toBe('');
      expect(renderLawSourcesSection(empty)).toBe('');
      expect(renderLawEnrichmentSections(empty)).toBe('');
    }
  });

  it('renders the origin section with its status badge, summary, earliest source and caveat', () => {
    const html = renderLawOriginSection(full);

    expect(html).toContain('aria-labelledby="law-origin-heading"');
    expect(html).toContain('class="origin-status origin-status--documented">Origin documented</span>');
    expect(html).toContain('<strong>Earliest source we found:</strong> A 1941 story, with similar wording.');
    expect(html).toContain('<p class="small">The idea is older than the wording.</p>');
    expect(html).toContain('<p class="small" data-suggest-source-slot><a href="/contact" data-suggest-source-link>Send us a source</a>.</p>');
  });

  it('links "Send us a source" to the contact path it is given, escaped', () => {
    expect(renderLawOriginSection(full, '/contact?law=a-law')).toContain('<a href="/contact?law=a-law" data-suggest-source-link>Send us a source</a>');
    expect(renderLawEnrichmentSections(full, '/contact?law=a&b')).toContain('<a href="/contact?law=a&amp;b" data-suggest-source-link>Send us a source</a>');
  });

  it('builds the Contact page path for a law from its slug, or its id when it has none', () => {
    expect(lawContactPath({ id: 7, slug: 'a-law' })).toBe('/contact?law=a-law');
    expect(lawContactPath({ id: 7, slug: null })).toBe('/contact?law=7');
    expect(lawContactPath({ id: 7 })).toBe('/contact?law=7');
  });

  it('escapes the text it is given', () => {
    expect(renderLawOriginSection(full)).toContain('Credited to &lt;Someone&gt; in a 1980 book.');
    expect(renderLawOriginSection(full)).not.toContain('<Someone>');
  });

  it('labels all three statuses, and shows no badge for an unknown value', () => {
    for (const status of ['documented', 'disputed', 'unknown'] as const) {
      expect(renderLawOriginSection({ origin_status: status })).toContain(`origin-status--${status}">${ORIGIN_STATUS_LABELS[status]}<`);
    }
    const html = renderLawOriginSection({ origin_status: 'verified' as never, origin_summary: 'Only a summary.' });
    expect(html).not.toContain('origin-status');
    expect(html).toContain('Only a summary.');
    expect(renderLawOriginSection({ origin_status: 'verified' as never })).toBe('');
  });

  it('leaves out the parts a law does not have', () => {
    const html = renderLawOriginSection({ origin_status: 'unknown' });

    expect(html).toContain('Origin unknown');
    expect(html).not.toContain('Earliest source');
    expect(html).toContain('Send us a source');
  });

  it('renders the sources as a list, linking only https addresses', () => {
    const html = renderLawSourcesSection({
      sources: [
        ...full.sources,
        { label: 'Plain http', url: 'http://example.com/old' },
        { label: 'Script', url: 'javascript:alert(1)' },
        { label: '   ', url: 'https://example.com/unlabelled' }
      ]
    });

    expect(html).toContain('aria-labelledby="law-sources-heading"');
    expect(html).toContain('<a href="https://example.com/one" rel="noopener noreferrer">First source</a> <span class="small">The 1980 credit.</span>');
    expect(html).toContain('<li><a href="https://example.com/two" rel="noopener noreferrer">Second source</a></li>');
    expect(html).toContain('<li>Plain http</li>');
    expect(html).toContain('<li>Script</li>');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('unlabelled');
  });

  it('renders a source whose address is missing as plain text', () => {
    expect(renderLawSourcesSection({ sources: [{ label: 'No address' } as never] })).toContain('<li>No address</li>');
  });

  it('renders origin first, then sources', () => {
    const html = renderLawEnrichmentSections(full);

    expect(html.indexOf('law-origin-heading')).toBeGreaterThan(-1);
    expect(html.indexOf('law-origin-heading')).toBeLessThan(html.indexOf('law-sources-heading'));
  });

  it('trims the text it shows', () => {
    const html = renderLawEnrichmentSections({
      origin_summary: '  A summary.  ',
      earliest_known: '\tAn earliest source.\n',
      origin_caveat: ' A caveat. ',
      sources: [{ label: '  A source  ', url: 'https://example.com/a', supports: '  What it backs up.  ' }]
    });

    expect(html).toContain('<p>A summary.</p>');
    expect(html).toContain('<strong>Earliest source we found:</strong> An earliest source.</p>');
    expect(html).toContain('<p class="small">A caveat.</p>');
    expect(html).toContain('>A source</a> <span class="small">What it backs up.</span>');
  });

  describe('origin section', () => {
    it('is present for a law with any origin text, and absent for one with only sources or nothing', () => {
      expect(hasLawOriginSection({ origin_status: 'unknown' })).toBe(true);
      expect(hasLawOriginSection({ origin_summary: 'A summary.' })).toBe(true);
      expect(hasLawOriginSection({ earliest_known: 'A 1941 story.' })).toBe(true);
      expect(hasLawOriginSection({ origin_caveat: 'A caveat.' })).toBe(true);
      expect(hasLawOriginSection({ sources: full.sources })).toBe(false);
      expect(hasLawOriginSection({})).toBe(false);
      expect(hasLawOriginSection(undefined)).toBe(false);
      expect(hasLawOriginSection(null)).toBe(false);
    });

    it('wraps its content in a labelled section, and always links to send us a source', () => {
      const html = renderLawOriginSection({ origin_status: 'unknown' });

      expect(html).toMatch(/^<section class="section card card--section section-card mb-12" data-law-origin aria-labelledby="law-origin-heading">/);
      expect(html).toMatch(/<\/section>$/);
      expect(html).toContain('<p class="small" data-suggest-source-slot><a href="/contact" data-suggest-source-link>Send us a source</a>.</p>');
    });

    it('shows a caveat that has no summary on its own, with the link after it', () => {
      const html = renderLawOriginSection({ origin_caveat: 'We found nothing.' });

      expect(html).toContain('<p class="small">We found nothing.</p>');
      expect(html.indexOf('We found nothing.')).toBeLessThan(html.indexOf('Send us a source'));
      expect(html).not.toContain('origin-status');
    });

    it('ignores a status that is a property of every object, not one of the three', () => {
      for (const status of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
        expect(renderLawOriginSection({ origin_status: status as never })).toBe('');
      }
    });
  });
});

describe('assistant-written labels', () => {
  const note = { reviewed_at: '2026-12-01', source_label: 'A "source"', source_url: 'https://example.com/s?a=1&b=2' };

  it('says Reviewed only for a note a person reviewed', () => {
    const html = renderEditorialNoteFooter({ ...note, reviewed_at: '2026-07-21' });
    expect(html).toContain('Reviewed <time datetime="2026-07-21">2026-07-21</time>');
    expect(html).toContain('href="https://example.com/s?a=1&amp;b=2"');
    expect(html).toContain('A &quot;source&quot;');
  });

  it('says the text was written by an assistant and not checked, and never Reviewed, when the day is set', () => {
    const html = renderEditorialNoteFooter({ ...note, editorial_assistant_written_at: '2026-12-01' });
    expect(html).toContain('Written <time datetime="2026-12-01">2026-12-01</time> by an assistant; not yet checked by a person');
    expect(html).not.toContain('Reviewed');
  });

  it('treats a blank day as reviewed, and shows a source without an https address as plain text', () => {
    const html = renderEditorialNoteFooter({ ...note, source_url: 'http://example.com', editorial_assistant_written_at: '  ' });
    expect(html).toContain('Reviewed');
    expect(html).not.toContain('<a ');
  });

  it('puts the unchecked line in the origin section, and flips it away when the day is gone', () => {
    const origin = { origin_status: 'unknown' as const, origin_summary: 'S.' };
    const unchecked = renderLawOriginSection({ ...origin, origin_assistant_written_at: '2026-12-01' });
    expect(unchecked).toContain('data-law-origin-unchecked');
    expect(unchecked).toContain('Written <time datetime="2026-12-01">2026-12-01</time> by an assistant; not yet checked by a person.');
    expect(unchecked).not.toContain('Reviewed');
    expect(renderLawOriginSection(origin)).not.toContain('data-law-origin-unchecked');
  });
});
