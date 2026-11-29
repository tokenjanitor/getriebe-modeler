import { useEffect, useState, type FormEvent } from 'react';
import type BpmnModeler from 'bpmn-js/lib/Modeler';
import { type SchemaFiles, schemaLocations } from './message-schema';
import { ServerClient, ServerError, readProfile, saveProfile, forgetProfile, type CapabilityReport, type ConnectedRegistry, type Model, type Validation, type Version } from './server';

type Props = {
  modeler: BpmnModeler;
  applyProfile(report: CapabilityReport | undefined, label: string): void;
  getXml(): Promise<string>;
  replaceXml(xml: string, name: string, files: SchemaFiles): Promise<boolean>;
  schemaFiles: SchemaFiles;
  busy: boolean;
  beginOperation(): (() => void) | undefined;
  onRegistryChange(registry: ConnectedRegistry | undefined): void;
};
type Element = { id: string; businessObject: { $type: string } };

export function Connection({ modeler, applyProfile, getXml, replaceXml, schemaFiles, busy, beginOperation, onRegistryChange }: Props) {
  const [path, setPath] = useState('/api/v1');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [client, setClient] = useState<ServerClient>();
  const [status, setStatus] = useState('Not connected');
  const [message, setMessage] = useState('');
  const [report, setReport] = useState<Validation>();
  const [models, setModels] = useState<Model[]>([]);
  const [modelId, setModelId] = useState('');
  const [versions, setVersions] = useState<Version[]>([]);
  const [versionId, setVersionId] = useState('');
  useEffect(() => {
    onRegistryChange(client === undefined ? undefined : { client, models });
  }, [client, models, onRegistryChange]);
  useEffect(() => {
    if (!client) return;
    let active = true;
    const timer = window.setInterval(() => {
      void client.checkSession().catch(error => {
        if (!active) return;
        setClient(undefined);
        setStatus(error instanceof ServerError && error.status === 401 ? 'Session expired or not authorized' : 'Connection error');
        setMessage('The server session is no longer available. Reconnect to refresh it.');
        const cached = readProfile(client.identity);
        applyProfile(cached?.report, cached ? `Last known profile for endpoint ${cached.identity}, captured ${cached.capturedAt}; the server behind it may have changed` : 'Bundled default profile');
      });
    }, 15000);
    return () => { active = false; window.clearInterval(timer); };
  }, [client]);
  useEffect(() => {
    const events = modeler.get('eventBus') as { on(name: string, callback: () => void): void; off(name: string, callback: () => void): void };
    const invalidate = () => setReport(undefined);
    events.on('commandStack.changed', invalidate);
    const clearDocumentResult = () => { invalidate(); setMessage(''); };
    events.on('import.done', clearDocumentResult);
    return () => {
      events.off('commandStack.changed', invalidate);
      events.off('import.done', clearDocumentResult);
    };
  }, [modeler]);
  useEffect(() => setReport(undefined), [schemaFiles]);
  function forgetCached() {
    try { const target = new ServerClient(path); forgetProfile(target.identity); applyProfile(undefined, 'Bundled default profile'); setMessage(`Forgot the cached profile for ${target.identity}.`); }
    catch (error) { setMessage(error instanceof Error ? error.message : 'Invalid API path'); }
  }
  function useCached(target: ServerClient) {
    const cached = readProfile(target.identity);
    applyProfile(cached?.report, cached ? `Last known profile for endpoint ${cached.identity}, captured ${cached.capturedAt}; the server behind it may have changed` : 'Bundled default profile');
  }
  function failure(error: unknown, operation: string, target?: ServerClient) {
    if (error instanceof ServerError && error.validation) setReport(error.validation);
    if (error instanceof ServerError && error.status === 401) { setClient(undefined); setStatus('Session expired or not authorized'); if (target) useCached(target); }
    else if (!(error instanceof ServerError)) { setClient(undefined); setStatus('Connection error'); if (target) useCached(target); }
    const detail = error instanceof Error ? error.message : 'Unknown error';
    const maybeCommitted = operation === 'Deployment' && (!(error instanceof ServerError) || error.status >= 500);
    setMessage(`${operation}: ${detail}${maybeCommitted ? '. The outcome may be unknown. Check server versions before trying again; no retry was made.' : ''}`);
  }
  async function operation(action: () => Promise<void>) {
    const finish = beginOperation();
    if (!finish) return;
    try { await action(); } finally { finish(); }
  }

  async function connect(event: FormEvent) {
    event.preventDefault();
    await operation(async () => {
      setMessage('');
      let target: ServerClient | undefined;
      try {
        target = new ServerClient(path);
        await target.login(username, password);
        const capabilities = await target.capabilities();
        saveProfile({ identity: target.identity, capturedAt: new Date().toISOString(), report: capabilities });
        applyProfile(capabilities, `Live profile from ${target.identity}`);
        setClient(target);
        setStatus(`Connected to ${target.identity}`);
        setReport(undefined);
        setModels(await target.models());
        setModelId('');
        setVersions([]);
        setVersionId('');
      } catch (error) {
        if (target) useCached(target);
        failure(error, 'Connection', target);
      } finally {
        setPassword('');
      }
    });
  }

  async function disconnect() {
    if (!client) return;
    const target = client;
    await operation(async () => {
      try { await target.logout(); setMessage('Disconnected and signed out.'); }
      catch (error) { setMessage(`Local connection closed; server logout failed: ${error instanceof Error ? error.message : 'unknown error'}.`); }
      finally {
        setClient(undefined);
        setStatus('Not connected');
        setModels([]);
        setVersions([]);
        setModelId('');
        setVersionId('');
        useCached(target);
      }
    });
  }

  async function validate() {
    if (!client) return;
    const target = client;
    await operation(async () => {
      setMessage('');
      try {
        const result = await target.validate(await getXml(), schemaFiles);
        setReport(result);
        setMessage(result.deployable ? 'Validation passed.' : 'Validation found blocking issues.');
      } catch (error) { failure(error, 'Validation', target); }
    });
  }

  async function deploy() {
    if (!client) return;
    const target = client;
    await operation(async () => {
      setMessage('');
      let attempting = false;
      try {
        const xml = await getXml();
        const validation = await target.validate(xml, schemaFiles);
        setReport(validation);
        if (!validation.deployable) {
          setMessage('Deployment stopped: validation found blocking issues.');
          return;
        }
        attempting = true;
        const result = await target.deploy(xml, schemaFiles);
        setReport(result.validation);

        const [modelRefresh, versionRefresh] = await Promise.allSettled([
          target.models(),
          modelId === result.modelId ? target.versions(modelId) : undefined,
        ]);
        if (modelRefresh.status === 'fulfilled') setModels(modelRefresh.value);
        if (versionRefresh.status === 'fulfilled' && versionRefresh.value) {
          const refreshed = versionRefresh.value;
          setVersions(refreshed);
          setVersionId(previous => refreshed.some(version => version.id === previous) ? previous : '');
        }
        const failed = modelRefresh.status === 'rejected' || versionRefresh.status === 'rejected';
        setMessage(failed
          ? `Deployed version ${result.versionNumber}, but the server lists could not be refreshed. Select the model again to reload its versions.`
          : `Deployed version ${result.versionNumber}. Local file changes remain unsaved until exported.`);
      } catch (error) { failure(error, attempting ? 'Deployment' : 'Validation', target); }
    });
  }

  async function selectModel(id: string) {
    if (!client) return;
    const target = client;
    await operation(async () => {
      setModelId(id);
      setVersionId('');
      setVersions([]);
      if (!id) return;
      try { setVersions(await target.versions(id)); }
      catch (error) { failure(error, 'Loading versions', target); }
    });
  }

  async function loadVersion() {
    if (!client || !versionId) return;
    const target = client;
    await operation(async () => {
      setMessage('');
      try {
        const xml = await target.version(versionId);
        const files = schemaLocations(xml).length > 0 ? await target.schemaFiles(versionId) : {};
        if (await replaceXml(xml, `Server version ${versionId}`, files)) {
          setReport(undefined);
          setMessage('Server version loaded. Export it to save a local file.');
        }
      } catch (error) { failure(error, 'Loading version', target); }
    });
  }
  function jump(id: string | undefined) {
    if (!id) return;
    const registry = modeler.get('elementRegistry') as { get(id: string): Element | undefined }; const element = registry.get(id);
    if (!element || element.businessObject.$type === 'bpmn:Process') return;
    (modeler.get('canvas') as { scrollToElement(element: Element): void }).scrollToElement(element);
    (modeler.get('selection') as { select(element: Element): void }).select(element);
  }
  function target(id: string | undefined): boolean { if (!id) return false; const element = (modeler.get('elementRegistry') as { get(id: string): Element | undefined }).get(id); return !!element && element.businessObject.$type !== 'bpmn:Process'; }
  return <section className="connection"><div className="connection-heading"><strong>Server</strong><span role="status">{status}</span></div>
    {!client ? <form onSubmit={event => void connect(event)}><label>Same-origin API path <input disabled={busy} value={path} onChange={event => setPath(event.target.value)} /></label><label>Username <input disabled={busy} autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} /></label><label>Password <input disabled={busy} type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} /></label><button disabled={busy}>Connect</button><button type="button" disabled={busy} onClick={forgetCached}>Forget cached profile</button></form> : <><div className="connection-actions"><button disabled={busy} onClick={() => void disconnect()}>Disconnect</button><button disabled={busy} onClick={() => void validate()}>Validate</button><button disabled={busy} onClick={() => void deploy()}>Validate and deploy</button></div><div className="connection-actions"><label>Model <select value={modelId} disabled={busy} onChange={event => void selectModel(event.target.value)}><option value="">Choose a model</option>{models.map(model => <option key={model.id} value={model.id}>{model.bpmnIdentity.processId}</option>)}</select></label><label>Version <select value={versionId} disabled={busy || !modelId} onChange={event => setVersionId(event.target.value)}><option value="">Choose a version</option>{versions.map(version => <option key={version.id} value={version.id}>Version {version.versionNumber}</option>)}</select></label><button disabled={busy || !versionId} onClick={() => void loadVersion()}>Load version</button></div></>}
    {message && <p role="status">{message}</p>}
    {report && <div className="report"><h2>Validation: {report.deployable ? 'deployable' : 'not deployable'}</h2><p>Structure: {report.structure}. Checker: {report.checkerVersion}.</p><ul>{report.diagnostics.map((item, index) => <li key={`${item.code}-${index}`}>{target(item.elementId) ? <button disabled={busy} onClick={() => jump(item.elementId)}>{item.severity}: {item.message} ({item.elementId})</button> : <span>{item.severity}: {item.message}{item.elementId ? ` (${item.elementId})` : ''}</span>}</li>)}</ul><h3>Behavior checks</h3>{report.behavioralChecks.length === 0 ? <p>No behavior checks were reported.</p> : <ul>{report.behavioralChecks.map((check, index) => <li key={`${check.property}-${index}`}><strong>{check.property}: {check.result}</strong> — {check.message}{check.limits && <span> Limits: {Object.entries(check.limits).map(([key, value]) => `${key} ${value}`).join(', ')}.</span>}{check.assumptions && <details><summary>Assumptions</summary><ul>{check.assumptions.map((assumption, i) => <li key={i}>{assumption}</li>)}</ul></details>}{target(check.counterexample?.elementId) && <button disabled={busy} onClick={() => jump(check.counterexample?.elementId)}>Show referenced element</button>}</li>)}</ul>}</div>}
  </section>;
}
