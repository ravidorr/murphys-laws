import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildXliff, parseXliff, propValue, type XliffDocument } from './xliff.ts';

const doc: XliffDocument = {
  sourceLanguage: 'en',
  targetLanguage: 'es',
  files: [
    {
      original: 'a.md',
      datatype: 'x-markdown',
      props: [['slug', 'a'], ['source_hash', 'abc']],
      skeleton: '["# ",{"u":"u0001","k":"heading"},"\\n"]',
      notes: ['file <note>'],
      units: [
        { id: 'u0001', source: 'Hello <ph id="1" ctype="x-code">`x`</ph> &amp; "you"', target: '', state: '', notes: ['heading'] },
        { id: 'u0002', source: 'Done', target: 'Hecho', state: 'translated', notes: [] },
        { id: 'u0003', source: 'No state', target: 'Sin estado', state: '', notes: [] },
      ],
    },
    { original: 'chrome.json', datatype: 'x-json', props: [], skeleton: null, notes: [], units: [] },
  ],
};

describe('XLIFF 1.2 reading and writing', () => {
  it('writes the same bytes for the same document', () => {
    assert.equal(buildXliff(doc), buildXliff(structuredClone(doc)));
  });

  it('writes needs-translation for an empty target and keeps given states', () => {
    const xml = buildXliff(doc);
    assert.match(xml, /<target xml:lang="es" state="needs-translation"><\/target>/);
    assert.match(xml, /<target xml:lang="es" state="translated">Hecho<\/target>/);
    assert.match(xml, /<target xml:lang="es">Sin estado<\/target>/);
    assert.match(xml, /<xliff version="1\.2" xmlns="urn:oasis:names:tc:xliff:document:1\.2">/);
  });

  it('reads back what it wrote', () => {
    const back = parseXliff(buildXliff(doc));
    assert.equal(back.sourceLanguage, 'en');
    assert.equal(back.targetLanguage, 'es');
    const [page, chrome] = back.files;
    assert.equal(propValue(page!, 'source_hash'), 'abc');
    assert.equal(propValue(page!, 'nope'), undefined);
    assert.equal(page!.skeleton, doc.files[0]!.skeleton);
    assert.deepEqual(page!.notes, ['file <note>']);
    assert.equal(page!.units[0]!.source, doc.files[0]!.units[0]!.source);
    assert.equal(page!.units[0]!.state, 'needs-translation');
    assert.deepEqual(page!.units[0]!.notes, ['heading']);
    assert.equal(chrome!.skeleton, null);
    assert.deepEqual(chrome!.units, []);
  });

  it('survives a second round trip unchanged', () => {
    const once = buildXliff(parseXliff(buildXliff(doc)));
    assert.equal(buildXliff(parseXliff(once)), once);
  });

  it('rejects documents that are not XLIFF', () => {
    assert.throws(() => parseXliff('<html/>'), /Not an XLIFF document/);
    assert.throws(() => parseXliff('<xliff/>'), /no <file>/);
    assert.throws(() => parseXliff('not xml'), /Malformed XML/);
    assert.throws(
      () => parseXliff('<xliff><file original="a" source-language="en" target-language="es"/><file original="b" source-language="en" target-language="fr"/></xliff>'),
      /The <file> "b" has target-language "fr", not "es"/,
    );
  });

  it('tolerates files without a header, body, target or attributes', () => {
    const back = parseXliff('<xliff><file><body><trans-unit><source>x</source></trans-unit></body></file><file/></xliff>');
    assert.equal(back.targetLanguage, '');
    assert.equal(back.files[0]!.original, '');
    assert.equal(back.files[0]!.units[0]!.id, '');
    assert.equal(back.files[0]!.units[0]!.target, '');
    assert.equal(back.files[0]!.units[0]!.state, '');
    assert.deepEqual(back.files[1]!.units, []);
    assert.equal(back.files[1]!.skeleton, null);
    const bare = parseXliff('<xliff><file><header><prop-group name="murphys-laws"><prop>x</prop></prop-group></header><trans-unit/></file></xliff>');
    assert.deepEqual(bare.files[0]!.props, [['', 'x']]);
    const noSource = parseXliff('<xliff><file><body><trans-unit id="a"/></body></file></xliff>');
    assert.equal(noSource.files[0]!.units[0]!.source, '');
    const noInternal = parseXliff('<xliff><file><header><skl/></header></file></xliff>');
    assert.equal(noInternal.files[0]!.skeleton, null);
  });
});
