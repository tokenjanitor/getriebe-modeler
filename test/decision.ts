import { readFile } from 'node:fs/promises';
import { expect, type Page } from '@playwright/test';

export async function openDecision(page: Page) {
  const edit = page.getByRole('button', { name: 'Edit decision table' });
  if (!await edit.isVisible()) {
    const shape = page.locator('.djs-shape[data-element-id="determineReviews"]');
    await shape.locator('.djs-hit').first().dispatchEvent('click', { button: 0, bubbles: true });
  }
  await edit.click();
  const dialog = page.getByRole('dialog', { name: 'Decision table' });
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeEnabled();
  return dialog;
}

export async function editDecisionInputs(page: Page, expressions: readonly [string, string]) {
  const dialog = await openDecision(page);
  const inputs = dialog.locator('tbody td.input-cell');
  await expect(inputs).toHaveCount(expressions.length);
  for (const [index, expression] of expressions.entries()) {
    const cell = inputs.nth(index);
    await cell.locator('.feel-editor').click();
    await cell.locator('.cm-content').fill(expression);
  }
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
}

export async function exportDiagram(page: Page) {
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const download = await pending;
  return readFile(await download.path(), 'utf8');
}
