import type { ModuleDeclaration } from 'didi';
import { businessRuleTask, decisionCapability } from './decision-table';
import { isSubProcess } from './scopes';
import { canModelScripts, expressionScript, scriptTask } from './script-task';

type Menu = Record<string, unknown>;
type Creator = { start(event: Event, shape: unknown): void };
type Factory = { createShape(options: { type: string }): unknown };
type Palette = { registerProvider(priority: number, provider: object): void };
type ContextPad = { registerProvider(priority: number, provider: object): void };
type Popup = { registerProvider(name: string, priority: number, provider: object): void };

export const defaultFeatures = ['sequence', 'xor', 'and', 'expressions', 'typed-data', 'graph-loop', 'activity-loop', 'user-task', 'personal-assignment', 'service-task', 'boundary-timer', 'parallel-multi-instance', 'embedded-subprocess', decisionCapability, expressionScript.capability];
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
      const result = Object.fromEntries(Object.entries(entries).filter(([key]) => (!key.startsWith('create.') || keep.has(key)) && (key !== 'global-connect-tool' || profile.features.has('sequence'))));
      for (const [key, type, icon, title] of [
        ['user-task', 'bpmn:UserTask', 'bpmn-icon-user-task', 'Create user task'],
        ['service-task', 'bpmn:ServiceTask', 'bpmn-icon-service-task', 'Create service task'],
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
  getPopupMenuEntries() {
    const supported = new Set(['replace-with-user-task', 'replace-with-service-task', 'replace-with-rule-task', 'replace-with-script-task', 'replace-with-exclusive-gateway', 'replace-with-parallel-gateway', 'replace-with-none-start', 'replace-with-none-end', 'replace-with-subprocess', 'replace-with-collapsed-subprocess', 'replace-with-expanded-subprocess']);
    return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => { if (!supported.has(key)) return false; if (key.includes('subprocess')) return profile.features.has('embedded-subprocess'); if (key.includes('user-task')) return profile.features.has('user-task'); if (key === 'replace-with-rule-task') return profile.features.has(decisionCapability); if (key === 'replace-with-script-task') return canModelScripts(profile.features); if (key.includes('service-task')) return profile.features.has('service-task'); if (key.includes('exclusive-gateway')) return profile.features.has('xor'); if (key.includes('parallel-gateway')) return profile.features.has('and'); return profile.features.has('sequence'); }));
  }
  getPopupMenuHeaderEntries(element: { businessObject?: { $type: string } }) { return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => !isSubProcess(element.businessObject) && element.businessObject?.$type !== businessRuleTask && element.businessObject?.$type !== scriptTask && key === 'toggle-loop' && profile.features.has('activity-loop'))); }
}
class DeadlinePropertiesFilter {
  static $inject = ['propertiesPanel'];
  constructor(panel: { registerProvider(priority: number, provider: object): void }) { panel.registerProvider(500, this); }
  getGroups(element: { businessObject?: { $type: string } }) {
    return (groups: Array<{ id: string }>) => element.businessObject?.$type === 'bpmn:BoundaryEvent'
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
