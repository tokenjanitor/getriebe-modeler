import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const fixture = 'test/fixtures/embedded-subprocess.bpmn';
const shape = (page: Page, id: string) => page.locator(`.djs-shape[data-element-id="${id}"]`);

async function file(page: Page, filename: string) {
  await page.locator('input[type=file]').setInputFiles(filename);
  await expect(page.locator('.document')).toHaveText(filename.split('/').at(-1)!.replace(/\.bpmn$/u, ''));
}

async function exportBpmn(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = await (await download).path();
  expect(path).toBeTruthy();
  return readFile(path!, 'utf8');
}

test('creates and collapses an embedded Sub-Process using native BPMN tools', async ({ page }) => {
  await page.goto('/');
  const palette = page.locator('.djs-palette [data-action="create.subprocess-expanded"]');
  await expect(palette).toBeVisible();
  await palette.click();
  const diagram = page.getByLabel('BPMN diagram', { exact: true });
  await diagram.click({ position: { x: 380, y: 315 } });
  await expect(page.getByText(/A Sub-Process needs one None Start Event/)).toBeVisible();
  const xml = await exportBpmn(page);
  const id = /<bpmn:subProcess id="([^"]+)"/u.exec(xml)?.[1];
  expect(id).toBeTruthy();
  await expect(shape(page, id!)).toBeVisible();
  await page.getByRole('button', { name: /A Sub-Process needs one None Start Event/ }).click();
  await page.locator('.djs-context-pad.open [data-action="replace"]').click();
  await page.locator('.djs-popup [data-id="replace-with-collapsed-subprocess"]').click();
  await expect(page.locator('.bjs-drilldown')).toBeVisible();
  await page.locator('.bjs-drilldown').click();
  await expect(page.getByText(/Local fields/)).toBeVisible();
  const collapsed = await exportBpmn(page);
  expect(collapsed).toContain(`bpmnElement="${id}"`);
  expect(collapsed).not.toContain(`bpmnElement="${id}" isExpanded="true"`);
});

test('reopens expanded and collapsed scopes with their flows, layout and typed bindings', async ({ page }) => {
  await page.goto('/');
  await file(page, fixture);
  const findings = page.getByRole('region', { name: 'Profile findings' });
  await expect(findings.locator('button')).toHaveCount(0);
  await expect(shape(page, 'checkBudget')).toBeVisible();
  await expect(shape(page, 'archiveRound')).toBeVisible();
  await expect(page.locator('.bjs-drilldown')).toHaveCount(1);

  await shape(page, 'checkBudget').click();
  await page.getByLabel('Field ID', { exact: true }).fill('roundNote');
  await page.getByRole('button', { name: 'Add field' }).click();
  await page.getByLabel('Add input mapping').selectOption('reviewReference');
  await page.getByLabel('Add output mapping').selectOption('roundNote');
  await expect(page.getByLabel('roundNote maps to')).toHaveValue('roundNote');

  await shape(page, 'archiveRound').click();
  await page.locator('.bjs-drilldown').click();
  await expect(shape(page, 'archiveCheck')).toBeVisible();
  await shape(page, 'archiveCheck').click();
  await expect(page.getByLabel('Add input mapping').locator('option[value="roundNote"]')).toHaveCount(0);
  await page.getByLabel('Add input mapping').selectOption('reviewReference');
  await expect(findings.locator('button')).toHaveCount(0);
  const xml = await exportBpmn(page);
  expect(xml).toContain('bpmnElement="reviewRound" isExpanded="true"');
  expect(xml).toContain('bpmnElement="archiveRound"');
  expect(xml).toContain('id="archiveRoundPlane" bpmnElement="archiveRound"');
  expect(xml).toContain('id="startBudget" sourceRef="splitReviews" targetRef="checkBudget"');
  expect(xml).toContain('id="openArchive" sourceRef="archiveStart" targetRef="archiveCheck"');
  expect(xml).toContain('x="303" y="145" width="112" height="59"');
  expect(xml).toContain('<bpmn:sourceRef>reviewReference</bpmn:sourceRef>');
  expect(xml).toContain('<bpmn:targetRef>roundNote</bpmn:targetRef>');
  await page.locator('input[type=file]').setInputFiles({
    name: 'reopened.bpmn', mimeType: 'application/xml', buffer: Buffer.from(xml),
  });
  await expect(page.locator('.document')).toHaveText('reopened');
  await expect(shape(page, 'checkBudget')).toBeVisible();
  await shape(page, 'checkBudget').click();
  await expect(page.getByLabel('reviewReference maps to')).toHaveValue('reviewReference');
  await expect(page.getByLabel('roundNote maps to')).toHaveValue('roundNote');
  await page.locator('.bjs-drilldown').click();
  await shape(page, 'archiveCheck').click();
  await expect(page.getByLabel('reviewReference maps to')).toHaveValue('reviewReference');
  await expect(page.getByLabel('Add output mapping').locator('option[value="roundNote"]')).toHaveCount(0);
});

test('reports unsupported elements inside collapsed scopes', async ({ page }) => {
  await page.goto('/');
  const xml = (await readFile(fixture, 'utf8'))
    .replace('<bpmn:userTask id="archiveCheck"', '<bpmn:manualTask id="archiveCheck"')
    .replace('      </bpmn:userTask>\n      <bpmn:endEvent id="archiveEnd"', '      </bpmn:manualTask>\n      <bpmn:endEvent id="archiveEnd"');
  await page.locator('input[type=file]').setInputFiles({
    name: 'unsupported.bpmn', mimeType: 'application/xml', buffer: Buffer.from(xml),
  });
  const finding = page.getByRole('region', { name: 'Profile findings' }).getByRole('button', { name: /ManualTask is outside.*archiveCheck/ });
  await finding.click();
  await expect(shape(page, 'archiveCheck')).toHaveClass(/selected/);
  await expect(shape(page, 'archiveCheck')).toBeVisible();
});
