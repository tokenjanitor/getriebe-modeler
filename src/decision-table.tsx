import { useEffect, useRef, useState } from 'react';
import type DmnModeler from 'dmn-js/lib/Modeler';
import 'dmn-js/dist/assets/dmn-font/css/dmn.css';
import 'dmn-js/dist/assets/dmn-js-shared.css';
import 'dmn-js/dist/assets/dmn-js-decision-table.css';
import 'dmn-js/dist/assets/dmn-js-decision-table-controls.css';

export const businessRuleTask = 'bpmn:BusinessRuleTask';
export const decisionCapability = 'business-rule-task';
export const decisionExtensionType = 'getriebe:DecisionTable';

export function decisionTemplate(input: string, output: string): string {
  const namespace = 'https://www.omg.org/spec/DMN/20191111/MODEL/';
  const xml = new DOMParser().parseFromString(`
    <definitions xmlns="${namespace}" id="DecisionDefinitions" name="Decision" namespace="urn:getriebe:decision">
      <itemDefinition id="StringListType" name="StringList" isCollection="true"><typeRef>string</typeRef></itemDefinition>
      <decision id="Decision" name="Decision">
        <decisionTable id="DecisionTable" hitPolicy="UNIQUE">
          <input id="Input"><inputExpression id="InputExpression" typeRef="number"><text/></inputExpression></input>
          <output id="Output" typeRef="StringList"/>
        </decisionTable>
      </decision>
    </definitions>`, "application/xml");
  xml.getElementsByTagNameNS(namespace, 'text')[0]!.textContent = input;
  xml.getElementsByTagNameNS(namespace, 'output')[0]!.setAttribute('name', output);
  return new XMLSerializer().serializeToString(xml);
}

export function DecisionTableDialog({ initialXml, opener, onApply, onCancel }: {
  initialXml: string;
  opener: HTMLButtonElement;
  onApply(xml: string): void;
  onCancel(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<DmnModeler>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const container = host.current;
    const modal = dialog.current;
    if (!container || !modal) return;
    modal.showModal();
    let active = true;
    let modeler: DmnModeler | undefined;
    async function openTable(container: HTMLElement) {
      const { default: DmnEditor } = await import('dmn-js/lib/Modeler');
      if (!active) return;
      const instance = new DmnEditor({
        container,
        decisionTable: { additionalModules: [{ viewDrd: ['value', null] }] },
      });
      modeler = instance;
      const { warnings } = await instance.importXML(initialXml, { open: false });
      if (!active) return;
      if (warnings.length) throw new Error('The embedded DMN contains elements the editor could not read.');
      const tables = instance.getViews().filter(({ type }) => type === 'decisionTable');
      const [table] = tables;
      if (!table || tables.length !== 1) throw new Error('Expected one decision table in the embedded DMN.');
      await instance.open(table);
      if (active) setEditor(instance);
    }
    void openTable(container).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Could not open the decision table.');
    });
    return () => {
      active = false;
      modeler?.destroy();
      modal.close();
      opener.focus();
    };
  }, [initialXml, opener]);

  async function apply() {
    if (!editor || saving) return;
    setSaving(true);
    setError('');
    try {
      const { xml } = await editor.saveXML({ format: true });
      onApply(xml);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save the decision table.');
      setSaving(false);
    }
  }

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby="decision-heading" onCancel={event => {
    event.preventDefault();
    if (!saving) onCancel();
  }}>
    <header><h2 id="decision-heading">Decision table</h2></header>
    <div ref={host} className="decision-canvas" aria-busy={!editor && !error} />
    <footer>
      {error && <span role="alert">{error}</span>}
      {!editor && !error && <span role="status">Opening decision table…</span>}
      <button type="button" disabled={saving} onClick={onCancel}>Cancel</button>
      <button type="button" disabled={!editor || saving} onClick={() => void apply()}>Apply</button>
    </footer>
  </dialog>;
}
