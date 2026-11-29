import { xsdNamespace } from './item-types';

export type SchemaFiles = Readonly<Record<string, string>>;
type Scalar = 'string' | 'boolean' | 'long' | 'decimal';
export type PayloadField = { name: string; kind: Scalar; required: boolean };
export type PayloadType = { location: string; namespace: string; name: string; fields: readonly PayloadField[] };
type XsdSource = { namespace: string; types: readonly PayloadType[]; error?: string };

const scalar = (name: string): name is Scalar =>
  name === 'string' || name === 'boolean' || name === 'long' || name === 'decimal';

export function expandedName(value: string, node: Element) {
  const [prefix, name, extra] = value.trim().split(':');
  if (!prefix || extra !== undefined) return;
  return { name: name ?? prefix, namespace: node.lookupNamespaceURI(name === undefined ? null : prefix) };
}

function meaningfulChildren(node: Element) {
  return [...node.children].filter(child => child.namespaceURI !== xsdNamespace || child.localName !== 'annotation');
}

function isXsd(node: Element | undefined, name: string): node is Element {
  return node?.namespaceURI === xsdNamespace && node.localName === name;
}

function supportedAttributes(node: Element, allowed: readonly string[]) {
  return [...node.attributes].every(attr =>
    attr.namespaceURI === 'http://www.w3.org/2000/xmlns/' ||
    attr.namespaceURI === null && allowed.includes(attr.localName));
}

export function readXsd(location: string, xml: string): XsdSource {
  const root = new DOMParser().parseFromString(xml, 'application/xml').documentElement;
  const namespace = root.getAttribute('targetNamespace') ?? '';
  const bad = (message: string): XsdSource => ({ namespace, types: [], error: `${location}: ${message}` });
  if (!isXsd(root, 'schema') || !namespace || xml.length > 1_000_000 || root.ownerDocument.doctype)
    return bad('Choose a standalone XML Schema with a target namespace.');
  const entries = meaningfulChildren(root);
  if (entries.some(child => !isXsd(child, 'complexType') && !isXsd(child, 'element')))
    return bad('Use local, flat XML Schema complex types.');
  const types: PayloadType[] = [];
  const knownTypes = new Set<string>();
  for (const node of entries.filter(child => isXsd(child, 'complexType'))) {
    const name = node.getAttribute('name');
    if (!name || knownTypes.has(name)) return bad('Give each complex type a distinct name.');
    knownTypes.add(name);
    const content = meaningfulChildren(node);
    const sequence = content[0];
    if (content.length !== 1 || !isXsd(sequence, 'sequence') ||
        !supportedAttributes(node, ['name']) || !supportedAttributes(sequence, []))
      return bad(`Type ${name} needs a flat sequence of scalar fields.`);
    const fields: PayloadField[] = [];
    const knownFields = new Set<string>();
    for (const field of meaningfulChildren(sequence)) {
      const fieldName = field.getAttribute('name');
      const kind = expandedName(field.getAttribute('type') ?? '', field);
      const min = field.getAttribute('minOccurs') ?? '1';
      const max = field.getAttribute('maxOccurs') ?? '1';
      if (!isXsd(field, 'element') || !fieldName || knownFields.has(fieldName) ||
          !kind || kind.namespace !== xsdNamespace || !scalar(kind.name) ||
          !['0', '1'].includes(min) || max !== '1' ||
          meaningfulChildren(field).length !== 0 ||
          !supportedAttributes(field, ['name', 'type', 'minOccurs', 'maxOccurs']))
        return bad(`Type ${name} needs distinct string, boolean, long or decimal fields. Use minOccurs 0 or 1 and maxOccurs 1.`);
      knownFields.add(fieldName);
      fields.push({ name: fieldName, kind: kind.name, required: min === '1' });
    }
    types.push({ location, namespace, name, fields });
  }
  return { namespace, types };
}

export function schemaLocations(xml: string): string[] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  return [...doc.getElementsByTagNameNS('http://www.omg.org/spec/BPMN/20100524/MODEL', 'import')].flatMap(entry => {
    const location = entry.getAttribute('location');
    return entry.getAttribute('importType') === xsdNamespace && location ? [location] : [];
  });
}

export async function attachSchemas(files: readonly File[], imports: readonly string[]) {
  const attached = new Map<string, string>();
  for (const file of files) {
    const matching = imports.filter(location => location.split('/').at(-1) === file.name);
    const exact = file.webkitRelativePath || file.name;
    const location = imports.includes(exact) ? exact : matching.length === 1 ? matching[0]! : exact;
    if (matching.length > 1 && !imports.includes(exact))
      throw new Error(`More than one import uses ${file.name}. Choose files with distinct names.`);
    if (attached.has(location)) throw new Error(`Choose one XSD file for ${location}.`);
    if (file.size > 1_000_000) throw new Error(`${file.name} exceeds the XSD file size limit.`);
    attached.set(location, await file.text());
  }
  return Object.fromEntries(attached);
}
