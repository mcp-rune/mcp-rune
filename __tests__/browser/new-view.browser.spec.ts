/**
 * The new view's main journey, by keyboard alone, in a real engine: Done is
 * held off until the required field is filled, every field is reached by Tab,
 * a select is chosen by typing, and Enter on Done creates the record.
 */

import { expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

test.use({ apps: { fixtures: { book: {} } } })

test('a person creates a record in the new view with the keyboard alone', async ({
  openApp,
  page,
  server
}) => {
  const view = await openApp('new_model_app', { model: 'book', mode: 'form' })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Create Books' })).toBeVisible()
  const done = frame.getByRole('button', { name: /Done/ })
  await expect(done).toBeDisabled()

  await view.tabTo(frame.getByRole('textbox', { name: 'Title' }))
  await page.keyboard.type('Neuromancer')
  await expect(done).toBeEnabled()
  await view.tabTo(frame.getByRole('textbox', { name: 'Author' }))
  await page.keyboard.type('William Gibson')
  const status = frame.getByRole('combobox', { name: 'Status' })
  await view.tabTo(status)
  await page.keyboard.type('Completed')
  await expect(status).toHaveValue('completed')
  await view.tabTo(frame.getByRole('spinbutton', { name: 'Rating' }))
  await page.keyboard.type('5')
  const available = frame.getByRole('checkbox', { name: 'Available' })
  await view.tabTo(available)
  await page.keyboard.press('Space')
  await expect(available).toBeChecked()
  await view.tabTo(done)
  await page.keyboard.press('Enter')

  expect((await view.waitForToolCall('create_model')).arguments).toMatchObject({
    model: 'book',
    attributes: {
      title: 'Neuromancer',
      author: 'William Gibson',
      status: 'completed',
      rating: 5,
      available: true
    }
  })
  await expect(frame.getByRole('status')).toHaveText('Book created')
  await expect(done).toBeDisabled()
  const { records } = (await server.store.list('book')) as { records: unknown[] }
  expect(records).toEqual([expect.objectContaining({ title: 'Neuromancer', status: 'completed' })])
  await expectRenderedFromStructuredContent(view, 'new_model_app')
})
