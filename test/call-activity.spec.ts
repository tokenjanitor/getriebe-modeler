import { readFile, writeFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { exportDiagram } from './decision';

const namespace = 'urn:getriebe:modeler:call-target';
const bpmn = 'http://www.omg.org/spec/BPMN/20100524/MODEL';

async function open(page: Page, xml: string, name: string) {
  await page.locator('input[type=file]').setInputFiles({ name: `${name}.bpmn`, mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await expect(page.locator('.document')).toHaveText(name);
}

async function addCall(page: Page, name: string) {
  const xml = await readFile('test/fixtures/call-draft.bpmn', 'utf8');
  await open(page, xml.replace('urn:getriebe:modeler:call-draft', `urn:getriebe:modeler:call-${name}`), name);
  await expect(page.getByRole('button', { name: 'Create call activity', exact: true })).toBeVisible();
  await page.locator('.djs-shape[data-element-id="ReviewHere"]').click();
  await page.locator('[data-action="replace"]').click();
  await page.locator('[data-id="replace-with-call-activity"]').click();
  await expect(page.getByLabel('Target namespace')).toBeVisible();
  await expect(page.getByLabel('Profile findings')).toContainText('Enter a target namespace');
}

async function configureOffline(page: Page) {
  await page.getByLabel('Target namespace').fill(namespace);
  await page.getByLabel('Target process ID').fill('Review');
  await page.getByLabel('Import location').fill('review.bpmn');
  for (const [label, name, kind, field] of [
    ['Input', 'amount', 'decimal', 'requestAmount'],
    ['Output', 'approved', 'boolean', 'requestApproved'],
  ] as const) {
    await page.getByRole('button', { name: `Add ${label.toLowerCase()} port` }).click();
    await page.getByLabel(`${label} port name`).fill(name);
    await page.getByLabel(`${label} port type`).selectOption(kind);
    await page.getByLabel(`${label} field`).selectOption(field);
  }
  await page.getByRole('button', { name: 'Save call activity' }).click();
}

async function roundtrip(page: Page, location: string) {
  await expect(page.getByLabel('Profile findings')).not.toContainText('Enter a target namespace');
  const exported = await exportDiagram(page);
  const inspect = (xml: string) => page.evaluate(({ xml, bpmn }) => {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const call = doc.getElementsByTagNameNS(bpmn, 'callActivity')[0];
    const entry = doc.getElementsByTagNameNS(bpmn, 'import')[0];
    const [prefix, processId] = (call?.getAttribute('calledElement') ?? '').split(':');
    return {
      callId: call?.getAttribute('id'),
      namespace: call?.lookupNamespaceURI(prefix ?? ''),
      processId,
      entry: [entry?.getAttribute('namespace'), entry?.getAttribute('location'), entry?.getAttribute('importType')],
      inputs: [...(call?.getElementsByTagNameNS(bpmn, 'dataInput') ?? [])].map(port => port.getAttribute('name')),
      outputs: [...(call?.getElementsByTagNameNS(bpmn, 'dataOutput') ?? [])].map(port => port.getAttribute('name')),
      inputField: call?.getElementsByTagNameNS(bpmn, 'dataInputAssociation')[0]?.getElementsByTagNameNS(bpmn, 'sourceRef')[0]?.textContent,
      outputField: call?.getElementsByTagNameNS(bpmn, 'dataOutputAssociation')[0]?.getElementsByTagNameNS(bpmn, 'targetRef')[0]?.textContent,
    };
  }, { xml, bpmn });
  const fields = await inspect(exported);
  expect(fields).toEqual({
    callId: expect.any(String), namespace, processId: 'Review', entry: [namespace, location, bpmn],
    inputs: ['amount'], outputs: ['approved'], inputField: 'requestAmount', outputField: 'requestApproved',
  });
  await open(page, exported, 'reopened-call');
  await page.locator(`.djs-shape[data-element-id="${fields.callId}"]`).click();
  await expect(page.getByLabel('Target namespace')).toHaveValue(namespace);
  await expect(page.getByLabel('Import location')).toHaveValue(location);
  await expect(page.getByLabel('Input port type')).toHaveValue('decimal');
  await expect(page.getByLabel('Output port type')).toHaveValue('boolean');
  await expect(page.getByLabel('Input field')).toHaveValue('requestAmount');
  await expect(page.getByLabel('Output field')).toHaveValue('requestApproved');
  const reopened = await exportDiagram(page);
  expect(await inspect(reopened)).toEqual(fields);
  return reopened;
}

test('authors a native call offline and preserves its BPMN reference and bindings', async ({ page }, info) => {
  await page.goto('/');
  await addCall(page, 'offline');
  await configureOffline(page);
  const xml = await roundtrip(page, 'review.bpmn');
  await writeFile(info.outputPath('offline-call.bpmn'), xml);
});

async function post(api: APIRequestContext, origin: string, path: string, data?: object | string) {
  const csrf = await api.get(`${origin}/api/v1/session/csrf`);
  expect(csrf.ok()).toBeTruthy();
  const { csrfToken } = await csrf.json() as { csrfToken: string };
  return api.post(`${origin}/api/v1${path}`, {
    headers: { Origin: origin, 'X-CSRF-Token': csrfToken, ...(typeof data === 'string' ? { 'Content-Type': 'application/xml' } : {}) },
    ...(data === undefined ? {} : { data }),
  });
}

test('deploys and runs Call Activities authored online and offline', async ({ page, browser }, info) => {
  test.skip(process.env.GETRIEBE_INTEGRATION !== '1', 'Requires an isolated Effect server');
  await page.goto('/');
  await addCall(page, 'offline-integration');
  await configureOffline(page);
  const offline = await roundtrip(page, 'review.bpmn');
  await writeFile(info.outputPath('offline-call.bpmn'), offline);

  const origin = new URL(page.url()).origin;
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  const target = await post(page.request, origin, '/deployments', await readFile('test/fixtures/call-target.bpmn', 'utf8'));
  expect(target.status(), await target.text()).toBe(201);
  const { versionId: targetVersionId } = await target.json() as { versionId: string };
  const offlineVersion = await deployCurrent(page);

  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await addCall(page, 'online-integration');
  await page.getByLabel('Target model').selectOption({ label: `Review (${namespace})` });
  await page.getByLabel('amount maps to').selectOption('requestAmount');
  await page.getByLabel('approved maps to').selectOption('requestApproved');
  await page.getByRole('button', { name: 'Save call activity' }).click();
  const online = await roundtrip(page, 'Review.bpmn');
  await writeFile(info.outputPath('online-call.bpmn'), online);
  const onlineVersion = await deployCurrent(page);

  const requester = await browser.newContext();
  const reviewer = await browser.newContext();
  try {
    for (const [context, username] of [[requester, 'requester'], [reviewer, 'reviewer']] as const) {
      const response = await post(context.request, origin, '/login', { username, password: username });
      expect(response.ok()).toBeTruthy();
    }
    for (const [model, approved] of [[offlineVersion, false], [onlineVersion, true]] as const) {
      const start = await post(requester.request, origin, `/models/${model.modelId}/instances`, { versionId: model.versionId, data: { requestAmount: '9500' } });
      expect(start.status(), await start.text()).toBe(201);
      const { id, status } = await start.json() as { id: string; status: string };
      expect(status).toBe('active');
      const worklist = await reviewer.request.get(`${origin}/api/v1/worklist?instanceId=${id}`);
      const { items } = await worklist.json() as { items: { id: string; versionId: string }[] };
      expect(items).toHaveLength(1);
      const task = items[0]!;
      expect(task.versionId).toBe(targetVersionId);
      const claim = await post(reviewer.request, origin, `/tasks/${task.id}/claim`);
      const { currentAttempt } = await claim.json() as { currentAttempt: { id: string; inputs: object } };
      expect(currentAttempt.inputs).toEqual({ amount: '9500' });
      const result = await post(reviewer.request, origin, `/tasks/${task.id}/complete`, { attemptId: currentAttempt.id, result: { approved } });
      expect(result.ok(), await result.text()).toBeTruthy();
      const instance = await requester.request.get(`${origin}/api/v1/instances/${id}`);
      expect(await instance.json()).toMatchObject({ status: 'completed', data: { requestAmount: '9500', requestApproved: approved } });
    }
  } finally {
    await requester.close();
    await reviewer.close();
  }
});

async function deployCurrent(page: Page) {
  const pending = page.waitForResponse(response => response.url().endsWith('/api/v1/deployments') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  const response = await pending;
  expect(response.status(), await response.text()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Validation: deployable' })).toBeVisible();
  return await response.json() as { versionId: string; modelId: string };
}
