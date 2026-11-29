import { defineConfig } from '@playwright/test';
import config from './playwright.config';

if (!process.env.GETRIEBE_DEV_PROXY?.trim() && !process.env.GETRIEBE_COMPOSE_MODELER_URL?.trim()) {
  throw new Error(
    'Set GETRIEBE_DEV_PROXY to an isolated demo server or GETRIEBE_COMPOSE_MODELER_URL to the Compose Modeler.',
  );
}

process.env.GETRIEBE_INTEGRATION = '1';

export default defineConfig(config, { testMatch: ['**/server.spec.ts', '**/call-activity.spec.ts', '**/messages.spec.ts'] });
