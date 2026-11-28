import { useState } from 'react';

export const parallelLoopType = 'bpmn:MultiInstanceLoopCharacteristics';
export const parallelReviewFeatures = ['parallel-multi-instance', 'user-task', 'typed-data', 'expressions'] as const;

export interface ReviewMapping {
  readonly item: string;
  readonly role: string;
}

export interface ParallelReview {
  readonly input: string;
  readonly output: string;
  readonly inputItem: string;
  readonly outputItem: string;
  readonly mapping: readonly ReviewMapping[];
}

export function readLookup(source: string, item: string): ReviewMapping[] {
  const call = /^\s*lookup\s*\(\s*([^,]+),([\s\S]*)\)\s*$/.exec(source);
  if (call?.[1]?.trim() !== item || !call[2]) return [];
  try {
    const args: unknown = JSON.parse(`[${call[2]}]`);
    if (!Array.isArray(args)) return [];
    const values: readonly unknown[] = args;
    if (values.length % 2 !== 0 || !values.every(value => typeof value === 'string')) return [];
    const rows: ReviewMapping[] = [];
    for (let index = 0; index < values.length; index += 2) {
      const key = values[index];
      const role = values[index + 1];
      if (key === undefined || role === undefined) return [];
      rows.push({ item: key, role });
    }
    return rows;
  } catch {
    return [];
  }
}

export function ParallelReviewForm({ initial, inputs, outputs, roles, onSave }: {
  initial: ParallelReview;
  inputs: readonly string[];
  outputs: readonly string[];
  roles: readonly string[];
  onSave: (submission: ParallelReview) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [rows, setRows] = useState(() => (initial.mapping.length === 0 ? [{ item: '', role: '' }] : initial.mapping).map(value => ({ id: crypto.randomUUID(), ...value })));
  const editRow = (id: string, value: Partial<ReviewMapping>) =>
    setRows(previous => previous.map(row => row.id === id ? { ...row, ...value } : row));
  const selected = inputs.includes(draft.input) && outputs.includes(draft.output);
  const names = [draft.inputItem, draft.outputItem].every(name => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
  const mapped = rows.length > 0 && rows.every(row => row.item.length > 0 && roles.includes(row.role))
    && new Set(rows.map(row => row.item)).size === rows.length;
  return <details open>
    <summary>Parallel review</summary>
    <form onSubmit={event => {
      event.preventDefault();
      if (selected && names && mapped) onSave({ ...draft, mapping: rows.map(({ item, role }) => ({ item, role })) });
    }}>
      <label>Input collection
        <select value={draft.input} onChange={event => setDraft({ ...draft, input: event.target.value })}>
          <option value="">Choose a string list</option>
          {inputs.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>Output collection
        <select value={draft.output} onChange={event => setDraft({ ...draft, output: event.target.value })}>
          <option value="">Choose a boolean list</option>
          {outputs.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>Local input item <input value={draft.inputItem} onChange={event => setDraft({ ...draft, inputItem: event.target.value })} /></label>
      <label>Local output item <input value={draft.outputItem} onChange={event => setDraft({ ...draft, outputItem: event.target.value })} /></label>
      <fieldset>
        <legend>Item to role mapping</legend>
        {rows.map((row, index) => <div key={row.id}>
          <label>Item {index + 1} <input value={row.item} onChange={event => editRow(row.id, { item: event.target.value })} /></label>
          <label>Role {index + 1}
            <select value={row.role} onChange={event => editRow(row.id, { role: event.target.value })}>
              <option value="">Choose a role</option>
              {roles.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setRows(previous => previous.filter(entry => entry.id !== row.id))}>Remove mapping {index + 1}</button>
        </div>)}
        <button type="button" onClick={() => setRows(previous => [...previous, { id: crypto.randomUUID(), item: '', role: '' }])}>Add mapping</button>
      </fieldset>
      <button type="submit" disabled={!selected || !names || !mapped}>Save parallel review</button>
    </form>
  </details>;
}
