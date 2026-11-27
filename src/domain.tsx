import { useEffect, useState, type FormEvent } from 'react';
import type BpmnModeler from 'bpmn-js/lib/Modeler';

type Obj = {
  $type: string; get?(key: string): unknown; $parent?: Obj; $attrs?: Record<string, string>; 'getriebe:handler'?: string;
  id?: string; name?: string; body?: string; structureRef?: string;
  rootElements?: Obj[]; properties?: Obj[]; flowElements?: Obj[]; itemSubjectRef?: Obj;
  resources?: Obj[]; resourceRef?: Obj; resourceAssignmentExpression?: Obj; expression?: Obj;
  ioSpecification?: Obj; dataInputs?: Obj[]; dataOutputs?: Obj[]; inputSets?: Obj[]; outputSets?: Obj[];
  dataInputRefs?: Obj[]; dataOutputRefs?: Obj[]; dataInputAssociations?: Obj[]; dataOutputAssociations?: Obj[];
  sourceRef?: Obj[]; targetRef?: Obj; transformation?: Obj; assignment?: Obj[];
};
type Element = { id: string; businessObject: Obj };
type Modeling = { updateModdleProperties(element: Element, target: Obj, values: object): void };
type Factory = { create(type: string, values?: object): Obj; ids: { assigned(id: string): unknown } };
type Command = { cmd: string; context: object };
type CommandStack = { execute(command: string, context: Command[]): void };
type Events = { on(event: string, listener: () => void): void; off(event: string, listener: () => void): void };
type Selection = { get(): Element[] };
type Canvas = { getRootElement(): Element };

function id(prefix: string): string { return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`; }
function validId(value: string): boolean { return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value); }
function parent(child: Obj, container: Obj): Obj { child.$parent = container; return child; }

export function DomainPanel({ modeler, features }: { modeler: BpmnModeler; features: Set<string> }) {
  const [, render] = useState(0);
  const [fieldName, setFieldName] = useState('');
  const [fieldType, setFieldType] = useState('string');
  const [roleName, setRoleName] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const events = modeler.get('eventBus') as Events;
    const update = () => render(value => value + 1);
    for (const name of ['selection.changed', 'commandStack.changed', 'import.done']) events.on(name, update);
    return () => { for (const name of ['selection.changed', 'commandStack.changed', 'import.done']) events.off(name, update); };
  }, [modeler]);
  const root = (modeler.get('canvas') as Canvas).getRootElement();
  const process = root?.businessObject;
  if (!process || process.$type !== 'bpmn:Process' || !process.$parent) return <section className="domain"><h2>Getriebe properties</h2><p>Open an executable process to edit its fields.</p></section>;
  const definitions = process.$parent;
  const current = (modeler.get('selection') as Selection).get()[0];
  const task = current && ['bpmn:UserTask', 'bpmn:ServiceTask'].includes(current.businessObject.$type) ? current : undefined;
  const factory = modeler.get('moddle') as Factory;
  const modeling = modeler.get('modeling') as Modeling;
  const change = (target: Obj, properties: object): Command => ({ cmd: 'element.updateModdleProperties', context: { element: root, moddleElement: target, properties } });
  const claim = (object: Obj, claiming = true): Command => ({ cmd: 'id.updateClaim', context: { id: object.id, element: object, claiming } });
  const execute = (commands: Command[]) => (modeler.get('commandStack') as CommandStack).execute('properties-panel.multi-command-executor', commands);
  const fields = [...(process.properties ?? []), ...(process.flowElements ?? []).filter(item => item.$type === 'bpmn:DataObject')];
  const roles = (definitions.rootElements ?? []).filter(item => item.$type === 'bpmn:Resource');
  const diagramIds = (modeler.get('elementRegistry') as { getAll(): Element[] }).getAll().map(element => element.id);
  const existing = new Set((definitions.rootElements ?? []).map(item => item.id).concat(fields.map(item => item.id), diagramIds));
  function addField(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!validId(fieldName) || existing.has(fieldName) || !!factory.ids.assigned(fieldName)) { setError('Choose a unique field ID starting with a letter or underscore.'); return; }
    const type = parent(factory.create('bpmn:ItemDefinition', { id: id('Item'), structureRef: `xsd:${fieldType}` }), definitions);
    const field = parent(factory.create('bpmn:Property', { id: fieldName, itemSubjectRef: type }), process);
    execute([claim(type), claim(field), change(definitions, { rootElements: [...(definitions.rootElements ?? []), type], 'xmlns:xsd': 'http://www.w3.org/2001/XMLSchema' }), change(process, { properties: [...(process.properties ?? []), field] })]);
    setFieldName('');
  }
  function changeType(field: Obj, kind: string) {
    const type = parent(factory.create('bpmn:ItemDefinition', { id: id('Item'), structureRef: `xsd:${kind}` }), definitions);
    const changes = [claim(type), change(definitions, { rootElements: [...(definitions.rootElements ?? []), type], 'xmlns:xsd': 'http://www.w3.org/2001/XMLSchema' }), change(field, { itemSubjectRef: type })];
    for (const activity of process.flowElements ?? []) {
      for (const association of activity.dataInputAssociations ?? []) if (association.sourceRef?.[0] === field && association.targetRef) changes.push(change(association.targetRef, { itemSubjectRef: type }));
      for (const association of activity.dataOutputAssociations ?? []) if (association.targetRef === field && association.sourceRef?.[0]) changes.push(change(association.sourceRef[0], { itemSubjectRef: type }));
    }
    execute(changes);
    setError('Field type changed. Review expressions and assignments that use this field.');
  }
  function renameField(field: Obj, next: string) {
    const previous = field.id;
    const changes: Command[] = [];
    if (previous && factory.ids.assigned(previous) === field) changes.push(claim(field, false));
    changes.push({ cmd: 'id.updateClaim', context: { id: next, element: field, claiming: true } }, change(field, { id: next }));
    for (const activity of process.flowElements ?? []) for (const resource of activity.resources ?? []) {
      const expression = resource.resourceAssignmentExpression?.expression;
      if (resource.$type === 'bpmn:HumanPerformer' && expression && expression.body === previous) changes.push(change(expression, { body: next }));
    }
    execute(changes);
    setError('Field ID changed. Review expressions that refer to its previous name.');
  }
  function addRole(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!validId(roleName) || existing.has(roleName) || !!factory.ids.assigned(roleName)) { setError('Choose a unique role key starting with a letter or underscore.'); return; }
    const role = parent(factory.create('bpmn:Resource', { id: roleName, name: roleName }), definitions);
    execute([claim(role), change(definitions, { rootElements: [...(definitions.rootElements ?? []), role] })]); setRoleName('');
  }
  function setAssignment(kind: 'role' | 'person', value: string) {
    if (!task) return;
    const bo = task.businessObject;
    const selectedType = kind === 'role' ? 'bpmn:PotentialOwner' : 'bpmn:HumanPerformer';
    const retained = (bo.resources ?? []).filter(item => item.$type !== selectedType);
    if (value) {
      const role = parent(factory.create(selectedType), bo);
      if (kind === 'role') role.resourceRef = roles.find(item => item.id === value);
      else {
        const expression = parent(factory.create('bpmn:FormalExpression', { body: value }), role);
        const assignment = parent(factory.create('bpmn:ResourceAssignmentExpression', { expression }), role);
        expression.$parent = assignment; role.resourceAssignmentExpression = assignment;
      }
      retained.push(role);
    }
    modeling.updateModdleProperties(task, bo, { resources: retained });
  }
  function changeMapping(direction: 'input' | 'output', association: Obj, fieldId: string) {
    const field = fields.find(item => item.id === fieldId);
    if (!task || !field?.itemSubjectRef) return;
    if (association.sourceRef?.length !== 1 || association.transformation || (association.assignment?.length ?? 0) > 0) { setError('This mapping uses an unsupported form and cannot be edited here.'); return; }
    const port = direction === 'input' ? association.targetRef : association.sourceRef?.[0];
    if (!port) { setError('This mapping uses an unsupported form and cannot be edited here.'); return; }
    execute([change(port, { itemSubjectRef: field.itemSubjectRef, name: field.id }), change(association, direction === 'input' ? { sourceRef: [field] } : { targetRef: field })]);
  }
  function addMapping(direction: 'input' | 'output', fieldId: string) {
    if (!task || !fieldId) return;
    const field = fields.find(item => item.id === fieldId); if (!field?.itemSubjectRef) { setError('The selected field needs a supported type.'); return; }
    const bo = task.businessObject;
    const spec = bo.ioSpecification ?? parent(factory.create('bpmn:InputOutputSpecification'), bo);
    const isInput = direction === 'input';
    if ((spec.inputSets?.length ?? 0) > 1 || (spec.outputSets?.length ?? 0) > 1) { setError('Multiple I/O sets are unsupported; this task was not changed.'); return; }
    const ports = isInput ? spec.dataInputs : spec.dataOutputs;
    if (ports?.some(port => port.name === field.id)) { setError('A port with this name already exists.'); return; }
    const otherSetName = isInput ? 'outputSets' : 'inputSets';
    const otherSet = spec[otherSetName]?.[0] ?? parent(factory.create(isInput ? 'bpmn:OutputSet' : 'bpmn:InputSet'), spec);
    const port = parent(factory.create(isInput ? 'bpmn:DataInput' : 'bpmn:DataOutput', { id: id(isInput ? 'Input' : 'Output'), name: field.id, itemSubjectRef: field.itemSubjectRef }), spec);
    const collection = isInput ? 'dataInputs' : 'dataOutputs';
    const setName = isInput ? 'inputSets' : 'outputSets';
    const refs = isInput ? 'dataInputRefs' : 'dataOutputRefs';
    const set = spec[setName]?.[0] ?? parent(factory.create(isInput ? 'bpmn:InputSet' : 'bpmn:OutputSet'), spec);

    const association = parent(factory.create(isInput ? 'bpmn:DataInputAssociation' : 'bpmn:DataOutputAssociation', { sourceRef: [isInput ? field : port], targetRef: isInput ? port : field }), bo);
    const key = isInput ? 'dataInputAssociations' : 'dataOutputAssociations';
    execute([claim(port), change(set, { [refs]: [...(set[refs] ?? []), port] }), change(spec, { [collection]: [...(spec[collection] ?? []), port], [setName]: [set], [otherSetName]: [otherSet] }), change(bo, { ioSpecification: spec, [key]: [...(bo[key] ?? []), association] })]);
  }
  const assignment = task?.businessObject.resources ?? [];
  const selectedRole = assignment.find(item => item.$type === 'bpmn:PotentialOwner')?.resourceRef?.id ?? '';
  const selectedPerson = assignment.find(item => item.$type === 'bpmn:HumanPerformer')?.resourceAssignmentExpression?.expression?.body ?? '';
  return <section className="domain"><h2>Getriebe properties</h2>
    <details open><summary>Process fields</summary><fieldset disabled={!features.has('typed-data')}><ul>{fields.map(field => <li key={field.id}><label>Field ID <input defaultValue={field.id} key={field.id} onBlur={event => { const value = event.target.value; if (value === field.id) return; if (!validId(value) || existing.has(value) || !!factory.ids.assigned(value)) { event.target.value = field.id ?? ''; setError('Choose a unique field ID starting with a letter or underscore.'); return; } renameField(field, value); }}/></label><label>Field type <select value={field.itemSubjectRef?.structureRef?.split(':').pop() ?? ''} onChange={event => changeType(field, event.target.value)}><option value="" disabled>Unknown type</option>{['string', 'boolean', 'long', 'decimal'].map(type => <option key={type}>{type}</option>)}</select></label></li>)}</ul><form onSubmit={addField}><label>Field ID <input value={fieldName} onChange={e => setFieldName(e.target.value)} /></label><label>Type <select value={fieldType} onChange={e => setFieldType(e.target.value)}>{['string', 'boolean', 'long', 'decimal'].map(type => <option key={type}>{type}</option>)}</select></label><button>Add field</button></form></fieldset></details>
    <details><summary>Roles</summary><fieldset disabled={!features.has('user-task')}><ul>{roles.map(role => <li key={role.id}>{role.id}</li>)}</ul><form onSubmit={addRole}><label>Role key <input value={roleName} onChange={e => setRoleName(e.target.value)} /></label><button>Add role</button></form></fieldset></details>
    {task && <details open><summary>Selected task</summary>{task.businessObject.$type === 'bpmn:ServiceTask' && <label>Handler key <input disabled={!features.has('service-task')} key={task.id} defaultValue={String(task.businessObject.get?.('getriebe:handler') ?? task.businessObject['getriebe:handler'] ?? '')} onBlur={event => modeling.updateModdleProperties(task, task.businessObject, { 'getriebe:handler': event.target.value || undefined })}/></label>}{task.businessObject.$type === 'bpmn:UserTask' && <><label>Potential owner role <select disabled={!features.has('user-task')} value={selectedRole} onChange={e => setAssignment('role', e.target.value)}><option value="">None</option>{roles.map(role => <option key={role.id} value={role.id}>{role.id}</option>)}</select></label><label>Assigned person field <select disabled={!features.has('user-task') || !features.has('personal-assignment')} value={selectedPerson} onChange={e => setAssignment('person', e.target.value)}><option value="">None</option>{fields.filter(field => field.itemSubjectRef?.structureRef?.endsWith(':string')).map(field => <option key={field.id} value={field.id}>{field.id}</option>)}</select></label></>}
    {(['input', 'output'] as const).map(direction => <div key={direction}><strong>{direction === 'input' ? 'Inputs' : 'Outputs'}</strong><ul>{(direction === 'input' ? task.businessObject.dataInputAssociations : task.businessObject.dataOutputAssociations)?.map((association, index) => <li key={index}><label>{direction === 'input' ? association.targetRef?.name ?? association.targetRef?.id : association.sourceRef?.[0]?.name ?? association.sourceRef?.[0]?.id} maps to <select disabled={!features.has('typed-data')} value={(direction === 'input' ? association.sourceRef?.[0]?.id : association.targetRef?.id) ?? ''} onChange={event => changeMapping(direction, association, event.target.value)}><option value="">Unknown field</option>{fields.map(field => <option key={field.id} value={field.id}>{field.id}</option>)}</select></label></li>)}</ul><label>Add {direction} mapping <select disabled={!features.has('typed-data')} value="" onChange={e => addMapping(direction, e.target.value)}><option value="">Choose a field</option>{fields.map(field => <option key={field.id} value={field.id}>{field.id}</option>)}</select></label></div>)}</details>}
    {!task && <p>Select a user or service task to edit assignments and mappings.</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
