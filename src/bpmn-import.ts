const bpmn = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
const xsd = 'http://www.w3.org/2001/XMLSchema';
const xmlns = 'http://www.w3.org/2000/xmlns/';

function qualifiedName(value: string, element: Element) {
  const match = /^([\w.-]+):([\w.-]+)$/u.exec(value.trim());
  if (!match?.[1] || !match[2]) return;
  return { local: match[2], namespace: element.lookupNamespaceURI(match[1]) };
}

// bpmn-moddle resolves references by bare ID, even on BPMN QName properties.
export function prepareBpmnImport(xml: string): string {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  const target = root.getAttribute('targetNamespace');
  if (root.namespaceURI !== bpmn || root.localName !== 'definitions' || !target) return xml;
  const elements = [...document.getElementsByTagNameNS(bpmn, '*')];
  const ids = new Set(elements.map(element => element.getAttribute('id')));
  let changed = false;
  let stringItem = elements.find(element => {
    if (element.localName !== 'itemDefinition' || element.parentElement !== root || !element.hasAttribute('id')
      || ['true', '1'].includes(element.getAttribute('isCollection') ?? '')) return false;
    const type = qualifiedName(element.getAttribute('structureRef') ?? '', element);
    return type?.namespace === xsd && type.local === 'string';
  })?.getAttribute('id');
  const localReference = (value: string, element: Element) => {
    const reference = qualifiedName(value, element);
    if (reference?.namespace === target && ids.has(reference.local)) return reference.local;
    return value;
  };
  for (const element of elements) {
    for (const attribute of ['itemSubjectRef', 'parameterRef', ...(element.localName === 'resourceParameter' ? ['type'] : [])]) {
      const raw = element.getAttribute(attribute);
      if (!raw) continue;
      let normalized = localReference(raw, element);
      const type = qualifiedName(raw, element);
      if (attribute === 'type' && type?.namespace === xsd && type.local === 'string') {
        if (!stringItem) {
          stringItem = 'ReviewString';
          let suffix = 1;
          while (ids.has(stringItem)) stringItem = `ReviewString${suffix++}`;
          ids.add(stringItem);
          const item = document.createElementNS(bpmn, root.prefix ? `${root.prefix}:itemDefinition` : 'itemDefinition');
          item.setAttribute('id', stringItem);
          item.setAttributeNS(xmlns, 'xmlns:xsd', xsd);
          item.setAttribute('structureRef', 'xsd:string');
          root.insertBefore(item, elements.find(child => child.parentElement === root && ['process', 'resource'].includes(child.localName)) ?? null);
        }
        normalized = stringItem;
      }
      if (raw === normalized) continue;
      element.setAttribute(attribute, normalized);
      changed = true;
    }
    if (['resourceRef', 'loopDataInputRef', 'loopDataOutputRef'].includes(element.localName)) {
      const raw = element.textContent ?? '';
      const normalized = localReference(raw, element);
      if (normalized !== raw) {
        element.textContent = normalized;
        changed = true;
      }
    }
  }
  return changed ? new XMLSerializer().serializeToString(document) : xml;
}
