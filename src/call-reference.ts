import { itemKind } from './item-types';

export const callActivity = 'bpmn:CallActivity';
export const callCapability = 'call-activity';
export const bpmnNamespace = 'http://www.omg.org/spec/BPMN/20100524/MODEL';

export interface CallReference {
  targetNamespace: string;
  processId: string;
  location: string;
}

export type PortDirection = 'input' | 'output';
export type CallPort = { name: string; kind: string; field: string };
export type CallDraft = CallReference & { inputs: CallPort[]; outputs: CallPort[] };

type BpmnImport = { namespace?: string; importType?: string; location?: string };

export type CallElement<T> = {
  $parent?: T;
  $attrs?: Record<string, string>;
  calledElement?: string;
  imports?: BpmnImport[];
  ioSpecification?: {
    dataInputs?: T[];
    dataOutputs?: T[];
    inputSets?: { dataInputRefs?: T[] }[];
    outputSets?: { dataOutputRefs?: T[] }[];
  };
  dataInputAssociations?: { sourceRef?: T[]; targetRef?: T }[];
  dataOutputAssociations?: { sourceRef?: T[]; targetRef?: T }[];
  itemSubjectRef?: Parameters<typeof itemKind>[0];
  id?: string;
  name?: string;
};

export function elementNamespace<T extends CallElement<T>>(element: T | undefined, prefix: string): string | undefined {
  for (let current = element; current; current = current.$parent) {
    const uri = current.$attrs?.[`xmlns:${prefix}`];
    if (uri !== undefined) return uri;
  }
}

export function isProcessId(value: string): boolean {
  if (!value || value.includes(':')) return false;
  try {
    document.createElementNS(bpmnNamespace, `call:${value}`);
    return true;
  } catch {
    return false;
  }
}

export function callDraft<T extends CallElement<T>>(element: T, definitions: T): CallDraft {
  const [prefix, local, extra] = (element.calledElement ?? '').split(':');
  const namespace = extra === undefined && prefix && local ? elementNamespace(element, prefix) : undefined;
  const imported = definitions.imports?.find(entry =>
    entry.namespace === namespace && entry.importType === bpmnNamespace && entry.location?.trim());
  const ports = (direction: PortDirection, entries: T[] | undefined): CallPort[] =>
    (entries ?? []).map(port => {
      const isInput = direction === 'input';
      const association = isInput
        ? element.dataInputAssociations?.find(association => association.targetRef === port)
        : element.dataOutputAssociations?.find(association => association.sourceRef?.[0] === port);
      const field = isInput ? association?.sourceRef?.[0] : association?.targetRef;
      return { name: port.name ?? '', kind: itemKind(port.itemSubjectRef) ?? '', field: field?.id ?? '' };
    });
  return {
    targetNamespace: namespace ?? '',
    processId: local ?? '',
    location: imported?.location ?? '',
    inputs: ports('input', element.ioSpecification?.dataInputs),
    outputs: ports('output', element.ioSpecification?.dataOutputs),
  };
}

export function callBindingIssue(draft: CallDraft, fields: ReadonlyMap<string, string>): string | undefined {
  if (!draft.targetNamespace.trim() || !isProcessId(draft.processId.trim()) || !draft.location.trim())
    return 'Enter a target namespace, a BPMN process ID and an import location.';
  for (const [direction, ports] of [['input', draft.inputs], ['output', draft.outputs]] as const) {
    const names = new Set(ports.map(port => port.name.trim()));
    if (names.size !== ports.length || names.has(''))
      return `Enter a distinct name for each ${direction} port.`;
    if (ports.some(port => !port.kind || fields.get(port.field) !== port.kind))
      return `Map every ${direction} port to a local field of the same type.`;
  }
  if (new Set(draft.outputs.map(port => port.field)).size !== draft.outputs.length)
    return 'Map each output to a distinct local field.';
}
