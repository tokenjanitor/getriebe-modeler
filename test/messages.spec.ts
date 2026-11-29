import { readFile } from 'node:fs/promises';
import { expect, type Page, test } from '@playwright/test';

const diagram = 'test/fixtures/message-order.bpmn';
const schemas = ['test/fixtures/purchase-request.xsd', 'test/fixtures/purchase-order-messages.xsd'];
const chooser = (page: Page) => page.locator('input[type=file]');

async function select(page: Page, id: string) {
  const shape = page.locator(`.djs-shape[data-element-id="${id}"]`);
  if (!(await shape.getAttribute('class'))?.split(' ').includes('selected'))
    await shape.locator('.djs-hit').first().dispatchEvent('click', { button: 0, bubbles: true });
  await expect(shape).toHaveClass(/selected/);
}

async function exportBpmn(page: Page) {
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN', exact: true }).click();
  const path = await (await downloading).path();
  if (!path) throw new Error('BPMN download has no path');
  return readFile(path, 'utf8');
}

test('opens local schemas, edits typed mappings and preserves native correlation on reopen', async ({ page }) => {
  await page.goto('/');
  for (const label of ['Create Message Start Event', 'Create Message Catch Event', 'Create Send Task', 'Create Event-Based Gateway']) {
    await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
  await chooser(page).setInputFiles(diagram);
  await select(page, 'RequestSubmittedV1');
  await expect(page.getByRole('status').filter({ hasText: 'Open purchase-request.xsd' })).toBeVisible();
  await chooser(page).setInputFiles(schemas);
  await expect(page.getByText('{urn:example:procurement}PurchaseRequestSubmitted.V1', { exact: true })).toBeVisible();
  const request = page.getByRole('combobox', { name: 'Process field for requestId', exact: true });
  await expect(request).toHaveValue('requestId');
  await expect(request.locator('option[value="amount"]')).toHaveCount(0);
  await request.selectOption('originalRequestId');
  await select(page, 'SendOrder');
  await expect(page.getByRole('combobox', { name: 'Process field for amount', exact: true })).toHaveValue('amount');
  await select(page, 'WaitForConfirmation');
  await expect(page.getByRole('combobox', { name: 'Process field for purchaseOrderId', exact: true })).toHaveValue('confirmedOrderId');
  const xml = await exportBpmn(page);
  expect(xml).toContain('eventBasedGateway');
  expect(xml).toContain('correlationPropertyRetrievalExpression');
  expect(xml).toContain('<bpmn:messageFlowRef>IssueOrder</bpmn:messageFlowRef>');
  expect(xml).toContain('$originalRequestId');
  expect(xml).toContain('location="purchase-request.xsd"');
  await chooser(page).setInputFiles([
    { name: 'reopened.bpmn', mimeType: 'application/xml', buffer: Buffer.from(xml) },
    { name: 'purchase-request.xsd', mimeType: 'application/xml', buffer: await readFile(schemas[0]!) },
    { name: 'purchase-order-messages.xsd', mimeType: 'application/xml', buffer: await readFile(schemas[1]!) },
  ]);
  await expect(page.locator('.document')).toHaveText('reopened');
  await select(page, 'RequestSubmittedV1');
  await expect(request).toHaveValue('originalRequestId');
});

test('creates a native versioned Message and import from the selected XSD type', async ({ page }) => {
  await page.goto('/');
  const draft = (await readFile(diagram, 'utf8'))
    .replace(/<bpmn:import namespace="urn:example:procurement:payloads"[\s\S]*?\/>/u, '')
    .replace(/<bpmn:startEvent id="RequestSubmittedV1">[\s\S]*?<\/bpmn:startEvent>/u,
      '<bpmn:startEvent id="RequestSubmittedV1"><bpmn:messageEventDefinition /></bpmn:startEvent>');
  await chooser(page).setInputFiles([{ name: 'draft.bpmn', mimeType: 'application/xml', buffer: Buffer.from(draft) },
    { name: 'purchase-request.xsd', mimeType: 'application/xml', buffer: await readFile(schemas[0]!) }]);
  await select(page, 'RequestSubmittedV1');
  await page.getByText('Add message', { exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Message ID' }).fill('PurchaseRequestSubmitted.V2');
  await page.getByRole('combobox', { name: 'XSD type' }).selectOption({ label: 'PurchaseRequest (purchase-request.xsd)' });
  await page.getByRole('button', { name: 'Add message', exact: true }).click();
  const amount = page.getByRole('combobox', { name: 'Process field for amount', exact: true });
  await expect(amount).toHaveValue('');
  await amount.selectOption('amount');
  const xml = await exportBpmn(page);
  expect(xml).toContain('messageRef="PurchaseRequestSubmitted.V2"');
  expect(xml).toContain('PurchaseRequestSubmitted.V2');
  expect(xml).toContain('location="purchase-request.xsd"');
  expect(xml).toContain('$amount');
});

test('validates and deploys a model edited with its attached schemas against the connected server', async ({ page }) => {
  test.skip(process.env.GETRIEBE_INTEGRATION !== '1' || process.env.GETRIEBE_MESSAGE_MODELING_TEST !== '1', 'Requires a server configured with the example message adapter');
  await page.goto('/');
  const draft = (await readFile(diagram, 'utf8'))
    .replace(/<bpmn:subConversation[\s\S]*?<\/bpmn:subConversation>/u, '')
    .replace(/<bpmn:correlationProperty id="PurchaseOrderId"[\s\S]*?<\/bpmn:correlationProperty>/u, '');
  await chooser(page).setInputFiles([
    { name: 'offline-order.bpmn', mimeType: 'application/xml', buffer: Buffer.from(draft) },
    { name: 'purchase-request.xsd', mimeType: 'application/xml', buffer: await readFile(schemas[0]!) },
    { name: 'purchase-order-messages.xsd', mimeType: 'application/xml', buffer: await readFile(schemas[1]!) },
  ]);
  await select(page, 'SendOrder');
  await page.getByText('Correlation', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Reply event' }).selectOption('ConfirmOrder');
  await page.getByRole('combobox', { name: 'Outgoing correlation field' }).selectOption('purchaseOrderId');
  await page.getByRole('combobox', { name: 'Incoming correlation field' }).selectOption('purchaseOrderId');
  await page.getByRole('button', { name: 'Save correlation' }).click();
  await expect(page.getByText('Correlation saved.')).toBeVisible();
  await select(page, 'RequestSubmittedV1');
  await page.getByRole('combobox', { name: 'Process field for requestId', exact: true }).selectOption('originalRequestId');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  const firstDeployment = page.waitForResponse(response => response.url().endsWith('/api/v1/deployments') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Validate and deploy', exact: true }).click();
  const deployed = await firstDeployment;
  expect(deployed.status()).toBe(201);
  const first: { versionNumber: number } = await deployed.json();
  await expect(page.getByText(/Deployed version/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Validation: deployable' })).toBeVisible();
  await select(page, 'RequestSubmittedV1');
  await page.getByRole('combobox', { name: 'Process field for requestId', exact: true }).selectOption('requestId');
  await page.getByRole('button', { name: 'Validate and deploy', exact: true }).click();
  const newest = first.versionNumber + 1;
  await expect(page.getByText(`Deployed version ${newest}`, { exact: false })).toBeVisible();
  await page.getByRole('combobox', { name: 'Model', exact: true }).selectOption({ label: 'PurchaseOrderApproval' });
  await page.getByRole('combobox', { name: 'Version', exact: true }).selectOption({ label: `Version ${newest}` });
  page.once('dialog', dialog => void dialog.accept());
  await page.getByRole('button', { name: 'Load version', exact: true }).click();
  await expect(page.getByText('Server version loaded. Export it to save a local file.')).toBeVisible();
  await select(page, 'RequestSubmittedV1');
  await expect(page.getByRole('combobox', { name: 'Process field for requestId', exact: true })).toHaveValue('requestId');
  await page.getByText('XSD files', { exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'purchase-request.xsd', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('purchase-request.xsd');
});
