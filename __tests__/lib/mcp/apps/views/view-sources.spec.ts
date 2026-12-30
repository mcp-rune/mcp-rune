/**
 * The journeys of `bundled-views.spec.ts`, run against the views' sources.
 *
 * Every test of that spec runs here a second time, through the same scripted
 * host and the same server, with one thing swapped: the view's script is the
 * TypeScript module the bundle was built from, imported through the test
 * runner (see `view-source-harness.ts`), not the bundle's inline script.
 *
 * Without it, the views' sources were run by no test the coverage could see:
 * the bundle is evaluated as text inside the iframe. Here a journey that
 * stops reaching a branch of a view shows as coverage lost, and a view whose
 * source and bundle behave differently fails one spec and not the other.
 */

import { vi } from 'vitest'

import type * as ViewHarness from './view-harness.js'

vi.mock('./view-harness.js', async (importOriginal) => {
  const bundled = await importOriginal<typeof ViewHarness>()
  const { mountView, openApp } = await import('./view-source-harness.js')
  return { ...bundled, mountView, openApp }
})

await import('./bundled-views.spec.js')
