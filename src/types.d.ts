/// <reference types="vite/client" />
declare module 'bpmn-js-properties-panel' {
  export const BpmnPropertiesPanelModule: import('didi').ModuleDeclaration;
  export const BpmnPropertiesProviderModule: import('didi').ModuleDeclaration;
}

declare module 'dmn-js/lib/Modeler' {
  type View = { readonly type: string };
  type OpenResult = { readonly warnings: readonly unknown[] };

  export default class DmnModeler {
    constructor(options: {
      readonly container: HTMLElement;
      readonly decisionTable: { readonly additionalModules: readonly import('didi').ModuleDeclaration[] };
    });
    importXML(xml: string, options: { readonly open: false }): Promise<OpenResult>;
    getViews(): readonly View[];
    open(view: View): Promise<OpenResult>;
    saveXML(options: { readonly format: true }): Promise<{ readonly xml: string }>;
    destroy(): void;
  }
}
