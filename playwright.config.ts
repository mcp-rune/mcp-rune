/**
 * The browser suite's one configuration (`npm run test:browser`): every view
 * proven in a real engine, before every push. The harness and the division of
 * labour with the happy-dom suite are described in `__tests__/browser/harness/`.
 *
 * It runs on the Chrome already on the machine (`channel: 'chrome'`) and never
 * downloads a browser. `MCP_RUNE_BROWSER` chooses another: a Playwright channel
 * name of an installed browser (`msedge`, `chrome-beta`; not `chromium`, which
 * is Playwright's own downloaded build) or the path of a Chrome or
 * Chromium executable (`harness/browser.ts`), and a run whose browser cannot
 * be launched fails once, before any test, saying so. There is no `webServer` and no port: the harness serves
 * every request through `page.route` and starts the framework's server on an
 * ephemeral port, so runs in parallel worktrees never collide.
 */

import { defineConfig, devices } from '@playwright/test'

import { BROWSER_OPTIONS } from './__tests__/browser/harness/browser.js'

export default defineConfig({
  testDir: '__tests__/browser',
  testMatch: '**/*.browser.spec.ts',
  outputDir: 'test-results',
  // Checks once, before any test, that the browser launches.
  globalSetup: './__tests__/browser/harness/browser.ts',
  forbidOnly: true,
  fullyParallel: true,
  reporter: process.env.CI ? 'line' : [['list']],
  use: {
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    {
      name: 'Desktop Chrome',
      use: {
        ...devices['Desktop Chrome'],
        ...BROWSER_OPTIONS,
        viewport: { width: 1280, height: 720 }
      }
    }
  ]
})
