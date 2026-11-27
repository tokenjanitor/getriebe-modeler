import { test, expect } from '@playwright/test';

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
  await expect(page.locator('.document')).toContainText('Untitled');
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
