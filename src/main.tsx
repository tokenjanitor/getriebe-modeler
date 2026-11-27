import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@base-ui/react/button';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { BpmnPropertiesPanelModule, BpmnPropertiesProviderModule } from 'bpmn-js-properties-panel';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '@bpmn-io/properties-panel/assets/properties-panel.css';
import { profileModule } from './profile';
import './style.css';

type DiagramElement = { id: string; businessObject: { $type: string; eventDefinitions?: unknown[] } };
type Finding = { id: string; message: string };

function App() {
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const modeler = useRef<BpmnModeler | null>(null);
  const dirty = useRef(false);
  const ready = useRef(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('Untitled');
  const [busy, setBusy] = useState(false);
  const [findings, setFindings] = useState<Finding[]>([]);
  function setDirty(value: boolean) { dirty.current = value; setChanged(value); }
  useEffect(() => {
    if (!canvas.current || !panel.current) return;
    const instance = new BpmnModeler({ container: canvas.current, propertiesPanel: { parent: panel.current }, additionalModules: [BpmnPropertiesPanelModule, BpmnPropertiesProviderModule, profileModule] });
    modeler.current = instance;
    const events = instance.get('eventBus') as { on(name: string, listener: () => void): void };
    const inspect = () => {
      const registry = instance.get('elementRegistry') as { getAll(): DiagramElement[] };
      const unsupported = new Set(['bpmn:Task', 'bpmn:ManualTask', 'bpmn:ScriptTask', 'bpmn:BusinessRuleTask', 'bpmn:SendTask', 'bpmn:ReceiveTask', 'bpmn:SubProcess', 'bpmn:CallActivity', 'bpmn:InclusiveGateway', 'bpmn:ComplexGateway', 'bpmn:EventBasedGateway', 'bpmn:IntermediateCatchEvent', 'bpmn:IntermediateThrowEvent', 'bpmn:BoundaryEvent']);
      setFindings(registry.getAll().flatMap(element => {
        const type = element.businessObject.$type;
        const eventWithDefinition = ['bpmn:StartEvent', 'bpmn:EndEvent'].includes(type) && (element.businessObject.eventDefinitions?.length ?? 0) > 0;
        return unsupported.has(type) || eventWithDefinition ? [{ id: element.id, message: `${type.replace('bpmn:', '')} is outside the supported profile.` }] : [];
      }));
    };
    events.on('commandStack.changed', () => { if (ready.current) setDirty(true); inspect(); });
    events.on('import.done', inspect);
    void instance.createDiagram().then(() => { ready.current = true; }).catch((reason: unknown) => setError(String(reason)));
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => { ready.current = false; modeler.current = null; window.removeEventListener('beforeunload', beforeUnload); instance.destroy(); };
  }, []);
  function mayReplace() { return !dirty.current || window.confirm('Discard unsaved changes?'); }
  async function newDiagram() {
    if (!modeler.current || !mayReplace()) return;
    setBusy(true); setError(''); ready.current = false;
    try { await modeler.current.createDiagram(); setName('Untitled'); setDirty(false); }
    catch (reason) { setError(`Could not create diagram: ${String(reason)}`); }
    finally { ready.current = true; setBusy(false); }
  }
  async function openFile(selected: File | undefined) {
    if (!selected || !modeler.current || !mayReplace()) return;
    setBusy(true); setError('');
    try {
      const xml = await selected.text();
      const previous = await modeler.current.saveXML({ format: true });
      ready.current = false;
      try { await modeler.current.importXML(xml); }
      catch (reason) { if (previous.xml) await modeler.current.importXML(previous.xml); throw reason; }
      setName(selected.name.replace(/\.bpmn$/i, '')); setDirty(false);
    } catch (reason) { setError(`Could not open file: ${String(reason)}`); }
    finally { ready.current = true; setBusy(false); if (file.current) file.current.value = ''; }
  }
  async function exportFile() {
    if (!modeler.current) return;
    setBusy(true); setError('');
    try {
      const result = await modeler.current.saveXML({ format: true });
      if (!result.xml) throw new Error('No BPMN XML was returned.');
      const url = URL.createObjectURL(new Blob([result.xml], { type: 'application/xml' }));
      const link = document.createElement('a'); link.href = url; link.download = `${name || 'diagram'}.bpmn`; link.click();
      URL.revokeObjectURL(url); setDirty(false);
    } catch (reason) { setError(`Could not export file: ${String(reason)}`); }
    finally { setBusy(false); }
  }
  return <main className="workspace"><header className="bar"><div><strong>Getriebe</strong><span className="product">Modeler</span></div><span className="document">{name}{changed ? ' • Unsaved changes' : ''}</span><span className="status">Offline</span><Button disabled={busy} onClick={() => void newDiagram()}>New</Button><Button disabled={busy} onClick={() => file.current?.click()}>Open</Button><input ref={file} type="file" accept=".bpmn,.xml,application/xml,text/xml" hidden onChange={event => { const selected = event.target.files?.[0]; event.target.value = ''; void openFile(selected); }}/><Button disabled={busy} onClick={() => void exportFile()}>Export BPMN</Button></header><div className="editor"><div className="canvas" ref={canvas} aria-label="BPMN diagram"/><aside className="properties" ref={panel} aria-label="Properties"/></div><section className="findings" aria-label="Profile findings"><strong>Bundled profile</strong><span>Local checks are incomplete. Validate with a server before deployment.</span>{findings.map(finding => <button key={finding.id} onClick={() => { const registry = modeler.current?.get('elementRegistry') as { get(id: string): DiagramElement | undefined } | undefined; const target = registry?.get(finding.id); if (target) { const selection = modeler.current?.get('selection') as { select(element: DiagramElement): void }; selection.select(target); } }}>{finding.message} ({finding.id})</button>)}</section>{error && <p role="alert">{error}</p>}</main>;
}
createRoot(document.getElementById('root')!).render(<App />);
