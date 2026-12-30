/**
 * What a bundled view costs a host to load.
 *
 * Covers: every built view bundle, the single HTML file the server serves as
 * the view's `ui://` resource. Each carries its own copy of the Apps runtime
 * and its schema library, which is most of its size, because a view is its
 * own document under a policy that loads nothing from elsewhere (the apps record).
 *
 * Contract: no bundle is larger than `BUDGET_KB`, set from the largest
 * bundle measured on `@modelcontextprotocol/ext-apps` 2.0.4 and rounded up to
 * the next 25 kB; the apps record holds the measurement. A guard on what a view
 * costs a host to load, not a behaviour: without it, a dependency or an
 * import that grew every bundle went unnoticed.
 */

import fs from 'node:fs'
import path from 'node:path'

import { appsWithViews, assertBundleBuilt } from './view-harness.js'

const BUDGET_KB = 275
const BUNDLE_DIR = path.resolve(import.meta.dirname, '../../../../../src/mcp/apps/dist')

it('every bundled view stays within its size budget', () => {
  const views = appsWithViews()
  const over: string[] = []
  for (const appName of views) {
    assertBundleBuilt(appName)
    const kilobytes = fs.statSync(path.join(BUNDLE_DIR, `${appName}.html`)).size / 1000
    if (kilobytes > BUDGET_KB) {
      over.push(`${appName}.html is ${kilobytes.toFixed(1)} kB, over the ${BUDGET_KB} kB budget`)
    }
  }

  expect(views.length).toBeGreaterThan(0)
  expect(over).toEqual([])
})
