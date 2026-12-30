/**
 * The show view in a real engine: the record's fields are laid out and
 * readable, and the host has been told the view's height, so none of it is
 * cut off in the host's frame.
 */

import { expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

test('a person reads a record in the show view', async ({ openApp, page }) => {
  const view = await openApp('show_model_app', { model: 'book', ids: ['1'] })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Book Detail' })).toBeVisible()

  for (const value of ['Dune', 'Frank Herbert', 'Spice']) {
    await expect(frame.getByText(value, { exact: true })).toBeVisible()
  }
  for (const label of ['Title', 'Author', 'Notes']) {
    await expect(frame.getByText(label, { exact: true }).first()).toBeVisible()
  }

  const content = await view.contentFrame()
  const documentHeight = await content.evaluate(() => document.documentElement.scrollHeight)
  await expect
    .poll(async () => (await page.locator('#host iframe').boundingBox())?.height)
    .toBeGreaterThanOrEqual(documentHeight)
  await expect(frame.getByText('Spice', { exact: true })).toBeInViewport()
  await expectRenderedFromStructuredContent(view, 'show_model_app')
})
