import { expressionLanguage } from './extension';
import { callActivity, callCapability } from './call-reference';

export const intermediateTimerCapability = 'intermediate-timer';
export const scopeDeadlineCapability = 'subprocess-boundary-timer';
export const terminateCapability = 'terminate-end';

export function deadlineFeatures(target: TimerElement | undefined): readonly string[] {
  if (target?.$type === callActivity) return ['boundary-timer', scopeDeadlineCapability, callCapability, 'expressions'];
  return target?.$type === 'bpmn:SubProcess'
    ? ['boundary-timer', scopeDeadlineCapability, 'embedded-subprocess', 'expressions']
    : ['boundary-timer', 'user-task', 'expressions'];
}

export function timerFeatures(event: TimerElement): readonly string[] {
  return event.$type === 'bpmn:IntermediateCatchEvent'
    ? [intermediateTimerCapability, 'expressions']
    : deadlineFeatures(event.attachedToRef);
}

export function isTerminateEnd(element: TimerElement): boolean {
  return element.$type === 'bpmn:EndEvent' && element.eventDefinitions?.length === 1
    && element.eventDefinitions[0]?.$type === 'bpmn:TerminateEventDefinition';
}
export const initialDuration = 'PT48H';
export const invalidDuration = 'Enter a positive ISO 8601 duration such as PT48H or PT0.5S.';

export type TimerElement = {
  $type: string;
  id?: string;
  eventDefinitions?: TimerElement[];
  attachedToRef?: TimerElement;
  loopCharacteristics?: TimerElement;
  cancelActivity?: boolean;
  timeDuration?: TimerElement;
  timeDate?: TimerElement;
  timeCycle?: TimerElement;
  language?: string;
  body?: string;
};

export function timerDefinition(event: TimerElement | undefined): TimerElement | undefined {
  const definitions = event?.eventDefinitions;
  const definition = definitions?.[0];
  if ((event?.$type === 'bpmn:BoundaryEvent' || event?.$type === 'bpmn:IntermediateCatchEvent') && definitions?.length === 1 && definition?.$type === 'bpmn:TimerEventDefinition')
    return definition;
}

export function durationText(expression: TimerElement | undefined): string | undefined {
  if (expression?.body === undefined) return;
  try {
    const value: unknown = JSON.parse(expression.body);
    return typeof value === 'string' ? value : undefined;
  } catch {
    return undefined;
  }
}

export function validDuration(value: string): boolean {
  if (value.length > 4094 || value.endsWith('T')) return false;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d{1,3}))?S)?)?$/u.exec(value);
  if (match === null || match[0] !== value) return false;
  const [, days = '0', hours = '0', minutes = '0', seconds = '0', fraction = ''] = match;
  const milliseconds = BigInt(days) * 86400000n + BigInt(hours) * 3600000n
    + BigInt(minutes) * 60000n + BigInt(seconds) * 1000n + BigInt(fraction.padEnd(3, '0'));
  return milliseconds > 0n && milliseconds <= 315537897599999n;
}

export function inspectTimer(
  element: TimerElement,
  nodes: readonly (TimerElement & { sourceRef?: TimerElement; targetRef?: TimerElement })[],
  defaultLanguage?: string,
): string | undefined {
  const definition = timerDefinition(element);
  const boundary = element.$type === 'bpmn:BoundaryEvent';
  if (boundary) {
    if (definition === undefined || element.cancelActivity === false) return 'Use an interrupting Boundary Timer.';
    const host = element.attachedToRef;
    if ((host?.$type !== 'bpmn:UserTask' && host?.$type !== 'bpmn:SubProcess' && host?.$type !== callActivity) || !nodes.includes(host))
      return 'Attach the timer to a User Task, embedded Sub-Process or Call Activity in the same scope.';
    if (host.loopCharacteristics?.$type === 'bpmn:MultiInstanceLoopCharacteristics') return 'A Boundary Timer cannot attach to a parallel Multi-Instance User Task.';
    if (host.loopCharacteristics !== undefined) return 'A timed activity cannot have Standard Loop Characteristics.';
    if (nodes.some(node => node !== element && node.$type === 'bpmn:BoundaryEvent' && node.attachedToRef === host))
      return 'An activity supports only one deadline.';
  }
  if (definition === undefined) return 'Use an Intermediate Timer Catch Event.';
  if (definition.timeDuration === undefined || definition.timeDate !== undefined || definition.timeCycle !== undefined)
    return 'The timer needs a fixed duration.';
  if ((definition.timeDuration.language ?? defaultLanguage) !== expressionLanguage)
    return 'The duration must declare the Getriebe expression language.';
  if (!validDuration(durationText(definition.timeDuration) ?? '')) return invalidDuration;
  const flows = nodes.filter(node => node.$type === 'bpmn:SequenceFlow');
  const incoming = flows.filter(flow => flow.targetRef === element).length;
  const outgoing = flows.filter(flow => flow.sourceRef === element).length;
  if (incoming !== (boundary ? 0 : 1) || outgoing !== 1)
    return boundary
      ? 'Connect exactly one outgoing timeout path and no incoming flow.'
      : 'Connect one incoming and one outgoing Sequence Flow.';
}
