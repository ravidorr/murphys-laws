import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  hasTranslatableText,
  parseInline,
  parsePlain,
  renderInline,
  syntaxProblems,
  tagsFromXml,
  targetToMarkdown,
  toXliffInline,
  validateTags,
} from './inline.ts';
import { parseFragment } from './xml.ts';

const roundTrip = (markdown: string): string => renderInline(parseInline(markdown));
const xmlOf = (markdown: string): string => toXliffInline(parseInline(markdown)).xml;

describe('inline markdown <-> XLIFF', () => {
  it('reproduces every markdown construct it parses', () => {
    const samples = [
      'plain text with "quotes" & <angle> brackets',
      'a **bold** and *italic* and __bold__ and _italic_ word',
      'a `code` span and ``code with ` tick`` here',
      'see [the page](/examples/tech) and [**bold link**](https://x.test/a_b_c) end',
      'an image ![alt text](/img/a.png) inline',
      'size is {{ARCHIVE_SIZE}} today',
      'html <a href="#" data-nav="browse">link</a> and <https://auto.link/x> and https://bare.test/path.',
      'escaped \\* star and 5 * 3 maths and snake_case_word and a_b',
      'unclosed **bold and [bracket and `tick',
      '[not a link] and [also](unclosed',
      '*a **b** c* nested',
      'a `x**y` with **marker `**` inside** ok',
      '** loose ** markers and * loose * ones',
      'trailing escape \\',
      '**a \\** b** with escaped marker',
      'ends with *',
      'ends with **',
      '_foo_bar baz and a lone { brace and 1 < 2 and h and http',
      'a `unclosed tick in [link `text](/x)',
      'link with [escaped \\] bracket and `code ]` inside](/x) ok',
      '**** empty emphasis and ____',
      'a [link `text](/x) with one tick',
      '*a *b* and **c **d** and _e _f_',
      'link target with (nested (parens)) here [a](/x_(y)) end',
    ];
    for (const sample of samples) assert.equal(roundTrip(sample), sample, sample);
  });

  it('turns code, placeholders, html and urls into <ph>, links into <bpt>/<ept> and emphasis into <g>', () => {
    assert.equal(
      xmlOf('**Bold** with [a link](/x), `code`, {{ARCHIVE_SIZE}}, <b> and https://a.test/q.'),
      '<g id="1" ctype="bold">Bold</g> with <bpt id="2" ctype="link">[</bpt>a link<ept id="2">](/x)</ept>, ' +
        '<ph id="3" ctype="x-code">`code`</ph>, <ph id="4" ctype="x-placeholder">{{ARCHIVE_SIZE}}</ph>, ' +
        '<ph id="5" ctype="x-html">&lt;b&gt;</ph> and <ph id="6" ctype="x-url">https://a.test/q</ph>.',
    );
    assert.equal(xmlOf('_a_ and __b__ and *c*'), '<g id="1" ctype="x-italic-us">a</g> and <g id="2" ctype="x-bold-us">b</g> and <g id="3" ctype="italic">c</g>');
  });

  it('never leaks link syntax into translatable text', () => {
    const { xml } = toXliffInline(parseInline('[read this](/privacy)'));
    assert.doesNotMatch(xml.replace(/<(bpt|ept)[^>]*>[^<]*<\/(bpt|ept)>/g, ''), /[\[\]()]/);
  });

  it('knows whether a segment has words to translate', () => {
    assert.equal(hasTranslatableText(parseInline('`GET /api` {{ARCHIVE_SIZE}} 42')), false);
    assert.equal(hasTranslatableText(parseInline('**bold** words')), true);
    assert.equal(hasTranslatableText(parseInline('[](/x) [link text](/x)')), true);
    assert.equal(hasTranslatableText(parseInline('[123](/x)')), false);
  });

  it('protects only placeholders in plain text', () => {
    const nodes = parsePlain('Hello {name}, 50% of {{X}} and %s, %1$d *not bold* 100%');
    assert.equal(renderInline(nodes), 'Hello {name}, 50% of {{X}} and %s, %1$d *not bold* 100%');
    assert.equal(toXliffInline(nodes).xml.match(/<ph /g)?.length, 4);
  });

  describe('validateTags and targetToMarkdown', () => {
    const source = toXliffInline(parseInline('See **[the `code` page](/x)** now'));
    const tags = tagsFromXml(parseFragment(source.xml));

    it('derives the same tag table from the XML as from the parse', () => {
      assert.deepEqual([...tags.keys()].sort(), [...source.tags.keys()].sort());
      for (const [key, tag] of source.tags) assert.deepEqual(tags.get(key), tag);
    });

    it('accepts reordered tags and rebuilds markdown from the source', () => {
      const target = parseFragment(
        'Ahora <g id="1" ctype="bold"><bpt id="2" ctype="link">[</bpt>la página de <ph id="3" ctype="x-code">tampered</ph><ept id="2">](/changed)</ept></g>',
      );
      assert.deepEqual(validateTags(tags, target), []);
      assert.equal(targetToMarkdown(tags, target), 'Ahora **[la página de `code`](/x)**');
    });

    it('reports missing, duplicated, unknown and misplaced tags', () => {
      const run = (xml: string) => validateTags(tags, parseFragment(xml));
      assert.match(run('Only text').join('|'), /missing tag id="1"/);
      assert.match(run('Only text').join('|'), /missing closing tag of id="2"/);
      const full = '<g id="1" ctype="bold"><bpt id="2" ctype="link">[</bpt>x<ph id="3" ctype="x-code">`code`</ph><ept id="2">](/x)</ept></g>';
      assert.deepEqual(run(full), []);
      assert.match(run(`${full}<ph id="3" ctype="x-code">\`code\`</ph>`).join('|'), /appears more than once/);
      assert.match(run(`${full}<ph id="9">x</ph>`).join('|'), /unexpected <ph id="9">/);
      assert.match(run(full.replace('<g id="1" ctype="bold">', '<ph id="1">').replace('</g>', '</ph>')).join('|'), /unexpected <ph id="1">/);
      assert.match(run('<ept id="2">](/x)</ept><bpt id="2">[</bpt><g id="1"><ph id="3"/></g>').join('|'), /not after its <bpt>/);
      assert.match(
        run('<g id="1"><bpt id="2">[</bpt></g><ept id="2">](/x)</ept><ph id="3"/>').join('|'),
        /not after its <bpt> in the same place/,
      );
    });

    it('rejects links that overlap and tags nested inside protected placeholders', () => {
      const two = toXliffInline(parseInline('[a](/1) and [b](/2)'));
      const twoTags = tagsFromXml(parseFragment(two.xml));
      const ids = [...twoTags.keys()].filter((key) => !key.endsWith('/end'));
      const [first, second] = ids as [string, string];
      const overlap = `<bpt id="${first}">[</bpt>a<bpt id="${second}">[</bpt>b<ept id="${first}">](/1)</ept><ept id="${second}">](/2)</ept>`;
      assert.match(validateTags(twoTags, parseFragment(overlap)).join('|'), /overlaps another link/);
      const nested = `<bpt id="${first}">[<ph id="${second}"/></bpt>a<ept id="${first}">](/1)</ept>`;
      assert.match(validateTags(twoTags, parseFragment(nested)).join('|'), /must not contain other tags/);
    });

    it('rejects inline HTML pairs a translator swapped, and accepts a whole pair moved', () => {
      const html = toXliffInline(parseInline('Open <a href="#x">the <b>link</b></a> now <br> and <https://a.test/y> or <img src="i"/> end.'));
      const htmlTags = tagsFromXml(parseFragment(html.xml));
      // <a> is id 1 and </a> is id 4: put the closing tag where the opening one was, and the other way round.
      const swapped = html.xml
        .replace(/<ph id="1"[^>]*>[^<]*<\/ph>/, '@@A')
        .replace(/<ph id="4"[^>]*>[^<]*<\/ph>/, '<ph id="1" ctype="x-html">&lt;a href="#x"&gt;</ph>')
        .replace('@@A', '<ph id="4" ctype="x-html">&lt;/a&gt;</ph>');
      assert.deepEqual(validateTags(htmlTags, parseFragment(html.xml)), []);
      assert.match(validateTags(htmlTags, parseFragment(swapped)).join('|'), /out of order/);
      const moved = html.xml.replace('Open ', 'Abrir ');
      assert.deepEqual(validateTags(htmlTags, parseFragment(moved)), []);
    });

    it('rejects a closing tag that does not match, but only when the source was balanced', () => {
      const pair = tagsFromXml(parseFragment('<ph id="1" ctype="x-html">&lt;b&gt;</ph>x<ph id="2" ctype="x-html">&lt;/b&gt;</ph>'));
      assert.match(validateTags(pair, parseFragment('<ph id="2" ctype="x-html">&lt;/b&gt;</ph>x<ph id="1" ctype="x-html">&lt;b&gt;</ph>')).join('|'), /out of order/);
      const mismatched = tagsFromXml(parseFragment('<ph id="1" ctype="x-html">&lt;b&gt;</ph>x<ph id="2" ctype="x-html">&lt;/i&gt;</ph>'));
      assert.deepEqual(validateTags(mismatched, parseFragment('<ph id="2" ctype="x-html">&lt;/i&gt;</ph>x<ph id="1" ctype="x-html">&lt;b&gt;</ph>')), []);
      const unclosed = tagsFromXml(parseFragment('<ph id="1" ctype="x-html">&lt;b&gt;</ph>x'));
      assert.deepEqual(validateTags(unclosed, parseFragment('<ph id="1" ctype="x-html">&lt;b&gt;</ph>y')), []);
    });

    it('unwraps the <mrk> some translation tools add', () => {
      const target = parseFragment('<mrk mtype="seg">hola <ph id="3">x</ph></mrk>');
      assert.deepEqual(target.map((node) => ('text' in node ? 'text' : node.tag)), ['text', 'ph']);
    });

    it('treats an unknown <g> ctype as a source without syntax', () => {
      const odd = tagsFromXml(parseFragment('<g id="1" ctype="mystery">x</g>'));
      assert.equal((odd.get('1') as { marker: string }).marker, '');
    });

    it('reads the text of a tag whose content has elements', () => {
      const odd = tagsFromXml(parseFragment('<ph id="1">a<b>c</b></ph>'));
      assert.equal((odd.get('1') as { raw: string }).raw, 'ac');
    });

    it('falls back to empty attributes', () => {
      assert.equal(tagsFromXml(parseFragment('<ph>x</ph>')).get('')?.element, 'ph');
      assert.deepEqual(validateTags(tags, parseFragment('<ph/>')).slice(0, 1), ['unexpected <ph id="">']);
    });
  });
  describe('syntaxProblems: backslashes before protected tags', () => {
    const source = parseFragment(toXliffInline(parseInline('See [the page](/x) and **bold** and `code`.')).xml);
    const problems = (xml: string): string => syntaxProblems(source, parseFragment(xml)).join('|');
    const link = (before: string): string =>
      `${before}<bpt id="2" ctype="link">[</bpt>la página<ept id="2">](/x)</ept> y <g id="1" ctype="bold">negrita</g> y <ph id="3" ctype="x-code">\`code\`</ph>.`;

    it('refuses a backslash that would escape a restored link, code span or closing marker', () => {
      assert.match(problems(link('Ver \\')), /backslash right before a tag/);
      assert.match(problems(link('Ver ').replace('negrita</g>', 'negrita\\</g>')), /backslash right before a tag/);
      assert.match(problems(link('Ver ').replace(' y <ph', ' y \\<ph')), /backslash right before a tag/);
    });

    it('accepts an escaped backslash, a backslash inside text and one the source already had', () => {
      assert.equal(problems(link('Ver \\\\')), '');
      assert.equal(problems(link('Ver a\\b ')), '');
      const escaped = parseFragment(toXliffInline(parseInline('a \\\\\\ [x](/y)')).xml);
      assert.deepEqual(syntaxProblems(escaped, escaped), []);
    });
  });
});
