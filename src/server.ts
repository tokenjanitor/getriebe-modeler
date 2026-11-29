import type { SchemaFiles } from "./message-schema";
import { fieldTypes } from './item-types';

export type Feature = { id: string; status: 'supported' | 'unsupported' };
export type CapabilityReport = { implementation: { name: string; version: string }; catalog: { id: string; version: string }; features: Feature[] };
export type Diagnostic = { severity: string; code: string; message: string; elementId?: string };
export type Behavior = { property: string; result: string; message: string; assumptions?: string[]; limits?: Record<string, number>; counterexample?: { elementId?: string } };
export type Validation = { deployable: boolean; structure: string; checkerVersion: string; diagnostics: Diagnostic[]; behavioralChecks: Behavior[] };
export type Model = { id: string; bpmnIdentity: { processId: string; targetNamespace?: string }; defaultVersionId?: string };
export type ConnectedRegistry = { client: ServerClient; models: Model[] };
export type ProcessPort = { name: string; kind: string };
export type ProcessInterface = { inputs: ProcessPort[]; outputs: ProcessPort[] };
export type Version = { id: string; versionNumber: number; status?: string };
export type Deployment = { modelId: string; versionId: string; versionNumber: number; validation: Validation };

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => typeof value === 'object' && value !== null && !Array.isArray(value);
function text(value: unknown, context: string): string { if (typeof value !== 'string') throw new Error(`Invalid ${context} in server response`); return value; }
function array(value: unknown, context: string): unknown[] { if (!Array.isArray(value)) throw new Error(`Invalid ${context} in server response`); return value; }
function object(value: unknown, context: string): RecordValue { if (!isRecord(value)) throw new Error(`Invalid ${context} in server response`); return value; }
export function parseCapabilities(raw: unknown): CapabilityReport {
  const value = object(raw, 'capabilities'); const impl = object(value.implementation, 'implementation'); const catalog = object(value.catalog, 'catalog');
  const features = array(value.features, 'features').map<Feature>(item => { const entry = object(item, 'feature'); const status = text(entry.status, 'feature status'); if (status !== 'supported' && status !== 'unsupported') throw new Error('Invalid feature status in server response'); return { id: text(entry.id, 'feature ID'), status }; });
  if (new Set(features.map(item => item.id)).size !== features.length) throw new Error('Duplicate feature IDs in server response');
  return { implementation: { name: text(impl.name, 'implementation name'), version: text(impl.version, 'implementation version') }, catalog: { id: text(catalog.id, 'catalog ID'), version: text(catalog.version, 'catalog version') }, features };
}
export function parseValidation(raw: unknown): Validation {
  const value = object(raw, 'validation'); if (typeof value.deployable !== 'boolean') throw new Error('Invalid deployable flag in server response');
  const diagnostics = array(value.diagnostics, 'diagnostics').map(item => { const entry = object(item, 'diagnostic'); return { severity: text(entry.severity, 'severity'), code: text(entry.code, 'diagnostic code'), message: text(entry.message, 'diagnostic message'), ...(typeof entry.elementId === 'string' ? { elementId: entry.elementId } : {}) }; });
  const behavioralChecks = array(value.behavioralChecks, 'behavior checks').map(item => { const entry = object(item, 'behavior check'); const assumptions = Array.isArray(entry.assumptions) && entry.assumptions.every(x => typeof x === 'string') ? entry.assumptions as string[] : undefined; const limits = isRecord(entry.limits) && Object.values(entry.limits).every(x => typeof x === 'number') ? entry.limits as Record<string, number> : undefined; const counterexample = isRecord(entry.counterexample) && typeof entry.counterexample.elementId === 'string' ? { elementId: entry.counterexample.elementId } : undefined; return { property: text(entry.property, 'property'), result: text(entry.result, 'result'), message: text(entry.message, 'check message'), ...(assumptions ? { assumptions } : {}), ...(limits ? { limits } : {}), ...(counterexample ? { counterexample } : {}) }; });
  return { deployable: value.deployable, structure: text(value.structure, 'structure'), checkerVersion: text(value.checkerVersion, 'checker version'), diagnostics, behavioralChecks };
}
export class ServerError extends Error {
  constructor(readonly status: number, message: string, readonly validation?: Validation) { super(message); }
}
export class ServerClient {
  readonly base: string;
  constructor(path: string) {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || path.includes('?') || path.includes('#') || path.split('/').some(part => part === '.' || part === '..')) throw new Error('API path must be an absolute same-origin path.');
    const resolved = new URL(path, location.origin);
    if (resolved.origin !== location.origin || resolved.username || resolved.password || resolved.search || resolved.hash) {
      throw new Error('API path must be an absolute same-origin path.');
    }
    this.base = resolved.href.replace(/\/$/, '');
  }
  get identity(): string { return this.base; }
  private async request(path: string, init: RequestInit = {}, responseType: 'json' | 'text' = 'json'): Promise<unknown> {
    const response = await fetch(`${this.base}${path}`, { ...init, credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error' });
    if (!response.ok) {
      let data: unknown; try { data = await response.json(); } catch { data = undefined; }
      const problem = isRecord(data) ? data : {}; let validation: Validation | undefined;
      try { if (problem.validation) validation = parseValidation(problem.validation); } catch { /* preserve HTTP error */ }
      throw new ServerError(response.status, typeof problem.title === 'string' ? problem.title : `HTTP ${response.status}`, validation);
    }
    if (response.status === 204) return undefined;
    return responseType === 'text' ? response.text() : response.json();
  }
  private async csrf(): Promise<string> { return text(object(await this.request('/session/csrf'), 'CSRF').csrfToken, 'CSRF token'); }
  private async post(path: string, body?: string, contentType?: string): Promise<unknown> {
    const token = await this.csrf(); return this.request(path, { method: 'POST', headers: { 'X-CSRF-Token': token, ...(contentType ? { 'Content-Type': contentType } : {}) }, ...(body !== undefined ? { body } : {}) });
  }
  async login(username: string, password: string): Promise<void> { await this.post('/login', JSON.stringify({ username, password }), 'application/json'); }
  async logout(): Promise<void> { await this.post('/logout'); }
  async checkSession(): Promise<void> { await this.request('/profile'); }
  async capabilities(): Promise<CapabilityReport> { return parseCapabilities(await this.request('/capabilities')); }
  private submit(path: string, bpmn: string, schemaFiles: SchemaFiles): Promise<unknown> {
    return Object.keys(schemaFiles).length === 0
      ? this.post(path, bpmn, 'application/xml')
      : this.post(path, JSON.stringify({ bpmn, schemaFiles }), 'application/json');
  }
  async validate(xml: string, schemaFiles: SchemaFiles = {}): Promise<Validation> {
    return parseValidation(await this.submit('/model-validations', xml, schemaFiles));
  }
  async deploy(xml: string, schemaFiles: SchemaFiles = {}): Promise<Deployment> { const raw = object(await this.submit('/deployments', xml, schemaFiles), 'deployment'); if (typeof raw.versionNumber !== 'number') throw new Error('Invalid deployment version in server response'); return { modelId: text(raw.modelId, 'model ID'), versionId: text(raw.versionId, 'version ID'), versionNumber: raw.versionNumber, validation: parseValidation(raw.validation) }; }
  private async pages(path: string): Promise<unknown[]> {
    const result: unknown[] = []; let cursor: string | undefined; const seen = new Set<string>();
    do { const params = new URLSearchParams({ limit: '100' }); if (cursor) params.set('cursor', cursor); const page = object(await this.request(`${path}?${params}`), 'page'); result.push(...array(page.items, 'page items')); cursor = page.nextCursor === undefined ? undefined : text(page.nextCursor, 'cursor'); if (cursor && seen.has(cursor)) throw new Error('Server returned a repeated cursor'); if (cursor) seen.add(cursor); } while (cursor);
    return result;
  }
  async models(): Promise<Model[]> { return (await this.pages('/models')).map(item => { const model = object(item, 'model'); const identity = object(model.bpmnIdentity, 'BPMN identity'); return { id: text(model.id, 'model ID'), bpmnIdentity: { processId: text(identity.processId, 'process ID'), ...(typeof identity.targetNamespace === 'string' ? { targetNamespace: identity.targetNamespace } : {}) }, ...(typeof model.defaultVersionId === 'string' ? { defaultVersionId: model.defaultVersionId } : {}) }; }); }
  async versions(modelId: string): Promise<Version[]> { return (await this.pages(`/models/${encodeURIComponent(modelId)}/versions`)).map(item => { const value = object(item, 'version'); if (typeof value.versionNumber !== 'number') throw new Error('Invalid model version number'); return { id: text(value.id, 'version ID'), versionNumber: value.versionNumber, ...(typeof value.status === 'string' ? { status: value.status } : {}) }; }); }
  async processInterface(id: string): Promise<ProcessInterface | undefined> {
    const version = object(await this.request(`/model-versions/${encodeURIComponent(id)}`), 'model version');
    if (version.processInterface === undefined) return;
    const ports = object(version.processInterface, 'process interface');
    const read = (raw: unknown) => array(raw, 'process ports').map(value => {
      const port = object(value, 'process port');
      const name = text(port.name, 'port name');
      const kind = text(port.kind, 'port type');
      if (!fieldTypes.includes(kind)) throw new Error(`Unsupported process port type ${kind}`);
      return { name, kind };
    });
    return { inputs: read(ports.inputs), outputs: read(ports.outputs) };
  }
  async schemaFiles(id: string): Promise<SchemaFiles> {
    const files = object(await this.request(`/model-versions/${encodeURIComponent(id)}/schema-files`), 'XSD files');
    return Object.fromEntries(Object.entries(files).map(([name, value]) => [name, text(value, 'XSD file')]));
  }
  async version(id: string): Promise<string> { const result = await this.request(`/model-versions/${encodeURIComponent(id)}/bpmn`, {}, 'text'); return text(result, 'BPMN'); }
}
export type CachedProfile = { identity: string; capturedAt: string; report: CapabilityReport };
const cacheKey = (identity: string) => `getriebe-modeler:profile:${identity}`;
export function readProfile(identity: string): CachedProfile | undefined {
  try { const value: unknown = JSON.parse(localStorage.getItem(cacheKey(identity)) ?? 'null'); if (!isRecord(value) || value.identity !== identity || typeof value.capturedAt !== 'string' || Number.isNaN(Date.parse(value.capturedAt))) return; return { identity, capturedAt: value.capturedAt, report: parseCapabilities(value.report) }; } catch { return; }
}
export function saveProfile(profile: CachedProfile): void { try { localStorage.setItem(cacheKey(profile.identity), JSON.stringify(profile)); } catch { /* modeling remains available without storage */ } }

export function forgetProfile(identity: string): void { try { localStorage.removeItem(cacheKey(identity)); } catch { /* storage may be unavailable */ } }
