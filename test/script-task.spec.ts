import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';
import { expressionScript, javascriptScript } from '../src/script-task';
import { exportDiagram } from './decision';

const fixture = 'test/fixtures/script-task.bpmn';
const js = 'return inputs.reviewVotes.every(vote => vote === true);';

async function connect(page: Page, javascriptEnabled: boolean) {
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const features = ['sequence', 'typed-data', 'user-task', expressionScript.capability].map(id => ({ id, status: 'supported' }));
    features.push({ id: javascriptScript.capability, status: javascriptEnabled ? 'supported' : 'unsupported' });
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' }
      : path.endsWith('/capabilities') ? { implementation: { name: 'test', version: '1' }, catalog: { id: 'profile', version: '1' }, features }
      : path.endsWith('/models') ? { items: [] } : {};
    await route.fulfill({ json: data });
  });
  await page.goto('/');
  await page.getByLabel('Username').fill('user');
  await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
}

async function openTask(page: Page, name: string, xml?: string) {
  await page.locator('input[type=file]').setInputFiles(xml === undefined ? fixture : {
    name: `${name}.bpmn`, mimeType: 'application/xml', buffer: Buffer.from(xml),
  });
  await expect(page.locator('.document')).toHaveText(name);
  await page.locator('.djs-shape[data-element-id="evaluateVotes"]').click();
}

async function exportTask(page: Page) {
  const xml = await exportDiagram(page);
  const task = await page.evaluate((source) => {
    const document = new DOMParser().parseFromString(source, 'application/xml');
    const ns = 'http://www.omg.org/spec/BPMN/20100524/MODEL';
    const task = document.getElementsByTagNameNS(ns, 'scriptTask')[0];
    function child(parent: Element | undefined, tag: string) {
      return parent?.getElementsByTagNameNS(ns, tag)[0];
    }
    return {
      format: task?.getAttribute('scriptFormat'),
      script: child(task, 'script')?.textContent,
      input: child(task, 'dataInput')?.getAttribute('name'),
      output: child(task, 'dataOutput')?.getAttribute('name'),
      source: child(child(task, 'dataInputAssociation'), 'sourceRef')?.textContent,
      target: child(child(task, 'dataOutputAssociation'), 'targetRef')?.textContent,
    };
  }, xml);
  return { xml, task };
}

test('edits and reopens native Script Tasks with both language formats and typed mappings', async ({ page }, info) => {
  await connect(page, true);
  await expect(page.getByRole('button', { name: 'Create script task' })).toBeVisible();
  await openTask(page, 'script-task');
  const language = page.getByLabel('Script language');
  const source = page.getByLabel('Script source');
  await expect(language).toHaveValue(expressionScript.format);
  await expect(language.getByRole('option', { name: 'JavaScript', exact: true })).toBeEnabled();
  await expect(page.getByLabel('Add output mapping')).toBeDisabled();
  await page.getByLabel('reviewVotes maps to').selectOption('alternateVotes');
  const bindings = { input: 'reviewVotes', output: 'approval', source: 'alternateVotes', target: 'approved' };
  const expression = await exportTask(page);
  expect(expression.task).toEqual({ ...bindings, format: expressionScript.format, script: 'all(reviewVotes)' });
  await openTask(page, 'reopened-expression', expression.xml);
  await expect(source).toHaveValue('all(reviewVotes)');
  await expect(page.getByLabel('reviewVotes maps to')).toHaveValue('alternateVotes');
  await language.selectOption(javascriptScript.format);
  const edited = `// evaluate the votes\n${js}`;
  await source.fill(edited);
  await source.blur();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(source).toHaveValue('all(reviewVotes)');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(source).toHaveValue(edited);

  const javascript = await exportTask(page);
  expect(javascript.task).toEqual({ ...bindings, format: javascriptScript.format, script: edited });
  await openTask(page, 'reopened-javascript', javascript.xml);
  await expect(language).toHaveValue(javascriptScript.format);
  await expect(source).toHaveValue(edited);
  await expect(page.getByLabel('approval maps to')).toHaveValue('approved');
  await page.getByRole('complementary', { name: 'Properties' }).screenshot({ path: info.outputPath('script-task-properties.png') });
});

test('keeps a disabled JavaScript task editable and offers supported languages on new tasks', async ({ page }) => {
  await connect(page, false);
  const original = (await readFile(fixture, 'utf8'))
    .replace(expressionScript.format, javascriptScript.format)
    .replace('all(reviewVotes)', js);
  await openTask(page, 'disabled-javascript', original);
  const finding = page.getByRole('button', { name: 'Required capability unavailable: script-task-javascript. (evaluateVotes)' });
  await expect(finding).toBeVisible();
  await finding.click();
  await expect(page.getByLabel('Script source')).toHaveValue(js);
  await expect(page.getByLabel('Script language')).toHaveValue(javascriptScript.format);
  await expect(page.getByRole('option', { name: 'JavaScript (unavailable)' })).toBeDisabled();
  const exported = await exportTask(page);
  expect(exported.task).toEqual({
    format: javascriptScript.format, script: js, input: 'reviewVotes', output: 'approval', source: 'votes', target: 'approved',
  });

  await page.locator('.djs-shape[data-element-id="submitVotes"]').click();
  await page.getByTitle('Change element', { exact: true }).click();
  await page.locator('[data-id="replace-with-script-task"]').click();
  const language = page.getByLabel('Script language');
  await expect(language.getByRole('option', { name: 'Getriebe expression' })).toBeEnabled();
  await expect(language.getByRole('option', { name: /JavaScript/ })).toHaveCount(0);
  await language.selectOption(expressionScript.format);
  await page.getByLabel('Add input mapping').selectOption('votes');
  await page.getByLabel('Add output mapping').selectOption('approved');
  await expect(page.getByLabel('Add output mapping')).toBeDisabled();
  await expect(page.getByLabel('votes maps to')).toHaveValue('votes');
  await expect(page.getByLabel('approved maps to')).toHaveValue('approved');
});
