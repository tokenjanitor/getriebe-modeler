export const scriptTask = 'bpmn:ScriptTask';

export const expressionScript = {
  format: 'application/vnd.getriebe.expression-v1',
  capability: 'script-task-expression',
  label: 'Getriebe expression',
} as const;

export const javascriptScript = {
  format: 'text/javascript',
  capability: 'script-task-javascript',
  label: 'JavaScript',
} as const;

export const scriptLanguages = [expressionScript, javascriptScript];

export function canModelScripts(features: ReadonlySet<string>) {
  return scriptLanguages.some(({ capability }) => features.has(capability));
}
