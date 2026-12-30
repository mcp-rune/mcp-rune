/**
 * The browser suite's one configuration (`npm run test:browser`): every view
 * proven in a real engine, before every push. The harness and the division of
 * labour with the happy-dom suite are described in `__tests__/browser/harness/`.
 *
 * It runs on the Chrome already on the machine (`channel: 'chrome'`) and never
 * downloads a browser. `MCP_RUNE_BROWSER` chooses another: a Playwright channel
 * name (`chromium`, `msedge`, `chrome-beta`) or the path of a Chrome or
 * Chromium executable. There is no `webServer` and no port: the harness serves
 * every request through `page.route` and starts the framework's server on an
 * ephemeral port, so runs in parallel worktrees never collide.
 */

import { defineConfig, devices } from '@playwright/test'

const browser = process.env.MCP_RUNE_BROWSER ?? 'chrome'
const isPath = browser.includes('/') || browser.includes('\\')

export default defineConfig({
  testDir: '__tests__/browser',
  testMatch: '**/*.browser.spec.ts',
  outputDir: 'test-results',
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
        ...(isPath ? { launchOptions: { executablePath: browser } } : { channel: browser }),
        viewport: { width: 1280, height: 720 }
      }
    }
  ]
})
