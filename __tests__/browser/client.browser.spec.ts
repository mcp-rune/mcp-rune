/**
 * What a view's client of the Apps protocol owes the host, as a real engine
 * runs it: it declares how it renders when it initializes, and it registers
 * every listener before it connects, so no notification the host sends right
 * after the handshake is missed. Run over every bundled view.
 */

import { expect, test } from './harness/index.js'
import { EVERY_VIEW, EVERY_VIEW_APPS } from './harness/views.js'

test.describe('every bundled view', () => {
  test.use({ apps: EVERY_VIEW_APPS })

  test('every view tells the host it renders inline', async ({ openApp }) => {
    for (const { bundle, tool, args, heading } of EVERY_VIEW) {
      const view = await openApp(tool, args)
      await expect(view.frame.getByRole('heading', { level: 1 })).toHaveText(heading)
      const { appCapabilities } = await view.record()
      expect(appCapabilities?.availableDisplayModes, bundle).toEqual(['inline'])
    }
  })

  test('no view registers a listener after it connects', async ({ openApp, page }) => {
    const warnings: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'warning' && message.text().startsWith('[ext-apps]')) {
        warnings.push(message.text())
      }
    })
    for (const { tool, args, heading } of EVERY_VIEW) {
      const view = await openApp(tool, args)
      await expect(view.frame.getByRole('heading', { level: 1 })).toHaveText(heading)
    }
    expect(warnings).toEqual([])
  })
})
