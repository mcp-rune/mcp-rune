/**
 * Every view against WCAG 2.2 level AA, as a browser renders it: axe-core
 * (`@axe-core/playwright`) runs in the view's frame on its real layout and
 * computed colours, which happy-dom has neither of. Each view is checked in a
 * light and a dark host, each with the style variables a real host sends and
 * with none, where the framework's own palette applies; the selection view, opened
 * after a selection is stored, is checked listing it and showing its records.
 *
 * Axe does not run its page-level rules in a framed document, so the language
 * and title every view's document must carry (WCAG 3.1.1, 2.4.2) are asserted
 * here directly. Axe's incomplete results, which need a person to judge, fail
 * nothing: each is listed in `MANUAL_CHECKS` of `harness/findings.ts` and
 * attached to the test's report.
 */

import AxeBuilder from '@axe-core/playwright'

import { DARK_HOST, LIGHT_HOST } from '../__fixtures__/bookshelf-apps.js'
import { MANUAL_CHECKS } from './harness/findings.js'
import { callTool, expect, type McpUiHostContext, test } from './harness/index.js'
import { EVERY_VIEW, EVERY_VIEW_APPS, type OpenedView } from './harness/views.js'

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
  page,
  server
}) => {
  test.setTimeout(180_000)
  const { selection } = (await callTool(server, 'select_find_records', {
    model: 'book',
    mode: 'ids',
    ids: ['1', '2'],
    total: 2
  })) as { selection: { selectionId: string } }
  // With a selection stored, the selection view with no handle lists it (its
  // Open buttons), and with the handle shows its records (their Remove buttons).
  const states: Array<OpenedView & { state: string }> = [
    ...EVERY_VIEW.map((view) => ({ ...view, state: '' })),
    {
      bundle: 'view-selection-app',
      tool: 'view_selection_app',
      args: { selectionId: selection.selectionId },
      heading: 'Book selection',
      state: ', showing a selection'
    }
  ]
  const violations: string[] = []
  const incomplete = new Set<string>()

  for (const { bundle, tool, args, heading, state } of states) {
    for (const [host, hostContext] of HOSTS) {
      const view = await openApp(tool, args, { hostContext })
      await expect(view.frame.getByRole('heading', { level: 1 })).toHaveText(heading)
      await expect(view.frame.locator('html')).toHaveCSS(
        'color-scheme',
        hostContext.theme === 'dark' ? 'dark' : 'light'
      )
      // Wait for the rows by their structure, not their names, which axe judges.
      if (bundle === 'view-selection-app' && !state) {
        await expect(view.frame.locator('li button')).toHaveCount(1)
      }
      if (state) {
        await expect(view.frame.locator('tbody tr button')).toHaveCount(2)
      }

      const document = await (
        await view.contentFrame()
      ).evaluate(() => ({
        lang: document.documentElement.lang,
        title: document.title.trim()
      }))
      expect(document.lang, `${bundle}: the language of its document`).toBe('en')
      expect(document.title, `${bundle}: the title of its document`).not.toBe('')

      const results = await new AxeBuilder({ page })
        .include('#host iframe')
        .withTags(WCAG_22_AA)
        .analyze()
      for (const violation of results.violations) {
        for (const node of violation.nodes) {
          violations.push(
            `${bundle}${state} (${host}): ${violation.id} at ${JSON.stringify(node.target)} — ${node.failureSummary?.split('\n').slice(1).join(' ').trim()}`
          )
        }
      }
      for (const result of results.incomplete) {
        for (const node of result.nodes) {
          incomplete.add(`${bundle}: ${result.id} at ${JSON.stringify(node.target)}`)
        }
      }
    }
  }

  for (const check of incomplete) {
    const listed = MANUAL_CHECKS.find((manual) => manual.matches(check))
    test.info().annotations.push({
      type: 'needs a manual check',
      description: listed ? `${check} (${listed.owner})` : `${check} (not yet in MANUAL_CHECKS)`
    })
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
