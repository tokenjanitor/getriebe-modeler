import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { editDecisionInputs, exportDiagram, openDecision } from './decision';

const fixture = 'test/fixtures/business-rule-task.bpmn';

test('edits the native decision table and reopens the BPMN bindings, rules and output', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create business rule task' })).toBeVisible();
  await page.locator('input[type=file]').setInputFiles(fixture);
  await expect(page.locator('.document')).toHaveText('business-rule-task');
  await editDecisionInputs(page, ['< 12000', '>= 12000']);
  await expect(page.locator('.document')).toContainText('Unsaved changes');
  await expect(page.getByRole('combobox', { name: 'amount maps to' })).toHaveValue('amount');
  await expect(page.getByRole('combobox', { name: 'reviewKinds maps to' })).toHaveValue('reviewKinds');

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  let dialog = await openDecision(page);
  await expect(dialog.locator('tbody td.input-cell').first()).toContainText('< 10000');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();

  const exported = await exportDiagram(page);
  const output = await page.evaluate((xml) => {
    const outer = new DOMParser().parseFromString(xml, 'application/xml');
    const entry = outer.getElementsByTagNameNS('https://tokenjanitor.github.io/getriebe/bpmn/extensions/v1', 'decisionTable')[0];
    const dmn = new DOMParser().parseFromString(entry?.textContent ?? '', 'application/xml');
    const ns = 'https://www.omg.org/spec/DMN/20191111/MODEL/';
    return {
      hitPolicy: dmn.getElementsByTagNameNS(ns, 'decisionTable')[0]?.getAttribute('hitPolicy') ?? 'UNIQUE',
      rules: [...dmn.getElementsByTagNameNS(ns, 'rule')].map(rule => ({
        id: rule.getAttribute('id'),
        input: rule.getElementsByTagNameNS(ns, 'inputEntry')[0]?.textContent?.trim(),
        output: rule.getElementsByTagNameNS(ns, 'outputEntry')[0]?.textContent?.trim(),
      })),
    };
  }, exported);
  expect(output).toEqual({
    hitPolicy: 'UNIQUE',
    rules: [
      { id: 'standardReviews', input: '< 12000', output: '["budget", "einkauf"]' },
      { id: 'extendedReviews', input: '>= 12000', output: '["budget", "einkauf", "compliance"]' },
    ],
  });

  await page.locator('input[type=file]').setInputFiles({ name: 'reopened.bpmn', mimeType: 'application/xml', buffer: Buffer.from(exported) });
  await expect(page.locator('.document')).toHaveText('reopened');
  dialog = await openDecision(page);
  await expect(dialog.locator('tbody td.input-cell').first()).toContainText('< 12000');
  await expect(dialog.locator('tbody td.input-cell').last()).toContainText('>= 12000');
  await expect(dialog.locator('tbody td.output-cell').last()).toContainText('["budget", "einkauf", "compliance"]');
  await expect(dialog.getByRole('link', { name: 'Powered by bpmn.io' })).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath('decision-table.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('button', { name: 'Edit decision table' })).toBeFocused();
  await expect(page.getByRole('combobox', { name: 'amount maps to' })).toHaveValue('amount');
  await expect(page.getByRole('combobox', { name: 'reviewKinds maps to' })).toHaveValue('reviewKinds');
});

test('opens a Unique one-input, one-output template for a task without a table', async ({ page }) => {
  const blank = (await readFile(fixture, 'utf8')).replace(/<bpmn:extensionElements>[\s\S]*?<\/bpmn:extensionElements>/, '');
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({ name: 'empty-decision.bpmn', mimeType: 'application/xml', buffer: Buffer.from(blank) });
  await expect(page.locator('.document')).toHaveText('empty-decision');
  const dialog = await openDecision(page);
  await expect(dialog.getByText('amount', { exact: true }).first()).toBeVisible();
  await expect(dialog.getByText('reviewKinds', { exact: true }).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.document')).toContainText('Unsaved changes');
});
