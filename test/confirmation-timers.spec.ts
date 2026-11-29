import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';

const fixture = 'test/fixtures/confirmation-timers.bpmn';
const shape = (page: Page, id: string) => page.locator(`.djs-shape[data-element-id="${id}"]`);

async function select(page: Page, id: string) {
  const target = shape(page, id);
  await expect(async () => {
    await target.locator('.djs-hit').first().dispatchEvent('click', { button: 0, bubbles: true });
    await expect(target).toHaveClass(/selected/, { timeout: 300 });
  }).toPass({ timeout: 4_000 });
}

async function openXml(page: Page, name: string, xml: string) {
  await page.locator('input[type=file]').setInputFiles({
    name: `${name}.bpmn`, mimeType: 'application/xml', buffer: Buffer.from(xml),
  });
  await expect(page.locator('.document')).toHaveText(name);
}

test('edits and round-trips native confirmation timers and Terminate End Events', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Create intermediate timer' })).toBeVisible();
  await openXml(page, 'confirmation-timers', await readFile(fixture, 'utf8'));
  const duration = page.getByLabel('Duration', { exact: true });
  await select(page, 'reminderTimer');
  await expect(duration).toHaveValue('PT30S');
  await duration.fill('PT31S');
  await duration.blur();

  await select(page, 'confirmed');
  await page.locator('.djs-context-pad.open [data-action="replace"]').click();
  await page.locator('.djs-popup [data-id="replace-with-terminate-end"]').click();

  await select(page, 'confirmation');
  await page.getByRole('button', { name: 'Add deadline' }).click();
  const timerId = await page.locator('.djs-shape.selected').getAttribute('data-element-id');
  expect(timerId).toBeTruthy();
  await expect(duration).toHaveValue('PT48H');
  await duration.fill('PT1M');
  await duration.blur();
  await page.getByTitle('Connect to other element', { exact: true }).click();
  await shape(page, 'seniorSignOff').click();
  const findings = page.getByRole('region', { name: 'Profile findings' });
  await expect(findings.getByRole('button')).toHaveCount(0);

  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const output = await (await pending).path();
  expect(output).toBeTruthy();
  const xml = await readFile(output!, 'utf8');
  expect(xml).toMatch(/<bpmn:intermediateCatchEvent id="reminderTimer"[\s\S]*?<bpmn:timeDuration[^>]*>"PT31S"<\/bpmn:timeDuration>/u);
  expect(xml).toMatch(/<bpmn:boundaryEvent[^>]*attachedToRef="confirmation"[\s\S]*?<bpmn:timeDuration[^>]*>"PT1M"<\/bpmn:timeDuration>/u);
  expect(xml).toMatch(/<bpmn:endEvent[^>]*>\s*(?:<bpmn:incoming>finishConfirmation<\/bpmn:incoming>\s*)?<bpmn:terminateEventDefinition(?: id="[^"]+")?\s*\/>/u);
  expect(xml).toMatch(/<bpmn:endEvent id="reminded"\s*\/>/u);
  expect(xml).toContain('sourceRef="reminderTimer" targetRef="sendReminder"');
  expect(xml).toContain(`sourceRef="${timerId}" targetRef="seniorSignOff"`);
  await writeFile(info.outputPath('confirmation-timers.bpmn'), xml);
  await openXml(page, 'reopened-confirmation', xml);
  await select(page, 'reminderTimer');
  await expect(duration).toHaveValue('PT31S');
  await select(page, timerId!);
  await expect(duration).toHaveValue('PT1M');
  await expect(findings.getByRole('button')).toHaveCount(0);

  const invalid = xml.replace('"PT31S"', '"PT0S"').replace('attachedToRef="confirmation"', 'attachedToRef="start"');
  await openXml(page, 'invalid-confirmation', invalid);
  await expect(findings.getByRole('button', { name: /positive ISO 8601 duration.*reminderTimer/ })).toBeVisible();
  await expect(findings.getByRole('button', { name: /Attach the timer to a User Task, embedded Sub-Process or Call Activity/ })).toBeVisible();
});

test('creates a native intermediate timer from the palette', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create intermediate timer' }).click();
  await page.getByLabel('BPMN diagram', { exact: true }).click({ position: { x: 400, y: 250 } });
  const duration = page.getByLabel('Duration', { exact: true });
  await expect(duration).toBeVisible();
  await duration.fill('PT30S');
  await duration.blur();
  await expect(page.getByRole('button', { name: /Connect one incoming and one outgoing Sequence Flow/ })).toBeVisible();
  const pending = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const xml = await readFile((await (await pending).path())!, 'utf8');
  expect(xml).toMatch(/<bpmn:intermediateCatchEvent[^>]*>\s*<bpmn:timerEventDefinition[^>]*>[\s\S]*?"PT30S"<\/bpmn:timeDuration>/u);
});
