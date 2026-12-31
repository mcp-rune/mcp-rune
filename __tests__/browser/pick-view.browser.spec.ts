/**
 * The pick view's main journey, by keyboard alone, in a real engine: typing
 * searches the server after the view's debounce, a result is chosen with
 * Space, and Enter on Send hands the selection to the model. The in-memory
 * data layer has no text search and answers every record to any query, so
 * this proves the search is sent, not what a backend matches.
 */

import { expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

test('a person searches and picks a record with the keyboard alone', async ({ openApp, page }) => {
  const view = await openApp('pick_model_app', { model: 'book' })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Search Books' })).toBeVisible()

  const search = frame.getByRole('textbox', { name: 'Search Books' })
  await view.tabTo(search)
  await page.keyboard.type('hyp')
  expect((await view.waitForToolCall('pick_model_app')).arguments).toMatchObject({
    model: 'book',
    query: 'hyp'
  })
  const choose = frame.getByRole('checkbox', { name: 'Select Hyperion' })
  await expect(choose).toBeVisible()

  await view.tabTo(choose)
  await page.keyboard.press('Space')
  await expect(choose).toBeChecked()
  await expect(frame.getByText('1 selected')).toBeVisible()
  await view.tabTo(frame.getByRole('button', { name: /Send selection/ }), { backward: true })
  await page.keyboard.press('Enter')

  expect((await view.waitForToolCall('select_autocomplete_records')).arguments).toMatchObject({
    model: 'book',
    mode: 'ids',
    ids: ['2']
  })
  await expect(frame.getByRole('status').first()).toHaveText('1 Book selected')
  await expect.poll(async () => (await view.record()).modelContext.length).toBe(1)
  await expectRenderedFromStructuredContent(view, 'pick_model_app')
})

test('a view whose proxied call omits the Apps extension still completes its journey', async ({
  openApp
}) => {
  // On 2026-07-28 a host declares its capabilities on every request; one
  // that renders views may leave the Apps extension off the calls it proxies
  // for a view. The picker's search and its select tool are listed only to a
  // host that renders views, and are still served.
  const view = await openApp('pick_model_app', { model: 'book' }, { proxyWithoutApps: true })
  const { frame } = view

  await frame.getByRole('textbox', { name: 'Search Books' }).fill('hyp')
  expect((await view.waitForToolCall('pick_model_app')).arguments).toMatchObject({ query: 'hyp' })
  const choose = frame.getByRole('checkbox', { name: 'Select Hyperion' })
  await choose.check()
  await frame.getByRole('button', { name: /Send selection/ }).click()

  expect((await view.waitForToolCall('select_autocomplete_records')).arguments).toMatchObject({
    model: 'book',
    mode: 'ids',
    ids: ['2']
  })
  await expect(frame.getByRole('status').first()).toHaveText('1 Book selected')
  const { toolResults } = await view.record()
  // Proxied without the extension, the search is answered as text, which the view reads.
  expect(toolResults.filter((r) => r.name === 'pick_model_app').at(-1)).toMatchObject({
    structured: false,
    payloadInContent: true
  })
})
