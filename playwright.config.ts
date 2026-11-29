import { defineConfig } from '@playwright/test';
const deployedMode = !!process.env.GETRIEBE_COMPOSE_MODELER_URL;
export default defineConfig({
  testDir: './test',
  use: { baseURL: 'http://127.0.0.1:5188', browserName: 'chromium' },
  ...(deployedMode ? {} : { webServer: { command: 'npm run dev -- --port 5188 --strictPort', url: 'http://127.0.0.1:5188', reuseExistingServer: false } }),
});
