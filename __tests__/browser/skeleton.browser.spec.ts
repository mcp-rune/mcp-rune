/**
 * A view's first paint, in a real engine: until its tool result arrives a
 * view shows a skeleton that a screen reader announces as loading and that
 * holds still for a person who asks for reduced motion, and a result that
 * is an error takes the skeleton and its busy state away and shows the error.
 * The host's tool call is held at the network until the skeleton is checked.
 */

import type { Page } from '@playwright/test'

import { expect, test } from './harness/index.js'
import { EVERY_VIEW, EVERY_VIEW_APPS } from './harness/views.js'

test.use({ apps: EVERY_VIEW_APPS })

/** Hold every app tool call the host sends until the returned release is called. */
async function holdAppCalls(page: Page): Promise<() => void> {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/mcp', async (route) => {
    const body = route.request().postData() ?? ''
    if (/"tools\/call"/.test(body) && /_app"/.test(body)) await held
    await route.fallback()
  })
  return release
}

for (const { bundle, tool, args } of EVERY_VIEW) {
  test(`${bundle}: the skeleton is announced as loading, and holds still for reduced motion`, async ({
    openApp,
    page
  }) => {
    const release = await holdAppCalls(page)
    const opening = openApp(tool, args)
    const frame = page.frameLocator('#host iframe')
    const skeleton = frame.locator('.mr-skeleton-block')

    await expect(skeleton).toHaveAttribute('role', 'status')
    await expect(skeleton).toHaveAttribute('aria-busy', 'true')
    await expect(frame.getByRole('status').filter({ hasText: 'Loading' })).toHaveCount(1)
    const bar = frame.locator('.mr-skeleton').first()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await bar.evaluate((el) => getComputedStyle(el).animationName)).not.toBe('none')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await bar.evaluate((el) => getComputedStyle(el).animationName)).toBe('none')

    release()
    await opening
    await expect(frame.locator('.mr-skeleton')).toHaveCount(0)
    await expect(frame.getByText('Loading', { exact: true })).toHaveCount(0)
  })

  test(`${bundle}: an error result takes the skeleton away and shows the error`, async ({
    openApp
  }) => {
    // An argument the tool does not declare: the call is answered as an error result.
    const view = await openApp(tool, { ...args, shelf: 'fiction' })
    const { frame } = view

    await expect(frame.getByRole('alert')).toContainText('shelf')
    await expect(frame.locator('.mr-skeleton')).toHaveCount(0)
    await expect(frame.locator('[aria-busy="true"]')).toHaveCount(0)
    expect((await view.record()).toolCalls.map((call) => call.name)).not.toContain(
      'workflow_panel_app_data'
    )
  })
}

/** The lists, pickers and workflow panel: the forms' skeleton is the form views' to judge. */
const LIST_VIEWS = EVERY_VIEW.filter(({ bundle }) => !/^(new|edit)-model-app$/.test(bundle))

for (const { bundle, tool, args } of LIST_VIEWS) {
  test(`${bundle}: the skeleton says it is loading in text a person can see`, async ({
    openApp,
    page
  }) => {
    const release = await holdAppCalls(page)
    const opening = openApp(tool, args)
    const loading = page.frameLocator('#host iframe').getByText('Loading', { exact: true })

    try {
      await expect(loading).toBeVisible()
      const box = await loading.boundingBox()
      expect(box!.width).toBeGreaterThan(20)
      expect(box!.height).toBeGreaterThan(10)
    } finally {
      release()
      await opening
    }
  })
}
