import { callActivity, callCapability } from './call-reference';
import type { TimerElement } from './deadline';

export const errorCapability = 'bpmn-error';
export const errorDefinitionType = 'bpmn:ErrorEventDefinition';

export type ErrorElement = Omit<TimerElement, "attachedToRef" | "eventDefinitions"> & {
  attachedToRef?: ErrorElement;
  eventDefinitions?: ErrorElement[];
  errorRef?: ErrorElement;
  errorCode?: string;
  structureRef?: string;
};

export function errorDefinition(element: ErrorElement) {
  return element.eventDefinitions?.find(definition => definition.$type === errorDefinitionType);
}

export function errorFeatures(element: ErrorElement): readonly string[] {
  return element.$type === 'bpmn:BoundaryEvent' ? [errorCapability, callCapability] : [errorCapability];
}

export function inspectErrorEvent(
  event: ErrorElement & {
    dataInputs?: readonly unknown[]; dataOutputs?: readonly unknown[];
    dataInputAssociations?: readonly unknown[]; dataOutputAssociations?: readonly unknown[];
  },
  nodes: readonly (ErrorElement & { sourceRef?: ErrorElement; targetRef?: ErrorElement })[],
  declarations: readonly ErrorElement[],
): string | undefined {
  const boundary = event.$type === 'bpmn:BoundaryEvent';
  if ((!boundary && event.$type !== 'bpmn:EndEvent') || event.eventDefinitions?.length !== 1)
    return 'Use one Error End Event or an interrupting Error Boundary Event on a Call Activity.';
  if (boundary && (event.cancelActivity === false || event.attachedToRef?.$type !== callActivity || !nodes.includes(event.attachedToRef)))
    return 'Attach the interrupting Error Boundary Event to a Call Activity in this scope.';
  const error = errorDefinition(event)?.errorRef;
  if (!error || !declarations.includes(error)) return 'Choose a local BPMN Error reference.';
  const code = error.errorCode;
  if (!code?.trim()) return 'Enter an explicit, nonempty error code.';
  if (error.structureRef !== undefined || event.dataInputs?.length || event.dataOutputs?.length || event.dataInputAssociations?.length || event.dataOutputAssociations?.length)
    return 'BPMN Error payloads are outside the supported profile.';
  if (boundary && nodes.some(node => node !== event && node.$type === 'bpmn:BoundaryEvent'
    && node.attachedToRef === event.attachedToRef && errorDefinition(node)?.errorRef?.errorCode === code))
    return 'Each error code may have only one handler on this Call Activity.';
  const flows = nodes.filter(node => node.$type === 'bpmn:SequenceFlow');
  const incoming = flows.filter(flow => flow.targetRef === event).length;
  const outgoing = flows.filter(flow => flow.sourceRef === event).length;
  if (incoming !== (boundary ? 0 : 1) || outgoing !== (boundary ? 1 : 0))
    return boundary ? 'Connect one outgoing error path and no incoming flow.' : 'Connect one incoming flow to the Error End Event.';
}
