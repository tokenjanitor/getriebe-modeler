import { test, expect } from '@playwright/test';

test('opens a diagram, properties and the required attribution', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create task' })).toBeVisible();
  await expect(page.getByLabel('Properties')).toContainText('General');
  await expect(page.getByRole('link', { name: 'Powered by bpmn.io' })).toBeVisible();
  expect(errors).toEqual([]);
});
