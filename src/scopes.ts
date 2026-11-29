type ScopeElement<T> = {
  $type: string;
  $parent?: T;
  flowElements?: T[];
  properties?: T[];
  ioSpecification?: { dataInputs?: T[]; dataOutputs?: T[] };
};

export function isSubProcess(element: { $type: string } | undefined): boolean {
  return element?.$type === 'bpmn:SubProcess';
}

export function enclosingScope<T extends ScopeElement<T>>(element: T | undefined): T | undefined {
  for (let current = element; current; current = current.$parent) {
    if (current.$type === 'bpmn:Process' || isSubProcess(current)) return current;
  }
  return undefined;
}

export function localFields<T extends ScopeElement<T>>(scope: T): T[] {
  return [...(scope.properties ?? []), ...(scope.flowElements ?? []).filter(element => element.$type === 'bpmn:DataObject')];
}

export function visibleFields<T extends ScopeElement<T>>(scope: T): T[] {
  const fields: T[] = [];
  for (let current: T | undefined = scope; current; current = enclosingScope(current.$parent)) {
    fields.push(...localFields(current));
    if (current.$type === 'bpmn:Process') fields.push(...(current.ioSpecification?.dataInputs ?? []), ...(current.ioSpecification?.dataOutputs ?? []));
  }
  return fields;
}

export function* scopedElements<T extends ScopeElement<T>>(scope: T): IterableIterator<{ element: T; scope: T }> {
  for (const element of [...(scope.flowElements ?? []), ...(scope.properties ?? [])]) {
    yield { element, scope };
    if (isSubProcess(element)) yield* scopedElements(element);
  }
}
