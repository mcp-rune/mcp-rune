/**
 * The multi-pick view's main journey, by keyboard alone, in a real engine:
 * the filter narrows the list as a person types, Select all takes every record
 * still shown, and Enter on Send hands the selection to the model.
 */

import { expect, expectRenderedFromStructuredContent, test } from './harness/index.js'

const book = (id: string, title: string) => ({ id, title })

test.use({
  apps: {
    fixtures: {
      book: {
        '1': book('1', 'Dune'),
        '2': book('2', 'Dune Messiah'),
        '3': book('3', 'Hyperion'),
        '4': book('4', 'Children of Dune')
      }
    }
  }
})

test('a person filters and picks several records with the keyboard alone', async ({
  openApp,
  page
}) => {
  const view = await openApp('multi_pick_model_app', { model: 'book' })
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Select Books' })).toBeVisible()

  await view.tabTo(frame.getByRole('textbox', { name: 'Filter records' }))
  await page.keyboard.type('dune')
  await expect(frame.getByRole('checkbox', { name: 'Select Hyperion' })).toBeHidden()
  await expect(frame.getByRole('checkbox', { name: /^Select .*Dune/ })).toHaveCount(3)

  const selectAll = frame.getByRole('checkbox', { name: 'Select all' })
  await view.tabTo(selectAll)
  await page.keyboard.press('Space')
  await expect(selectAll).toBeChecked()
  await expect(frame.getByText('3 selected')).toBeVisible()
  await view.tabTo(frame.getByRole('button', { name: /Send selection/ }), { backward: true })
  await page.keyboard.press('Enter')

  const call = await view.waitForToolCall('select_multi_records')
  expect(call.arguments).toMatchObject({ model: 'book', mode: 'ids', total: 3 })
  expect([...(call.arguments.ids as string[])].sort()).toEqual(['1', '2', '4'])
  await expect.poll(async () => (await view.record()).modelContext.length).toBe(1)
  await expectRenderedFromStructuredContent(view, 'multi_pick_model_app')
})

test('a list partly selected draws its Select all as partly checked', async ({ openApp }) => {
  const view = await openApp('multi_pick_model_app', { model: 'book' })
  const { frame } = view
  await frame.getByRole('checkbox', { name: 'Select Dune', exact: true }).check()

  const selectAll = frame.getByRole('checkbox', { name: 'Select all' })
  expect(await selectAll.evaluate((el) => (el as HTMLInputElement).indeterminate)).toBe(true)
  // The bar across the box, which only an indeterminate box draws.
  const bar = await selectAll.evaluate((el) => {
    const after = getComputedStyle(el, '::after')
    return { content: after.content, borderTop: after.borderTopWidth }
  })
  expect(bar).toEqual({ content: '""', borderTop: '2px' })
})
