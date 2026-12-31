/**
 * What a view owes the host that frames it, as a browser lays it out: it
 * reports its size when its content grows, follows the host's theme when the
 * host changes it, and stops its work when the host tears it down.
 */

import { DARK_HOST, LIGHT_HOST } from '../__fixtures__/bookshelf-apps.js'
import { expect, test } from './harness/index.js'

test('a view whose content grows tells the host its new size', async ({ openApp, page }) => {
  const view = await openApp('find_model_app', { model: 'book' })
  const { frame } = view
  await expect(frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()
  await expect.poll(async () => (await view.record()).sizes.length).toBeGreaterThan(0)
  const before = (await view.record()).sizes.at(-1)!.height!

  await view.tabTo(frame.getByRole('button', { name: 'Filters' }))
  await page.keyboard.press('Enter')
  await expect(frame.locator('#filter-popover')).toBeVisible()

  await expect.poll(async () => (await view.record()).sizes.at(-1)!.height!).toBeGreaterThan(before)
  const reported = (await view.record()).sizes.at(-1)!.height!
  const content = await view.contentFrame()
  expect(reported).toBe(await content.evaluate(() => document.documentElement.scrollHeight))
  await expect
    .poll(async () => (await page.locator('#host iframe').boundingBox())?.height)
    .toBe(reported)
})

test('a view follows the host when the host changes theme', async ({ openApp }) => {
  const view = await openApp('find_model_app', { model: 'book' }, { hostContext: LIGHT_HOST })
  const body = view.frame.locator('body')
  await expect(view.frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()
  await expect(body).toHaveCSS('background-color', 'rgb(250, 249, 245)')
  await expect(body).toHaveCSS('color', 'rgb(20, 20, 19)')

  await view.setHostContext(DARK_HOST)

  await expect(body).toHaveCSS('background-color', 'rgb(38, 38, 36)')
  await expect(body).toHaveCSS('color', 'rgb(250, 249, 245)')
  await expect(view.frame.locator('html')).toHaveCSS('color-scheme', 'dark')
})

test('a view stops its work when the host tears it down', async ({ openApp, page }) => {
  const view = await openApp('pick_model_app', { model: 'book' })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Search Books' })).toBeVisible()
  await view.tabTo(frame.getByRole('textbox', { name: 'Search Books' }))
  await page.keyboard.type('dune')

  // The host tears the view down while its debounced search is still pending.
  expect(await view.teardown()).toEqual({})
  const calls = (await view.record()).toolCalls.length

  // Expected failure, owned by axis 3 of #482 (the view client, whose
  // teardown handler in shared/app-init.js answers and does nothing): the
  // search the view had pending is still sent after it answered the teardown
  // (TEARDOWN_KEEPS_WORKING in harness/findings.ts). Red the day it is fixed:
  // then wait past the view's 300 ms debounce and assert no call was made.
  await expect
    .poll(async () => (await view.record()).toolCalls.slice(calls).map((call) => call.name))
    .toEqual(['pick_model_app'])
})
