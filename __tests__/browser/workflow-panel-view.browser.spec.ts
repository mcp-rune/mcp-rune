/**
 * The workflow panel's main journey, by keyboard alone, in a real engine: a
 * card is reached by Tab and launched with Enter, and on a host that takes
 * context updates the panel hands the model the workflow's instructions from
 * `suggest_workflow` before it asks the conversation to run it.
 */

import { expect, test } from './harness/index.js'
import { EVERY_VIEW_APPS } from './harness/views.js'

test.use({ apps: EVERY_VIEW_APPS })

test('a person launches a workflow from the panel with the keyboard alone', async ({
  openApp,
  page
}) => {
  const view = await openApp('workflow_panel_app', {})
  const { frame } = view
  await expect(frame.getByRole('heading', { name: 'Workflow Panel' })).toBeVisible()

  await view.tabTo(frame.getByRole('button', { name: 'Run Reading review' }))
  await page.keyboard.press('Enter')

  expect((await view.waitForToolCall('suggest_workflow')).arguments).toEqual({
    workflow: 'reading_review'
  })
  await expect
    .poll(async () => (await view.record()).messages)
    .toEqual(['Execute the "Reading review" workflow'])
  const { modelContext } = await view.record()
  expect(modelContext.join('\n')).toMatch(/List the books finished this month/)
  await expect(frame.getByRole('status')).toHaveText('Launched: Reading review')
})
