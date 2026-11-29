import { defineConfig } from '@playwright/test';
import config from './playwright.config';

if (!process.env.GETRIEBE_DEV_PROXY?.trim()) {
  throw new Error(
    'Set GETRIEBE_DEV_PROXY to an isolated Getriebe demo server before running test:integration.',
  );
}

process.env.GETRIEBE_INTEGRATION = '1';

export default defineConfig(config, { testMatch: ['**/server.spec.ts', '**/call-activity.spec.ts'] });
