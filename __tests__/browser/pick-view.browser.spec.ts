/**
 * The pick view's main journey, by keyboard alone, in a real engine: typing
 * searches the server after the view's debounce, a result is chosen with
 * Space, and Enter on Send hands the selection to the model. The in-memory
 * data layer has no text search and answers every record to any query, so
 * this proves the search is sent, not what a backend matches.
 */

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { BaseModel } from '#src/mcp/models/base-model.js'

import { Book } from '../__fixtures__/bookshelf-apps.js'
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

/** The bookshelf's author, searchable by name. */
class Author extends BaseModel {
  static override api = { endpoint: 'authors' }
  static override extensions = { search: { lookup: { endpoint: 'authors', fields: ['name'] } } }
  static override attributes = { name: { type: 'string', label: 'Name', required: true } }
}

test.describe('a picker over a group of two models whose records share an id', () => {
  test.use({
    apps: {
      models: { book: Book, author: Author },
      fixtures: {
        book: { '1': { id: '1', title: 'Dune' } },
        author: { '1': { id: '1', name: 'Frank Herbert' } }
      },
      searchGroups: {
        library: {
          endpoint: 'search',
          modelsParam: 'models',
          label: 'the library',
          models: ['book', 'author']
        }
      },
      // The in-memory data layer has no group search endpoint: this one answers
      // the group's search with a record of each model.
      wrapDataLayer: (dataLayer) =>
        Object.assign(Object.create(dataLayer) as DataLayer, {
          dispatchRead: async (method: string, url: string, body?: Record<string, unknown>) =>
            method === 'POST' && url.endsWith('search')
              ? {
                  records: [
                    { id: '1', title: 'Dune', type: 'book' },
                    { id: '1', name: 'Frank Herbert', type: 'author' }
                  ]
                }
              : dataLayer.dispatch(method as 'GET', url, body)
        })
    }
  })

  test('a person picks one record from each of two models that share an id', async ({
    openApp,
    page
  }) => {
    const view = await openApp('pick_model_app', { group: 'library', query: 'her' })
    const { frame } = view
    await expect(frame.getByRole('heading', { name: 'Search the library' })).toBeVisible()

    for (const name of ['Select Dune', 'Select Frank Herbert']) {
      await view.tabTo(frame.getByRole('checkbox', { name }))
      await page.keyboard.press('Space')
    }
    await expect(frame.getByText('2 selected')).toBeVisible()
    await view.tabTo(frame.getByRole('button', { name: /Send selection/ }), { backward: true })
    await page.keyboard.press('Enter')

    expect((await view.waitForToolCall('select_autocomplete_records')).arguments).toMatchObject({
      model: 'book',
      ids: ['1']
    })
    expect((await view.waitForToolCall('select_autocomplete_records')).arguments).toMatchObject({
      model: 'author',
      ids: ['1']
    })
    await expect.poll(async () => (await view.record()).modelContext.length).toBe(2)
  })
})

test('a status change is announced', async ({ openApp, page }) => {
  const view = await openApp('pick_model_app', { model: 'book', query: 'dune' })
  const { frame } = view
  const choose = frame.getByRole('checkbox', { name: 'Select Dune' })
  await view.tabTo(choose)
  await page.keyboard.press('Space')

  // The status bar is a live region in the accessibility tree before its text
  // changes, as a screen reader needs to announce the change.
  const statusBar = frame.getByRole('status').and(frame.locator('#status-bar'))
  await expect(statusBar).toHaveCount(1)
  await expect(statusBar).toHaveText('')

  await view.tabTo(frame.getByRole('button', { name: /Send selection/ }), { backward: true })
  await page.keyboard.press('Enter')
  await expect(statusBar).toHaveText('1 Book selected')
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
