import { readFile } from 'node:fs/promises';
import { test, expect } from '@playwright/test';
import { selectFlow } from './diagram';

test.skip(process.env.GETRIEBE_INTEGRATION !== '1', 'Requires an isolated configured Getriebe server');

test('signs in, validates, deploys and reloads the exact BPMN version', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Not connected', { exact: true })).toBeVisible();
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  const withoutCsrf = await page.request.post('http://127.0.0.1:5188/api/v1/model-validations', { headers: { 'Content-Type': 'application/xml' }, data: '<broken/>' });
  expect(withoutCsrf.status()).toBe(403);
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Validation: not deployable' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toContainText('order-approval');
  await page.locator('[data-element-id="reviewOrder"]').first().click();
  await page.getByLabel('Assigned person field').selectOption('requesterId');
  await expect(page.locator('.document')).toContainText('Unsaved changes');

  await selectFlow(page, 'approvedReview');
  await page.getByRole('checkbox', { name: 'Default path' }).check();
  await selectFlow(page, 'needsChanges');
  const condition = page.getByRole('textbox', { name: 'Condition expression' });
  await condition.fill('not(approved)');
  await condition.blur();
  await page.locator('.djs-shape[data-element-id="reviseOrder"]').click();
  await page.getByRole('combobox', { name: 'withdraw maps to' }).selectOption('approved');

  const models = page.getByRole('combobox', { name: 'Model', exact: true });
  await models.selectOption({ label: 'orderApproval' });
  const versions = page.getByRole('combobox', { name: 'Version', exact: true });
  await expect(versions).toBeEnabled();
  const versionOptions = versions.locator('option');
  await expect(versionOptions).not.toHaveCount(1);
  const previousCount = await versionOptions.count();

  const deployment = page.waitForRequest(request => request.url().endsWith('/api/v1/deployments') && request.method() === 'POST');
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  const submitted = (await deployment).postData();
  expect(submitted).toBeTruthy();
  await expect(page.getByText(/Deployed version/)).toBeVisible();
  await expect(page.locator('.document')).toContainText('Unsaved changes');
  await expect(page.getByRole('heading', { name: 'Validation: deployable' })).toBeVisible();
  await expect(versionOptions).toHaveCount(previousCount + 1);
  const newest = await versionOptions.last().getAttribute('value');
  expect(newest).toBeTruthy();
  await page.getByRole('combobox', { name: 'Version', exact: true }).selectOption(newest!);
  const firstDialog = page.waitForEvent('dialog');
  await page.getByRole('button', { name: 'Load version' }).click();
  await (await firstDialog).dismiss();
  await expect(page.getByRole('button', { name: 'Load version' })).toBeEnabled();
  await expect(page.locator('.document')).toContainText('Unsaved changes');
  const secondDialog = page.waitForEvent('dialog');
  await page.getByRole('button', { name: 'Load version' }).click();
  await (await secondDialog).accept();
  await expect(page.getByText('Server version loaded. Export it to save a local file.')).toBeVisible();
  const afterDownload = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const after = await readFile((await (await afterDownload).path())!, 'utf8');
  expect(after).toBe(submitted);
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('Not connected', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Last known profile for/)).toBeVisible();
});


test('rejects invalid credentials and enforces model management permission', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Username').fill('requester');
  await page.getByLabel('Password').fill('wrong-password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/Connection: /)).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveValue('');
  await page.getByLabel('Password').fill('requester');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByText(/Validation: /)).toBeVisible();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect' }).click();
});

test('shows server diagnostics with and without a diagram target', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Username').fill('admin'); await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  const source = await readFile('test/fixtures/order-approval.bpmn', 'utf8');
  const invalid = source.replace('<bpmn:userTask id="reviewOrder"', '<bpmn:manualTask id="reviewOrder"').replace('</bpmn:userTask>', '</bpmn:manualTask>').replace('structureRef="xsd:decimal"', 'structureRef="xsd:date"');
  await page.locator('input[type=file]').setInputFiles({ name: 'invalid.bpmn', mimeType: 'application/xml', buffer: Buffer.from(invalid) });
  await expect(page.locator('.document')).toContainText('invalid');
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Validation: not deployable' })).toBeVisible();
  const report = page.locator('.report');
  const shapeFinding = report.getByRole('button', { name: /reviewOrder/ }).first();
  await expect(shapeFinding).toBeVisible();
  await shapeFinding.click();
  await expect(page.locator('.djs-shape[data-element-id="reviewOrder"]')).toHaveClass(/selected/);
  const typeOnly = source.replace('structureRef="xsd:decimal"', 'structureRef="xsd:date"');
  await page.locator('input[type=file]').setInputFiles({ name: 'invalid-type.bpmn', mimeType: 'application/xml', buffer: Buffer.from(typeOnly) });
  await expect(page.locator('.document')).toContainText('invalid-type');
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(report.locator('li').filter({ hasText: 'DecimalValue' }).first()).toBeVisible();
  await expect(report.getByRole('button', { name: /DecimalValue/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Disconnect' }).click();
});

test('falls back to the last known profile when the connected server becomes unreachable', async ({ page }) => {
  await page.goto('/'); await page.getByLabel('Username').fill('admin'); await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  await page.route('**/api/v1/model-validations', route => route.abort('connectionfailed'));
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByText('Connection error', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Last known profile for endpoint/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Last known profile for endpoint/)).toBeVisible();
});
