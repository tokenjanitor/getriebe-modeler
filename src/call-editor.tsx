import { useState, type FormEvent } from 'react';
import { callBindingIssue, type CallDraft, type CallPort } from './call-reference';
import { fieldTypes } from './item-types';
import type { ConnectedRegistry, ProcessPort } from './server';

type Props = {
  initial: CallDraft;
  fields: ReadonlyMap<string, string>;
  registry: ConnectedRegistry | undefined;
  enabled: boolean;
  onSave(draft: CallDraft): void;
};

export function CallActivityEditor({ initial, fields, registry, enabled, onSave }: Props) {
  const [draft, setDraft] = useState(initial);
  const [modelId, setModelId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const models = registry?.models.filter(model => model.defaultVersionId && model.bpmnIdentity.targetNamespace) ?? [];
  const fromRegistry = models.some(model => model.id === modelId);

  async function selectTarget(id: string) {
    setError('');
    setModelId('');
    const model = models.find(candidate => candidate.id === id);
    const namespace = model?.bpmnIdentity.targetNamespace;
    if (!model?.defaultVersionId || !namespace || !registry) return;

    setLoading(true);
    try {
      const contract = await registry.client.processInterface(model.defaultVersionId);
      if (!contract) throw new Error('This process has no declared call interface.');
      setDraft(previous => {
        function match(ports: ProcessPort[], bindings: CallPort[]): CallPort[] {
          return ports.map(port => {
            const bound = bindings.find(binding => binding.name === port.name && binding.kind === port.kind)?.field;
            const field = bound && fields.get(bound) === port.kind ? bound
              : fields.get(port.name) === port.kind ? port.name : '';
            return { ...port, field };
          });
        }
        const processId = model.bpmnIdentity.processId;
        return {
          targetNamespace: namespace,
          processId,
          location: previous.targetNamespace === namespace && previous.processId === processId && previous.location
            ? previous.location : `${processId}.bpmn`,
          inputs: match(contract.inputs, previous.inputs),
          outputs: match(contract.outputs, previous.outputs),
        };
      });
      setModelId(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the process interface.');
    } finally {
      setLoading(false);
    }
  }

  function save(event: FormEvent) {
    event.preventDefault();
    const problem = callBindingIssue(draft, fields);
    if (problem) { setError(problem); return; }
    onSave(draft);
    setError('');
  }

  return <details open>
    <summary>Call Activity</summary>
    <form onSubmit={save}>
      <fieldset disabled={!enabled || loading}>
        {registry && <label>Target model
          <select value={modelId} onChange={event => void selectTarget(event.target.value)}>
            <option value="">Enter target manually</option>
            {models.map(model => <option value={model.id} key={model.id}>
              {model.bpmnIdentity.processId} ({model.bpmnIdentity.targetNamespace})
            </option>)}
          </select>
        </label>}
        <label>Target namespace<input value={draft.targetNamespace} readOnly={fromRegistry}
          onChange={event => setDraft({ ...draft, targetNamespace: event.target.value })} /></label>
        <label>Target process ID<input value={draft.processId} readOnly={fromRegistry}
          onChange={event => setDraft({ ...draft, processId: event.target.value })} /></label>
        <label>Import location<input value={draft.location} placeholder="review.bpmn"
          onChange={event => setDraft({ ...draft, location: event.target.value })} /></label>
        {(['inputs', 'outputs'] as const).map(direction => {
          const label = direction === 'inputs' ? 'Input' : 'Output';
          const ports = draft[direction];
          function setPorts(next: CallPort[]) { setDraft(previous => ({ ...previous, [direction]: next })); }
          return <fieldset key={direction}>
            <legend>{label} ports</legend>
            {ports.map((port, index) => {
              function update(value: Partial<CallPort>) {
                setPorts(ports.map((current, position) => position === index ? { ...current, ...value } : current));
              }
              return <div className="call-port" key={index}>
                {fromRegistry ? <strong>{port.name} ({port.kind})</strong> : <>
                  <label>{label} port name<input value={port.name} onChange={event => update({ name: event.target.value })} /></label>
                  <label>{label} port type<select value={port.kind} onChange={event => update({ kind: event.target.value, field: '' })}>
                    {port.kind === '' && <option value="">Choose a type</option>}
                    {fieldTypes.map(kind => <option key={kind}>{kind}</option>)}
                  </select></label>
                </>}
                <label>{fromRegistry ? `${port.name} maps to` : `${label} field`}
                  <select value={port.field} onChange={event => update({ field: event.target.value })}>
                    <option value="">Choose a field</option>
                    {[...fields].filter(([, kind]) => kind === port.kind).map(([id]) => <option key={id}>{id}</option>)}
                  </select>
                </label>
                {!fromRegistry && <button type="button" onClick={() => setPorts(ports.filter((_, position) => position !== index))}>Remove {label.toLowerCase()} port</button>}
              </div>;
            })}
            {!fromRegistry && <button type="button" onClick={() => setPorts([...ports, { name: '', kind: 'string', field: '' }])}>Add {label.toLowerCase()} port</button>}
          </fieldset>;
        })}
        <button>Save call activity</button>
      </fieldset>
    </form>
    {loading && <p role="status">Loading target ports…</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}
