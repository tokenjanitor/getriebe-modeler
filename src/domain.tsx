import { useEffect, useState, type FormEvent } from 'react';
import type BpmnModeler from 'bpmn-js/lib/Modeler';
import { CallActivityEditor } from './call-editor';
import { bpmnNamespace, callActivity, callCapability, callDraft, type CallDraft, elementNamespace, type PortDirection, type CallPort } from './call-reference';
import { fieldTypes, itemKind, xsdNamespace } from './item-types';
import { MessageEditor, type MessageElement, eventBasedGateway, messageCapability } from './message-editor';
import type { SchemaFiles } from './message-schema';
import type { ConnectedRegistry } from './server';
import { deadlineFeatures, durationText, initialDuration, invalidDuration, timerDefinition, timerFeatures, type TimerElement, validDuration } from './deadline';
import { businessRuleTask, decisionCapability, decisionExtensionType, decisionTemplate, DecisionTableDialog } from './decision-table';
import { errorCapability, errorDefinitionType } from './error-event';
import { expressionLanguage } from './extension';
import { enclosingScope, isSubProcess, localFields, scopedElements, visibleFields } from './scopes';
import { scriptLanguages, scriptTask } from './script-task';
import { ParallelReviewForm, parallelLoopType, parallelReviewFeatures, readLookup, type ParallelReview } from './parallel-review';

type Obj = TimerElement & {
  $type: string; get?(key: string): unknown; $parent?: Obj; $attrs?: Record<string, string>; 'getriebe:handler'?: string;
  id?: string; name?: string; body?: string; structureRef?: string; scriptFormat?: string; script?: string;
  calledElement?: string; imports?: Obj[]; namespace?: string; location?: string; importType?: string;
  extensionElements?: Obj; values?: Obj[]; xml?: string;
  rootElements?: Obj[]; properties?: Obj[]; flowElements?: Obj[]; itemSubjectRef?: Obj;
  resources?: Obj[]; resourceRef?: Obj; resourceAssignmentExpression?: Obj; expression?: Obj;
  resourceParameters?: Obj[]; resourceParameterBindings?: Obj[]; parameterRef?: Obj;
  isCollection?: boolean; loopCharacteristics?: Obj;
  loopDataInputRef?: Obj; loopDataOutputRef?: Obj; inputDataItem?: Obj; outputDataItem?: Obj;
  ioSpecification?: Obj; dataInputs?: Obj[]; dataOutputs?: Obj[]; inputSets?: Obj[]; outputSets?: Obj[];
  dataInputRefs?: Obj[]; dataOutputRefs?: Obj[]; dataInputAssociations?: Obj[]; dataOutputAssociations?: Obj[];
  sourceRef?: Obj[]; targetRef?: Obj; transformation?: Obj; assignment?: Obj[];
  default?: Obj; conditionExpression?: Obj; language?: string;
  eventDefinitions?: Obj[]; timeDuration?: Obj; attachedToRef?: Obj;
};
type Element = { id: string; businessObject: Obj; source?: Element; labelTarget?: Element };
type Shape = Element & { x: number; y: number; width: number; height: number };
type Modeling = {
  updateModdleProperties(element: Element, target: Obj, values: object): void;
  createShape(attrs: { type: string; businessObject: Obj }, point: { x: number; y: number }, target: Shape, hints: { attach: true }): Shape;
};
type Factory = { create(type: string, values?: object): Obj; ids: { assigned(id: string): unknown } };
type Command = { cmd: string; context: object };
type CommandStack = { execute(command: string, context: Command[]): void };
type Events = { on(event: string, listener: () => void): void; off(event: string, listener: () => void): void };
type Selection = { get(): Element[]; select(element: Element): void };
type Canvas = { getRootElement(): Element };

function id(prefix: string): string { return `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`; }
function validId(value: string): boolean { return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(value); }
function parent(child: Obj, container: Obj): Obj { child.$parent = container; return child; }

export function DomainPanel({ modeler, features, connectedRegistry, schemaFiles }: { modeler: BpmnModeler; features: Set<string>; connectedRegistry: ConnectedRegistry | undefined; schemaFiles: SchemaFiles }) {
  const [, render] = useState(0);
  const [fieldName, setFieldName] = useState('');
  const [fieldType, setFieldType] = useState('string');
  const [roleName, setRoleName] = useState('');
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<{ task: Element; xml: string; opener: HTMLButtonElement }>();
  useEffect(() => {
    const events = modeler.get('eventBus') as Events;
    const update = () => render(value => value + 1);
    for (const name of ['selection.changed', 'commandStack.changed', 'import.done', 'root.set']) events.on(name, update);
    return () => { for (const name of ['selection.changed', 'commandStack.changed', 'import.done', 'root.set']) events.off(name, update); };
  }, [modeler]);
  const root = (modeler.get('canvas') as Canvas).getRootElement();
  const selectionTool = modeler.get('selection') as Selection;
  const selection = selectionTool.get()[0];
  const current = selection?.labelTarget ?? selection;
  const activeScope = enclosingScope(current?.businessObject) ?? enclosingScope(root?.businessObject);
  const activeDefinitions = modeler.getDefinitions() as Obj | undefined;
  if (!activeScope || !activeDefinitions) return <section className="domain"><h2>Getriebe properties</h2><p>Open an executable process to edit its fields.</p></section>;
  const scope = activeScope;
  const definitions = activeDefinitions;
  const local = isSubProcess(scope);
  const flow = current?.businessObject;
  const messageFeature = messageCapability(flow as MessageElement | undefined);
  const gateway = current?.source?.businessObject;
  const xorPath = flow?.$type === 'bpmn:SequenceFlow' && gateway?.$type === 'bpmn:ExclusiveGateway'
    && (scope.flowElements?.filter(element => element.$type === 'bpmn:SequenceFlow'
      && element.get?.('sourceRef') === gateway).length ?? 0) > 1 ? { flow, gateway } : undefined;
  const task = current && ['bpmn:UserTask', 'bpmn:ServiceTask', businessRuleTask, scriptTask].includes(current.businessObject.$type) ? current : undefined;
  const selectedCall = current?.businessObject.$type === callActivity ? current : undefined;
  const currentCall = selectedCall === undefined ? undefined : callDraft(selectedCall.businessObject, definitions);
  const factory = modeler.get('moddle') as Factory;
  const bpmnFactory = modeler.get('bpmnFactory') as Pick<Factory, 'create'>;
  const modeling = modeler.get('modeling') as Modeling;
  const registry = modeler.get('elementRegistry') as { getAll(): Element[]; get(id: string): Element | undefined };
  const ruleTask = task?.businessObject.$type === businessRuleTask ? task : undefined;
  const selectedScript = task?.businessObject.$type === scriptTask ? task : undefined;
  const availableLanguages = scriptLanguages.filter(({ capability }) => features.has(capability));
  const currentFormat = selectedScript?.businessObject.scriptFormat;
  const currentLanguage = scriptLanguages.find(({ format }) => format === currentFormat);
  const unavailableFormat = currentFormat && !availableLanguages.some(({ format }) => format === currentFormat);
  const userTask = task?.businessObject.$type === 'bpmn:UserTask' ? task : undefined;
  const selectedTimer = timerDefinition(current?.businessObject) ? current : undefined;
  const timer = selectedTimer?.businessObject.eventDefinitions?.[0];
  const deadlineTarget = selectedCall ?? (current && isSubProcess(current.businessObject) ? current : userTask);
  const deadlineScope = enclosingScope(deadlineTarget?.businessObject.$parent);
  const attached = deadlineTarget && deadlineScope?.flowElements?.find(node => timerDefinition(node) && node.attachedToRef === deadlineTarget.businessObject);
  const canAddDeadline = deadlineFeatures(deadlineTarget?.businessObject).every(feature => features.has(feature));
  const canEditTimer = selectedTimer && timerFeatures(selectedTimer.businessObject).every(feature => features.has(feature));
  const boundaryTimer = selectedTimer?.businessObject.$type === 'bpmn:BoundaryEvent';
  function makeDuration(duration: string, event: Obj) {
    return parent(factory.create('bpmn:FormalExpression', { body: JSON.stringify(duration), language: expressionLanguage }), event);
  }
  function addDeadline(taskShape: Shape) {
    const event = bpmnFactory.create('bpmn:BoundaryEvent', { cancelActivity: true });
    const definition = parent(factory.create('bpmn:TimerEventDefinition'), event);
    definition.timeDuration = makeDuration(initialDuration, definition);
    event.eventDefinitions = [definition];
    const point = { x: Math.round(taskShape.x + taskShape.width * 0.7), y: taskShape.y + taskShape.height };
    const shape = modeling.createShape({ type: 'bpmn:BoundaryEvent', businessObject: event }, point, taskShape, { attach: true });
    selectionTool.select(shape);
  }
  function addErrorBoundary(taskShape: Shape) {
    const event = bpmnFactory.create('bpmn:BoundaryEvent', { cancelActivity: true });
    event.eventDefinitions = [parent(factory.create(errorDefinitionType), event)];
    const point = { x: Math.round(taskShape.x + taskShape.width * 0.3), y: taskShape.y + taskShape.height };
    const shape = modeling.createShape({ type: 'bpmn:BoundaryEvent', businessObject: event }, point, taskShape, { attach: true });
    selectionTool.select(shape);
  }
  const change = (target: Obj, properties: object, element = root): Command => ({ cmd: 'element.updateModdleProperties', context: { element, moddleElement: target, properties } });
  const claim = (object: Obj, claiming = true): Command => ({ cmd: 'id.updateClaim', context: { id: object.id, element: object, claiming } });
  const execute = (commands: Command[]) => (modeler.get('commandStack') as CommandStack).execute('properties-panel.multi-command-executor', commands);
  const fields = visibleFields(scope);
  const editableFields = localFields(scope);
  const roles = (definitions.rootElements ?? []).filter(item => item.$type === 'bpmn:Resource' && !item.resourceParameters?.length);
  const parallelLoop = userTask?.businessObject.loopCharacteristics;
  const isParallelReview = parallelLoop?.$type === parallelLoopType;
  const canEditParallel = parallelReviewFeatures.every(feature => features.has(feature))
    && !attached && (parallelLoop === undefined || isParallelReview);
  const diagramIds = registry.getAll().map(element => element.id);
  const existing = new Set((definitions.rootElements ?? []).map(item => item.id).concat(fields.map(item => item.id), diagramIds));
  function createItemType(kind: string) {
    const isCollection = kind.endsWith('-list');
    return parent(factory.create('bpmn:ItemDefinition', {
      id: id('Item'),
      structureRef: `xsd:${kind.replace(/-list$/, '')}`,
      ...(isCollection ? { isCollection } : {}),
    }), definitions);
  }
  function addField(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!validId(fieldName) || existing.has(fieldName) || !!factory.ids.assigned(fieldName)) { setError('Choose a unique field ID starting with a letter or underscore.'); return; }
    const type = createItemType(fieldType);
    const field = parent(factory.create(local ? 'bpmn:DataObject' : 'bpmn:Property', { id: fieldName, itemSubjectRef: type, ...(local && type.isCollection ? { isCollection: true } : {}) }), scope);
    const container = local
      ? { flowElements: [...(scope.flowElements ?? []), field] }
      : { properties: [...(scope.properties ?? []), field] };
    execute([claim(type), claim(field), change(definitions, { rootElements: [...(definitions.rootElements ?? []), type], 'xmlns:xsd': xsdNamespace }), change(scope, container)]);
    setFieldName('');
  }
  function changeType(field: Obj, kind: string) {
    const type = createItemType(kind);
    const itemProperties = { itemSubjectRef: type, isCollection: type.isCollection };
    const changes = [claim(type), change(definitions, { rootElements: [...(definitions.rootElements ?? []), type], 'xmlns:xsd': xsdNamespace }), change(field, field.$type === 'bpmn:DataObject' ? itemProperties : { itemSubjectRef: type })];
    for (const { element: activity } of scopedElements(scope)) {
      for (const association of activity.dataInputAssociations ?? []) if (association.sourceRef?.[0] === field && association.targetRef) changes.push(change(association.targetRef, itemProperties));
      for (const association of activity.dataOutputAssociations ?? []) if (association.targetRef === field && association.sourceRef?.[0]) changes.push(change(association.sourceRef[0], itemProperties));
    }
    execute(changes);
    setError('Field type changed. Review expressions and assignments that use this field.');
  }
  function renameField(field: Obj, next: string) {
    const previous = field.id;
    const changes: Command[] = [];
    if (previous && factory.ids.assigned(previous) === field) changes.push(claim(field, false));
    changes.push({ cmd: 'id.updateClaim', context: { id: next, element: field, claiming: true } }, change(field, { id: next }));
    for (const { element: activity } of scopedElements(scope)) for (const resource of activity.resources ?? []) {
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
  function canMap(direction: 'input' | 'output', association: Obj, field: Obj): boolean {
    const port = direction === 'input' ? association.targetRef : association.sourceRef?.[0];
    if (!port?.itemSubjectRef || !field.itemSubjectRef) return false;
    const kind = itemKind(port.itemSubjectRef);
    if (!kind || kind !== itemKind(field.itemSubjectRef)) {
      return false;
    }
    return direction === 'input' || !task?.businessObject.dataOutputAssociations?.some(
      other => other !== association && other.targetRef === field,
    );
  }

  function changeMapping(direction: 'input' | 'output', association: Obj, fieldId: string) {
    const field = fields.find(item => item.id === fieldId);
    if (!task || !field) return;
    if (association.sourceRef?.length !== 1 || association.transformation || (association.assignment?.length ?? 0) > 0) {
      setError('This mapping uses an unsupported form and cannot be edited here.');
      return;
    }
    if (!canMap(direction, association, field)) {
      setError('Choose a field with the same type as the port. Each output must map to a different field.');
      return;
    }
    setError('');
    modeling.updateModdleProperties(task, association, direction === 'input'
      ? { sourceRef: [field] }
      : { targetRef: field });
  }

  function setDefaultPath(checked: boolean) {
    if (!xorPath || !current?.source) return;
    const { flow } = xorPath;
    const updates: Command[] = [{
      cmd: 'element.updateProperties',
      context: { element: current.source, properties: { default: checked ? flow : undefined } },
    }];
    if (checked && flow.conditionExpression) updates.push(change(flow, { conditionExpression: undefined }, current));
    execute(updates);
  }

  function saveCondition(body: string) {
    if (!xorPath || !current || xorPath.gateway.default === xorPath.flow) return;
    const { flow } = xorPath;
    const previous = flow.conditionExpression;
    if (body === (previous?.body ?? '')) return;
    const conditionExpression = body.trim()
      ? parent(factory.create('bpmn:FormalExpression', { body, language: expressionLanguage }), flow)
      : undefined;
    modeling.updateModdleProperties(current, flow, { conditionExpression });
  }

  function openDecision(selected: Element, opener: HTMLButtonElement) {
    const bo = selected.businessObject;
    const table = bo.extensionElements?.values?.find(value => value.$type === decisionExtensionType);
    const input = bo.ioSpecification?.dataInputs?.[0];
    const output = bo.ioSpecification?.dataOutputs?.[0];
    setDecision({
      task: selected,
      opener,
      xml: table?.xml ?? decisionTemplate(input?.name ?? input?.id ?? 'amount', output?.name ?? output?.id ?? 'reviewKinds'),
    });
  }

  function saveDecision(selected: Element, xml: string) {
    const bo = selected.businessObject;
    const extensions = bo.extensionElements;
    const table = extensions?.values?.find(value => value.$type === decisionExtensionType);
    if (table) {
      modeling.updateModdleProperties(selected, table, { xml });
    } else if (extensions) {
      const value = parent(factory.create(decisionExtensionType, { xml }), extensions);
      modeling.updateModdleProperties(selected, extensions, { values: [...(extensions.values ?? []), value] });
    } else {
      const container = parent(factory.create('bpmn:ExtensionElements'), bo);
      container.values = [parent(factory.create(decisionExtensionType, { xml }), container)];
      modeling.updateModdleProperties(selected, bo, { extensionElements: container });
    }
    setDecision(undefined);
  }

  function addMapping(direction: 'input' | 'output', fieldId: string) {
    if (!task || !fieldId) return;
    const field = fields.find(item => item.id === fieldId); if (!field?.itemSubjectRef) { setError('The selected field needs a supported type.'); return; }
    const bo = task.businessObject;
    const spec = bo.ioSpecification ?? parent(factory.create('bpmn:InputOutputSpecification'), bo);
    const isInput = direction === 'input';
    if (!isInput && bo.dataOutputAssociations?.some(association => association.targetRef === field)) {
      setError('An output already maps to this field.');
      return;
    }
    if ((spec.inputSets?.length ?? 0) > 1 || (spec.outputSets?.length ?? 0) > 1) { setError('Multiple I/O sets are unsupported; this task was not changed.'); return; }
    const ports = isInput ? spec.dataInputs : spec.dataOutputs;
    if (ruleTask && ports?.length) { setError('A decision table allows one input and one output mapping.'); return; }
    if (selectedScript && !isInput && ports?.length) { setError('A Script Task allows one output mapping.'); return; }
    if (ports?.some(port => port.name === field.id)) { setError('A port with this name already exists.'); return; }
    const otherSetName = isInput ? 'outputSets' : 'inputSets';
    const otherSet = spec[otherSetName]?.[0] ?? parent(factory.create(isInput ? 'bpmn:OutputSet' : 'bpmn:InputSet'), spec);
    const port = parent(factory.create(isInput ? 'bpmn:DataInput' : 'bpmn:DataOutput', { id: id(isInput ? 'Input' : 'Output'), name: field.id, itemSubjectRef: field.itemSubjectRef, isCollection: field.itemSubjectRef.isCollection }), spec);
    const collection = isInput ? 'dataInputs' : 'dataOutputs';
    const setName = isInput ? 'inputSets' : 'outputSets';
    const refs = isInput ? 'dataInputRefs' : 'dataOutputRefs';
    const set = spec[setName]?.[0] ?? parent(factory.create(isInput ? 'bpmn:InputSet' : 'bpmn:OutputSet'), spec);

    const association = parent(factory.create(isInput ? 'bpmn:DataInputAssociation' : 'bpmn:DataOutputAssociation', { sourceRef: [isInput ? field : port], targetRef: isInput ? port : field }), bo);
    const key = isInput ? 'dataInputAssociations' : 'dataOutputAssociations';
    execute([claim(port), change(set, { [refs]: [...(set[refs] ?? []), port] }), change(spec, { [collection]: [...(spec[collection] ?? []), port], [setName]: [set], [otherSetName]: [otherSet] }), change(bo, { ioSpecification: spec, [key]: [...(bo[key] ?? []), association] })]);
  }
  function saveCall(draft: CallDraft) {
    if (!selectedCall || !features.has(callCapability)) return;
    const activity = selectedCall.businessObject;
    const spec = parent(factory.create('bpmn:InputOutputSpecification'), activity);
    const commands: Command[] = [];

    function mapPorts(direction: PortDirection, entries: CallPort[]) {
      const input = direction === 'input';
      const associations: Obj[] = [];
      const ports = entries.map(({ name, field: fieldId }) => {
        const field = fields.find(candidate => candidate.id === fieldId);
        if (!field?.itemSubjectRef) throw new Error(`Field ${fieldId} is unavailable.`);
        const port = parent(factory.create(input ? 'bpmn:DataInput' : 'bpmn:DataOutput', {
          id: id(input ? 'Input' : 'Output'), name: name.trim(),
          itemSubjectRef: field.itemSubjectRef,
          isCollection: field.itemSubjectRef.isCollection,
        }), spec);
        commands.push(claim(port));
        associations.push(parent(factory.create(input ? 'bpmn:DataInputAssociation' : 'bpmn:DataOutputAssociation', {
          sourceRef: [input ? field : port], targetRef: input ? port : field,
        }), activity));
        return port;
      });
      const set = parent(factory.create(input ? 'bpmn:InputSet' : 'bpmn:OutputSet', {
        [input ? 'dataInputRefs' : 'dataOutputRefs']: ports,
      }), spec);
      return { ports, set, associations };
    }
    const inputs = mapPorts('input', draft.inputs);
    const outputs = mapPorts('output', draft.outputs);
    spec.dataInputs = inputs.ports;
    spec.dataOutputs = outputs.ports;
    spec.inputSets = [inputs.set];
    spec.outputSets = [outputs.set];

    const namespace = draft.targetNamespace.trim();
    const location = draft.location.trim();
    const imports = definitions.imports ?? [];
    const matching = imports.find(entry => entry.namespace === namespace && entry.importType === bpmnNamespace);
    if (matching) {
      if (matching.location !== location) commands.push(change(matching, { location }));
    } else {
      const imported = parent(factory.create('bpmn:Import', { namespace, location, importType: bpmnNamespace }), definitions);
      commands.push(change(definitions, { imports: [...imports, imported] }));
    }
    let prefix = Object.keys(definitions.$attrs ?? {})
      .filter(attribute => attribute.startsWith('xmlns:'))
      .map(attribute => attribute.slice(6))
      .find(candidate => elementNamespace(activity, candidate) === namespace);
    if (prefix === undefined) {
      let suffix = 1;
      prefix = 'call';
      while (elementNamespace(activity, prefix) !== undefined) prefix = `call${++suffix}`;
      commands.push(change(definitions, { [`xmlns:${prefix}`]: namespace }));
    }
    execute([...commands, change(activity, {
      calledElement: `${prefix}:${draft.processId.trim()}`,
      ioSpecification: spec,
      dataInputAssociations: inputs.associations,
      dataOutputAssociations: outputs.associations,
    }, selectedCall)]);
  }
  function saveParallelReview(draft: ParallelReview) {
    if (!userTask || !canEditParallel) return;
    const bo = userTask.businessObject;
    const input = fields.find(field => field.id === draft.input);
    const output = fields.find(field => field.id === draft.output);
    if (!input?.itemSubjectRef || !output?.itemSubjectRef) return;
    const spec = bo.ioSpecification ?? parent(factory.create('bpmn:InputOutputSpecification'), bo);
    const previousInput = parallelLoop?.loopDataInputRef;
    const previousOutput = parallelLoop?.loopDataOutputRef;
    const sharedInputs = (spec.dataInputs ?? []).filter(port => port !== previousInput);
    if (sharedInputs.some(port => [draft.inputItem, draft.input].includes(port.name ?? '') || port.itemSubjectRef?.isCollection)
      || spec.dataOutputs?.some(port => port !== previousOutput)
      || (spec.inputSets?.length ?? 0) > 1 || (spec.outputSets?.length ?? 0) > 1) {
      setError('A parallel review needs one collection output and may keep distinct scalar inputs.');
      return;
    }
    const commands: Command[] = [];
    const roots = [...(definitions.rootElements ?? [])];
    const getItem = (kind: 'string' | 'boolean') => {
      const existing = roots.find(element => element.$type === 'bpmn:ItemDefinition' && itemKind(element) === kind);
      if (existing) return existing;
      const item = createItemType(kind);
      roots.push(item);
      commands.push(claim(item));
      return item;
    };
    const stringType = getItem('string');
    const booleanType = getItem('boolean');
    const owner = parent(factory.create('bpmn:PotentialOwner'), bo);
    const priorResource = bo.resources?.find(role => role.$type === 'bpmn:PotentialOwner')?.resourceRef;
    const priorParameter = priorResource?.resourceParameters?.[0];
    const resource = priorParameter && priorResource
      ? priorResource
      : parent(factory.create('bpmn:Resource', { id: id('ReviewTeam'), name: 'Review team' }), definitions);
    const parameter = priorParameter ?? parent(factory.create('bpmn:ResourceParameter', { id: id('ReviewRole'), name: 'Role', type: stringType, isRequired: true }), resource);
    if (!priorParameter) {
      resource.resourceParameters = [parameter];
      roots.push(resource);
      commands.push(claim(resource), claim(parameter));
    }
    const binding = parent(factory.create('bpmn:ResourceParameterBinding', { parameterRef: parameter }), owner);
    const pairs = draft.mapping.flatMap(({ item, role }) => [item, role]).map(value => JSON.stringify(value));
    binding.expression = parent(factory.create('bpmn:FormalExpression', {
      language: expressionLanguage,
      body: `lookup(${draft.inputItem}, ${pairs.join(', ')})`,
    }), binding);
    owner.resourceRef = resource;
    owner.resourceParameterBindings = [binding];
    const inputPort = parent(factory.create('bpmn:DataInput', { id: id('Input'), name: input.id, itemSubjectRef: input.itemSubjectRef, isCollection: true }), spec);
    const outputPort = parent(factory.create('bpmn:DataOutput', { id: id('Output'), name: output.id, itemSubjectRef: output.itemSubjectRef, isCollection: true }), spec);
    const inputSet = spec.inputSets?.[0] ?? parent(factory.create('bpmn:InputSet'), spec);
    const outputSet = spec.outputSets?.[0] ?? parent(factory.create('bpmn:OutputSet'), spec);
    const inputAssociation = parent(factory.create('bpmn:DataInputAssociation', { sourceRef: [input], targetRef: inputPort }), bo);
    const outputAssociation = parent(factory.create('bpmn:DataOutputAssociation', { sourceRef: [outputPort], targetRef: output }), bo);
    const loop = parent(factory.create(parallelLoopType, { loopDataInputRef: inputPort, loopDataOutputRef: outputPort }), bo);
    const inputItem = parent(factory.create('bpmn:DataInput', { id: id('ItemInput'), name: draft.inputItem, itemSubjectRef: stringType }), loop);
    const outputItem = parent(factory.create('bpmn:DataOutput', { id: id('ItemOutput'), name: draft.outputItem, itemSubjectRef: booleanType }), loop);
    loop.inputDataItem = inputItem;
    loop.outputDataItem = outputItem;
    const boundInputs = [...sharedInputs, inputPort];
    execute([
      ...commands,
      ...[inputPort, outputPort, inputItem, outputItem].map(object => claim(object)),
      change(definitions, { rootElements: roots, 'xmlns:xsd': xsdNamespace }),
      change(inputSet, { dataInputRefs: boundInputs }, userTask),
      change(outputSet, { dataOutputRefs: [outputPort] }, userTask),
      change(spec, { dataInputs: boundInputs, dataOutputs: [outputPort], inputSets: [inputSet], outputSets: [outputSet] }, userTask),
      change(bo, {
        ioSpecification: spec,
        dataInputAssociations: [...(bo.dataInputAssociations ?? []).filter(association => association.targetRef !== previousInput), inputAssociation],
        dataOutputAssociations: [outputAssociation],
        resources: [owner],
        loopCharacteristics: loop,
      }, userTask),
    ]);
    setError('');
  }
  const inputName = parallelLoop?.inputDataItem?.name ?? 'reviewKind';
  const lookup = userTask?.businessObject.resources?.find(role => role.$type === 'bpmn:PotentialOwner')
    ?.resourceParameterBindings?.[0]?.expression?.body ?? '';
  const parallel: ParallelReview = {
    input: userTask?.businessObject.dataInputAssociations?.find(association => association.targetRef === parallelLoop?.loopDataInputRef)?.sourceRef?.[0]?.id ?? '',
    output: userTask?.businessObject.dataOutputAssociations?.find(association => association.sourceRef?.[0] === parallelLoop?.loopDataOutputRef)?.targetRef?.id ?? '',
    inputItem: inputName,
    outputItem: parallelLoop?.outputDataItem?.name ?? 'reviewVote',
    mapping: readLookup(lookup, inputName),
  };
  const fieldsOf = (kind: string) => fields.flatMap(field => field.id && itemKind(field.itemSubjectRef) === kind ? [field.id] : []);
  const assignment = task?.businessObject.resources ?? [];
  const selectedRole = assignment.find(item => item.$type === 'bpmn:PotentialOwner')?.resourceRef?.id ?? '';
  const selectedPerson = assignment.find(item => item.$type === 'bpmn:HumanPerformer')?.resourceAssignmentExpression?.expression?.body ?? '';
  return <section className="domain"><h2>Getriebe properties</h2>
    <details open><summary>{local ? `Local fields (${scope.name ?? scope.id})` : 'Process fields'}</summary><fieldset disabled={!features.has('typed-data')}><ul>{editableFields.map(field => <li key={field.id}><label>Field ID <input defaultValue={field.id} key={field.id} onBlur={event => { const value = event.target.value; if (value === field.id) return; if (!validId(value) || existing.has(value) || !!factory.ids.assigned(value)) { event.target.value = field.id ?? ''; setError('Choose a unique field ID starting with a letter or underscore.'); return; } renameField(field, value); }}/></label><label>Field type <select value={itemKind(field.itemSubjectRef) ?? ''} onChange={event => changeType(field, event.target.value)}><option value="" disabled>Unknown type</option>{fieldTypes.map(type => <option key={type}>{type}</option>)}</select></label></li>)}</ul><form onSubmit={addField}><label>Field ID <input value={fieldName} onChange={e => setFieldName(e.target.value)} /></label><label>Type <select value={fieldType} onChange={e => setFieldType(e.target.value)}>{fieldTypes.map(type => <option key={type}>{type}</option>)}</select></label><button>Add field</button></form></fieldset></details>
    <details><summary>Roles</summary><fieldset disabled={!features.has('user-task')}><ul>{roles.map(role => <li key={role.id}>{role.id}</li>)}</ul><form onSubmit={addRole}><label>Role key <input value={roleName} onChange={e => setRoleName(e.target.value)} /></label><button>Add role</button></form></fieldset></details>
    {messageFeature && current && flow?.$type !== eventBasedGateway && <MessageEditor
      key={current.id}
      modeler={modeler}
      selected={current as unknown as { id: string; businessObject: MessageElement }}
      definitions={definitions as MessageElement}
      fields={fields as MessageElement[]}
      files={schemaFiles}
      enabled={features.has(messageFeature) && features.has('typed-data')}
    />}
    {selectedCall && currentCall && <CallActivityEditor
      key={JSON.stringify([selectedCall.id, currentCall])}
      initial={currentCall}
      fields={new Map(fields.flatMap(field => {
        const kind = itemKind(field.itemSubjectRef);
        return field.id && kind ? [[field.id, kind] as const] : [];
      }))}
      registry={connectedRegistry}
      enabled={features.has(callCapability) && features.has('typed-data')}
      onSave={saveCall}
    />}
    {userTask && canEditParallel && <ParallelReviewForm key={JSON.stringify([userTask.id, parallel])} initial={parallel} inputs={fieldsOf('string-list')} outputs={fieldsOf('boolean-list')} roles={roles.flatMap(role => role.id ? [role.id] : [])} onSave={saveParallelReview} />}
    {selectedCall && features.has(callCapability) && features.has(errorCapability) && <button type="button" onClick={() => addErrorBoundary(selectedCall as Shape)}>Add error boundary event</button>}
    {deadlineTarget && canAddDeadline && !isParallelReview && <details open>
      <summary>Deadline</summary>
      {attached?.id ? <button type="button" onClick={() => {
        const shape = registry.get(attached.id!);
        if (shape) selectionTool.select(shape);
      }}>Edit deadline</button> : <button type="button"
        disabled={deadlineTarget.businessObject.loopCharacteristics !== undefined}
        onClick={() => addDeadline(deadlineTarget as Shape)}>Add deadline</button>}
    </details>}
    {selectedTimer && timer && <details open>
      <summary>{boundaryTimer ? 'Deadline' : 'Wait timer'}</summary>
      <label>Duration
        <input placeholder="PT48H" disabled={!canEditTimer}
          key={JSON.stringify([selectedTimer.id, timer.timeDuration?.body])}
          defaultValue={durationText(timer.timeDuration) ?? ''}
          onBlur={event => {
            const value = event.target.value.trim();
            if (!validDuration(value)) {
              event.target.setCustomValidity(invalidDuration);
              event.target.reportValidity();
              return;
            }
            if (durationText(timer.timeDuration) !== value || timer.timeDuration?.language !== expressionLanguage)
              modeling.updateModdleProperties(selectedTimer, timer, { timeDuration: makeDuration(value, timer), timeDate: undefined, timeCycle: undefined });
          }}
          onInput={event => event.currentTarget.setCustomValidity('')} />
      </label>
      {boundaryTimer && <p>Connect the timer’s outgoing Sequence Flow to the timeout path.</p>}
    </details>}
    {xorPath && <details open>
      <summary>XOR path</summary>
      <label className="default-path">
        <input type="checkbox" checked={xorPath.gateway.default === xorPath.flow}
          disabled={!features.has('xor')} onChange={event => setDefaultPath(event.target.checked)} />
        Default path
      </label>
      {xorPath.gateway.default !== xorPath.flow && <label>
        Condition expression
        <textarea key={JSON.stringify([xorPath.flow.id, xorPath.flow.conditionExpression?.body])}
          disabled={!features.has('xor') || !features.has('expressions')}
          defaultValue={xorPath.flow.conditionExpression?.body ?? ''}
          onBlur={event => saveCondition(event.target.value)} />
      </label>}
      <p>The default path has no condition. Every other path needs a Getriebe boolean expression.</p>
    </details>}
    {selectedScript && <details open>
      <summary>Script Task</summary>
      <label>Script language
        <select value={currentFormat ?? ''} disabled={availableLanguages.length === 0}
          onChange={event => modeling.updateModdleProperties(selectedScript, selectedScript.businessObject, { scriptFormat: event.target.value })}>
          <option value="" disabled>Choose a language</option>
          {unavailableFormat && <option value={currentFormat} disabled>{currentLanguage?.label ?? currentFormat} (unavailable)</option>}
          {availableLanguages.map(({ format, label }) => <option key={format} value={format}>{label}</option>)}
        </select>
      </label>
      <label>Script source
        <textarea className="script-source" key={JSON.stringify([selectedScript.id, selectedScript.businessObject.script])}
          defaultValue={selectedScript.businessObject.script ?? ''}
          onBlur={event => {
            if (event.currentTarget.value !== (selectedScript.businessObject.script ?? ''))
              modeling.updateModdleProperties(selectedScript, selectedScript.businessObject, { script: event.currentTarget.value });
          }} />
      </label>
    </details>}
    {ruleTask && <details open><summary>Decision table</summary>
      <button type="button" disabled={!features.has(decisionCapability)} onClick={event => openDecision(ruleTask, event.currentTarget)}>Edit decision table</button>
    </details>}
    {decision && <DecisionTableDialog initialXml={decision.xml} opener={decision.opener} onCancel={() => setDecision(undefined)} onApply={xml => saveDecision(decision.task, xml)} />}
    {task && <details open><summary>Selected task</summary>{task.businessObject.$type === 'bpmn:ServiceTask' && <label>Handler key <input disabled={!features.has('service-task')} key={task.id} defaultValue={String(task.businessObject.get?.('getriebe:handler') ?? task.businessObject['getriebe:handler'] ?? '')} onBlur={event => modeling.updateModdleProperties(task, task.businessObject, { 'getriebe:handler': event.target.value || undefined })}/></label>}{task.businessObject.$type === 'bpmn:UserTask' && !isParallelReview && <><label>Potential owner role <select disabled={!features.has('user-task')} value={selectedRole} onChange={e => setAssignment('role', e.target.value)}><option value="">None</option>{roles.map(role => <option key={role.id} value={role.id}>{role.id}</option>)}</select></label><label>Assigned person field <select disabled={!features.has('user-task') || !features.has('personal-assignment')} value={selectedPerson} onChange={e => setAssignment('person', e.target.value)}><option value="">None</option>{fields.filter(field => itemKind(field.itemSubjectRef) === 'string').map(field => <option key={field.id} value={field.id}>{field.id}</option>)}</select></label></>}
    {(['input', 'output'] as const).filter(direction => !isParallelReview || direction === 'input').map(direction => <div key={direction}><strong>{direction === 'input' ? 'Inputs' : 'Outputs'}</strong><ul>{(direction === 'input' ? task.businessObject.dataInputAssociations : task.businessObject.dataOutputAssociations)?.map((association, index) => <li key={index}><label>{direction === 'input' ? association.targetRef?.name ?? association.targetRef?.id : association.sourceRef?.[0]?.name ?? association.sourceRef?.[0]?.id} maps to <select disabled={!features.has('typed-data')} value={(direction === 'input' ? association.sourceRef?.[0]?.id : association.targetRef?.id) ?? ''} onChange={event => changeMapping(direction, association, event.target.value)}><option value="" disabled>Unknown field</option>{fields.map(field => <option key={field.id} value={field.id} disabled={!canMap(direction, association, field)}>{field.id}</option>)}</select></label></li>)}</ul><label>Add {direction} mapping <select disabled={!features.has('typed-data') || (direction === 'output' && !!selectedScript?.businessObject.ioSpecification?.dataOutputs?.length)} value="" onChange={e => addMapping(direction, e.target.value)}><option value="">Choose a field</option>{fields.filter(field => (!isParallelReview || !field.itemSubjectRef?.isCollection) && (!ruleTask || itemKind(field.itemSubjectRef) === (direction === 'input' ? 'decimal' : 'string-list'))).map(field => <option key={field.id} value={field.id}>{field.id}</option>)}</select></label></div>)}</details>}
    {!task && !xorPath && !selectedTimer && !messageFeature && <p>Select a task, deadline or outgoing XOR path to edit its properties.</p>}{error && <p role="alert">{error}</p>}
  </section>;
}
