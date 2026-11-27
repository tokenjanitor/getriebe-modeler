import type { ModuleDeclaration } from 'didi';

type Menu = Record<string, unknown>;
type Creator = { start(event: Event, shape: unknown): void };
type Factory = { createShape(options: { type: string }): unknown };
type Palette = { registerProvider(priority: number, provider: PaletteFilter): void };
type ContextPad = { registerProvider(priority: number, provider: ContextFilter): void };
type Popup = { registerProvider(name: string, priority: number, provider: ReplaceFilter): void };

class PaletteFilter {
  static $inject = ['palette', 'create', 'elementFactory'];
  constructor(palette: Palette, private readonly create: Creator, private readonly factory: Factory) { palette.registerProvider(500, this); }
  getPaletteEntries() {
    return (entries: Menu): Menu => {
      const keep = new Set(['create.start-event', 'create.end-event', 'create.exclusive-gateway']);
      const result = Object.fromEntries(Object.entries(entries).filter(([key]) => !key.startsWith('create.') || keep.has(key)));
      for (const [key, type, icon, title] of [
        ['user-task', 'bpmn:UserTask', 'bpmn-icon-user-task', 'Create user task'],
        ['service-task', 'bpmn:ServiceTask', 'bpmn-icon-service-task', 'Create service task'],
        ['parallel-gateway', 'bpmn:ParallelGateway', 'bpmn-icon-gateway-parallel', 'Create parallel gateway'],
      ]) {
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
    return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => !key.startsWith('append.') || ['append.end-event', 'append.gateway'].includes(key)));
  }
}
class ReplaceFilter {
  static $inject = ['popupMenu'];
  constructor(menu: Popup) { menu.registerProvider('bpmn-replace', 500, this); }
  getPopupMenuEntries() {
    const supported = new Set(['replace-with-user-task', 'replace-with-service-task', 'replace-with-exclusive-gateway', 'replace-with-parallel-gateway', 'replace-with-none-start', 'replace-with-none-end', 'replace-with-default-flow', 'replace-with-conditional-flow', 'replace-with-sequence-flow']);
    return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => supported.has(key)));
  }
  getPopupMenuHeaderEntries() { return (entries: Menu): Menu => Object.fromEntries(Object.entries(entries).filter(([key]) => key === 'toggle-loop')); }
}
export const profileModule: ModuleDeclaration = {
  __init__: ['paletteFilter', 'contextFilter', 'replaceFilter'],
  paletteFilter: ['type', PaletteFilter], contextFilter: ['type', ContextFilter], replaceFilter: ['type', ReplaceFilter],
};
