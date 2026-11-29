import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@base-ui/react/button';
import BpmnModeler from 'bpmn-js/lib/Modeler';
import { BpmnPropertiesPanelModule, BpmnPropertiesProviderModule } from 'bpmn-js-properties-panel';
import 'bpmn-js/dist/assets/diagram-js.css';
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css';
import '@bpmn-io/properties-panel/assets/properties-panel.css';
import { createProfileModule, defaultFeatures } from './profile';
import { DomainPanel } from './domain';
import { callActivity, callBindingIssue, callCapability, callDraft } from './call-reference';
import { itemKind } from './item-types';
import { expressionLanguage, getriebeExtension } from './extension';
import { Connection } from './connection';
import { businessRuleTask, decisionCapability } from './decision-table';
import { inspectTimer, isTerminateEnd, terminateCapability, timerFeatures, type TimerElement } from './deadline';
import { errorDefinition, errorFeatures, inspectErrorEvent, type ErrorElement } from './error-event';
import { inspectMessage, messageCapability, type MessageElement } from './message-editor';
import { attachSchemas, type SchemaFiles, schemaLocations } from './message-schema';
import { prepareBpmnExport, prepareBpmnImport } from './bpmn-import';
import { isSubProcess, scopedElements, visibleFields } from './scopes';
import { scriptLanguages, scriptTask } from './script-task';
import { parallelLoopType, parallelReviewFeatures } from './parallel-review';
import { ServerClient, readProfile, type CapabilityReport, type ConnectedRegistry } from './server';
import './style.css';

type Semantic = ErrorElement & { scriptFormat?: string; $parent?: Semantic; triggeredByEvent?: boolean; isForCompensation?: boolean; ioSpecification?: Semantic; dataInputAssociations?: Array<{ sourceRef?: Semantic[]; targetRef?: Semantic }>; dataOutputAssociations?: Array<{ sourceRef?: Semantic[]; targetRef?: Semantic }>; calledElement?: string; $attrs?: Record<string, string>; imports?: Array<{ namespace?: string; importType?: string; location?: string }>; dataInputs?: Semantic[]; dataOutputs?: Semantic[]; inputSets?: Array<{ dataInputRefs?: Semantic[] }>; outputSets?: Array<{ dataOutputRefs?: Semantic[] }>; structureRef?: string; isCollection?: boolean; itemSubjectRef?: Semantic; name?: string; flowElements?: Semantic[]; rootElements?: Semantic[]; properties?: Semantic[]; resources?: Semantic[]; conditionExpression?: unknown; expressionLanguage?: string; sourceRef?: Semantic; targetRef?: Semantic; loopCharacteristics?: TimerElement & { isSequential?: boolean; behavior?: string; loopCardinality?: unknown; completionCondition?: unknown; loopDataInputRef?: unknown; loopDataOutputRef?: unknown; inputDataItem?: unknown; outputDataItem?: unknown } };
type DiagramElement = { id: string; businessObject: Semantic };
type Finding = { id: string; message: string; selectable: boolean };

function covers(ports: readonly Semantic[] = [], refs: readonly Semantic[] = []) {
  return refs.length === ports.length && ports.every(port => refs.includes(port));
}

function checkScopeElement(element: Semantic, scope: Semantic, definitions: Semantic | undefined): string | undefined {
  if (isSubProcess(element)) {
    if (element.triggeredByEvent || element.isForCompensation)
      return 'Use an ordinary embedded Sub-Process.';
    if (element.ioSpecification || element.dataInputAssociations?.length || element.dataOutputAssociations?.length || element.loopCharacteristics || element.resources?.length)
      return 'Sub-Process I/O, loop characteristics and resource assignments are outside the supported profile.';
    const nodes = element.flowElements ?? [];
    if (nodes.filter(node => node.$type === 'bpmn:StartEvent' && !node.eventDefinitions?.length).length !== 1
        || !nodes.some(node => (node.$type === 'bpmn:EndEvent' && (!node.eventDefinitions?.length || errorDefinition(node))) || isTerminateEnd(node)))
      return 'A Sub-Process needs one None Start Event and at least one None, Error or Terminate End Event.';
  }
  if (element.$type === 'bpmn:SequenceFlow') {
    const { sourceRef, targetRef } = element;
    const members = scope.flowElements ?? [];
    if (!sourceRef || !targetRef || !members.includes(sourceRef) || !members.includes(targetRef))
      return 'A Sequence Flow must connect nodes in the same scope.';
  }
  if (element.$type === callActivity && definitions) {
    if (element.loopCharacteristics || element.resources?.length)
      return 'Call Activities use the target process roles and one execution per activation.';
    const fields = new Map(visibleFields(scope).flatMap(field => {
      const kind = itemKind(field.itemSubjectRef);
      return field.id && kind ? [[field.id, kind] as const] : [];
    }));
    const problem = callBindingIssue(callDraft(element, definitions), fields);
    if (problem) return problem;
    const spec = element.ioSpecification;
    const inputSet = spec?.inputSets?.[0];
    const outputSet = spec?.outputSets?.[0];
    if (spec?.inputSets?.length !== 1 || spec.outputSets?.length !== 1 ||
        !covers(spec.dataInputs, inputSet?.dataInputRefs) || !covers(spec.dataOutputs, outputSet?.dataOutputRefs))
      return 'Declare one InputSet and one OutputSet that reference every port once.';
  }
  if (element.$type === 'bpmn:UserTask' || element.$type === 'bpmn:ServiceTask' || element.$type === businessRuleTask || element.$type === scriptTask) {
    const fields = new Set(visibleFields(scope));
    if (element.dataInputAssociations?.some(({ sourceRef }) => sourceRef?.length !== 1 || !sourceRef[0] || !fields.has(sourceRef[0]))
        || element.dataOutputAssociations?.some(({ targetRef }) => !targetRef || !fields.has(targetRef)))
      return 'Task mappings must use a field declared in this scope or an enclosing scope.';
  }
  return undefined;
}

function App() {
  const canvas = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const modeler = useRef<BpmnModeler | null>(null);
  const dirty = useRef(false);
  const ready = useRef(false);
  const revision = useRef(0);
  const refreshFindings = useRef<() => void>(() => {});
  const profile = useRef({ features: new Set(defaultFeatures) });
  const [editor, setEditor] = useState<BpmnModeler | null>(null);
  const [connectedRegistry, setConnectedRegistry] = useState<ConnectedRegistry>();
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('Untitled');
  const [schemaFiles, setSchemaFiles] = useState<SchemaFiles>({});
  const currentSchemas = useRef<SchemaFiles>({});
  function replaceSchemas(files: SchemaFiles) { currentSchemas.current = files; setSchemaFiles(files); refreshFindings.current(); }
  const [busy, setBusy] = useState(false);
  const operationActive = useRef(false);
  const [profileLabel, setProfileLabel] = useState('Bundled default profile');
  const [history, setHistory] = useState({ undo: false, redo: false });
  const [findings, setFindings] = useState<Finding[]>([]);
  function beginOperation(): (() => void) | undefined {
    if (!ready.current || operationActive.current) return;
    operationActive.current = true;
    setBusy(true);
    return () => {
      operationActive.current = false;
      setBusy(false);
    };
  }
  function setDirty(value: boolean) { dirty.current = value; setChanged(value); }
  function applyProfile(report: CapabilityReport | undefined, label: string) {
    profile.current.features = new Set(report ? report.features.filter(feature => feature.status === 'supported').map(feature => feature.id) : defaultFeatures);
    setProfileLabel(label);
    refreshFindings.current();
    const current = modeler.current;
    if (current) {
      (current.get('contextPad') as { close(): void }).close();
      (current.get('popupMenu') as { close(): void }).close();
      // diagram-js exposes no public palette refresh API; version-pinned and covered by browser tests.
      (current.get('palette') as { _update(): void })._update();
    }
  }
  async function getXml(): Promise<string> { const result = await modeler.current?.saveXML({ format: true }); if (!result?.xml) throw new Error('No BPMN XML is available.'); return prepareBpmnExport(result.xml); }
  async function replaceXml(xml: string, label: string, files: SchemaFiles): Promise<boolean> {
    if (!modeler.current || !mayReplace()) return false;
    const previous = await getXml(); ready.current = false;
    try { await modeler.current.importXML(prepareBpmnImport(xml)); setName(label); replaceSchemas(files); setDirty(true); return true; }
    catch (error) { await modeler.current.importXML(prepareBpmnImport(previous)); throw error; }
    finally { ready.current = true; }
  }
  function prepareNew(instance: BpmnModeler) {
    const root = (instance.get('canvas') as { getRootElement(): { businessObject: { $parent?: object } } }).getRootElement();
    const modeling = instance.get('modeling') as { updateModdleProperties(element: unknown, target: object, values: object): void };
    modeling.updateModdleProperties(root, root.businessObject, { isExecutable: true });
    if (root.businessObject.$parent) modeling.updateModdleProperties(root, root.businessObject.$parent, { expressionLanguage });
    (instance.get('commandStack') as { clear(): void }).clear();
  }
  useEffect(() => {
    if (!canvas.current || !panel.current) return;
    const instance = new BpmnModeler({ container: canvas.current, moddleExtensions: { getriebe: getriebeExtension }, propertiesPanel: { parent: panel.current }, additionalModules: [BpmnPropertiesPanelModule, BpmnPropertiesProviderModule, createProfileModule(profile.current)] });
    modeler.current = instance;
    const events = instance.get('eventBus') as { on(name: string, listener: () => void): void };
    const inspect = () => {
      const registry = instance.get('elementRegistry') as { get(id: string): DiagramElement | undefined };
      const definitions = instance.getDefinitions() as Semantic | undefined;
      const capability: Record<string, string> = { 'bpmn:StartEvent': 'sequence', 'bpmn:EndEvent': 'sequence', 'bpmn:SequenceFlow': 'sequence', 'bpmn:UserTask': 'user-task', 'bpmn:ServiceTask': 'service-task', [businessRuleTask]: decisionCapability, 'bpmn:ExclusiveGateway': 'xor', 'bpmn:ParallelGateway': 'and', 'bpmn:DataObject': 'typed-data', 'bpmn:Property': 'typed-data', 'bpmn:SubProcess': 'embedded-subprocess', [callActivity]: callCapability };
      const nodes = (definitions?.rootElements ?? []).filter(element => element.$type === 'bpmn:Process').flatMap(process => [...scopedElements(process)]);
      setFindings(nodes.flatMap(({ element, scope }) => {
        const type = element.$type;
        const messageFeature = messageCapability(element as MessageElement);
        if (messageFeature && definitions) {
          const message = !profile.current.features.has(messageFeature)
            ? `Required capability unavailable: ${messageFeature}.`
            : inspectMessage(element as MessageElement, scope as MessageElement, definitions as MessageElement,
                currentSchemas.current, visibleFields(scope) as MessageElement[]);
          const elementId = element.id ?? '(no ID)';
          return message === undefined ? [] : [{ id: elementId, message, selectable: !!element.id && !!registry.get(element.id) }];
        }
        if (errorDefinition(element)) {
          const missing = errorFeatures(element).filter(feature => !profile.current.features.has(feature));
          const message = missing.length ? `Required capability unavailable: ${missing.join(', ')}.` : inspectErrorEvent(element, scope.flowElements ?? [], definitions?.rootElements ?? []);
          const elementId = element.id ?? '(no ID)';
          return message === undefined ? [] : [{ id: elementId, message, selectable: !!element.id && !!registry.get(element.id) }];
        }
        if (type === 'bpmn:BoundaryEvent' || type === 'bpmn:IntermediateCatchEvent') {
          const missing = timerFeatures(element).filter(feature => !profile.current.features.has(feature));
          const message = missing.length ? `Required capability unavailable: ${missing.join(', ')}.` : inspectTimer(element, scope.flowElements ?? [], definitions?.expressionLanguage);
          const elementId = element.id ?? '(no ID)';
          return message === undefined ? [] : [{ id: elementId, message, selectable: !!element.id && !!registry.get(element.id) }];
        }
        const language = type === scriptTask ? scriptLanguages.find(({ format }) => element.scriptFormat === format) : undefined;
        const scopedTermination = isTerminateEnd(element) && isSubProcess(scope);
        const requiredCapability = scopedTermination ? terminateCapability : language?.capability ?? capability[type];
        const scriptFinding = type === scriptTask && !language
          ? element.scriptFormat
            ? `Unsupported Script Task language ${element.scriptFormat}.`
            : 'Choose a Script Task language.'
          : undefined;
        const scopeFinding = checkScopeElement(element, scope, definitions);
        const eventWithDefinition = !scopedTermination && ['bpmn:StartEvent', 'bpmn:EndEvent'].includes(type) && (element.eventDefinitions?.length ?? 0) > 0;
        const loopType = element.loopCharacteristics?.$type;
        const multi = loopType === parallelLoopType ? element.loopCharacteristics : undefined;
        const unsupportedLoop = loopType && (type === businessRuleTask || type === scriptTask || (loopType !== 'bpmn:StandardLoopCharacteristics'
          && (!multi || type !== 'bpmn:UserTask' || multi.isSequential || (multi.behavior ?? 'All') !== 'All'
            || multi.loopCardinality !== undefined || multi.completionCondition !== undefined
            || !multi.loopDataInputRef || !multi.loopDataOutputRef || !multi.inputDataItem || !multi.outputDataItem)));
        const missing = [...new Set([requiredCapability, loopType === 'bpmn:StandardLoopCharacteristics' ? 'activity-loop' : undefined, ...(multi ? parallelReviewFeatures : []), element.conditionExpression ? 'expressions' : undefined, element.resources?.some(resource => resource.$type === 'bpmn:HumanPerformer') ? 'personal-assignment' : undefined])].filter((feature): feature is string => !!feature && !profile.current.features.has(feature));
        if (!scopeFinding && !scriptFinding && requiredCapability && !eventWithDefinition && !unsupportedLoop && missing.length === 0) return [];
        const elementId = element.id ?? '(no ID)';
        let message = `Required capability unavailable: ${missing.join(', ')}.`;
        if (!requiredCapability || eventWithDefinition) message = `${type.replace('bpmn:', '')} is outside the supported profile.`;
        else if (unsupportedLoop) message = loopType === 'bpmn:MultiInstanceLoopCharacteristics'
          ? 'Use a parallel Multi-Instance User Task with full completion and a fixed input collection.'
          : 'This loop type is outside the supported profile.';
        if (scriptFinding) message = scriptFinding;
        if (scopeFinding) message = scopeFinding;
        return [{ id: elementId, message, selectable: !!element.id && !!registry.get(element.id) }];
      }));
    };
    refreshFindings.current = inspect;
    events.on('commandStack.changed', () => { if (ready.current) { revision.current += 1; setDirty(true); } const stack = instance.get('commandStack') as { canUndo(): boolean; canRedo(): boolean }; setHistory({ undo: stack.canUndo(), redo: stack.canRedo() }); inspect(); });
    events.on('import.done', inspect);
    void instance.createDiagram().then(() => { prepareNew(instance); ready.current = true; setEditor(instance); const target = new ServerClient('/api/v1'); const cached = readProfile(target.identity); if (cached) applyProfile(cached.report, `Last known profile for endpoint ${cached.identity}, captured ${cached.capturedAt}; the server behind it may have changed`); }).catch((reason: unknown) => setError(String(reason)));
    const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty.current) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', beforeUnload);
    return () => { refreshFindings.current = () => {}; ready.current = false; modeler.current = null; window.removeEventListener('beforeunload', beforeUnload); instance.destroy(); };
  }, []);
  function mayReplace() { return !dirty.current || window.confirm('Discard unsaved changes?'); }
  async function newDiagram() {
    if (!modeler.current || operationActive.current || !mayReplace()) return;
    const finish = beginOperation();
    if (!finish) return;
    setError('');
    ready.current = false;
    try { await modeler.current.createDiagram(); prepareNew(modeler.current); setName('Untitled'); replaceSchemas({}); setDirty(false); }
    catch (reason) { setError(`Could not create diagram: ${String(reason)}`); }
    finally { ready.current = true; finish(); }
  }
  async function openFiles(selected: readonly File[]) {
    const schemas = selected.filter(file => /\.xsd$/i.test(file.name));
    const diagrams = selected.filter(file => !schemas.includes(file));
    if (selected.length === 0 || !modeler.current || operationActive.current) return;
    if (diagrams.length > 1) { setError('Open one BPMN diagram at a time with its XSD files.'); return; }
    const diagram = diagrams[0];
    if (diagram && !mayReplace()) return;
    const finish = beginOperation();
    if (!finish) return;
    setError('');
    try {
      const xml = diagram ? await diagram.text() : await getXml();
      const attached = await attachSchemas(schemas, schemaLocations(xml));
      if (!diagram) { replaceSchemas({ ...currentSchemas.current, ...attached }); return; }
      const previous = await modeler.current.saveXML({ format: true });
      ready.current = false;
      try { await modeler.current.importXML(prepareBpmnImport(xml)); }
      catch (reason) { if (previous.xml) await modeler.current.importXML(previous.xml); throw reason; }
      setName(diagram.name.replace(/\.bpmn$/i, '')); replaceSchemas(attached); setDirty(false);
    } catch (reason) { setError(`Could not open file: ${String(reason)}`); }
    finally { ready.current = true; finish(); }
  }
  function downloadXml(xml: string, fileName: string) {
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/xml' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
  }
  async function exportFile() {
    if (!modeler.current) return;
    const finish = beginOperation();
    if (!finish) return;
    setError('');
    try {
      const exportRevision = revision.current;
      const result = await modeler.current.saveXML({ format: true });
      if (!result.xml) throw new Error('No BPMN XML was returned.');
      downloadXml(prepareBpmnExport(result.xml), `${name || 'diagram'}.bpmn`);
      if (revision.current === exportRevision) setDirty(false);
    } catch (reason) { setError(`Could not export file: ${String(reason)}`); }
    finally { finish(); }
  }
  return <main className="workspace"><header className="bar"><div><strong>Getriebe</strong><span className="product">Modeler</span></div><span className="document">{name}{changed ? ' • Unsaved changes' : ''}</span><Button disabled={busy || !editor} onClick={() => void newDiagram()}>New</Button><Button disabled={busy || !editor} onClick={() => file.current?.click()}>Open</Button><input ref={file} type="file" accept=".bpmn,.xml,.xsd,application/xml,text/xml" multiple hidden onChange={event => { const selected = [...(event.target.files ?? [])]; event.target.value = ''; void openFiles(selected); }}/><Button disabled={busy || !editor} onClick={() => void exportFile()}>Export BPMN</Button>{Object.entries(schemaFiles).length > 0 && <details className="schema-downloads"><summary>XSD files</summary><ul>
      {Object.entries(schemaFiles).map(([location, xml]) => <li key={location}><button type="button" disabled={busy}
        onClick={() => downloadXml(xml, location.split('/').at(-1) ?? location)}>{location}</button></li>)}
    </ul></details>}<Button disabled={busy || !editor || !history.undo} onClick={() => (modeler.current?.get('commandStack') as { undo(): void } | undefined)?.undo()}>Undo</Button><Button disabled={busy || !editor || !history.redo} onClick={() => (modeler.current?.get('commandStack') as { redo(): void } | undefined)?.redo()}>Redo</Button></header>{editor && <Connection modeler={editor} applyProfile={applyProfile} getXml={getXml} replaceXml={replaceXml} schemaFiles={schemaFiles} busy={busy} beginOperation={beginOperation} onRegistryChange={setConnectedRegistry}/>}<div className="editor" inert={busy || !editor}><div className="canvas" ref={canvas} aria-label="BPMN diagram"/><aside className="properties" aria-label="Properties">{editor && <DomainPanel modeler={editor} features={profile.current.features} connectedRegistry={connectedRegistry} schemaFiles={schemaFiles}/>}<div ref={panel}/></aside></div><section className="findings" aria-label="Profile findings"><strong>{profileLabel}</strong><span>Local checks are incomplete. Validate with a server before deployment.</span>{findings.map(finding => finding.selectable ? <button key={finding.id} disabled={busy} onClick={() => { const registry = modeler.current?.get('elementRegistry') as { get(id: string): DiagramElement | undefined } | undefined; const target = registry?.get(finding.id); if (target && modeler.current) { (modeler.current.get('canvas') as { scrollToElement(element: DiagramElement): void }).scrollToElement(target); (modeler.current.get('selection') as { select(element: DiagramElement): void }).select(target); } }}>{finding.message} ({finding.id})</button> : <span key={finding.id}>{finding.message} ({finding.id}; no diagram element)</span>)}</section>{error && <p role="alert">{error}</p>}</main>;
}
createRoot(document.getElementById('root')!).render(<App />);
