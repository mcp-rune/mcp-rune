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
