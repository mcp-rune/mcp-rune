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
