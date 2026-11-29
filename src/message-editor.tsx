import type BpmnModeler from 'bpmn-js/lib/Modeler';
import { type FormEvent, useState } from 'react';
import { isProcessId } from './call-reference';
import { itemKind, xsdNamespace } from './item-types';
import { type PayloadType, readXsd, type SchemaFiles } from './message-schema';

export const messageStartCapability = 'message-start';
export const correlatedMessageCapability = 'correlated-messages';
export const eventBasedCapability = 'message-or-timer';
export const messageEventDefinition = 'bpmn:MessageEventDefinition';
export const sendTask = 'bpmn:SendTask';
export const eventBasedGateway = 'bpmn:EventBasedGateway';
const startEvent = 'bpmn:StartEvent';
const catchEvent = 'bpmn:IntermediateCatchEvent';
const xpath = 'http://www.w3.org/1999/XPath';

export type MessageElement = {
  $type: string;
  $parent?: MessageElement;
  $attrs?: Record<string, string>;
  id?: string;
  name?: string;
  body?: string;
  targetNamespace?: string;
  rootElements?: MessageElement[];
  imports?: MessageElement[];
  namespace?: string;
  location?: string;
  importType?: string;
  eventDefinitions?: MessageElement[];
  messageRef?: MessageElement;
  itemRef?: MessageElement;
  itemSubjectRef?: MessageElement;
  structureRef?: string;
  isCollection?: boolean;
  dataOutputs?: MessageElement[];
  ioSpecification?: MessageElement;
  dataInputs?: MessageElement[];
  dataOutputAssociations?: MessageElement[];
  dataInputAssociations?: MessageElement[];
  assignment?: MessageElement[];
  sourceRef?: MessageElement[] | MessageElement;
  targetRef?: MessageElement;
  from?: MessageElement;
  to?: MessageElement;
  flowElements?: MessageElement[];
  conditionExpression?: unknown;
  instantiate?: boolean;
  eventGatewayType?: string;
  processRef?: MessageElement;
  participants?: MessageElement[];
  messageFlows?: MessageElement[];
  conversations?: MessageElement[];
  conversationNodes?: MessageElement[];
  messageFlowRefs?: MessageElement[];
  correlationKeys?: MessageElement[];
  correlationPropertyRef?: MessageElement[];
  correlationPropertyRetrievalExpression?: MessageElement[];
  messagePath?: MessageElement;

};

type DiagramElement = { id: string; businessObject: MessageElement };
type Factory = { create(type: string, properties?: object): MessageElement; ids: { assigned(id: string): unknown } };
type Command = { cmd: string; context: object };
type CommandStack = { execute(command: string, context: Command[]): void };

export function messageCapability(node: MessageElement | undefined): string | undefined {
  if (!node) return;
  if (node.$type === eventBasedGateway) return eventBasedCapability;
  if (node.$type === sendTask) return correlatedMessageCapability;
  if (!node.eventDefinitions?.some(definition => definition.$type === messageEventDefinition)) return;
  if (node.$type === startEvent) return messageStartCapability;
  if (node.$type === catchEvent) return correlatedMessageCapability;
}

function messageReference(node: MessageElement): MessageElement | undefined {
  return node.$type === sendTask
    ? node.messageRef
    : node.eventDefinitions?.find(({ $type }) => $type === messageEventDefinition)?.messageRef;
}

function namespaceFor(node: MessageElement, prefix: string | undefined) {
  const attribute = prefix === undefined ? 'xmlns' : `xmlns:${prefix}`;
  for (let current: MessageElement | undefined = node; current; current = current.$parent) {
    const value = current.$attrs?.[attribute];
    if (value !== undefined) return value;
  }
}

const versioned = (id: string) => isProcessId(id) && /\.V[1-9][0-9]*$/u.test(id) && !id.startsWith('.V');

function payloadOf(message: MessageElement, definitions: MessageElement, files: SchemaFiles): PayloadType {
  if (!message.id || !versioned(message.id)) throw new Error('Use a versioned Message ID such as PurchaseOrderIssued.V1.');
  const item = message.itemRef;
  const reference = item?.structureRef?.split(':');
  if (!item || !reference || reference.length > 2 || item.isCollection) throw new Error('Choose an ItemDefinition for the message payload.');
  const [prefix, local] = reference;
  const typeName = local ?? prefix;
  const namespace = namespaceFor(item, local === undefined ? undefined : prefix);
  const imports = (definitions.imports ?? []).filter(entry => entry.namespace === namespace && entry.importType === xsdNamespace);
  const location = imports[0]?.location;
  if (!namespace || imports.length !== 1 || !location) throw new Error('Add one XSD import for the message payload namespace.');
  const source = Object.hasOwn(files, location) ? files[location] : undefined;
  if (source === undefined) throw new Error(`Open ${location} with this BPMN model.`);
  const schema = readXsd(location, source);
  if (schema.error) throw new Error(schema.error);
  if (schema.namespace !== namespace) throw new Error(`${location} declares a different namespace.`);
  const payload = schema.types.find(({ name }) => name === typeName);
  if (!payload) throw new Error(`Type ${typeName} was not found in ${location}.`);
  return payload;
}

function mapField(association: MessageElement, sending: boolean) {
  const port = sending ? association.targetRef : firstSource(association);
  const property = sending ? firstSource(association) : association.targetRef;
  const expression = sending ? association.assignment?.[0]?.to : association.assignment?.[0]?.from;
  const prefix = `$${port?.id}/`;
  return property && port && expression?.body?.startsWith(prefix)
    ? { field: expression.body.slice(prefix.length), property }
    : undefined;
}
function firstSource(association: MessageElement) {
  return Array.isArray(association.sourceRef) ? association.sourceRef[0] : undefined;
}
function associations(node: MessageElement) {
  return (node.$type === sendTask ? node.dataInputAssociations : node.dataOutputAssociations) ?? [];
}

export function inspectMessage(node: MessageElement, scope: MessageElement, definitions: MessageElement, files: SchemaFiles, fields: readonly MessageElement[]): string | undefined {
  if (node.$type === eventBasedGateway) {
    const flows = (scope.flowElements ?? []).filter(element => element.$type === 'bpmn:SequenceFlow');
    const outputs = flows.filter(flow => flow.sourceRef === node);
    const targets = outputs.flatMap(flow => flow.targetRef ? [flow.targetRef] : []);
    if (node.instantiate || node.eventGatewayType && node.eventGatewayType !== 'Exclusive' ||
        flows.filter(flow => flow.targetRef === node).length !== 1 ||
        outputs.length !== 2 || outputs.some(flow => flow.conditionExpression !== undefined) ||
        !targets.some(target => target.$type === catchEvent && messageCapability(target) === correlatedMessageCapability) ||
        !targets.some(target => target.$type === catchEvent && target.eventDefinitions?.[0]?.$type === 'bpmn:TimerEventDefinition') ||
        targets.some(target => flows.filter(flow => flow.targetRef === target).length !== 1))
      return 'Connect one incoming flow and two unconditional outgoing flows to a Message Catch Event and a Timer Catch Event.';
    return;
  }
  if (node.$type === startEvent && scope.$type !== 'bpmn:Process') return 'Place a Message Start Event on the top-level process.';
  const reference = messageReference(node);
  if (!reference) return 'Choose a versioned message for this element.';
  try {
    const payload = payloadOf(reference, definitions, files);
    const sending = node.$type === sendTask;
    const mappings = new Map(associations(node).flatMap(association => {
      const mapped = mapField(association, sending);
      return mapped ? [[mapped.field, mapped.property] as const] : [];
    }));
    for (const { name, kind, required } of payload.fields) {
      const mapped = mappings.get(name);
      if (mapped && (!fields.includes(mapped) || itemKind(mapped.itemSubjectRef) !== kind))
        return `Map ${name} to a process field of type ${kind}.`;
      if (!mapped && required && sending) return `Map the required message field ${name}.`;
    }
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function claim(object: MessageElement): Command {
  return { cmd: 'id.updateClaim', context: { id: object.id, element: object, claiming: true } };
}

export function MessageEditor({ modeler, selected, definitions, files, fields, enabled }: {
  modeler: BpmnModeler; selected: DiagramElement; definitions: MessageElement;
  files: SchemaFiles; fields: readonly MessageElement[]; enabled: boolean;
}) {
  const [newId, setNewId] = useState('');
  const [newType, setNewType] = useState('');
  const [error, setError] = useState('');
  const node = selected.businessObject;
  const sending = node.$type === sendTask;
  const bound = messageReference(node);
  const messages = (definitions.rootElements ?? []).filter(entry => entry.$type === 'bpmn:Message');
  const schemas = Object.entries(files).map(([name, xml]) => readXsd(name, xml));
  const options = schemas.flatMap(schema => schema.types);
  const typeKey = (type: PayloadType) => JSON.stringify([type.location, type.name]);
  const factory = modeler.get('moddle') as Factory;
  const stack = modeler.get('commandStack') as CommandStack;
  const change = (target: MessageElement, properties: object): Command =>
    ({ cmd: 'element.updateModdleProperties', context: { element: selected, moddleElement: target, properties } });
  function create(type: string, values: object, container: MessageElement) {
    const child = factory.create(type, values);
    child.$parent = container;
    return child;
  }
  const freshId = (prefix: string) => `${prefix}_${crypto.randomUUID().replaceAll('-', '')}`;

  function setMessage(message: MessageElement, commands: Command[] = []) {
    const item = message.itemRef;
    if (!item) { setError('This message has no payload ItemDefinition.'); return; }
    const port = create(sending ? 'bpmn:DataInput' : 'bpmn:DataOutput',
      { id: freshId(sending ? 'Input' : 'Output'), itemSubjectRef: item }, node);
    commands.push(claim(port));
    if (sending) {
      const specification = create('bpmn:InputOutputSpecification', {}, node);
      port.$parent = specification;
      const input = create('bpmn:InputSet', { dataInputRefs: [port] }, specification);
      const output = create('bpmn:OutputSet', {}, specification);
      commands.push(change(specification, { dataInputs: [port], inputSets: [input], outputSets: [output] }));
      commands.push(change(node, { messageRef: message, implementation: '##unspecified', ioSpecification: specification, dataInputAssociations: [] }));
    } else {
      const definition = node.eventDefinitions?.find(entry => entry.$type === messageEventDefinition);
      if (!definition) return;
      const set = create('bpmn:OutputSet', { dataOutputRefs: [port] }, node);
      commands.push(change(definition, { messageRef: message }));
      commands.push(change(node, { dataOutputs: [port], outputSet: set, dataOutputAssociations: [] }));
    }
    stack.execute('properties-panel.multi-command-executor', commands);
    setError('');
  }

  function createMessage(event: FormEvent) {
    event.preventDefault();
    const type = options.find(option => typeKey(option) === newType);
    if (!type) { setError('Choose a type from an attached XSD file.'); return; }
    if (!versioned(newId) || factory.ids.assigned(newId)) { setError('Enter a unique versioned Message ID.'); return; }
    const imports = definitions.imports ?? [];
    const matching = imports.filter(entry => entry.namespace === type.namespace && entry.importType === xsdNamespace);
    if (matching.length > 1 || matching.some(entry => entry.location !== type.location)) {
      setError('This namespace already uses a different XSD import.');
      return;
    }
    let prefix = Object.keys(definitions.$attrs ?? {}).filter(name => name.startsWith('xmlns:'))
      .map(name => name.slice(6)).find(name => namespaceFor(definitions, name) === type.namespace);
    if (!prefix) {
      let suffix = 1;
      prefix = 'payload';
      while (namespaceFor(definitions, prefix) !== undefined) prefix = `payload${++suffix}`;
    }
    const item = create('bpmn:ItemDefinition', { id: freshId('Payload'), structureRef: `${prefix}:${type.name}` }, definitions);
    const message = create('bpmn:Message', { id: newId, itemRef: item }, definitions);
    const commands = [claim(item), claim(message), change(definitions, {
      [`xmlns:${prefix}`]: type.namespace,
      rootElements: [...(definitions.rootElements ?? []), item, message],
    })];
    if (matching.length === 0) commands.push(change(definitions, { imports: [...imports, create('bpmn:Import', {
      importType: xsdNamespace, namespace: type.namespace, location: type.location,
    }, definitions)] }));
    setMessage(message, commands);
    setNewId('');
    setNewType('');
  }

  function setBinding(name: string, selectedId: string) {
    const port = sending ? node.ioSpecification?.dataInputs?.[0] : node.dataOutputs?.[0];
    if (!port?.id) { setError('Select the message again to create its typed port.'); return; }
    const property = fields.find(({ id }) => id === selectedId);
    const retained = associations(node).filter(entry => mapField(entry, sending)?.field !== name);
    if (property?.id) {
      const association = create(sending ? 'bpmn:DataInputAssociation' : 'bpmn:DataOutputAssociation', {
        sourceRef: [sending ? property : port], targetRef: sending ? port : property,
      }, node);
      const assignment = create('bpmn:Assignment', {}, association);
      const fieldRef = `$${port.id}/${name}`;
      const propertyRef = `$${property.id}`;
      assignment.from = create('bpmn:FormalExpression', { body: sending ? propertyRef : fieldRef, language: xpath }, assignment);
      assignment.to = create('bpmn:FormalExpression', { body: sending ? fieldRef : propertyRef, language: xpath }, assignment);
      association.assignment = [assignment];
      retained.push(association);
    }
    const key = sending ? 'dataInputAssociations' : 'dataOutputAssociations';
    stack.execute('properties-panel.multi-command-executor', [change(node, { [key]: retained })]);
    setError('');
  }
  let type: PayloadType | undefined;
  let issue: string | undefined;
  if (bound) {
    try { type = payloadOf(bound, definitions, files); }
    catch (reason) { issue = reason instanceof Error ? reason.message : String(reason); }
  }
  return <details open>
    <summary>Message contract</summary>
    <fieldset disabled={!enabled}>
      <label>Message <select value={bound?.id ?? ''} onChange={event => {
        const next = messages.find(({ id }) => id === event.target.value);
        if (next) setMessage(next);
      }}><option value="" disabled>Choose a message</option>{messages.map(message =>
        <option key={message.id} value={message.id}>{message.id}</option>)}</select></label>
      {bound && <p className="qualified-message"><code>{`{${definitions.targetNamespace ?? ''}}${bound.id}`}</code></p>}
      {type && <ul aria-label="Message field bindings">{type.fields.map(({ name, kind, required }) => {
        const mapped = associations(node).map(entry => mapField(entry, sending)).find(entry => entry?.field === name);
        const available = fields.filter(field => itemKind(field.itemSubjectRef) === kind);
        return <li key={name}><label>{name} <small>{kind}{required ? ' · required' : ' · optional'}</small>
          <select value={mapped?.property.id ?? ''} aria-label={`Process field for ${name}`} onChange={event => setBinding(name, event.target.value)}>
            <option value="">Unmapped</option>
            {mapped?.property.id && !available.includes(mapped.property) && <option value={mapped.property.id} disabled>{mapped.property.id} (incompatible)</option>}
            {available.map(field => <option key={field.id} value={field.id}>{field.id}</option>)}
          </select></label></li>;
      })}</ul>}
      {options.length === 0 ? <p>Open a local XSD file to add a message contract.</p> : <details>
        <summary>Add message</summary>
        <form onSubmit={createMessage}>
          <label>Message ID <input value={newId} onChange={event => setNewId(event.target.value)} placeholder="PurchaseOrderIssued.V1" /></label>
          <label>XSD type <select value={newType} onChange={event => setNewType(event.target.value)}><option value="">Choose an XSD type</option>
            {options.map(option => <option key={typeKey(option)} value={typeKey(option)}>{option.name} ({option.location})</option>)}</select></label>
          <button type="submit">Add message</button>
        </form>
      </details>}
    </fieldset>
    {sending && bound && type && <CorrelationEditor
      key={bound.id}
      definitions={definitions}
      node={node}
      message={bound}
      schema={type}
      files={files}
      enabled={enabled}
      create={create}
      save={commands => stack.execute('properties-panel.multi-command-executor', commands)}
      change={change}
      freshId={freshId}
    />}
    {issue && <p role="status">{issue}</p>}
    {error && <p role="alert">{error}</p>}
  </details>;
}

function CorrelationEditor({ definitions, node, message, schema, files, enabled, create, change, save, freshId }: {
  definitions: MessageElement; node: MessageElement; message: MessageElement; schema: PayloadType; files: SchemaFiles; enabled: boolean;
  create(type: string, attributes: object, parent: MessageElement): MessageElement;
  change(target: MessageElement, properties: object): Command;
  save(commands: Command[]): void;
  freshId(prefix: string): string;
}) {
  const [chosen, setChosen] = useState('');
  const [sent, setSent] = useState('');
  const [received, setReceived] = useState('');
  const [notice, setNotice] = useState('');
  let process = node.$parent;
  while (process !== undefined && process.$type !== 'bpmn:Process') process = process.$parent;
  const collaboration = definitions.rootElements?.find(root => root.$type === 'bpmn:Collaboration' &&
    root.participants?.some(participant => participant.processRef === process));
  const buyer = collaboration?.participants?.find(participant => participant.processRef === process);
  const flows = collaboration?.messageFlows ?? [];
  const outgoing = flows.filter(flow => flow.sourceRef === node);
  const dispatch = outgoing[0];
  const partner = dispatch?.targetRef;
  if (!collaboration || !buyer || outgoing.length !== 1 || !dispatch || !partner ||
      partner === buyer || !collaboration.participants?.includes(partner)) return <details>
    <summary>Correlation</summary>
    <p>Connect this Send Task and its Message Catch Event to the same external participant using Message Flows.</p>
  </details>;

  const replies = flows.flatMap(flow => {
    const event = flow.targetRef;
    const reply = event && messageReference(event);
    return flow.sourceRef === partner && event?.$type === catchEvent && reply && reply !== message
      ? [{ flow, event, reply }] : [];
  });
  function includesFlow(conversation: MessageElement, flow: MessageElement): boolean {
    return conversation.messageFlowRefs?.includes(flow) === true ||
      (conversation.conversationNodes ?? []).some(child => includesFlow(child, flow));
  }
  const existing = (collaboration.conversations ?? []).find(conversation => includesFlow(conversation, dispatch) && replies.some(({ flow }) => includesFlow(conversation, flow)));
  const current = replies.find(({ flow }) => existing && includesFlow(existing, flow));
  const selection = chosen ? replies.find(({ flow }) => flow.id === chosen) : current;
  let response: PayloadType | undefined;
  try {
    if (selection) response = payloadOf(selection.reply, definitions, files);
  } catch {
    // The Message Catch Event reports its own schema diagnostic.
  }
  const key = existing?.correlationKeys?.[0];
  const property = key?.correlationPropertyRef?.[0];
  const retrievals = property?.correlationPropertyRetrievalExpression ?? [];
  const eligible = (type: PayloadType | undefined) =>
    type?.fields.filter(field => field.kind === 'string' && field.required) ?? [];
  const sentField = sent || retrievals.find(entry => entry.messageRef === message)?.messagePath?.body || '';
  const receivedField = received || retrievals.find(entry => entry.messageRef === selection?.reply)?.messagePath?.body || '';
  const valid = eligible(schema).some(field => field.name === sentField) &&
    eligible(response).some(field => field.name === receivedField);

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!selection || !valid || !collaboration || !buyer || !dispatch || !partner) return;
    const correlation = property ?? create('bpmn:CorrelationProperty', { id: freshId('Correlation') }, definitions);
    const expressions = ([[message, sentField], [selection.reply, receivedField]] as const).map(([reference, field]) => {
      const expression = create('bpmn:CorrelationPropertyRetrievalExpression', { messageRef: reference }, correlation);
      expression.messagePath = create('bpmn:FormalExpression', { body: field, language: xpath }, expression);
      return expression;
    });
    const commands = [
      change(correlation, { correlationPropertyRetrievalExpression: expressions }),
      change(dispatch, { messageRef: message }),
      change(selection.flow, { messageRef: selection.reply }),
    ];
    if (!property) commands.push(claim(correlation), change(definitions, { rootElements: [...(definitions.rootElements ?? []), correlation] }));
    const grouping = existing ?? create('bpmn:SubConversation', { id: freshId('Conversation'), name: 'Message exchange', participantRef: [buyer, partner] }, collaboration);
    const correlationKey = key ?? create('bpmn:CorrelationKey', { id: freshId('Key'), correlationPropertyRef: [correlation] }, grouping);
    if (!key) {
      commands.push(claim(correlationKey), change(grouping, { correlationKeys: [correlationKey] }));
    } else if (!property) {
      commands.push(change(correlationKey, { correlationPropertyRef: [correlation] }));
    }
    if (!existing) {
      const children = [dispatch, selection.flow].map(flow => create('bpmn:Conversation', {
        id: freshId('Conversation'), participantRef: [buyer, partner], messageFlowRefs: [flow],
      }, grouping));
      commands.push(claim(grouping), ...children.map(claim),
        change(grouping, { conversationNodes: children }),
        change(collaboration, { conversations: [...(collaboration.conversations ?? []), grouping] }));
    }
    save(commands);
    setNotice('Correlation saved.');
  }
  return <details>
    <summary>Correlation</summary>
    {replies.length === 0 ? <p>Connect a Message Catch Event for the reply.</p> :
      <form onSubmit={apply}>
        <fieldset disabled={!enabled}>
          <label>Reply event <select value={selection?.flow.id ?? ''} disabled={existing !== undefined} onChange={event => {
            setChosen(event.target.value); setReceived(''); setNotice('');
          }}>
            <option value="">Choose a Message Catch Event</option>
            {replies.map(({ flow, event }) => <option key={flow.id} value={flow.id}>{event.name ?? event.id}</option>)}
          </select></label>
          <label>Outgoing correlation field <select value={sentField} onChange={event => {
            setSent(event.target.value); setNotice('');
          }}><option value="">Choose a field</option>{eligible(schema).map(field => <option key={field.name}>{field.name}</option>)}</select></label>
          <label>Incoming correlation field <select value={receivedField} onChange={event => {
            setReceived(event.target.value); setNotice('');
          }}><option value="">Choose a field</option>{eligible(response).map(field => <option key={field.name}>{field.name}</option>)}</select></label>
          <button type="submit" disabled={!selection || !valid}>Save correlation</button>
        </fieldset>
      </form>}
    {notice && <p role="status">{notice}</p>}
  </details>;
}
