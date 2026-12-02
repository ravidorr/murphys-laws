import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { childrenNamed, nodesToXml, parseFragment, parseXml, textContent } from './xml.ts';

describe('xml helpers', () => {
  it('parses a document into a tree, with CDATA and entities', () => {
    const root = parseXml('<a x="1"><b>t &amp; <![CDATA[<raw>]]></b><c/></a>');
    assert.equal(root.tag, 'a');
    assert.equal(childrenNamed(root, 'b').length, 1);
    assert.equal(textContent(root.children), 't & <raw>');
  });

  it('throws on malformed XML and on an empty document', () => {
    assert.throws(() => parseXml('<a><b></a>'), /Malformed XML/);
    assert.throws(() => parseXml(''), /root element/);
  });

  it('serialises fragments back to XML', () => {
    const xml = 'a &lt; b <ph id="1" ctype="x-code">`x`</ph><x id="2"/> "q"';
    assert.equal(nodesToXml(parseFragment(xml)), 'a &lt; b <ph id="1" ctype="x-code">`x`</ph><x id="2"/> "q"');
    assert.equal(nodesToXml([{ tag: 'p', attrs: { t: 'a"b' }, children: [] }]), '<p t="a&quot;b"/>');
  });
});
