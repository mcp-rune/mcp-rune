/**
 * The selection view's main journey, by keyboard alone, in a real engine: a
 * filter-mode selection is materialized into its records with Enter, then
 * cleared with Enter, and the view follows each change.
 */

import { callTool, expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

test('a person clears and materializes a selection with the keyboard alone', async ({
  openApp,
  page,
  server
}) => {
  const { selection } = (await callTool(server, 'select_find_records', {
    model: 'book',
    mode: 'filter',
    filters: { status: 'reading' },
    total: 1
  })) as { selection: { selectionId: string } }
  const view = await openApp('view_selection_app', { selectionId: selection.selectionId })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Book selection (filter-mode)' })).toBeVisible()

  await view.tabTo(frame.getByRole('button', { name: 'Materialize as IDs' }))
  await page.keyboard.press('Enter')
  expect((await view.waitForToolCall('materialize_selection')).arguments).toEqual({
    selectionId: selection.selectionId
  })
  await expect(frame.getByRole('heading', { name: 'Book selection' })).toBeVisible()
  await expect(frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()

  await view.tabTo(frame.getByRole('button', { name: 'Clear selection' }), { backward: true })
  await page.keyboard.press('Enter')
  expect((await view.waitForToolCall('clear_selection')).arguments).toEqual({
    selectionId: selection.selectionId
  })
  await expect(frame.getByRole('heading', { name: 'Current selections' })).toBeVisible()
  await expect(frame.getByText('No active selections.')).toBeVisible()
  await expectRenderedFromStructuredContent(view, 'view_selection_app')
})

test.describe('a selection of three books', () => {
  test.use({
    apps: {
      fixtures: {
        book: {
          '1': { id: '1', title: 'Dune' },
          '2': { id: '2', title: 'Hyperion' },
          '3': { id: '3', title: 'Solaris' }
        }
      }
    }
  })

  test('removing a row moves focus to its neighbour', async ({ openApp, page, server }) => {
    const { selection } = (await callTool(server, 'select_find_records', {
      model: 'book',
      mode: 'ids',
      ids: ['1', '2', '3'],
      total: 3
    })) as { selection: { selectionId: string } }
    const view = await openApp('view_selection_app', { selectionId: selection.selectionId })
    const { frame } = view
    const remove = (title: string) => frame.getByRole('button', { name: `Remove ${title}` })

    // The middle row: focus moves to the row that took its place.
    await view.tabTo(remove('Hyperion'))
    await page.keyboard.press('Enter')
    await expect(frame.getByRole('cell', { name: 'Hyperion', exact: true })).toHaveCount(0)
    await expect(remove('Solaris')).toBeFocused()

    // The last row: focus moves to the row before it.
    await page.keyboard.press('Enter')
    await expect(frame.getByRole('cell', { name: 'Solaris', exact: true })).toHaveCount(0)
    await expect(remove('Dune')).toBeFocused()

    // The only row: focus moves to the heading, which says what is left.
    await page.keyboard.press('Enter')
    await expect(frame.getByRole('cell', { name: 'Dune', exact: true })).toHaveCount(0)
    await expect(frame.getByRole('heading', { level: 1 })).toBeFocused()
  })
})
