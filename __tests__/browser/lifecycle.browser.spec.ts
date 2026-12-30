/**
 * What a view owes the host that frames it, as a browser lays it out: it
 * reports its size when its content grows, follows the host's theme when the
 * host changes it, and stops its work when the host tears it down.
 */

import { DARK_HOST, LIGHT_HOST } from '../__fixtures__/bookshelf-apps.js'
import { expect, test } from './harness/index.js'
import { EVERY_VIEW_APPS } from './harness/views.js'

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

  // The debounce is 300 ms: wait past it, then nothing was sent.
  await page.waitForTimeout(600)
  expect((await view.record()).toolCalls).toHaveLength(calls)
})

test.describe('after the host has torn a view down', () => {
  test.use({ apps: EVERY_VIEW_APPS })

  /** Long enough for a call the view makes at once, or after its 300 ms debounce, to reach the host. */
  const SETTLE_MS = 700

  test('a workflow launch in flight sends the host nothing once the view is torn down', async ({
    openApp,
    page
  }) => {
    const view = await openApp('workflow_panel_app', {})
    const { frame } = view
    await expect(frame.getByRole('heading', { name: 'Workflow Panel' })).toBeVisible()
    const release = await view.holdToolCall('suggest_workflow')

    await view.tabTo(frame.getByRole('button', { name: 'Run Reading review' }))
    await page.keyboard.press('Enter')
    await view.waitForToolCall('suggest_workflow')
    expect(await view.teardown()).toEqual({})
    await release()

    await page.waitForTimeout(SETTLE_MS)
    const { modelContext, messages } = await view.record()
    expect({ modelContext, messages }).toEqual({ modelContext: [], messages: [] })
  })

  test('a search typed after the view is torn down is never sent', async ({ openApp, page }) => {
    const view = await openApp('pick_model_app', { model: 'book' })
    const { frame } = view
    await expect(frame.getByRole('heading', { name: 'Search Books' })).toBeVisible()
    await view.tabTo(frame.getByRole('textbox', { name: 'Search Books' }))
    expect(await view.teardown()).toEqual({})
    const calls = (await view.record()).toolCalls.length

    await page.keyboard.type('dune')

    await page.waitForTimeout(SETTLE_MS)
    expect((await view.record()).toolCalls).toHaveLength(calls)
  })

  test('a selection stored as the view is torn down is not handed to the model', async ({
    openApp,
    page
  }) => {
    const view = await openApp('multi_pick_model_app', { model: 'book' })
    const { frame } = view
    await expect(frame.getByRole('heading', { name: 'Select Books' })).toBeVisible()
    const selectAll = frame.getByRole('checkbox', { name: 'Select all' })
    await view.tabTo(selectAll)
    await page.keyboard.press('Space')
    await expect(selectAll).toBeChecked()
    const release = await view.holdToolCall('select_multi_records')
    await view.tabTo(frame.getByRole('button', { name: /Send selection/ }))
    await page.keyboard.press('Enter')
    await view.waitForToolCall('select_multi_records')
    expect(await view.teardown()).toEqual({})
    await release()

    await page.waitForTimeout(SETTLE_MS)
    expect((await view.record()).modelContext).toEqual([])
  })
})
