/**
 * The edit view's main journey, by keyboard alone, in a real engine: the form
 * opens on the stored record, a field is replaced by keyboard, and Enter on
 * Done saves it.
 */

import { expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

test('a person edits and saves a record in the edit view with the keyboard alone', async ({
  openApp,
  page,
  server
}) => {
  const view = await openApp('edit_model_app', { model: 'book', record_id: '1' })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Edit Book' })).toBeVisible()
  const title = frame.getByRole('textbox', { name: 'Title' })
  await expect(title).toHaveValue('Dune')

  await view.tabTo(title)
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.type('Dune Messiah')
  const status = frame.getByRole('combobox', { name: 'Status' })
  await view.tabTo(status)
  await page.keyboard.type('Completed')
  await expect(status).toHaveValue('completed')
  await view.tabTo(frame.getByRole('button', { name: /Done/ }))
  await page.keyboard.press('Enter')

  expect((await view.waitForToolCall('update_model')).arguments).toMatchObject({
    model: 'book',
    record_id: '1',
    attributes: { title: 'Dune Messiah', status: 'completed' }
  })
  await expect(frame.getByRole('status')).toHaveText('Book updated')
  expect(await server.store.find('book', '1')).toMatchObject({
    title: 'Dune Messiah',
    status: 'completed',
    author: 'Frank Herbert'
  })
  await expectRenderedFromStructuredContent(view, 'edit_model_app')
})
