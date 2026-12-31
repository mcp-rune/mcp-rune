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

test('opening a row in the find view shows the record', async ({ openApp, page }) => {
  const view = await openApp('find_model_app', { model: 'book' })
  const { frame } = view
  await expect(frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()

  // Filter to the books being read, then open one of them.
  const filters = frame.getByRole('button', { name: 'Filters' })
  await view.tabTo(filters)
  await page.keyboard.press('Enter')
  await view.tabTo(frame.getByRole('combobox', { name: 'Status' }))
  await page.keyboard.type('Reading')
  await view.tabTo(frame.getByRole('button', { name: 'Apply' }))
  await page.keyboard.press('Enter')
  await expect(frame.getByRole('cell', { name: 'Hyperion', exact: true })).toHaveCount(0)

  const open = frame.getByRole('button', { name: 'Open Neuromancer' })
  await view.tabTo(open)
  await page.keyboard.press('Enter')

  // The view asks the conversation to show it, on a host that takes messages.
  const asked = 'Show the Book with id "3": call show_model_app with model "book" and ids ["3"].'
  await expect.poll(async () => (await view.record()).messages).toEqual([asked])
  expect((await view.record()).toolCalls.map((call) => call.name)).not.toContain('edit_model_app')
  await expect(frame.getByRole('status').first()).toHaveText('Asked to show Neuromancer')

  // The model answers it as asked, and the person reads the record.
  const detail = await openApp('show_model_app', { model: 'book', ids: ['3'] })
  await expect(detail.frame.getByRole('heading', { name: 'Book Detail' })).toBeVisible()
  await expect(detail.frame.getByText('Neuromancer', { exact: true })).toBeVisible()
})

test.describe('a find view with a record whose id is not a plain identifier', () => {
  test.use({
    apps: {
      fixtures: {
        book: {
          '1': book('1', 'Dune', 'reading'),
          'dune messiah': book('dune messiah', 'Dune Messiah', 'reading')
        }
      }
    }
  })

  test('offers no Open control on that row, while its neighbour has one', async ({
    openApp,
    page
  }) => {
    const view = await openApp('find_model_app', { model: 'book' })
    const { frame } = view
    await expect(frame.getByRole('button', { name: 'Open Dune', exact: true })).toBeVisible()
    await expect(frame.getByRole('button', { name: 'Open Dune Messiah' })).toHaveCount(0)

    // The row still selects, by keyboard, and has a cell under every header.
    const select = frame.getByRole('checkbox', { name: 'Select Dune Messiah' })
    await view.tabTo(select)
    await page.keyboard.press('Space')
    await expect(select).toBeChecked()
    const row = frame.getByRole('row').filter({ has: select })
    await expect(row.getByRole('cell')).toHaveCount(await frame.getByRole('columnheader').count())

    // A click on it asks nothing of the conversation.
    await row.getByRole('cell', { name: 'Dune Messiah', exact: true }).click()
    await page.waitForTimeout(200)
    expect((await view.record()).messages).toEqual([])
  })
})
