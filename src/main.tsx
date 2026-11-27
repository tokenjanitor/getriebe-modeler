import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@base-ui/react/button';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { BpmnPropertiesPanelModule, BpmnPropertiesProviderModule } from 'bpmn-js-properties-panel';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '@bpmn-io/properties-panel/assets/properties-panel.css';
import { profileModule } from './profile';
import { DomainPanel } from './domain';
import { getriebeExtension } from './extension';
import './style.css';

type Semantic = { $type: string; id?: string; eventDefinitions?: unknown[]; flowElements?: Semantic[]; rootElements?: Semantic[] };
type DiagramElement = { id: string; businessObject: Semantic };
type Finding = { id: string; message: string; selectable: boolean };

function App() {
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const modeler = useRef<BpmnModeler | null>(null);
  const dirty = useRef(false);
  const ready = useRef(false);
  const revision = useRef(0);
  const [editor, setEditor] = useState<BpmnModeler | null>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('Untitled');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState({ undo: false, redo: false });
  const [findings, setFindings] = useState<Finding[]>([]);
  function setDirty(value: boolean) { dirty.current = value; setChanged(value); }
  function prepareNew(instance: BpmnModeler) {
    const root = (instance.get('canvas') as { getRootElement(): { businessObject: { $parent?: object } } }).getRootElement();
    const modeling = instance.get('modeling') as { updateModdleProperties(element: unknown, target: object, values: object): void };
    modeling.updateModdleProperties(root, root.businessObject, { isExecutable: true });
    if (root.businessObject.$parent) modeling.updateModdleProperties(root, root.businessObject.$parent, { expressionLanguage: 'https://tokenjanitor.github.io/getriebe/languages/expression/v1' });
    (instance.get('commandStack') as { clear(): void }).clear();
  }
  useEffect(() => {
    if (!canvas.current || !panel.current) return;
    const instance = new BpmnModeler({ container: canvas.current, moddleExtensions: { getriebe: getriebeExtension }, propertiesPanel: { parent: panel.current }, additionalModules: [BpmnPropertiesPanelModule, BpmnPropertiesProviderModule, profileModule] });
    modeler.current = instance;
    const events = instance.get('eventBus') as { on(name: string, listener: () => void): void };
    const inspect = () => {
      const registry = instance.get('elementRegistry') as { get(id: string): DiagramElement | undefined };
      const definitions = instance.getDefinitions() as Semantic | undefined;
      const allowed = new Set(['bpmn:StartEvent', 'bpmn:EndEvent', 'bpmn:UserTask', 'bpmn:ServiceTask', 'bpmn:ExclusiveGateway', 'bpmn:ParallelGateway', 'bpmn:SequenceFlow', 'bpmn:DataObject']);
      const nodes = (definitions?.rootElements ?? []).filter(element => element.$type === 'bpmn:Process').flatMap(process => process.flowElements ?? []);
      setFindings(nodes.flatMap(element => {
        const type = element.$type;
        const eventWithDefinition = ['bpmn:StartEvent', 'bpmn:EndEvent'].includes(type) && (element.eventDefinitions?.length ?? 0) > 0;
        if (allowed.has(type) && !eventWithDefinition) return [];
        const elementId = element.id ?? '(no ID)';
        return [{ id: elementId, message: `${type.replace('bpmn:', '')} is outside the supported profile.`, selectable: !!element.id && !!registry.get(element.id) }];
      }));
    };
    events.on('commandStack.changed', () => { if (ready.current) { revision.current += 1; setDirty(true); } const stack = instance.get('commandStack') as { canUndo(): boolean; canRedo(): boolean }; setHistory({ undo: stack.canUndo(), redo: stack.canRedo() }); inspect(); });
    events.on('import.done', inspect);
    void instance.createDiagram().then(() => { prepareNew(instance); ready.current = true; setEditor(instance); }).catch((reason: unknown) => setError(String(reason)));
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => { ready.current = false; modeler.current = null; window.removeEventListener('beforeunload', beforeUnload); instance.destroy(); };
  }, []);
  function mayReplace() { return !dirty.current || window.confirm('Discard unsaved changes?'); }
  async function newDiagram() {
    if (!modeler.current || !mayReplace()) return;
    setBusy(true); setError(''); ready.current = false;
    try { await modeler.current.createDiagram(); prepareNew(modeler.current); setName('Untitled'); setDirty(false); }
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
      const exportRevision = revision.current;
      const result = await modeler.current.saveXML({ format: true });
      if (!result.xml) throw new Error('No BPMN XML was returned.');
      const url = URL.createObjectURL(new Blob([result.xml], { type: 'application/xml' }));
      const link = document.createElement('a'); link.href = url; link.download = `${name || 'diagram'}.bpmn`; link.click();
      URL.revokeObjectURL(url); if (revision.current === exportRevision) setDirty(false);
    } catch (reason) { setError(`Could not export file: ${String(reason)}`); }
    finally { setBusy(false); }
  }
  return <main className="workspace"><header className="bar"><div><strong>Getriebe</strong><span className="product">Modeler</span></div><span className="document">{name}{changed ? ' • Unsaved changes' : ''}</span><span className="status">Offline</span><Button disabled={busy} onClick={() => void newDiagram()}>New</Button><Button disabled={busy} onClick={() => file.current?.click()}>Open</Button><input ref={file} type="file" accept=".bpmn,.xml,application/xml,text/xml" hidden onChange={event => { const selected = event.target.files?.[0]; event.target.value = ''; void openFile(selected); }}/><Button disabled={busy} onClick={() => void exportFile()}>Export BPMN</Button><Button disabled={busy || !history.undo} onClick={() => (modeler.current?.get('commandStack') as { undo(): void } | undefined)?.undo()}>Undo</Button><Button disabled={busy || !history.redo} onClick={() => (modeler.current?.get('commandStack') as { redo(): void } | undefined)?.redo()}>Redo</Button></header><div className="editor" inert={busy}><div className="canvas" ref={canvas} aria-label="BPMN diagram"/><aside className="properties" aria-label="Properties">{editor && <DomainPanel modeler={editor}/>}<div ref={panel}/></aside></div><section className="findings" aria-label="Profile findings"><strong>Bundled profile</strong><span>Local checks are incomplete. Validate with a server before deployment.</span>{findings.map(finding => finding.selectable ? <button key={finding.id} onClick={() => { const registry = modeler.current?.get('elementRegistry') as { get(id: string): DiagramElement | undefined } | undefined; const target = registry?.get(finding.id); if (target) { const selection = modeler.current?.get('selection') as { select(element: DiagramElement): void }; selection.select(target); } }}>{finding.message} ({finding.id})</button> : <span key={finding.id}>{finding.message} ({finding.id}; no diagram element)</span>)}</section>{error && <p role="alert">{error}</p>}</main>;
}
createRoot(document.getElementById('root')!).render(<App />);
