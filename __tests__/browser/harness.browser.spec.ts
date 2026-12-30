/**
 * The harness rule, which is not a behaviour of the product: a page error, a
 * console error or a policy violation in a view fails the test that caused it.
 * Each is provoked in a view's frame, as a defect in a view would raise it.
 */

import { expect, test } from './harness/index.js'

test('a page error, a console error or a policy violation fails the test that caused it', async ({
  openApp,
  harness
}) => {
  const view = await openApp('show_model_app', { model: 'book', ids: ['1'] })
  await expect(view.frame.getByRole('heading', { name: 'Book Detail' })).toBeVisible()
  const frame = await view.contentFrame()
  harness.forgive()

  await frame.evaluate(() => {
    setTimeout(() => {
      throw new Error('a listener threw')
    })
    console.error('a view logged an error')
    const image = new Image()
    image.src = 'https://undeclared.mcp-rune.test/provoked.png'
  })

  await expect
    .poll(() => new Set(harness.failures().map((failure) => failure.kind)))
    .toEqual(new Set(['page error', 'console error', 'policy violation']))
  const failures = harness.failures()
  expect(failures).toContainEqual(
    expect.objectContaining({
      kind: 'page error',
      message: expect.stringMatching(/a listener threw/)
    })
  )
  expect(failures).toContainEqual(
    expect.objectContaining({ kind: 'console error', message: 'a view logged an error' })
  )
  expect(failures).toContainEqual({
    kind: 'policy violation',
    frame: frame.url(),
    message: 'img-src blocked https://undeclared.mcp-rune.test/provoked.png'
  })
  // The check the harness runs when the test ends, and that would fail it.
  expect(() => harness.assertClean()).toThrow(
    /page error[\s\S]*a listener threw|console error[\s\S]*a view logged an error/
  )
  expect(() => harness.assertClean()).toThrow(/policy violation .*provoked\.png/)

  harness.forgive()
  expect(() => harness.assertClean()).not.toThrow()
})
