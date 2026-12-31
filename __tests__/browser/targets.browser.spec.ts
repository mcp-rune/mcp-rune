/**
 * The size of what a person taps, as a browser lays it out: every control a
 * list or picker shows, in every state a journey reaches, is at least 44 by
 * 44 points, as Claude's requirements for a view ask (a CSS pixel is a point
 * at the scale the views are drawn at).
 */

import type { Page } from '@playwright/test'

import { Book, BOOKS } from '../__fixtures__/bookshelf-apps.js'
import { type AppView, callTool, expect, test } from './harness/index.js'
import { EVERY_VIEW_APPS } from './harness/views.js'

/** The bookshelf's book, with a link in its table: its page on the web and its editor's address. */
class LinkedBook extends Book {
  static override attributes = {
    ...Book.attributes,
    website: { type: 'url', label: 'Website' },
    editor: { type: 'email', label: 'Editor' }
  }
  static override defaultColumns = ['title', 'author', 'website', 'editor']
}

const links = (slug: string) => ({
  website: `https://books.example/${slug}`,
  editor: `${slug}@books.example`
})

test.use({
  apps: {
    ...EVERY_VIEW_APPS,
    models: { book: LinkedBook },
    fixtures: {
      book: {
        '1': { ...BOOKS.book!['1'], ...links('dune') },
        '2': { ...BOOKS.book!['2'], ...links('hyperion') }
      }
    }
  }
})

/** Every control the view shows now that is smaller than 44 by 44, with its size. */
async function smallControls(view: AppView, state: string): Promise<string[]> {
  const content = await view.contentFrame()
  return content.evaluate((where) => {
    const controls = document.querySelectorAll<HTMLElement>(
      'button, input, select, textarea, a[href], [role="button"], [tabindex]:not([tabindex="-1"])'
    )
    return [...controls].flatMap((control) => {
      const box = control.getBoundingClientRect()
      const shown =
        box.width > 0 && box.height > 0 && getComputedStyle(control).visibility !== 'hidden'
      if (!shown || (box.width >= 44 && box.height >= 44)) return []
      const name = control.getAttribute('aria-label') || control.textContent?.trim() || control.id
      return [`${where}: ${control.tagName.toLowerCase()} "${name}" is ${box.width}×${box.height}`]
    })
  }, state)
}

async function press(page: Page, view: AppView, name: RegExp | string): Promise<void> {
  await view.tabTo(view.frame.getByRole('button', { name }))
  await page.keyboard.press('Enter')
}

test('every control in a list or picker is at least 44 by 44 points', async ({
  openApp,
  page,
  server
}) => {
  test.setTimeout(60_000)
  const small: string[] = []

  const find = await openApp('find_model_app', { model: 'book', per_page: 1 })
  await expect(find.frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()
  await expect(find.frame.getByRole('link', { name: 'dune@books.example' })).toBeVisible()
  await find.frame.getByRole('checkbox', { name: 'Select Dune' }).check()
  await expect(find.frame.getByRole('link', { name: /Select all/ })).toBeVisible()
  await press(page, find, 'Filters')
  await press(page, find, '+ Add filter')
  small.push(...(await smallControls(find, 'find, a row selected, filters open')))

  const pick = await openApp('pick_model_app', { model: 'book', query: 'dune' })
  await pick.frame.getByRole('checkbox', { name: 'Select Dune' }).check()
  small.push(...(await smallControls(pick, 'pick, a result selected')))

  const multi = await openApp('multi_pick_model_app', { model: 'book' })
  await multi.frame.getByRole('checkbox', { name: 'Select Dune' }).check()
  small.push(...(await smallControls(multi, 'multi-pick, a record selected')))

  const { selection } = (await callTool(server, 'select_find_records', {
    model: 'book',
    mode: 'ids',
    ids: ['1', '2'],
    total: 2
  })) as { selection: { selectionId: string } }
  const summary = await openApp('view_selection_app', {})
  await expect(summary.frame.getByRole('button', { name: /Open/ })).toBeVisible()
  small.push(...(await smallControls(summary, 'selection view, listing selections')))
  const shown = await openApp('view_selection_app', { selectionId: selection.selectionId })
  await expect(shown.frame.getByRole('button', { name: 'Remove Dune' })).toBeVisible()
  await expect(shown.frame.getByRole('link', { name: 'https://books.example/dune' })).toBeVisible()
  small.push(...(await smallControls(shown, 'selection view, showing a selection')))

  const panel = await openApp('workflow_panel_app', {})
  await expect(panel.frame.getByRole('button', { name: /Reading review/ })).toBeVisible()
  small.push(...(await smallControls(panel, 'workflow panel')))

  expect(small).toEqual([])
})
