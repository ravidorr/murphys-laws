import { escapeXml } from './inline.ts';
import { childrenNamed, nodesToXml, parseXml, textContent, type XmlElement } from './xml.ts';

/** One `<trans-unit>`. `source` and `target` hold inner XML (text with inline tags). */
export interface XliffUnit {
  id: string;
  source: string;
  target: string;
  /** The `<target state>`; empty when the file has none. */
  state: string;
  notes: string[];
}

/** One `<file>`: a page, or the chrome strings. */
export interface XliffFile {
  original: string;
  datatype: string;
  /** `<prop>`s of the header's `murphys-laws` group, in order. */
  props: [string, string][];
  /** The JSON skeleton of a markdown page (what a translator never sees); null for the chrome strings. */
  skeleton: string | null;
  notes: string[];
  units: XliffUnit[];
}

export interface XliffDocument {
  sourceLanguage: string;
  targetLanguage: string;
  files: XliffFile[];
}

const NS = 'urn:oasis:names:tc:xliff:document:1.2';
const NEEDS_TRANSLATION = 'needs-translation';

export function propValue(file: XliffFile, name: string): string | undefined {
  return file.props.find(([key]) => key === name)?.[1];
}

/** The note that repeats the export properties as JSON, for a translation tool that drops `<prop-group>`. */
export const META_NOTE_PREFIX = 'murphys-laws-meta: ';

/** The export properties of a file: from its `<prop-group>`, else from the JSON note (the group wins). */
export function fileMeta(file: XliffFile): Record<string, string> {
  const fromNote = file.notes.find((note) => note.startsWith(META_NOTE_PREFIX));
  let meta: Record<string, string> = {};
  if (fromNote) {
    try {
      meta = JSON.parse(fromNote.slice(META_NOTE_PREFIX.length)) as Record<string, string>;
    } catch {
      meta = {};
    }
  }
  return { ...meta, ...Object.fromEntries(file.props) };
}

/** Deterministic XLIFF 1.2: the same document always yields the same bytes. */
export function buildXliff(doc: XliffDocument): string {
  const attr = (value: string): string => escapeXml(value).replace(/"/g, '&quot;');
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<xliff version="1.2" xmlns="${NS}">`,
  ];
  for (const file of doc.files) {
    out.push(
      `  <file original="${attr(file.original)}" source-language="${attr(doc.sourceLanguage)}" target-language="${attr(doc.targetLanguage)}" datatype="${attr(file.datatype)}">`,
      '    <header>',
    );
    if (file.skeleton !== null) {
      out.push(`      <skl><internal-file form="text">${escapeXml(file.skeleton)}</internal-file></skl>`);
    }
    out.push('      <prop-group name="murphys-laws">');
    for (const [name, value] of file.props) out.push(`        <prop prop-type="${attr(name)}">${escapeXml(value)}</prop>`);
    out.push('      </prop-group>');
    for (const note of file.notes) out.push(`      <note from="developer">${escapeXml(note)}</note>`);
    out.push('    </header>', '    <body>');
    for (const unit of file.units) {
      const state = unit.state || (unit.target === '' ? NEEDS_TRANSLATION : '');
      out.push(
        `      <trans-unit id="${attr(unit.id)}">`,
        `        <source xml:lang="${attr(doc.sourceLanguage)}">${unit.source}</source>`,
        `        <target xml:lang="${attr(doc.targetLanguage)}"${state ? ` state="${attr(state)}"` : ''}>${unit.target}</target>`,
      );
      for (const note of unit.notes) out.push(`        <note from="developer">${escapeXml(note)}</note>`);
      out.push('      </trans-unit>');
    }
    out.push('    </body>', '  </file>');
  }
  out.push('</xliff>', '');
  return out.join('\n');
}

/** Reads an XLIFF 1.2 document as returned by a translation tool. Throws on anything that is not one. */
export function parseXliff(xml: string): XliffDocument {
  const root = parseXml(xml);
  if (root.tag !== 'xliff') throw new Error(`Not an XLIFF document (root element <${root.tag}>)`);
  const fileElements = childrenNamed(root, 'file');
  if (fileElements.length === 0) throw new Error('The XLIFF document has no <file>');
  const files = fileElements.map(readFile);
  const first = fileElements[0]!;
  for (const element of fileElements) {
    for (const attribute of ['source-language', 'target-language']) {
      if ((element.attrs[attribute] ?? '').toLowerCase() !== (first.attrs[attribute] ?? '').toLowerCase()) {
        throw new Error(`The <file> "${element.attrs.original ?? ''}" has ${attribute} "${element.attrs[attribute] ?? ''}", not "${first.attrs[attribute] ?? ''}" like the first file`);
      }
    }
  }
  return {
    sourceLanguage: first.attrs['source-language'] ?? '',
    targetLanguage: first.attrs['target-language'] ?? '',
    files,
  };
}

function readFile(element: XmlElement): XliffFile {
  const header = childrenNamed(element, 'header')[0];
  const skl = header ? childrenNamed(header, 'skl')[0] : undefined;
  const internal = skl ? childrenNamed(skl, 'internal-file')[0] : undefined;
  const group = header ? childrenNamed(header, 'prop-group').find((g) => g.attrs.name === 'murphys-laws') : undefined;
  const body = childrenNamed(element, 'body')[0];
  const units = body ? childrenNamed(body, 'trans-unit').map(readUnit) : [];
  return {
    original: element.attrs.original ?? '',
    datatype: element.attrs.datatype ?? '',
    props: group ? childrenNamed(group, 'prop').map((prop): [string, string] => [prop.attrs['prop-type'] ?? '', textContent(prop.children)]) : [],
    skeleton: internal ? textContent(internal.children) : null,
    notes: header ? childrenNamed(header, 'note').map((note) => textContent(note.children)) : [],
    units,
  };
}

function readUnit(element: XmlElement): XliffUnit {
  const source = childrenNamed(element, 'source')[0];
  const target = childrenNamed(element, 'target')[0];
  return {
    id: element.attrs.id ?? '',
    source: source ? nodesToXml(source.children) : '',
    target: target ? nodesToXml(target.children) : '',
    state: target?.attrs.state ?? '',
    notes: childrenNamed(element, 'note').map((note) => textContent(note.children)),
  };
}
