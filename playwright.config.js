// Playwright config for the no-build static game.
// Locally uses the installed Microsoft Edge by default (no browser download);
// in CI Chromium is installed with `npx playwright install chromium`.
const { defineConfig } = require('@playwright/test');

const channel = process.env.CI ? undefined : (process.env.PW_CHANNEL || 'msedge');

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 45000,
  expect: { timeout: 7000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    browserName: 'chromium',
    channel,
    headless: true,
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure'
  }
});
