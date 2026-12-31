/**
 * The browser the suite runs on: the Chrome already on the machine, or the
 * one `MCP_RUNE_BROWSER` names, an installed browser's channel (`chrome`, `msedge`,
 * `chrome-beta`; not `chromium`, Playwright's own downloaded build) or the path of a Chrome or Chromium executable. The suite
 * never downloads a browser.
 */

import { chromium } from '@playwright/test'

const browser = process.env.MCP_RUNE_BROWSER ?? 'chrome'
const isPath = browser.includes('/') || browser.includes('\\')

/** The project options that launch it. */
export const BROWSER_OPTIONS = isPath
  ? { launchOptions: { executablePath: browser } }
  : { channel: browser }

/**
 * The configuration's global set-up: launch the browser once before any test,
 * and when it cannot be launched, fail the run with one message saying how
 * to choose another, rather than an error per test.
 */
export default async function checkBrowser(): Promise<void> {
  try {
    const launched = await chromium.launch(
      isPath ? { executablePath: browser } : { channel: browser }
    )
    await launched.close()
  } catch (error) {
    const which = isPath ? `the executable ${browser}` : `the browser channel "${browser}"`
    const reason = String((error as Error).message ?? error).split('\n')[0]
    const failure = new Error(
      `The browser suite cannot launch ${which} (${reason}). ` +
        'It runs on a Chrome or Chromium already on this machine and never downloads one: ' +
        'install Google Chrome, or set MCP_RUNE_BROWSER to another channel ' +
        'of an installed browser (chrome, msedge, chrome-beta) or to the path of a Chrome or Chromium executable.'
    )
    failure.stack = failure.message
    throw failure
  }
}
