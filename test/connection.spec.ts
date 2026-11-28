import { test, expect } from '@playwright/test';

const reduced = { implementation: { name: 'test', version: '1' }, catalog: { id: 'profile', version: '1' }, features: [
  { id: 'sequence', status: 'supported' }, { id: 'xor', status: 'supported' }, { id: 'user-task', status: 'supported' },
  { id: 'service-task', status: 'unsupported' }, { id: 'typed-data', status: 'unsupported' }, { id: 'personal-assignment', status: 'unsupported' },
] };
const validation = { deployable: false, structure: 'invalid', checkerVersion: 'test', diagnostics: [
  { severity: 'error', code: 'test-shape', message: 'Problem at start', elementId: 'StartEvent_1' },
  { severity: 'warning', code: 'test-missing', message: 'Problem without shape', elementId: 'missing' },
], behavioralChecks: [{ property: 'option-to-complete', result: 'unknown', message: 'Not proven', assumptions: ['Bounded search'], limits: { maxStates: 10 } }] };

test('applies a server profile, reports diagnostics, and keeps a scoped last-known copy after loss', async ({ page }) => {
  let offline = false;
  await page.route('**/api/v1/**', async route => {
    if (offline) { await route.abort('connectionfailed'); return; }
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' } : path.endsWith('/login') ? {} : path.endsWith('/capabilities') ? reduced : path.endsWith('/models') ? { items: [] } : path.endsWith('/model-validations') ? validation : {};
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('/');
  await page.getByLabel('Username').fill('user'); await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create service task' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Create user task' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add field' })).toBeDisabled();
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByText('option-to-complete: unknown')).toBeVisible();
  await page.getByRole('button', { name: /Problem at start/ }).click();
  await expect(page.locator('.djs-shape[data-element-id="StartEvent_1"]')).toHaveClass(/selected/);
  await expect(page.getByText('warning: Problem without shape (missing)')).toBeVisible();
  await page.getByText('General', { exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Changed start');
  await expect(page.locator('.report')).toHaveCount(0);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toContainText('order-approval');
  await page.locator('.djs-shape[data-element-id="reviewOrder"]').click();
  await expect(page.getByRole('button', { name: 'Add deadline' })).toHaveCount(0);
  offline = true;
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByText('Connection error', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Last known profile for/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Last known profile for/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Create service task' })).toHaveCount(0);
  await page.getByLabel('Same-origin API path').fill('/api/v2');
  await page.getByLabel('Username').fill('user'); await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText('Bundled default profile', { exact: true })).toBeVisible();
  await page.getByLabel('Same-origin API path').fill('/api/v1');
  await page.getByRole('button', { name: 'Forget cached profile' }).click();
  await expect(page.getByText('Bundled default profile', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Bundled default profile', { exact: true })).toBeVisible();
});

test('shows a permission error without pretending the session expired', async ({ page }) => {
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/model-validations')) { await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ title: 'Forbidden' }) }); return; }
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' } : path.endsWith('/capabilities') ? reduced : path.endsWith('/models') ? { items: [] } : {};
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('/'); await page.getByLabel('Username').fill('user'); await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  await expect(page.getByText('Validation: Forbidden')).toBeVisible();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
});

test('does not retry a deployment with an unknown outcome', async ({ page }) => {
  let attempts = 0;
  const valid = { ...validation, deployable: true, structure: 'valid', diagnostics: [] };
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/deployments')) { attempts += 1; await route.abort('connectionreset'); return; }
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' } : path.endsWith('/capabilities') ? reduced : path.endsWith('/models') ? { items: [] } : path.endsWith('/model-validations') ? valid : {};
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('/'); await page.getByLabel('Username').fill('user'); await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  await expect(page.getByText(/outcome may be unknown/)).toBeVisible();
  expect(attempts).toBe(1);
  await expect(page.getByText('Connection error', { exact: true })).toBeVisible();
});

test('detects a session that expires between actions', async ({ page }) => {
  await page.clock.install();
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/profile')) { await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ title: 'Unauthorized' }) }); return; }
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' } : path.endsWith('/capabilities') ? reduced : path.endsWith('/models') ? { items: [] } : {};
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('/'); await page.getByLabel('Username').fill('user'); await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await page.clock.runFor(15001);
  await expect(page.getByText('Session expired or not authorized', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Last known profile for/)).toBeVisible();
});

test('reports a deployment conflict without retrying', async ({ page }) => {
  let attempts = 0;
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/deployments')) { attempts += 1; await route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ title: 'Conflict' }) }); return; }
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' } : path.endsWith('/capabilities') ? reduced : path.endsWith('/models') ? { items: [] } : path.endsWith('/model-validations') ? { ...validation, deployable: true, structure: 'valid', diagnostics: [] } : {};
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
  });
  await page.goto('/'); await page.getByLabel('Username').fill('user'); await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  await page.getByRole('button', { name: 'Validate and deploy' }).click();
  await expect(page.getByText('Deployment: Conflict')).toBeVisible();
  await expect(page.getByText(/^Connected to/)).toBeVisible();
  expect(attempts).toBe(1);
});

test('blocks server operations while a selected file is still being read', async ({ page }) => {
  let validations = 0;
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/model-validations')) validations++;
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' }
      : path.endsWith('/capabilities') ? reduced
      : path.endsWith('/models') ? { items: [] }
      : path.endsWith('/model-validations') ? validation : {};
    await route.fulfill({ json: data });
  });
  await page.addInitScript(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      return new Promise(resolve => window.addEventListener('finish-file-read', () => resolve(read.call(this)), { once: true }));
    };
  });
  await page.goto('/');
  await page.getByLabel('Username').fill('user');
  await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const deploy = page.getByRole('button', { name: 'Validate and deploy' });
  await expect(deploy).toBeEnabled();
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(deploy).toBeDisabled();
  await deploy.dispatchEvent('click');
  await page.evaluate(() => window.dispatchEvent(new Event('finish-file-read')));
  await expect(page.locator('.document')).toHaveText('order-approval');
  await expect(deploy).toBeEnabled();
  expect(validations).toBe(0);
});

test('blocks a queued file change during validation and clears results on the next import', async ({ page }) => {
  let finishValidation!: () => void;
  const pending = new Promise<void>(resolve => { finishValidation = resolve; });
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/model-validations')) await pending;
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' }
      : path.endsWith('/capabilities') ? reduced
      : path.endsWith('/models') ? { items: [] }
      : path.endsWith('/model-validations') ? validation : {};
    await route.fulfill({ json: data });
  });
  await page.goto('/');
  await page.getByLabel('Username').fill('user');
  await page.getByLabel('Password').fill('password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const validate = page.getByRole('button', { name: 'Validate', exact: true });
  await validate.click();
  try {
    await expect(page.getByRole('button', { name: 'Open', exact: true })).toBeDisabled();
    await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  } finally {
    finishValidation();
  }
  await expect(page.getByText('Validation found blocking issues.')).toBeVisible();
  await expect(page.locator('.document')).toHaveText('Untitled');
  await page.locator('input[type=file]').setInputFiles('test/fixtures/order-approval.bpmn');
  await expect(page.locator('.document')).toHaveText('order-approval');
  await expect(page.locator('.report')).toHaveCount(0);
  await expect(page.getByText('Validation found blocking issues.')).toHaveCount(0);
});

test('requires a same-origin API and uses same-origin fetch mode', async ({ page }) => {
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const request = new Request(input, init);
      if (new URL(request.url).pathname.endsWith('/login')) {
        document.documentElement.dataset.loginMode = request.mode;
      }
      return send(input, init);
    };
  });
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith('/session/csrf') ? { csrfToken: 'test-token' }
      : path.endsWith('/capabilities') ? reduced
      : path.endsWith('/models') ? { items: [] } : {};
    await route.fulfill({ json: data });
  });
  await page.goto('/');
  const apiPath = page.getByLabel('Same-origin API path');
  const connect = page.getByRole('button', { name: 'Connect', exact: true });
  await apiPath.fill('https://example.invalid/api/v1');
  await page.getByLabel('Username').fill('user');
  await page.getByLabel('Password').fill('password');
  await connect.click();
  await expect(page.getByText(/API path must be an absolute same-origin path/)).toBeVisible();
  expect(await page.locator('html').getAttribute('data-login-mode')).toBeNull();
  await apiPath.fill('/api/v1/');
  await page.getByLabel('Password').fill('password');
  await connect.click();
  await expect(page.getByText(/^Connected to .*\/api\/v1$/)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-login-mode', 'same-origin');
});
