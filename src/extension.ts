export const expressionLanguage = 'https://tokenjanitor.github.io/getriebe/languages/expression/v1';

export const getriebeExtension = {
  name: 'Getriebe',
  uri: 'https://tokenjanitor.github.io/getriebe/bpmn/extensions/v1',
  prefix: 'getriebe',
  xml: { tagAlias: 'lowerCase' },
  types: [
    { name: 'ServiceBinding', extends: ['bpmn:ServiceTask'], properties: [{ name: 'handler', isAttr: true, type: 'String' }] },
    { name: 'DecisionTable', superClass: ['Element'], properties: [{ name: 'xml', isBody: true, type: 'String' }] },
  ],
};
