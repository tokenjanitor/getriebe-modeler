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
    const attributeNames = ['itemSubjectRef', 'parameterRef', 'messageRef', 'itemRef', 'processRef'];
    if (['resourceParameter', 'correlationProperty'].includes(element.localName)) attributeNames.push('type');
    if (element.localName === 'messageFlow') attributeNames.push('sourceRef', 'targetRef');
    for (const attribute of attributeNames) {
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
    if (['resourceRef', 'loopDataInputRef', 'loopDataOutputRef', 'messageFlowRef', 'participantRef', 'correlationPropertyRef'].includes(element.localName)) {
      const raw = element.textContent ?? '';
      const normalized = localReference(raw, element);
      if (element.localName === 'messageFlowRef') {
        const replacement = document.createElementNS(bpmn, element.prefix ? `${element.prefix}:messageFlowRefs` : 'messageFlowRefs');
        replacement.textContent = normalized;
        element.replaceWith(replacement);
        changed = true;
      } else if (normalized !== raw) {
        element.textContent = normalized;
        changed = true;
      }
    }
  }
  return changed ? new XMLSerializer().serializeToString(document) : xml;
}

export function prepareBpmnExport(xml: string): string {
  if (!xml.includes('messageFlowRefs') && !xml.includes('correlationProperty')) return xml;
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  const root = document.documentElement;
  if (root.namespaceURI !== bpmn) return xml;
  const items = new Map([...document.getElementsByTagNameNS(bpmn, 'itemDefinition')].map(item => [item.getAttribute('id'), item]));
  let changed = false;
  for (const element of [...document.getElementsByTagNameNS(bpmn, 'messageFlowRefs')]) {
    const replacement = document.createElementNS(bpmn, element.prefix ? `${element.prefix}:messageFlowRef` : 'messageFlowRef');
    replacement.textContent = element.textContent;
    element.replaceWith(replacement);
    changed = true;
  }
  for (const retrieval of [...document.getElementsByTagNameNS(bpmn, 'correlationPropertyRetrievalExpression')]) {
    const path = [...retrieval.children].find(child => child.namespaceURI === bpmn && child.localName === 'formalExpression');
    if (!path) continue;
    const replacement = document.createElementNS(bpmn, path.prefix ? `${path.prefix}:messagePath` : 'messagePath');
    for (const attribute of [...path.attributes]) replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
    replacement.textContent = path.textContent;
    path.replaceWith(replacement);
    changed = true;
  }
  for (const property of [...document.getElementsByTagNameNS(bpmn, 'correlationProperty')]) {
    const item = items.get(property.getAttribute('type'));
    const raw = item?.getAttribute('structureRef');
    if (!item || !raw || qualifiedName(raw, item)?.namespace !== xsd) continue;
    property.setAttributeNS(xmlns, 'xmlns:xs', xsd);
    property.setAttribute('type', `xs:${qualifiedName(raw, item)?.local}`);
    changed = true;
  }
  return changed ? new XMLSerializer().serializeToString(document) : xml;
}
