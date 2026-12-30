/**
 * Every view against WCAG 2.2 level AA, as a browser renders it: axe-core
 * (`@axe-core/playwright`) runs in the view's frame on its real layout and
 * computed colours, which happy-dom has neither of. Each view is checked in a
 * light and a dark host, each with the style variables a real host sends and
 * with none, where the framework's own palette applies.
 */

import AxeBuilder from '@axe-core/playwright'

import { DARK_HOST, LIGHT_HOST } from '../__fixtures__/bookshelf-apps.js'
import { expect, type McpUiHostContext, test } from './harness/index.js'
import { EVERY_VIEW, EVERY_VIEW_APPS } from './harness/views.js'

const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

const HOSTS: Array<[string, McpUiHostContext]> = [
  ['light, with host style variables', LIGHT_HOST],
  ['dark, with host style variables', DARK_HOST],
  ['light, without host style variables', { theme: 'light' }],
  ['dark, without host style variables', { theme: 'dark' }]
]

test.use({ apps: EVERY_VIEW_APPS })

test('every bundled view meets WCAG 2.2 AA in light and dark, with and without host style variables', async ({
  openApp,
  page
}) => {
  test.setTimeout(120_000)
  const violations: string[] = []

  for (const { bundle, tool, args, heading } of EVERY_VIEW) {
    for (const [host, hostContext] of HOSTS) {
      const view = await openApp(tool, args, { hostContext })
      await expect(view.frame.getByRole('heading', { level: 1 })).toHaveText(heading)
      await expect(view.frame.locator('html')).toHaveCSS(
        'color-scheme',
        hostContext.theme === 'dark' ? 'dark' : 'light'
      )

      const { violations: found } = await new AxeBuilder({ page })
        .include('#host iframe')
        .withTags(WCAG_22_AA)
        .analyze()
      for (const violation of found) {
        for (const node of violation.nodes) {
          violations.push(
            `${bundle} (${host}): ${violation.id} at ${JSON.stringify(node.target)} — ${node.failureSummary?.split('\n').slice(1).join(' ').trim()}`
          )
        }
      }
    }
  }

  // Expected failure, owned by axis 6b of #482: each workflow card is named
  // "Run <title>" while its visible text reads "<title> run workflow → …",
  // so a person who speaks the label they see does not match the name
  // (WCAG 2.5.3 Label in Name; WORKFLOW_CARD_NAME in harness/findings.ts).
  // Red the day it is fixed: then remove this assertion and the finding.
  const [known, unexpected] = partition(violations, (violation) =>
    /^workflow-panel-app \(.*\): label-content-name-mismatch at \["iframe","button"\]/.test(
      violation
    )
  )
  expect(known).toHaveLength(HOSTS.length)

  expect(unexpected).toEqual([])
})

function partition<T>(items: T[], test: (item: T) => boolean): [T[], T[]] {
  return [items.filter(test), items.filter((item) => !test(item))]
}
