import type { ModuleDeclaration } from 'didi';
import { callActivity, callCapability } from './call-reference';
import { businessRuleTask, decisionCapability } from './decision-table';
import { intermediateTimerCapability, scopeDeadlineCapability, terminateCapability } from './deadline';
import { errorCapability } from './error-event';
import { correlatedMessageCapability, eventBasedCapability, eventBasedGateway, messageEventDefinition, messageStartCapability, sendTask } from './message-editor';
import { isSubProcess } from './scopes';
import { canModelScripts, expressionScript, scriptTask } from './script-task';

type Menu = Record<string, unknown>;
type Creator = { start(event: Event, shape: unknown): void };
type Factory = { createShape(options: { type: string; eventDefinitionType?: string }): unknown };
type Palette = { registerProvider(priority: number, provider: object): void };
type ContextPad = { registerProvider(priority: number, provider: object): void };
type Popup = { registerProvider(name: string, priority: number, provider: object): void };

export const defaultFeatures = ['sequence', 'xor', 'and', 'expressions', 'typed-data', 'graph-loop', 'activity-loop', 'user-task', 'personal-assignment', 'service-task', 'boundary-timer', intermediateTimerCapability, scopeDeadlineCapability, terminateCapability, 'parallel-multi-instance', 'embedded-subprocess', callCapability, errorCapability, decisionCapability, expressionScript.capability, messageStartCapability, correlatedMessageCapability, eventBasedCapability];
export type Profile = { features: Set<string> };

export function createProfileModule(profile: Profile): ModuleDeclaration {
class PaletteFilter {
  static $inject = ['palette', 'create', 'elementFactory'];
  constructor(palette: Palette, private readonly create: Creator, private readonly factory: Factory) { palette.registerProvider(500, this); }
  getPaletteEntries() {
    return (entries: Menu): Menu => {
      const keep = new Set<string>();
      if (profile.features.has('sequence')) { keep.add('create.start-event'); keep.add('create.end-event'); }
      if (profile.features.has('xor')) keep.add('create.exclusive-gateway');
      if (profile.features.has('embedded-subprocess')) keep.add('create.subprocess-expanded');
      if (profile.features.has(correlatedMessageCapability)) keep.add('create.participant-expanded');
      const result = Object.fromEntries(Object.entries(entries).filter(([key]) => (!key.startsWith('create.') || keep.has(key)) && (key !== 'global-connect-tool' || profile.features.has('sequence'))));
      if (profile.features.has(intermediateTimerCapability) && profile.features.has('expressions')) {
        const start = (event: Event) => this.create.start(event, this.factory.createShape({
          type: 'bpmn:IntermediateCatchEvent', eventDefinitionType: 'bpmn:TimerEventDefinition',
        }));
        result['create.intermediate-timer'] = {
          group: 'event', className: 'bpmn-icon-intermediate-event-catch-timer',
          title: 'Create intermediate timer', action: { click: start, dragstart: start },
        };
      }
      for (const [feature, key, type, icon, title] of [
        [messageStartCapability, 'message-start', 'bpmn:StartEvent', 'bpmn-icon-start-event-message', 'Create Message Start Event'],
        [correlatedMessageCapability, 'message-catch', 'bpmn:IntermediateCatchEvent', 'bpmn-icon-intermediate-event-catch-message', 'Create Message Catch Event'],
      ]) {
        if (!profile.features.has(feature)) continue;
        const start = (event: Event) => this.create.start(event, this.factory.createShape({ type, eventDefinitionType: messageEventDefinition }));
        result[`create.${key}`] = { group: 'event', className: icon, title, action: { click: start, dragstart: start } };
      }
      for (const [key, type, icon, title] of [
        [correlatedMessageCapability, sendTask, 'bpmn-icon-send-task', 'Create Send Task'],
        [eventBasedCapability, eventBasedGateway, 'bpmn-icon-gateway-eventbased', 'Create Event-Based Gateway'],
        ['user-task', 'bpmn:UserTask', 'bpmn-icon-user-task', 'Create user task'],
        ['service-task', 'bpmn:ServiceTask', 'bpmn-icon-service-task', 'Create service task'],
        [callCapability, callActivity, 'bpmn-icon-call-activity', 'Create call activity'],
        [decisionCapability, businessRuleTask, 'bpmn-icon-business-rule-task', 'Create business rule task'],
        ['script-task', scriptTask, 'bpmn-icon-script-task', 'Create script task'],
        ['parallel-gateway', 'bpmn:ParallelGateway', 'bpmn-icon-gateway-parallel', 'Create parallel gateway'],
      ]) {
        if (key === 'script-task' ? !canModelScripts(profile.features) : !profile.features.has(key === 'parallel-gateway' ? 'and' : key)) continue;
        const start = (event: Event) => this.create.start(event, this.factory.createShape({ type }));
        result[`create.${key}`] = { group: 'activity', className: icon, title, action: { click: start, dragstart: start } };
      }
      return result;
    };
  }
}
class ContextFilter {
  static $inject = ['contextPad'];
  constructor(pad: ContextPad) { pad.registerProvider(500, this); }
  getContextPadEntries() {
    return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => { if (key === 'connect' && !profile.features.has('sequence')) return false; if (!key.startsWith('append.')) return true; return (key === 'append.end-event' && profile.features.has('sequence')) || (key === 'append.gateway' && profile.features.has('xor')); }));
  }
}
class ReplaceFilter {
  static $inject = ['popupMenu'];
  constructor(menu: Popup) { menu.registerProvider('bpmn-replace', 500, this); }
  getPopupMenuEntries(element: { businessObject?: { $parent?: { $type: string } } }) {
    const supported = new Set(['replace-with-user-task', 'replace-with-service-task', 'replace-with-rule-task', 'replace-with-script-task', 'replace-with-exclusive-gateway', 'replace-with-parallel-gateway', 'replace-with-none-start', 'replace-with-none-end', 'replace-with-subprocess', 'replace-with-collapsed-subprocess', 'replace-with-expanded-subprocess']);
    return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => {
      if (key === 'replace-with-message-start') return !isSubProcess(element.businessObject?.$parent) && profile.features.has(messageStartCapability);
      if (key === 'replace-with-message-intermediate-catch' || key === 'replace-with-send-task') return profile.features.has(correlatedMessageCapability);
      if (key === 'replace-with-event-based-gateway') return profile.features.has(eventBasedCapability);
      if (key === 'replace-with-timer-intermediate-catch')
        return profile.features.has(intermediateTimerCapability) && profile.features.has('expressions');
      if (key === 'replace-with-call-activity') return profile.features.has(callCapability);
      if (key === 'replace-with-error-end') return profile.features.has(errorCapability);
      if (key === 'replace-with-terminate-end')
        return profile.features.has(terminateCapability) && isSubProcess(element.businessObject?.$parent);
      if (!supported.has(key)) return false; if (key.includes('subprocess')) return profile.features.has('embedded-subprocess'); if (key.includes('user-task')) return profile.features.has('user-task'); if (key === 'replace-with-rule-task') return profile.features.has(decisionCapability); if (key === 'replace-with-script-task') return canModelScripts(profile.features); if (key.includes('service-task')) return profile.features.has('service-task'); if (key.includes('exclusive-gateway')) return profile.features.has('xor'); if (key.includes('parallel-gateway')) return profile.features.has('and'); return profile.features.has('sequence'); }));
  }
  getPopupMenuHeaderEntries(element: { businessObject?: { $type: string } }) { return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => !isSubProcess(element.businessObject) && element.businessObject?.$type !== businessRuleTask && element.businessObject?.$type !== scriptTask && element.businessObject?.$type !== callActivity && key === 'toggle-loop' && profile.features.has('activity-loop'))); }
}
class DeadlinePropertiesFilter {
  static $inject = ['propertiesPanel'];
  constructor(panel: { registerProvider(priority: number, provider: object): void }) { panel.registerProvider(500, this); }
  getGroups(element: { businessObject?: { $type: string } }) {
    return (groups: Array<{ id: string }>) => ['bpmn:BoundaryEvent', 'bpmn:IntermediateCatchEvent'].includes(element.businessObject?.$type ?? '')
      ? groups.filter(group => group.id !== 'timer')
      : groups;
  }
}
return {
  __init__: ['paletteFilter', 'contextFilter', 'replaceFilter', 'deadlinePropertiesFilter'],
  paletteFilter: ['type', PaletteFilter], contextFilter: ['type', ContextFilter], replaceFilter: ['type', ReplaceFilter],
  deadlinePropertiesFilter: ['type', DeadlinePropertiesFilter],
};
}
