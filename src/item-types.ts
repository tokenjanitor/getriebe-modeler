type ItemElement = {
  $parent?: ItemElement;
  $attrs?: Record<string, string>;
  structureRef?: string;
  isCollection?: boolean;
};

export const xsdNamespace = 'http://www.w3.org/2001/XMLSchema';
const scalarTypes = new Set(['string', 'boolean', 'long', 'decimal']);
export const fieldTypes = [...scalarTypes, 'string-list', 'boolean-list'];

export function itemKind(item: ItemElement | undefined): string | undefined {
  const reference = item?.structureRef;
  if (!reference) return;
  const [first, second, extra] = reference.split(':');
  if (extra !== undefined) return;
  const name = second ?? first;
  if (!name || !scalarTypes.has(name)) return;
  const attribute = second === undefined ? 'xmlns' : `xmlns:${first}`;
  for (let scope: ItemElement | undefined = item; scope; scope = scope.$parent) {
    const uri = scope.$attrs?.[attribute];
    if (uri !== undefined)
      return uri === xsdNamespace ? (item?.isCollection ? `${name}-list` : name) : undefined;
  }
}
