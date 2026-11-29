import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { editDecisionInputs, exportDiagram, openDecision } from './decision';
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

const examplesDirectory = process.env.GETRIEBE_DEADLINE_EXAMPLES;
const worklistUrl = process.env.GETRIEBE_WORKLIST_ORIGIN;
const clockFile = process.env.GETRIEBE_TEST_CLOCK_FILE;
const parallelExample = process.env.GETRIEBE_PARALLEL_EXAMPLE;

async function setTime(path: string, time: number) {
  const pending = `${path}.next`;
  await writeFile(pending, String(time));
  await rename(pending, path);
}

async function post(page: Page, path: string, data: unknown) {
  const origin = new URL(page.url()).origin;
  const csrf = await page.request.get(`${origin}/api/v1/session/csrf`);
  expect(csrf.ok()).toBe(true);
  const { csrfToken } = await csrf.json() as { csrfToken: string };
  return page.request.post(`${origin}/api/v1${path}`, { headers: { Origin: origin, 'X-CSRF-Token': csrfToken }, data });
}

async function signInToWorklist(page: Page, origin: string, username: string) {
  await page.goto(origin);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill(username);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.host-a').getByRole('heading', { name: 'Worklist' })).toBeVisible();
}

test('runs the exported deadline examples from Modeler through the Worklist', async ({ page, browser }) => {
  test.skip(!examplesDirectory || !worklistUrl || !clockFile, 'Requires the deadline fixtures, Worklist origin and an isolated controllable server clock');
  const startTime = 1_800_000_000_000;
  await setTime(clockFile!, startTime);
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  expect((await post(page, '/roles', { key: 'senior-reviewer', name: 'Senior reviewer' })).status()).toBe(201);
  expect((await post(page, '/users', { username: 'senior-reviewer', password: 'senior-reviewer', roles: ['senior-reviewer'] })).status()).toBe(201);

  const models: { modelId: string; versionId: string }[] = [];
  for (const [name, duration] of [
    ['order-approval-with-deadline.bpmn', 'PT48H'],
    ['order-approval-deadline-demo.bpmn', 'PT1M'],
  ]) {
    await page.locator('input[type=file]').setInputFiles(join(examplesDirectory!, name!));
    await expect(page.locator('.document')).toHaveText(name!.replace('.bpmn', ''));
    await page.locator('.djs-shape[data-element-id="reviewOrder"]').click();
    await page.getByRole('button', { name: 'Edit deadline' }).click();
    await expect(page.getByLabel('Duration', { exact: true })).toHaveValue(duration!);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export BPMN' }).click();
    const exportPath = (await (await download).path())!;
    const exportDirectory = process.env.GETRIEBE_DEADLINE_EXPORT_DIR;
    if (exportDirectory) await copyFile(exportPath, join(exportDirectory, name!));
    const exported = await readFile(exportPath, 'utf8');
    expect(exported).toContain('attachedToRef="reviewOrder"');
    expect(exported).toContain('sourceRef="reviewDeadline" targetRef="seniorReview"');
    await page.locator('input[type=file]').setInputFiles({ name: `exported-${name}`, mimeType: 'application/xml', buffer: Buffer.from(exported) });
    await expect(page.locator('.document')).toContainText('exported-');
    const reply = page.waitForResponse(response => response.url().endsWith('/api/v1/deployments') && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Validate and deploy' }).click();
    const deployed = await reply;
    expect(deployed.status(), await deployed.text()).toBe(201);
    models.push(await deployed.json() as { modelId: string; versionId: string });
    await expect(page.getByRole('heading', { name: 'Validation: deployable' })).toBeVisible();
  }

  const requester = await browser.newPage();
  const reviewer = await browser.newPage();
  const senior = await browser.newPage();
  try {
    await Promise.all([
      signInToWorklist(requester, worklistUrl!, 'requester'),
      signInToWorklist(reviewer, worklistUrl!, 'reviewer'),
      signInToWorklist(senior, worklistUrl!, 'senior-reviewer'),
    ]);
    const ids: string[] = [];
    for (const { modelId, versionId } of models) {
      const started = await post(requester, `/models/${modelId}/instances`, { versionId, data: { amount: '23' } });
      expect(started.status(), await started.text()).toBe(201);
      ids.push((await started.json() as { id: string }).id);
    }
    const [normalId, demoId] = ids;
    const reviewerList = reviewer.locator('.host-a');
    await reviewerList.getByRole('button', { name: 'Refresh' }).click();
    const normal = reviewerList.getByRole('listitem').filter({ hasText: normalId! });
    const demo = reviewerList.getByRole('listitem').filter({ hasText: demoId! });
    await expect(normal.locator('time')).toHaveAttribute('datetime', new Date(startTime + 172_800_000).toISOString());
    await expect(demo.locator('time')).toHaveAttribute('datetime', new Date(startTime + 60_000).toISOString());
    await normal.getByRole('button', { name: 'Claim' }).click();
    await expect(normal.getByRole('button', { name: 'Release' })).toBeVisible();
    const read = await reviewer.request.get(`${new URL(worklistUrl!).origin}/api/v1/worklist?instanceId=${normalId}`);
    const { items: [normalTask] } = await read.json() as { items: [{ id: string }] };
    const detail = await reviewer.request.get(`${new URL(worklistUrl!).origin}/api/v1/tasks/${normalTask.id}`);
    const { currentAttempt } = await detail.json() as { currentAttempt: { id: string } };
    expect((await post(reviewer, `/tasks/${normalTask.id}/complete`, { attemptId: currentAttempt.id, result: { approved: true } })).status()).toBe(200);
    await reviewerList.getByRole('button', { name: 'Refresh' }).click();
    await expect(normal).toHaveCount(0);
    await demo.getByRole('button', { name: 'Claim' }).click();
    await expect(demo.getByRole('button', { name: 'Release' })).toBeVisible();
    await setTime(clockFile!, startTime + 60_000);
    await expect.poll(async () => {
      const response = await senior.request.get(`${new URL(worklistUrl!).origin}/api/v1/worklist?instanceId=${demoId}`);
      return (await response.json() as { items: { bpmnElementId: string }[] }).items.map(({ bpmnElementId }) => bpmnElementId);
    }, { timeout: 8_000 }).toEqual(['seniorReview']);
    await demo.getByRole('button', { name: 'Release' }).click();
    await expect(reviewerList.getByRole('alert')).toHaveText('The task was withdrawn at its deadline.');
    await expect(demo).toHaveCount(0);
    await senior.locator('.host-a').getByRole('button', { name: 'Refresh' }).click();
    await expect(senior.locator('.host-a').getByRole('listitem').filter({ hasText: demoId! })).toContainText('seniorReview');
  } finally {
    await Promise.all([requester.close(), reviewer.close(), senior.close()]);
  }
});

test('runs an exported order with parallel reviews, a reminder and a scope deadline', async ({ page, browser }, info) => {
  test.skip(!parallelExample || !worklistUrl || !clockFile, 'Requires the combined model, Worklist origin and controllable server clock');
  const now = 1_820_000_000_000;
  await setTime(clockFile!, now);
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  for (const [username, key] of [
    ['budget', 'budget-reviewer'], ['einkauf', 'purchasing-reviewer'],
    ['compliance', 'compliance-reviewer'], ['senior-reviewer', 'senior-reviewer'],
  ]) {
    const role = await post(page, '/roles', { key, name: key });
    expect([201, 409], await role.text()).toContain(role.status());
    const added = await post(page, '/users', { username, password: username, roles: [key] });
    expect([201, 409], await added.text()).toContain(added.status());
  }
  await page.locator('input[type=file]').setInputFiles(parallelExample!);
  const review = page.locator('.djs-shape[data-element-id="reviewOrder"]');
  await expect(review.locator('[data-marker="parallel"]')).toHaveCount(1);
  await review.click();
  await expect(page.getByRole('combobox', { name: 'Input collection' })).toHaveValue('reviewKinds');
  await expect(page.getByRole('combobox', { name: 'Output collection' })).toHaveValue('reviewVotes');
  await expect(page.getByText('Local fields (Review round)')).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Role 3' })).toHaveValue('compliance-reviewer');
  await expect(page.getByRole('button', { name: 'Add deadline' })).toHaveCount(0);
  await page.locator('.djs-shape[data-element-id="confirmationScope"] .djs-hit').first().dispatchEvent('click', { button: 0, bubbles: true });
  await page.getByRole('button', { name: 'Edit deadline' }).click();
  await expect(page.getByLabel('Duration', { exact: true })).toHaveValue('PT1M');
  const table = await openDecision(page);
  await expect(table.locator('tbody td.input-cell').first()).toContainText('< 10000');
  await expect(table.locator('tbody td.input-cell').last()).toContainText('>= 10000');
  await table.getByRole('button', { name: 'Cancel' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const xml = await readFile((await (await download).path())!, 'utf8');
  expect(xml).toContain('subProcess id="reviewRound"');
  expect(xml).toContain('scriptTask id="evaluateReview"');
  expect(xml).toContain('scriptFormat="application/vnd.getriebe.expression-v1"');
  expect(xml).toContain('<bpmn:script>all(reviewVotes)</bpmn:script>');
  expect(xml).toContain('<getriebe:decisionTable>');
  expect(xml).toContain('attachedToRef="confirmationScope"');
  expect(xml).toContain('<bpmn:intermediateCatchEvent id="confirmationReminder"');
  expect(xml).toMatch(/<bpmn:terminateEventDefinition\s*\/>/u);
  const exportFile = info.outputPath('combined-order-export.bpmn');
  await writeFile(exportFile, xml);
  if (process.env.GETRIEBE_PARALLEL_EXPORT) await writeFile(process.env.GETRIEBE_PARALLEL_EXPORT, xml);
  await page.locator('input[type=file]').setInputFiles(exportFile);
  await expect(page.locator('.document')).toHaveText('combined-order-export');
  await expect(review.locator('[data-marker="parallel"]')).toHaveCount(1);
  const response = page.waitForResponse(reply => reply.url().endsWith('/api/v1/deployments') && reply.request().method() === 'POST');
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  const deployed = await response;
  expect(deployed.status(), await deployed.text()).toBe(201);
  const { modelId, versionId } = await deployed.json() as { modelId: string; versionId: string };

  const pages = await Promise.all(Array.from({ length: 6 }, () => browser.newPage()));
  const [requester, budget, purchasing, compliance, confirmer, senior] = pages as [Page, Page, Page, Page, Page, Page];
  async function get(actor: Page, path: string) {
    return actor.request.get(`${new URL(worklistUrl!).origin}/api/v1${path}`);
  }
  async function details(id: string) {
    const reply = await get(requester, `/instances/${id}`);
    expect(reply.status(), await reply.text()).toBe(200);
    return await reply.json() as {
      status: string;
      versionId: string;
      data: { reviewKinds?: string[]; reviewVotes?: boolean[]; amount: string; approved?: boolean };
      decisionHistory: { ruleId: string; executionId: string; scopePath?: { id: string }[] }[];
      userTasks: { id: string; bpmnElementId: string; dueAt?: string; scopePath?: { id: string; bpmnElementId: string }[]; multiInstance?: { roundId: string; item: string; index: number } }[];
      serviceTasks: { bpmnElementId: string; state: string; scopePath?: { id: string; bpmnElementId: string }[] }[];
    };
  }
  function reviewKinds(tasks: Awaited<ReturnType<typeof details>>['userTasks']) {
    return tasks.map(({ multiInstance }) => {
      if (!multiInstance) throw new Error('Expected a review-round member');
      return multiInstance;
    }).sort((a, b) => a.index - b.index).map(({ item }) => item);
  }
  async function start() {
    const reply = await post(requester, `/models/${modelId}/instances`, { versionId, data: { amount: '9500' } });
    expect(reply.status(), await reply.text()).toBe(201);
    return (await reply.json() as { id: string }).id;
  }
  async function perform(actor: Page, instance: string, element: string, title: string, result: object) {
    const list = actor.locator('.host-a');
    await list.getByRole('button', { name: 'Refresh' }).click();
    const row = list.getByRole('listitem').filter({ hasText: instance }).filter({ has: actor.getByRole('heading', { name: title, exact: true }) });
    await expect(row).toBeVisible();
    if (element === 'reviewOrder') await expect(row).toContainText('Sub-Process reviewRound');
    await row.getByRole('button', { name: 'Claim' }).click();
    await expect(row.getByRole('button', { name: 'Release' })).toBeVisible();
    const current = await details(instance);
    const task = current.userTasks.find(entry => entry.bpmnElementId === element &&
      (entry.multiInstance === undefined || title === `${element} · ${entry.multiInstance.item}`));
    expect(task).toBeDefined();
    const read = await get(actor, `/tasks/${task!.id}`);
    const { currentAttempt } = await read.json() as { currentAttempt: { id: string; inputs: Record<string, unknown> } };
    const accepted = await post(actor, `/tasks/${task!.id}/complete`, { attemptId: currentAttempt.id, result });
    expect(accepted.status(), await accepted.text()).toBe(200);
    return currentAttempt.inputs;
  }

  try {
    await Promise.all(pages.map((actor, index) => signInToWorklist(actor, worklistUrl!, ['requester', 'budget', 'einkauf', 'compliance', 'reviewer', 'senior-reviewer'][index]!)));
    const two = await start();
    expect((await details(two)).decisionHistory.map(({ ruleId }) => ruleId)).toEqual(['standardReviews']);
    await perform(purchasing, two, 'reviewOrder', 'reviewOrder · einkauf', { reviewVote: true });
    const waiting = await details(two);
    expect(waiting.data.approved).toBeUndefined();
    expect(waiting.data.reviewVotes).toBeUndefined();
    expect(waiting.userTasks.map(task => task.bpmnElementId)).toEqual(['reviewOrder']);
    await perform(budget, two, 'reviewOrder', 'reviewOrder · budget', { reviewVote: true });
    await expect.poll(async () => (await details(two)).userTasks.map(task => task.bpmnElementId)).toEqual(['confirmOrder']);
    expect((await details(two)).data).toMatchObject({ approved: true });
    expect((await details(two)).data.reviewVotes).toBeUndefined();
    await perform(confirmer, two, 'confirmOrder', 'confirmOrder', {});
    expect((await details(two)).status).toBe('completed');

    const reminded = await start();
    await perform(budget, reminded, 'reviewOrder', 'reviewOrder · budget', { reviewVote: true });
    await perform(purchasing, reminded, 'reviewOrder', 'reviewOrder · einkauf', { reviewVote: true });
    const waitingConfirmation = (await details(reminded)).userTasks[0];
    expect(waitingConfirmation?.dueAt).toBe(new Date(now + 60_000).toISOString());
    expect(waitingConfirmation?.scopePath?.map(({ bpmnElementId }) => bpmnElementId)).toEqual(['confirmationScope']);
    await setTime(clockFile!, now + 29_999);
    expect((await details(reminded)).serviceTasks).toEqual([]);
    await setTime(clockFile!, now + 30_000);
    await expect.poll(async () => (await details(reminded)).serviceTasks.map(({ bpmnElementId, state }) => ({ bpmnElementId, state }))).toEqual([
      { bpmnElementId: 'sendConfirmationReminder', state: 'completed' },
    ]);
    expect((await details(reminded)).userTasks).toEqual([waitingConfirmation]);
    expect((await details(two)).serviceTasks).toEqual([]);
    await perform(confirmer, reminded, 'confirmOrder', 'confirmOrder', {});
    expect((await details(reminded)).status).toBe('completed');

    const revisedOrder = await start();
    const initial = await details(revisedOrder);
    expect(initial.versionId).toBe(versionId);
    expect(reviewKinds(initial.userTasks)).toEqual(['budget', 'einkauf']);
    expect(initial.decisionHistory.map(({ ruleId }) => ruleId)).toEqual(['standardReviews']);
    const first = initial.userTasks[0];
    const firstRound = first?.multiInstance?.roundId;
    const firstScope = first?.scopePath?.[0]?.id;
    expect(firstRound).toBeTruthy();
    expect(firstScope).toBeTruthy();
    await perform(purchasing, revisedOrder, 'reviewOrder', 'reviewOrder · einkauf', { reviewVote: false });
    expect((await details(revisedOrder)).data.reviewVotes).toBeUndefined();
    await perform(budget, revisedOrder, 'reviewOrder', 'reviewOrder · budget', { reviewVote: true });
    await expect.poll(async () => (await details(revisedOrder)).userTasks.map(task => task.bpmnElementId)).toEqual(['reviseOrder']);
    expect((await details(revisedOrder)).data.approved).toBe(false);
    expect((await details(revisedOrder)).data.reviewVotes).toBeUndefined();
    await perform(requester, revisedOrder, 'reviseOrder', 'reviseOrder', { amount: '10000' });
    const next = await details(revisedOrder);
    expect(next.versionId).toBe(versionId);
    expect(next.data.amount).toBe('10000');
    expect(reviewKinds(next.userTasks)).toEqual(['budget', 'einkauf', 'compliance']);
    expect(next.data.reviewKinds).toBeUndefined();
    expect(next.decisionHistory.map(({ ruleId }) => ruleId)).toEqual(['standardReviews', 'extendedReviews']);
    expect(next.decisionHistory[0]).toEqual(initial.decisionHistory[0]);
    expect(next.decisionHistory[1]?.executionId).not.toBe(initial.decisionHistory[0]?.executionId);
    expect(next.userTasks.every(task => task.multiInstance?.roundId !== firstRound)).toBe(true);
    const nextScope = next.userTasks[0]?.scopePath?.[0]?.id;
    expect(nextScope).toBeTruthy();
    expect(nextScope).not.toEqual(firstScope);
    expect(next.decisionHistory[1]?.scopePath?.[0]?.id).toBe(nextScope);
    expect(next.userTasks.every(task => task.scopePath?.[0]?.id === nextScope)).toBe(true);
    const secondRoundInputs = await perform(budget, revisedOrder, 'reviewOrder', 'reviewOrder · budget', { reviewVote: true });
    expect(secondRoundInputs.amount).toBe('10000');
    await perform(compliance, revisedOrder, 'reviewOrder', 'reviewOrder · compliance', { reviewVote: true });
    await perform(purchasing, revisedOrder, 'reviewOrder', 'reviewOrder · einkauf', { reviewVote: true });
    await expect.poll(async () => (await details(revisedOrder)).userTasks.map(task => task.bpmnElementId)).toEqual(['confirmOrder']);
    expect((await details(revisedOrder)).data.approved).toBe(true);
    expect((await details(revisedOrder)).data.reviewVotes).toBeUndefined();
    const originalConfirmation = (await details(revisedOrder)).userTasks[0];
    expect(originalConfirmation?.dueAt).toBe(new Date(now + 90_000).toISOString());
    const claimed = await post(confirmer, `/tasks/${originalConfirmation!.id}/claim`, undefined);
    expect(claimed.status(), await claimed.text()).toBe(200);
    await setTime(clockFile!, now + 90_000);
    await expect.poll(async () => (await details(revisedOrder)).userTasks.map(task => task.bpmnElementId)).toEqual(['seniorSignoff']);
    const escalated = await details(revisedOrder);
    expect(escalated.serviceTasks).toEqual([]);
    expect(escalated.userTasks[0]?.dueAt).toBeUndefined();
    expect(escalated.userTasks[0]?.scopePath).toBeUndefined();
    const history = await get(confirmer, `/tasks/${originalConfirmation!.id}/history`);
    expect(history.status(), await history.text()).toBe(200);
    expect(await history.json()).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ event: 'withdrawn', boundaryEventId: 'confirmationDeadline' })]),
    });
    await perform(senior, revisedOrder, 'seniorSignoff', 'seniorSignoff', {});
    const done = await details(revisedOrder);
    expect(done.status).toBe('completed');
    expect(done.decisionHistory).toEqual(next.decisionHistory);
  } finally {
    await Promise.all(pages.map(actor => actor.close()));
  }
});

test('validates and deploys the exported embedded review with the live profile', async ({ page }, info) => {
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  await expect(page.locator('.djs-palette [data-action="create.subprocess-expanded"]')).toBeVisible();
  const csrf = await page.request.get('/api/v1/session/csrf');
  expect(csrf.ok()).toBe(true);
  const { csrfToken } = await csrf.json() as { csrfToken: string };
  for (const key of ['budget-reviewer', 'purchasing-reviewer']) {
    const role = await page.request.post('/api/v1/roles', {
      headers: { 'X-CSRF-Token': csrfToken },
      data: { key, name: key },
    });
    expect([201, 409]).toContain(role.status());
  }

  await page.locator('input[type=file]').setInputFiles('test/fixtures/embedded-subprocess.bpmn');
  await expect(page.locator('.document')).toHaveText('embedded-subprocess');
  await expect(page.getByRole('region', { name: 'Profile findings' }).locator('button')).toHaveCount(0);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export BPMN' }).click();
  const path = info.outputPath('embedded-review-export.bpmn');
  await (await download).saveAs(path);
  const exported = await readFile(path, 'utf8');
  expect(exported).toContain('id="reviewRound"');
  expect(exported).toContain('id="purchasingChecked"');
  await page.locator('input[type=file]').setInputFiles(path);
  await expect(page.locator('.document')).toHaveText('embedded-review-export');
  const deployed = page.waitForResponse(response => response.url().endsWith('/deployments') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  expect((await deployed).status()).toBe(201);
  await expect(page.getByRole('heading', { name: 'Validation: deployable' })).toBeVisible();
});

const decisionExample = process.env.GETRIEBE_DECISION_EXAMPLE;

test('deploys the reopened decision-table export and uses the edited 12000 threshold', async ({ page, browser }) => {
  test.skip(!decisionExample, 'Requires the isolated server and the combined order approval fixture');
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  for (const key of ['budget-reviewer', 'purchasing-reviewer', 'compliance-reviewer', 'senior-reviewer']) {
    const reply = await post(page, '/roles', { key, name: key });
    expect([201, 409], await reply.text()).toContain(reply.status());
  }

  await page.locator('input[type=file]').setInputFiles(decisionExample!);
  await expect(page.locator('.document')).toContainText('order-approval-with-reviews-and-deadline');
  await editDecisionInputs(page, ['< 10000', '> 10000']);
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Validation: not deployable' })).toBeVisible();
  await expect(page.locator('.report').getByText(/Rule extendedReviews: Coverage has a gap/)).toBeVisible();

  await editDecisionInputs(page, ['< 12000', '>= 12000']);
  const exported = await exportDiagram(page);
  const exportPath = process.env.GETRIEBE_DECISION_EXPORT;
  if (exportPath) await writeFile(exportPath, exported);
  await page.locator('input[type=file]').setInputFiles({ name: 'decision-threshold-12000.bpmn', mimeType: 'application/xml', buffer: Buffer.from(exported) });
  await expect(page.locator('.document')).toHaveText('decision-threshold-12000');
  const dialog = await openDecision(page);
  await expect(dialog.locator('tbody td.input-cell').first()).toContainText('< 12000');
  await expect(dialog.locator('tbody td.input-cell').last()).toContainText('>= 12000');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  const pending = page.waitForResponse(response => response.url().endsWith('/api/v1/deployments') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  const deployed = await pending;
  expect(deployed.status(), await deployed.text()).toBe(201);
  const { modelId, versionId } = await deployed.json() as { modelId: string; versionId: string };

  const requester = await browser.newPage();
  try {
    const origin = new URL(page.url()).origin;
    await requester.goto(origin);
    await requester.getByLabel('Username').fill('requester');
    await requester.getByLabel('Password').fill('requester');
    await requester.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(requester.getByText(/^Connected to/)).toBeVisible();
    const started = await post(requester, '/models/' + modelId + '/instances', { versionId, data: { amount: '11000' } });
    expect(started.status(), await started.text()).toBe(201);
    const { id } = await started.json() as { id: string };
    const detail = await requester.request.get(`${origin}/api/v1/instances/${id}`);
    expect(detail.ok(), await detail.text()).toBe(true);
    const instance = await detail.json() as {
      decisionHistory: { ruleId: string }[];
      userTasks: { multiInstance: { item: string; index: number } }[];
    };
    expect(instance.decisionHistory.map(({ ruleId }) => ruleId)).toEqual(['standardReviews']);
    expect(instance.userTasks.map(({ multiInstance }) => multiInstance).sort((a, b) => a.index - b.index).map(({ item }) => item)).toEqual(['budget', 'einkauf']);
  } finally {
    await requester.close();
  }
});

const scriptExample = process.env.GETRIEBE_SCRIPT_EXAMPLE;

test('runs both native Script Task exports at their deployed versions', async ({ page, browser }, info) => {
  test.skip(!scriptExample, 'Requires the Script Task example and an isolated JavaScript-enabled Effect server');
  await page.goto('/');
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password').fill('admin');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Live profile from/)).toBeVisible();
  const requester = await browser.newPage();
  try {
    const origin = new URL(page.url()).origin;
    await requester.goto(origin);
    await requester.getByLabel('Username').fill('requester');
    await requester.getByLabel('Password').fill('requester');
    await requester.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(requester.getByText(/^Connected to/)).toBeVisible();

    for (const [name, format, script] of [
      ['getriebe-export', 'application/vnd.getriebe.expression-v1', 'all(reviewVotes)'],
      ['javascript-export', 'text/javascript', 'return inputs.reviewVotes.every(vote => vote === true);'],
    ] as const) {
      await page.locator('input[type=file]').setInputFiles(scriptExample!);
      await expect(page.locator('.document')).toHaveText('script-task-javascript');
      await page.locator('.djs-shape[data-element-id="evaluateVotes"]').click();
      await page.getByLabel('Script language').selectOption(format);
      const source = page.getByLabel('Script source');
      await source.fill(script);
      await source.blur();
      const exported = await exportDiagram(page);
      const path = info.outputPath(`${name}.bpmn`);
      await writeFile(path, exported);
      await page.locator('input[type=file]').setInputFiles(path);
      await expect(page.locator('.document')).toHaveText(name);
      await expect(page.getByRole('region', { name: 'Profile findings' }).locator('button')).toHaveCount(0);

      const deployed = page.waitForResponse(response =>
        response.url().endsWith('/deployments') && response.request().method() === 'POST',
      );
      await page.getByRole('button', { name: 'Validate and deploy' }).click();
      const reply = await deployed;
      expect(reply.status(), await reply.text()).toBe(201);
      expect(reply.request().postData()).toBe(exported);
      const { modelId, versionId } = await reply.json() as { modelId: string; versionId: string };

      for (const [reviewVotes, approved] of [[[true, true], true], [[true, false], false]] as const) {
        const start = await post(requester, `/models/${modelId}/instances`, { versionId, data: { reviewVotes } });
        expect(start.status(), await start.text()).toBe(201);
        const { id } = await start.json() as { id: string };
        const detail = await requester.request.get(`${origin}/api/v1/instances/${id}`);
        expect(detail.status()).toBe(200);
        expect(await detail.json()).toMatchObject({
          versionId, status: 'completed', data: { reviewVotes, approved }, issues: [],
        });
      }
    }
  } finally {
    await requester.close();
  }
});
