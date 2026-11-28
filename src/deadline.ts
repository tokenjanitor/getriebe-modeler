import { expressionLanguage } from './extension';

export const deadlineFeatures = ['boundary-timer', 'user-task', 'expressions'] as const;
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

export function canModelDeadline(features: Set<string>): boolean {
  return deadlineFeatures.every(feature => features.has(feature));
}

export function timerDefinition(event: TimerElement | undefined): TimerElement | undefined {
  const definitions = event?.eventDefinitions;
  const definition = definitions?.[0];
  if (event?.$type === 'bpmn:BoundaryEvent' && definitions?.length === 1 && definition?.$type === 'bpmn:TimerEventDefinition')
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

export function inspectDeadline(
  element: TimerElement,
  nodes: readonly (TimerElement & { sourceRef?: TimerElement; targetRef?: TimerElement })[],
  defaultLanguage?: string,
): string | undefined {
  const definition = timerDefinition(element);
  if (definition === undefined || element.cancelActivity === false) return 'Use an interrupting Boundary Timer.';
  const host = element.attachedToRef;
  if (host?.$type !== 'bpmn:UserTask') return 'Attach the timer to a User Task.';
  if (host.loopCharacteristics?.$type === 'bpmn:MultiInstanceLoopCharacteristics') return 'A Boundary Timer cannot attach to a parallel Multi-Instance User Task.';
  if (host.loopCharacteristics !== undefined) return 'A timed User Task cannot have Standard Loop Characteristics.';
  if (nodes.some(node => node !== element && node.$type === 'bpmn:BoundaryEvent' && node.attachedToRef === host))
    return 'A User Task supports only one deadline.';
  if (definition.timeDuration === undefined || definition.timeDate !== undefined || definition.timeCycle !== undefined)
    return 'The timer needs a fixed duration.';
  if ((definition.timeDuration.language ?? defaultLanguage) !== expressionLanguage)
    return 'The duration must declare the Getriebe expression language.';
  if (!validDuration(durationText(definition.timeDuration) ?? '')) return invalidDuration;
  const flows = nodes.filter(node => node.$type === 'bpmn:SequenceFlow');
  if (flows.some(flow => flow.targetRef === element) || flows.filter(flow => flow.sourceRef === element).length !== 1)
    return 'Connect exactly one outgoing timeout path and no incoming flow.';
}
