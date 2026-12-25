import { defineConfig } from '@playwright/test';

// These suites launch Chromium with SwiftShader. On hosted runners the 3D
// scenes compete for CPU time, including the frames that process touch input.
const studioSuites = /(?:studio-task-[^/]+|task-order)\.spec\.ts$/;

export default defineConfig({
  testDir: './e2e',
  outputDir: '.tmp/playwright-results',
  forbidOnly: Boolean(process.env.CI),
  projects: process.env.CI ? [
    { name: 'browser', testIgnore: studioSuites },
    {
      name: 'studio',
      testMatch: studioSuites,
      workers: 1,
      // Full desktop wheel, drag and keyboard sequences can take over three
      // minutes under SwiftShader. Keep the per-assertion deadline separate.
      timeout: 360_000,
      expect: { timeout: 20_000 },
      use: { trace: { mode: 'retain-on-failure', screenshots: false } }
    }
  ] : undefined,
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL,
    locale: 'ru-RU',
    trace: 'retain-on-failure'
  }
});
