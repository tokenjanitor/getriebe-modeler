import { readFile, writeFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { selectFlow } from './diagram';

test('opens a diagram, properties and the required attribution', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create user task' })).toBeVisible();
  await expect(page.getByLabel('Properties')).toContainText('General');
  await expect(page.getByRole('link', { name: 'Powered by bpmn.io' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('exports and reopens BPMN and protects unsaved edits', async ({ page }) => {
  await page.goto('/');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const download = await downloadPromise;
  const path = await download.path();
  expect(path).not.toBeNull();
  await page.locator('input[type=file]').setInputFiles(path!);
  await expect(page.locator('.document')).not.toContainText('Unsaved changes');
  const general = page.getByText('General', { exact: true });
  await general.click();
  const name = page.getByLabel('Name', { exact: true });
  await name.fill('Order review');
  await expect(page.locator('.document')).toContainText('Unsaved changes');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(name).toHaveValue('Order review');
  await expect(page.locator('.document')).toContainText('Unsaved changes');
});

test('creates a typed field and preserves it in exported BPMN', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Field ID').fill('requesterId');
  await page.getByRole('button', { name: 'Add field' }).click();
  await expect(page.locator('.domain li input').first()).toHaveValue('requesterId');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = await (await downloadPromise).path();
  expect(path).not.toBeNull();
  const xml = await readFile(path!, 'utf8');
  expect(xml).toContain('xmlns:xsd="http://www.w3.org/2001/XMLSchema"');
  expect(xml).toContain('structureRef="xsd:string"');
  await page.locator('input[type=file]').setInputFiles(path!);
  await expect(page.locator('.domain li input').first()).toHaveValue('requesterId');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('authors a parallel review and reopens the standard BPMN bindings', async ({ page }, info) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toContainText('order-approval');
  const addField = page.locator('.domain form').filter({ has: page.getByRole('button', { name: 'Add field' }) });
  for (const [name, kind] of [['reviewKinds', 'string-list'], ['reviewVotes', 'boolean-list']] as const) {
    await addField.getByLabel('Field ID').fill(name);
    await addField.getByRole('combobox', { name: 'Type' }).selectOption(kind);
    await addField.getByRole('button', { name: 'Add field' }).click();
  }
  const shape = page.locator('.djs-shape[data-element-id="reviewOrder"]');
  // Replace the original task with its name and diagram position to author from a clean User Task.
  const firstDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const withFields = await readFile((await (await firstDownload).path())!, 'utf8');
  const previousTask = /<bpmn:userTask id="reviewOrder"[\s\S]*?<\/bpmn:userTask>/.exec(withFields)?.[0];
  expect(previousTask).toBeTruthy();
  const fixture = withFields.replace(previousTask!, '<bpmn:userTask id="reviewOrder" name="Review order" />')
    .replace(/>approved<\/bpmn:conditionExpression>/, '>all(reviewVotes)</bpmn:conditionExpression>');
  await page.locator('input[type=file]').setInputFiles({ name: 'parallel-review-draft.bpmn', mimeType: 'application/xml', buffer: Buffer.from(fixture) });
  await expect(page.locator('.document')).toHaveText('parallel-review-draft');
  await shape.click();
  const section = page.locator('details').filter({ has: page.getByText('Parallel review', { exact: true }) });
  await section.getByRole('combobox', { name: 'Input collection' }).selectOption('reviewKinds');
  await section.getByRole('combobox', { name: 'Output collection' }).selectOption('reviewVotes');
  await section.getByLabel('Item 1').fill('budget');
  await section.getByRole('combobox', { name: 'Role 1' }).selectOption('reviewer');
  await section.getByRole('button', { name: 'Add mapping' }).click();
  await section.getByLabel('Item 2').fill('einkauf');
  await section.getByRole('combobox', { name: 'Role 2' }).selectOption('requester');
  await section.getByRole('button', { name: 'Save parallel review' }).click();
  await expect(shape.locator('[data-marker="parallel"]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Add deadline' })).toHaveCount(0);

  const pendingExport = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = await (await pendingExport).path();
  const xml = await readFile(path!, 'utf8');
  expect(xml).toContain('lookup(reviewKind, "budget", "reviewer", "einkauf", "requester")');
  expect(xml).toContain('all(reviewVotes)');
  for (const tag of ['multiInstanceLoopCharacteristics', 'loopDataInputRef', 'loopDataOutputRef', 'inputDataItem', 'outputDataItem', 'resourceParameterBinding']) expect(xml).toContain(`<bpmn:${tag}`);
  await writeFile(info.outputPath('parallel-review-export.bpmn'), xml);
  if (process.env.MODELER_PARALLEL_EXPORT) await writeFile(process.env.MODELER_PARALLEL_EXPORT, xml);
  const prefixed = xml.replace('<bpmn:definitions ', '<bpmn:definitions xmlns:target="urn:getriebe:examples" ')
    .replace(/(<bpmn:loopDataInputRef>)([^<]+)/, '$1target:$2')
    .replace(/parameterRef="([^"]+)"/, 'parameterRef="target:$1"');
  await page.locator('input[type=file]').setInputFiles({ name: 'parallel-review-reopened.bpmn', mimeType: 'application/xml', buffer: Buffer.from(prefixed) });
  await expect(page.locator('.document')).toContainText('parallel-review-reopened');
  await shape.click();
  await expect(section.getByRole('combobox', { name: 'Input collection' })).toHaveValue('reviewKinds');
  await expect(section.getByRole('combobox', { name: 'Output collection' })).toHaveValue('reviewVotes');
  await expect(section.getByRole('combobox', { name: 'Role 2' })).toHaveValue('requester');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('edits role, personal assignment and task mappings in an order model', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await page.locator('[data-element-id="reviewOrder"]').first().click();
  await expect(page.getByLabel('Potential owner role')).toHaveValue('reviewer');
  await page.getByLabel('Assigned person field').selectOption('requesterId');
  await page.getByLabel('Add input mapping').selectOption('requesterId');
  const field = page.locator('.domain li input[value="requesterId"]');
  await field.fill('requesterAccount');
  await field.blur();
  await expect(page.getByLabel('Assigned person field')).toHaveValue('requesterAccount');
  await expect(page.locator('.document')).toContainText('Unsaved changes');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = await (await downloadPromise).path();
  expect(path).not.toBeNull();
  if (process.env.MODELER_TEST_EXPORT) await writeFile(process.env.MODELER_TEST_EXPORT, await readFile(path!));
  await page.locator('input[type=file]').setInputFiles(path!);
  await expect(page.locator('.document')).not.toContainText('order-approval');
  await page.locator('[data-element-id="reviewOrder"]').first().click();
  await expect(page.getByLabel('Potential owner role')).toHaveValue('reviewer');
  await expect(page.getByLabel('Assigned person field')).toHaveValue('requesterAccount');
  await expect(page.getByLabel('Assigned person field')).toHaveValue('requesterAccount');
});

test('creates a service binding and a complete task I/O specification', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Field ID').fill('amount');
  await page.getByRole('button', { name: 'Add field' }).click();
  await page.getByRole('button', { name: 'Create service task' }).click();
  await page.locator('.djs-container').click({ position: { x: 400, y: 220 } });
  // diagram-js suppresses ghost clicks for 400 ms after interactive creation.
  await page.waitForTimeout(450);
  const taskId = await page.locator('.djs-shape.selected').getAttribute('data-element-id');
  expect(taskId).toBeTruthy();
  const handler = page.getByLabel('Handler key');
  await expect(handler).toBeVisible();
  await handler.fill('calculate');
  await handler.blur();
  await page.getByLabel('Add input mapping').selectOption('amount');
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = await (await downloadPromise).path();
  const xml = await readFile(path!, 'utf8');
  expect(xml).toContain(`serviceTask id="${taskId}"`);
  expect(xml).toContain('getriebe:handler="calculate"');
  expect(xml).toContain('xmlns:getriebe="https://tokenjanitor.github.io/getriebe/bpmn/extensions/v1"');
  expect(xml).toContain('<bpmn:inputSet');
  expect(xml).toContain('<bpmn:outputSet');
  await page.locator('input[type=file]').setInputFiles(path!);
  await expect(page.locator('.document')).not.toContainText('Untitled');
  const reopened = page.locator(`.djs-shape[data-element-id="${taskId}"]`);
  if (!(await reopened.getAttribute('class'))?.includes('selected')) await reopened.locator('.djs-hit').click({ position: { x: 80, y: 65 } });
  await expect(page.locator(`.djs-shape[data-element-id="${taskId}"]`)).toHaveClass(/selected/);
  await expect(page.getByLabel('Handler key')).toHaveValue('calculate');
});

test('reports an unsupported imported task and selects it', async ({ page }) => {
  await page.goto('/');
  const source = await readFile('test/fixtures/order-approval.bpmn', 'utf8');
  const xml = source.replace('<bpmn:userTask id="reviewOrder"', '<bpmn:manualTask id="reviewOrder"').replace('</bpmn:userTask>', '</bpmn:manualTask>');
  await page.locator('input[type=file]').setInputFiles({ name: 'unsupported.bpmn', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  const finding = page.getByRole('button', { name: /ManualTask is outside/ });
  await expect(finding).toBeVisible();
  await finding.click();
  await expect(page.locator('.djs-shape[data-element-id="reviewOrder"]')).toHaveClass(/selected/);
});

test('keeps diagram controls available at a larger tablet size', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create user task' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Powered by bpmn.io' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'New', exact: true })).toBeFocused();
});


test('undo and redo preserve a complete field change', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Field ID').fill('customer');
  await page.getByRole('button', { name: 'Add field' }).click();
  await expect(page.locator('.domain li input').first()).toHaveValue('customer');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('.domain li input')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.locator('.domain li input').first()).toHaveValue('customer');
});

test('restricts palette, context pad and replacement choices', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create intermediate/boundary event' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create task', exact: true })).toHaveCount(0);
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toContainText('order-approval');
  await page.locator('[data-element-id="reviewOrder"]').first().click();
  await expect(page.getByTitle('Append task', { exact: true })).toHaveCount(0);
  await expect(page.getByTitle('Append intermediate/boundary event')).toHaveCount(0);
  await page.getByTitle('Change element', { exact: true }).click();
  await expect(page.locator('[data-id="replace-with-manual-task"]')).toHaveCount(0);
  await expect(page.locator('[data-id="replace-with-service-task"]')).toBeVisible();
});

test('creates, connects, edits and reopens an interrupting deadline', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toHaveText('order-approval');
  await page.locator('.djs-shape[data-element-id="reviewOrder"]').click();
  await page.getByRole('button', { name: 'Add deadline' }).click();
  const timer = page.locator('.djs-shape.selected');
  const timerId = await timer.getAttribute('data-element-id');
  expect(timerId).toBeTruthy();
  const duration = page.getByLabel('Duration', { exact: true });
  await expect(duration).toHaveValue('PT48H');
  await expect(page.getByRole('button', { name: /Connect exactly one outgoing timeout path/ })).toBeVisible();
  await duration.fill('PT0.5S');
  await duration.blur();
  await page.getByTitle('Connect to other element', { exact: true }).click();
  await page.locator('.djs-shape[data-element-id="reviseOrder"]').click();
  await expect(page.getByRole('button', { name: /Connect exactly one outgoing timeout path/ })).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = (await (await download).path())!;
  const xml = await readFile(path, 'utf8');
  expect(xml).toMatch(/<bpmn:boundaryEvent[^>]*attachedToRef="reviewOrder"/);
  expect(xml).toMatch(/<bpmn:timeDuration[^>]*xsi:type="bpmn:tFormalExpression"[^>]*>"PT0\.5S"<\/bpmn:timeDuration>/);
  expect(xml).toContain('language="https://tokenjanitor.github.io/getriebe/languages/expression/v1"');
  expect(xml).toContain(`sourceRef="${timerId}" targetRef="reviseOrder"`);
  await page.locator('input[type=file]').setInputFiles({ name: 'timer-roundtrip.bpmn', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.locator('.document')).toHaveText('timer-roundtrip');
  const reopened = page.locator(`.djs-shape[data-element-id="${timerId}"]`);
  await expect(async () => {
    await reopened.locator('.djs-hit').dispatchEvent('click', { button: 0, bubbles: true });
    await expect(reopened).toHaveClass(/selected/, { timeout: 300 });
  }).toPass({ timeout: 4_000 });
  await expect(duration).toHaveValue('PT0.5S');
  const invalid = xml.replace('"PT0.5S"', '"PT0S"');
  await page.locator('input[type=file]').setInputFiles({ name: 'invalid-timer.bpmn', mimeType: 'application/xml', buffer: Buffer.from(invalid) });
  const finding = page.getByRole('button', { name: /Enter a positive ISO 8601 duration/ });
  await finding.click();
  await expect(page.locator(`.djs-shape[data-element-id="${timerId}"]`)).toHaveClass(/selected/);
});

test('edits conditions and the default path of an XOR split', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toHaveText('order-approval');
  await page.locator('[data-element-id="approvedReview_label"]').click();
  const condition = page.getByRole('textbox', { name: 'Condition expression' });
  await expect(condition).toHaveValue('approved');
  await condition.fill('not(approved)');
  await condition.blur();
  const fallback = page.getByRole('checkbox', { name: 'Default path' });
  await fallback.check();
  await expect(condition).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(fallback).not.toBeChecked();
  await expect(condition).toHaveValue('not(approved)');
  await fallback.check();
  await selectFlow(page, 'needsChanges');
  await expect(fallback).not.toBeChecked();
  await condition.fill('approved');
  await condition.blur();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const xml = await readFile((await (await download).path())!, 'utf8');
  expect(xml).toMatch(/id="reviewChoice"[^>]*default="approvedReview"/);
  expect(xml).toMatch(/id="approvedReview"[^>]*\/>/);
  expect(xml).toMatch(/id="needsChanges"[^>]*>\s*<bpmn:conditionExpression[^>]*>approved<\/bpmn:conditionExpression>/);
});

test('diagnoses imported multi-instance behavior independently of standard loops', async ({ page }) => {
  await page.goto('/');
  const source = await readFile('test/fixtures/order-approval.bpmn', 'utf8');
  const xml = source.replace('</bpmn:userTask>', '<bpmn:multiInstanceLoopCharacteristics /></bpmn:userTask>');
  await page.locator('input[type=file]').setInputFiles({ name: 'multi-instance.bpmn', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.getByRole('button', { name: /Multi-instance.*reviewOrder/i })).toBeVisible();
});


test('remaps a compatible field without changing the task port', async ({ page }) => {
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toHaveText('order-approval');
  await page.locator('.djs-shape[data-element-id="reviseOrder"]').click();
  const amountOutput = page.getByRole('combobox', { name: 'amount maps to', exact: true }).last();
  await expect(amountOutput.locator('option[value="withdraw"]')).toBeDisabled();
  const withdrawal = page.getByRole('combobox', { name: 'withdraw maps to' });
  await expect(withdrawal.locator('option[value="approved"]')).toBeEnabled();
  await withdrawal.selectOption('approved');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const xml = await readFile((await (await download).path())!, 'utf8');
  expect(xml).toMatch(/<bpmn:dataOutput id="withdrawOrder"(?=[^>]*name="withdraw")(?=[^>]*itemSubjectRef="BooleanValue")/);
  expect(xml).toMatch(/<bpmn:sourceRef>withdrawOrder<\/bpmn:sourceRef>\s*<bpmn:targetRef>approved<\/bpmn:targetRef>/);
});
