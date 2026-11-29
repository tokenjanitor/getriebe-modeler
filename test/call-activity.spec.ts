import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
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

test('runs order and investment approvals from Modeler exports through a shared review version', async ({ page, browser }, info) => {
  const examples = process.env.GETRIEBE_CALL_EXAMPLES;
  test.skip(process.env.GETRIEBE_INTEGRATION !== '1' || !examples, 'Requires the shared review examples and an isolated Effect server');
  test.setTimeout(110_000);
  if (!examples) return;
  await page.goto(process.env.GETRIEBE_COMPOSE_MODELER_URL ?? '/');
  const origin = new URL(page.url()).origin;
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();

  const contexts = [await browser.newContext(), await browser.newContext(), await browser.newContext(), await browser.newContext(), await browser.newContext()];
  const [requester, budget, purchasing, compliance, senior] = contexts.map(context => context.request);
  if (!requester || !budget || !purchasing || !compliance || !senior) throw new Error('Expected five separate sessions');
  const reviewers = {
    budget: { actor: budget, role: 'budget-reviewer' },
    einkauf: { actor: purchasing, role: 'purchasing-reviewer' },
    compliance: { actor: compliance, role: 'compliance-reviewer' },
  };
  const admin = page.request;

  async function registration(actor: APIRequestContext, role: string) {
    const createdRole = await post(admin, origin, '/roles', { key: role, name: role });
    expect([201, 409]).toContain(createdRole.status());
    const username = `call-${role}-${crypto.randomUUID().slice(0, 8)}`;
    const created = await post(admin, origin, '/users', { username, password: username, roles: [role] });
    expect(created.status(), await created.text()).toBe(201);
    expect((await post(actor, origin, '/login', { username, password: username })).status()).toBe(200);
  }

  async function publish(name: string) {
    const xml = await readFile(join(examples!, `${name}.bpmn`), 'utf8');
    await open(page, xml, name);
    const exported = await exportDiagram(page);
    await writeFile(info.outputPath(`${name}.bpmn`), exported);
    await open(page, exported, `${name}-export`);
    return deployCurrent(page);
  }

  type Review = { id: string; versionId: string; bpmnElementId: string; multiInstance?: { item: string }; scopePath?: { id: string; targetVersionId?: string }[] };
  type History = { event: string; executionId: string; targetVersionId: string };
  type Instance = { status: string; data: Record<string, unknown>; userTasks: Review[]; serviceTasks: { bpmnElementId: string; state: string }[]; callHistory?: History[] };

  async function details(id: string): Promise<Instance> {
    const response = await admin.get(`${origin}/api/v1/instances/${id}`);
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }

  async function start(model: { modelId: string; versionId: string }, data: Record<string, string>) {
    const opened = await post(requester!, origin, `/models/${model.modelId}/instances`, { versionId: model.versionId, data });
    expect(opened.status(), await opened.text()).toBe(201);
    const { id, status } = await opened.json() as { id: string; status: string };
    expect(status).toBe('active');
    return id;
  }

  async function complete(actor: APIRequestContext, taskId: string, result: object, inputs?: Record<string, unknown>) {
    const claimed = await post(actor, origin, `/tasks/${taskId}/claim`);
    expect(claimed.ok(), await claimed.text()).toBeTruthy();
    const { currentAttempt } = await claimed.json() as { currentAttempt: { id: string; inputs: object } };
    if (inputs) expect(currentAttempt.inputs).toMatchObject(inputs);
    const completed = await post(actor, origin, `/tasks/${taskId}/complete`, { attemptId: currentAttempt.id, result });
    expect(completed.ok(), await completed.text()).toBeTruthy();
  }

  async function runRound(instanceId: string, targetVersionId: string, amount: string, kind: 'approve' | 'reject') {
    const current = await details(instanceId);
    const reviews = current.userTasks;
    const expected = Number(amount) >= 10000 ? ['budget', 'einkauf', 'compliance'] : ['budget', 'einkauf'];
    expect(reviews.map(task => task.multiInstance?.item).sort()).toEqual([...expected].sort());
    const [first] = reviews;
    const executionId = first?.scopePath?.[0]?.id;
    expect(executionId).toBeTruthy();
    expect(current.callHistory?.at(-1)).toMatchObject({ event: 'started', executionId, targetVersionId });
    const pending = reviews.filter(task => task.multiInstance?.item !== expected.at(-1));
    for (const review of [...pending, ...reviews.filter(task => !pending.includes(task))]) {
      const item = review.multiInstance?.item;
      if (item !== 'budget' && item !== 'einkauf' && item !== 'compliance') throw new Error('Unexpected review role');
      expect(review.scopePath?.[0]).toMatchObject({ id: executionId, targetVersionId });
      expect(review.versionId).toBe(targetVersionId);
      const actor = reviewers[item].actor;
      const visible = await actor.get(`${origin}/api/v1/worklist?instanceId=${instanceId}`);
      expect((await visible.json() as { items: Review[] }).items.map(({ id }) => id)).toEqual([review.id]);
      await complete(actor, review.id, { reviewVote: kind === 'approve' || item !== 'einkauf' }, { amount });
      if (pending.includes(review)) expect((await details(instanceId)).callHistory?.at(-1)?.event).toBe('started');
    }
    const settled = await details(instanceId);
    expect(settled.callHistory?.at(-1)).toMatchObject({ event: 'returned', executionId, targetVersionId });
    expect(settled.data).not.toHaveProperty('reviewVotes');
    return { settled, executionId, reviewIds: reviews.map(({ id }) => id) };
  }

  try {
    for (const { actor, role } of Object.values(reviewers)) await registration(actor, role);
    await registration(senior, 'senior-reviewer');
    expect((await post(requester, origin, '/login', { username: 'requester', password: 'requester' })).status()).toBe(200);
    const target = await publish('review-round');
    const order = await publish('order-approval-with-shared-review');
    const investment = await publish('investment-approval');
    const later = await publish('review-round');
    expect(later.modelId).toBe(target.modelId);
    expect(later.versionId).not.toBe(target.versionId);

    const orderId = await start(order, { orderAmount: '9500' });
    expect((await details(orderId)).data).toEqual({ orderAmount: '9500' });
    const firstOrder = await runRound(orderId, target.versionId, '9500', 'reject');
    expect(firstOrder.settled.data.approved).toBe(false);
    const revise = firstOrder.settled.userTasks.find(({ bpmnElementId }) => bpmnElementId === 'reviseOrder');
    expect(revise).toBeTruthy();
    await complete(requester, revise!.id, { amount: '10000' }, { amount: '9500' });
    const secondOrder = await runRound(orderId, target.versionId, '10000', 'approve');
    expect(secondOrder.executionId).not.toBe(firstOrder.executionId);
    expect(secondOrder.reviewIds.some(id => firstOrder.reviewIds.includes(id))).toBe(false);
    expect(secondOrder.settled.data).toEqual({ orderAmount: '10000', approved: true });
    expect(secondOrder.settled.userTasks.map(({ bpmnElementId }) => bpmnElementId)).toEqual(['confirmOrder']);

    for (const amount of ['9500', '10000']) {
      const investmentId = await start(investment, { investmentAmount: amount });
      expect(investmentId).not.toBe(orderId);
      const { settled } = await runRound(investmentId, target.versionId, amount, 'approve');
      expect(settled.status).toBe('completed');
      expect(settled.data).toEqual({ investmentAmount: amount, investmentApproved: true });
    }

    await expect.poll(async () => (await details(orderId)).serviceTasks, { timeout: 65_000, intervals: [500, 1000, 2000] })
      .toEqual([expect.objectContaining({ bpmnElementId: 'sendConfirmationReminder', state: 'completed' })]);
    await expect.poll(async () => (await details(orderId)).userTasks.map(({ bpmnElementId }) => bpmnElementId),
      { timeout: 65_000, intervals: [500, 1000, 2000] }).toEqual(['seniorSignoff']);
    const [escalated] = (await details(orderId)).userTasks;
    expect(escalated).toBeTruthy();
    await complete(senior, escalated!.id, {});
    expect((await details(orderId)).status).toBe('completed');

    const submitted = await readFile(info.outputPath('investment-approval.bpmn'), 'utf8');
    const redeployed = await post(admin, origin, '/deployments', submitted);
    expect(redeployed.status(), await redeployed.text()).toBe(201);
    const newVersion = await redeployed.json() as { versionId: string };
    const detail = await admin.get(`${origin}/api/v1/model-versions/${newVersion.versionId}`);
    expect(await detail.json()).toMatchObject({ callBindings: [{ targetVersionId: later.versionId }] });
  } finally {
    for (const context of contexts) await context.close();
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

async function openErrorProperties(page: Page) {
  const reference = page.getByLabel('Global error reference');
  if (!await reference.isVisible())
    await page.locator('[data-group-id="group-error"]').getByRole('button', { name: 'Toggle section' }).click();
  return reference;
}

async function setErrorCode(page: Page) {
  await (await openErrorProperties(page)).selectOption('create-new');
  const code = page.getByLabel('Code', { exact: true });
  await code.fill('REVIEW_NOT_AVAILABLE');
  await code.blur();
  await expect(page.getByLabel('Profile findings')).not.toContainText('Enter an explicit, nonempty error code');
}

async function inspectErrorDefinition(page: Page, xml: string, eventType: string) {
  return page.evaluate(({ xml, bpmn, eventType }) => {
    const document = new DOMParser().parseFromString(xml, 'application/xml');
    const events = [...document.getElementsByTagNameNS(bpmn, eventType)];
    const event = events.find(event => event.getElementsByTagNameNS(bpmn, 'errorEventDefinition').length > 0);
    const definition = event?.getElementsByTagNameNS(bpmn, 'errorEventDefinition')[0];
    const reference = definition?.getAttribute('errorRef');
    const local = [...document.getElementsByTagNameNS(bpmn, 'error')].find(error => error.getAttribute('id') === reference);
    return { id: event?.getAttribute('id'), reference, code: local?.getAttribute('errorCode'), attachedTo: event?.getAttribute('attachedToRef') };
  }, { xml, bpmn, eventType });
}

test('edits native BPMN Errors offline and runs the reconnected export', async ({ page, browser }, info) => {
  test.setTimeout(60000);
  await page.goto(process.env.GETRIEBE_COMPOSE_MODELER_URL ?? '/');
  const targetDraft = await readFile('test/fixtures/call-target.bpmn', 'utf8');
  const diagram = (await readFile('test/fixtures/call-draft.bpmn', 'utf8')).split('  <bpmndi:BPMNDiagram')[1]!.split('</bpmn:definitions>')[0]!;
  const targetXml = targetDraft
    .replace('  xmlns:xsd=', '  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:xsd=')
    .replace('</bpmn:definitions>', `  <bpmndi:BPMNDiagram${diagram.replace('bpmnElement="Request"', 'bpmnElement="Review"').replaceAll('ReviewHere', 'ReviewAmount')}</bpmn:definitions>`);
  await open(page, targetXml, 'error-target');
  await page.locator('.djs-shape[data-element-id="End"]').click();
  await page.locator('[data-action="replace"]').click();
  await page.locator('[data-id="replace-with-error-end"]').click();
  await setErrorCode(page);
  const throwXml = await exportDiagram(page);
  const thrown = await inspectErrorDefinition(page, throwXml, 'endEvent');
  expect(thrown).toMatchObject({ id: expect.any(String), reference: expect.any(String), code: 'REVIEW_NOT_AVAILABLE' });
  await open(page, throwXml, 'reopened-throw');
  await page.locator(`.djs-shape[data-element-id="${thrown.id}"]`).click();
  await expect(await openErrorProperties(page)).toHaveValue(thrown.reference!);
  await expect(page.getByLabel('Code', { exact: true })).toHaveValue('REVIEW_NOT_AVAILABLE');

  await addCall(page, 'error-request');
  await configureOffline(page);
  const base = await exportDiagram(page);
  await page.getByRole('button', { name: 'Add error boundary event', exact: true }).click();
  await setErrorCode(page);
  const boundaryExport = await exportDiagram(page);
  const caught = await inspectErrorDefinition(page, boundaryExport, 'boundaryEvent');
  expect(caught).toMatchObject({ id: expect.any(String), reference: expect.any(String), code: 'REVIEW_NOT_AVAILABLE', attachedTo: expect.any(String) });
  expect(caught.reference).not.toBe(thrown.reference);
  await open(page, boundaryExport, 'reopened-catch');
  await page.locator(`.djs-shape[data-element-id="${caught.id}"]`).click();
  await expect(await openErrorProperties(page)).toHaveValue(caught.reference!);
  await expect(page.getByLabel('Code', { exact: true })).toHaveValue('REVIEW_NOT_AVAILABLE');
  const diagramXml = await exportDiagram(page);
  expect(await inspectErrorDefinition(page, diagramXml, 'boundaryEvent')).toEqual(caught);
  await page.locator('.djs-context-pad.open [data-action="append.end-event"]').click();
  await expect(page.getByLabel('Profile findings')).not.toContainText('Connect one outgoing error path');
  const catchXml = await exportDiagram(page);
  await writeFile(info.outputPath('error-target.bpmn'), throwXml);
  await writeFile(info.outputPath('error-caller.bpmn'), catchXml);

  if (process.env.GETRIEBE_INTEGRATION !== '1') return;
  const origin = new URL(page.url()).origin;
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();

  const admin = page.request;
  const deploy = async (xml: string) => {
    const result = await post(admin, origin, '/deployments', xml);
    expect(result.status(), await result.text()).toBe(201);
    return result.json() as Promise<{ modelId: string; versionId: string }>;
  };
  const targetVersion = await deploy(throwXml);
  const validation = await post(admin, origin, '/model-validations', catchXml);
  expect(await validation.json()).toMatchObject({ deployable: true });
  const callerVersion = await deploy(catchXml);
  await open(page, base.replace('error-request', 'error-request-online'), 'error-request-online');
  await page.locator(`.djs-shape[data-element-id="${caught.attachedTo}"]`).click();
  await page.getByRole('button', { name: 'Add error boundary event', exact: true }).click();
  await setErrorCode(page);
  await page.locator('.djs-context-pad.open [data-action="append.end-event"]').click();
  const onlineXml = await exportDiagram(page);
  const onlineCatch = await inspectErrorDefinition(page, onlineXml, 'boundaryEvent');
  expect(onlineCatch.code).toBe('REVIEW_NOT_AVAILABLE');
  const onlineVersion = await deploy(onlineXml);
  const rejected = await post(admin, origin, '/model-validations',
    catchXml.replace('<bpmn:boundaryEvent ', '<bpmn:boundaryEvent cancelActivity="false" ').replace(' cancelActivity="true"', ''));
  expect(await rejected.json()).toMatchObject({
    deployable: false,
    diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'unsupported-error-event', elementId: caught.id })]),
  });

  const reviewer = await browser.newContext();
  try {
    expect((await post(reviewer.request, origin, '/login', { username: 'reviewer', password: 'reviewer' })).ok()).toBeTruthy();
    for (const model of [callerVersion, onlineVersion]) {
    const start = await post(admin, origin, `/models/${model.modelId}/instances`, { versionId: model.versionId, data: { requestAmount: '10' } });
    expect(start.status(), await start.text()).toBe(201);
    const { id } = await start.json() as { id: string };
    const worklist = await reviewer.request.get(`${origin}/api/v1/worklist?instanceId=${id}`);
    const { items } = await worklist.json() as { items: { id: string; versionId: string }[] };
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(item.versionId).toBe(targetVersion.versionId);
    const claim = await post(reviewer.request, origin, `/tasks/${item.id}/claim`);
    const { currentAttempt } = await claim.json() as { currentAttempt: { id: string } };
    const complete = await post(reviewer.request, origin, `/tasks/${item.id}/complete`, { attemptId: currentAttempt.id, result: { approved: true } });
    expect(complete.ok(), await complete.text()).toBeTruthy();
    const detail = await admin.get(`${origin}/api/v1/instances/${id}`);
    expect(await detail.json()).toMatchObject({
      status: 'completed', data: { requestAmount: '10' },
      modeledErrors: [expect.objectContaining({ errorCode: 'REVIEW_NOT_AVAILABLE' })],
    });
    }
  } finally {
    await reviewer.close();
  }
});
