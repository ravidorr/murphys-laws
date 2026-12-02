import { SaxesParser } from 'saxes';
import { escapeXml, type XmlNode } from './inline.ts';

export type XmlElement = Extract<XmlNode, { tag: string }>;

/** Parses an XML document into a plain tree. Throws on malformed XML. */
export function parseXml(xml: string): XmlElement {
  const parser = new SaxesParser();
  const stack: XmlElement[] = [];
  const roots: XmlElement[] = [];
  let failure: Error | null = null;
  parser.on('error', (error) => {
    failure ??= error;
  });
  parser.on('opentag', (tag) => {
    const element: XmlElement = { tag: tag.name, attrs: { ...tag.attributes } as Record<string, string>, children: [] };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(element);
    else roots.push(element);
    stack.push(element);
  });
  parser.on('closetag', () => {
    stack.pop();
  });
  const addText = (text: string): void => {
    stack[stack.length - 1]?.children.push({ text });
  };
  parser.on('text', addText);
  parser.on('cdata', addText);
  parser.write(xml).close();
  if (failure) throw new Error(`Malformed XML: ${(failure as Error).message}`);
  return roots[0]!;
}

/** Parses an inner-XML fragment (a `<source>` or `<target>` body). `<mrk>` wrappers some CAT tools add are removed. */
export function parseFragment(inner: string): XmlNode[] {
  const unwrap = (nodes: XmlNode[]): XmlNode[] =>
    nodes.flatMap((node) => {
      if ('text' in node) return [node];
      node.children = unwrap(node.children);
      return node.tag === 'mrk' ? node.children : [node];
    });
  return unwrap(parseXml(`<f>${inner}</f>`).children);
}

export function nodesToXml(nodes: readonly XmlNode[]): string {
  return nodes
    .map((node) => {
      if ('text' in node) return escapeXml(node.text);
      const attrs = Object.entries(node.attrs)
        .map(([name, value]) => ` ${name}="${escapeXml(value).replace(/"/g, '&quot;')}"`)
        .join('');
      return node.children.length === 0 ? `<${node.tag}${attrs}/>` : `<${node.tag}${attrs}>${nodesToXml(node.children)}</${node.tag}>`;
    })
    .join('');
}

export function childrenNamed(element: XmlElement, tag: string): XmlElement[] {
  return element.children.filter((child): child is XmlElement => 'tag' in child && child.tag === tag);
}

export function textContent(nodes: readonly XmlNode[]): string {
  return nodes.map((node) => ('text' in node ? node.text : textContent(node.children))).join('');
}
