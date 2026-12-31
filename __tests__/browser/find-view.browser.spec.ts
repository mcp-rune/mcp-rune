/**
 * The find view's main journey, by keyboard alone, in a real engine: real Tab
 * order through the host into the sandboxed view, and real activation of
 * buttons, selects and checkboxes by Enter and Space. What each step stores
 * and shows in detail is the happy-dom suite's; this proves a person can do it.
 */

import { Book } from '../__fixtures__/bookshelf-apps.js'
import { expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

const book = (id: string, title: string, status: string) => ({ id, title, status })

test.use({
  apps: {
    fixtures: {
      book: {
        '1': book('1', 'Dune', 'reading'),
        '2': book('2', 'Hyperion', 'unread'),
        '3': book('3', 'Neuromancer', 'reading'),
        '4': book('4', 'Solaris', 'completed'),
        '5': book('5', 'Ubik', 'reading')
      }
    }
  }
})

test('a person filters, pages and selects in the find view with the keyboard alone', async ({
  openApp,
  page
}) => {
  const view = await openApp('find_model_app', { model: 'book', per_page: 2 })
  const { frame } = view
  await expect(frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()

  // Filter: open the popover, choose a status, apply.
  const filters = frame.getByRole('button', { name: 'Filters' })
  await view.tabTo(filters)
  await page.keyboard.press('Enter')
  await expect(filters).toHaveAttribute('aria-expanded', 'true')
  await view.tabTo(frame.getByRole('combobox', { name: 'Filter field' }))
  await expect(frame.getByRole('combobox', { name: 'Filter field' })).toHaveValue('status')
  const status = frame.getByRole('combobox', { name: 'Status' })
  await view.tabTo(status)
  await page.keyboard.type('Reading')
  await expect(status).toHaveValue('reading')
  await view.tabTo(frame.getByRole('button', { name: 'Apply' }))
  await page.keyboard.press('Enter')

  expect((await view.waitForToolCall('find_model_app')).arguments).toMatchObject({
    model: 'book',
    page: 1,
    filters: { status: 'reading' }
  })
  await expect(filters).toBeFocused()
  await expect(frame.getByRole('row')).toHaveCount(3)
  await expect(frame.getByRole('cell', { name: 'Hyperion', exact: true })).toHaveCount(0)
  await expect(frame.getByText(/Page 1 of 2/)).toBeVisible()

  // Page forward and back.
  await view.tabTo(frame.getByRole('button', { name: /Next/ }))
  await page.keyboard.press('Enter')
  expect((await view.waitForToolCall('find_model_app')).arguments).toMatchObject({ page: 2 })
  await expect(frame.getByRole('cell', { name: 'Ubik', exact: true })).toBeVisible()
  await expect(frame.getByText(/Page 2 of 2/)).toBeVisible()
  await view.tabTo(frame.getByRole('button', { name: /Previous/ }), { backward: true })
  await page.keyboard.press('Enter')
  expect((await view.waitForToolCall('find_model_app')).arguments).toMatchObject({ page: 1 })
  await expect(frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()

  // Select one row and hand the selection over with Replace.
  const selectDune = frame.getByRole('checkbox', { name: 'Select Dune' })
  await view.tabTo(selectDune, { backward: true })
  await page.keyboard.press('Space')
  await expect(selectDune).toBeChecked()
  await expect(frame.getByText('1 selected')).toBeVisible()
  await view.tabTo(frame.getByRole('button', { name: /Replace/ }), { backward: true })
  await page.keyboard.press('Enter')

  expect((await view.waitForToolCall('select_find_records')).arguments).toMatchObject({
    model: 'book',
    mode: 'ids',
    ids: ['1'],
    strategy: 'replace'
  })
  await expect(frame.getByRole('status').first()).toHaveText('1 Book selected')
  await expect.poll(async () => (await view.record()).modelContext.length).toBe(1)
  await expectRenderedFromStructuredContent(view, 'find_model_app')
})

/** The bookshelf's book, whose table shows only its title unless asked for more. */
class TitledBook extends Book {
  static override defaultColumns = ['title']
}

test.describe('a find view opened with the columns the model asked for', () => {
  test.use({
    apps: {
      models: { book: TitledBook },
      fixtures: {
        book: {
          '1': { id: '1', title: 'Dune', author: 'Frank Herbert' },
          '2': { id: '2', title: 'Hyperion', author: 'Dan Simmons' }
        }
      }
    }
  })

  test('keeps those columns on every page it fetches', async ({ openApp, page }) => {
    const view = await openApp('find_model_app', {
      model: 'book',
      columns: ['title', 'author'],
      per_page: 1
    })
    const { frame } = view
    await expect(frame.getByRole('cell', { name: 'Frank Herbert', exact: true })).toBeVisible()

    await view.tabTo(frame.getByRole('button', { name: /Next/ }))
    await page.keyboard.press('Enter')

    expect((await view.waitForToolCall('find_model_app')).arguments).toMatchObject({
      page: 2,
      columns: ['title', 'author']
    })
    await expect(frame.getByRole('cell', { name: 'Dan Simmons', exact: true })).toBeVisible()
  })
})
