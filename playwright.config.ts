import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  outputDir: '.tmp/playwright-results',
  forbidOnly: Boolean(process.env.CI),
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: 'ru-RU',
    trace: 'retain-on-failure'
  }
});
