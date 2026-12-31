/**
 * The form views by keyboard, in a real engine: the searchable select a
 * form draws for a long list of options, found by its roles (`combobox` and
 * its `listbox`); a submit refused on a field, which takes the person to the
 * field; a decimal sent as typed; Done keeping the focus after a save and
 * after a refusal that names no field; and the forms checked by axe with
 * nothing left for a person to judge. What the view does for each result is in the happy-dom suite
 * (`__tests__/lib/mcp/apps/views/model-form.spec.ts`).
 */

import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { BaseModel } from '#src/mcp/models/base-model.js'

import { DARK_HOST, LIGHT_HOST } from '../__fixtures__/bookshelf-apps.js'
import { expect, type McpUiHostContext, test } from './harness/index.js'

class Author extends BaseModel {
  static override api = { endpoint: 'authors' }
  static override attributes = { name: { type: 'string', label: 'Name', required: true } }
}

/** A book whose author is chosen from fifty, and whose rating has a range. */
class ShelvedBook extends BaseModel {
  static override api = { endpoint: 'books' }
  static override associations = { belongsTo: { author: { target_model: 'author' } } }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    author_id: { type: 'string', label: 'Author', required: true },
    rating: { type: 'integer', label: 'Rating', validation: { min: 1, max: 5 } }
  }
}

const AUTHORS = Object.fromEntries(
  Array.from({ length: 50 }, (_, index) => {
    const id = String(index + 1)
    return [id, { id, name: `Author ${id}` }]
  })
)

test.describe('a form with fifty authors to choose from', () => {
  test.use({
    apps: {
      fixtures: { book: {}, author: AUTHORS },
      models: { book: ShelvedBook, author: Author }
    }
  })

  test('a person opens, filters and chooses in the searchable select by keyboard', async ({
    openApp,
    page
  }) => {
    const view = await openApp('new_model_app', { model: 'book', mode: 'form' })
    const { frame } = view
    const author = frame.getByRole('combobox', { name: /Author/ })
    const listbox = frame.getByRole('listbox', { name: /Author/ })
    await expect(author).toHaveAttribute('aria-expanded', 'false')
    await expect(listbox).toBeHidden()

    await view.tabTo(author)
    await page.keyboard.press('ArrowDown')
    await expect(listbox).toBeVisible()
    await expect(author).toHaveAttribute('aria-expanded', 'true')
    await expect(listbox.getByRole('option')).toHaveCount(50)

    await page.keyboard.type('Author 4')
    // Author 4, then Author 40 to 49.
    await expect(listbox.getByRole('option')).toHaveCount(11)
    const active = () =>
      author.evaluate(
        (input) =>
          document.getElementById(input.getAttribute('aria-activedescendant') ?? '')?.textContent
      )
    await expect.poll(active).toBe('Author 4')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    await expect.poll(active).toBe('Author 41')
    await page.keyboard.press('Enter')

    await expect(author).toHaveValue('Author 41')
    await expect(listbox).toBeHidden()
    await expect(author).toBeFocused()

    // Escape closes the list without choosing, and Tab leaves the choice as it was.
    await page.keyboard.press('ArrowDown')
    await expect(listbox).toBeVisible()
    await page.keyboard.press('End')
    await page.keyboard.press('Escape')
    await expect(listbox).toBeHidden()
    await expect(author).toHaveValue('Author 41')
  })

  test('a person fills the new view by keyboard, is taken to the field a submit refuses, corrects it and saves', async ({
    openApp,
    page,
    server
  }) => {
    const view = await openApp('new_model_app', { model: 'book', mode: 'form' })
    const { frame } = view
    const done = frame.getByRole('button', { name: /Done/ })
    await expect(done).toBeDisabled()

    await view.tabTo(frame.getByRole('textbox', { name: /Title/ }))
    await page.keyboard.type('Neuromancer')
    await expect(done).toBeDisabled()
    await view.tabTo(frame.getByRole('combobox', { name: /Author/ }))
    await page.keyboard.type('Author 17')
    await page.keyboard.press('Enter')
    await expect(done).toBeEnabled()
    const rating = frame.getByRole('spinbutton', { name: 'Rating' })
    await view.tabTo(rating)
    await page.keyboard.type('9')
    await view.tabTo(done)
    await page.keyboard.press('Enter')

    await expect(frame.getByRole('alert')).toHaveText('1 field is not valid')
    await expect(rating).toBeFocused()
    await expect(rating).toHaveAttribute('aria-invalid', 'true')
    await expect(rating).toHaveAccessibleDescription('Rating must be at most 5')
    expect((await view.record()).toolCalls).toEqual([])

    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.type('5')
    await view.tabTo(done)
    await page.keyboard.press('Enter')

    expect((await view.waitForToolCall('create_model')).arguments).toMatchObject({
      model: 'book',
      attributes: { title: 'Neuromancer', author_id: '17', rating: 5 }
    })
    await expect(frame.getByRole('status')).toHaveText('Book created')
    await expect(rating).not.toHaveAttribute('aria-invalid')
    const { records } = (await server.store.list('book')) as { records: Array<{ id: string }> }
    expect(records).toEqual([expect.objectContaining({ title: 'Neuromancer', author_id: '17' })])
    await expect
      .poll(async () => (await view.record()).messages)
      .toEqual([`Book created in the form (id ${records[0]!.id}).`])
  })
})

/** A book with a price, a decimal the model sets no step or range for. */
class PricedBook extends BaseModel {
  static override api = { endpoint: 'books' }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    price: { type: 'decimal', label: 'Price' }
  }
}

test.describe('a form with a decimal field', () => {
  test.use({ apps: { fixtures: { book: {} }, models: { book: PricedBook } } })

  test('a decimal value is sent as typed', async ({ openApp, page }) => {
    const view = await openApp('new_model_app', { model: 'book', mode: 'form' })
    const { frame } = view
    await view.tabTo(frame.getByRole('textbox', { name: /Title/ }))
    await page.keyboard.type('Neuromancer')
    await view.tabTo(frame.getByRole('spinbutton', { name: 'Price' }))
    await page.keyboard.type('9.99')
    await view.tabTo(frame.getByRole('button', { name: /Done/ }))
    await page.keyboard.press('Enter')

    expect((await view.waitForToolCall('create_model')).arguments).toMatchObject({
      model: 'book',
      attributes: { title: 'Neuromancer', price: 9.99 }
    })
    await expect(frame.getByRole('status')).toHaveText('Book created')
  })
})

test.describe('a backend that refuses the first save with a message naming no field', () => {
  test.use({
    apps: {
      fixtures: { book: {} },
      wrapDataLayer: (inner: DataLayer) => {
        let refused = false
        return Object.assign(Object.create(inner) as DataLayer, {
          create: async (...args: Parameters<DataLayer['create']>) => {
            if (refused) return inner.create(...args)
            refused = true
            throw new Error('The shelf is full')
          }
        })
      }
    }
  })

  test('after a save or a refusal that names no field, the focus stays on Done', async ({
    openApp,
    page
  }) => {
    const view = await openApp('new_model_app', { model: 'book', mode: 'form' })
    const { frame } = view
    const done = frame.getByRole('button', { name: /Done/ })
    await view.tabTo(frame.getByRole('textbox', { name: 'Title' }))
    await page.keyboard.type('Neuromancer')
    await view.tabTo(done)

    await page.keyboard.press('Enter')
    await expect(frame.getByRole('alert')).toContainText('The shelf is full')
    await expect(done).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(frame.getByRole('status')).toHaveText('Book created')
    await expect(done).toBeFocused()
    await expect(done).toBeDisabled()
    // Enter again on the Done that kept the focus sends nothing more.
    await page.keyboard.press('Enter')
    expect(
      (await view.record()).toolCalls.filter((call) => call.name === 'create_model')
    ).toHaveLength(2)
  })
})

/** A book with the day it was published and the moment it was shelved. */
class DatedBook extends BaseModel {
  static override api = { endpoint: 'books' }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    published_on: { type: 'date', label: 'Published' },
    shelved_at: { type: 'datetime', label: 'Shelved' }
  }
}

/**
 * Dune, published on 1 August 1965, stored as a day with a time and no zone,
 * which a browser east of UTC reads as the evening before in UTC; shelved at
 * 23:30 UTC on 1 March 2024, which is the next morning in Kolkata.
 */
const DATED_BOOKS = {
  models: { book: DatedBook },
  fixtures: {
    book: {
      '1': {
        id: '1',
        title: 'Dune',
        published_on: '1965-08-01T00:00:00',
        shelved_at: '2024-03-01T23:30:00Z'
      }
    }
  }
}

/** The host's zone, what the stored moment reads as there, and what 23:30 typed there is. */
const HOST_ZONES: Array<[string, string, string]> = [
  ['Asia/Kolkata', '2024-03-02T05:00', '2024-03-01T18:00:00.000Z'],
  ['America/Los_Angeles', '2024-03-01T15:30', '2024-03-02T07:30:00.000Z']
]

test.describe("a form's dates, in a browser in Pacific/Auckland", () => {
  test.use({ apps: DATED_BOOKS, timezoneId: 'Pacific/Auckland' })

  for (const [timeZone, shown, sent] of HOST_ZONES) {
    test(`a datetime is read and sent in the host's time zone: ${timeZone}`, async ({
      openApp
    }) => {
      const view = await openApp(
        'edit_model_app',
        { model: 'book', record_id: '1' },
        { hostContext: { ...LIGHT_HOST, timeZone } }
      )
      const { frame } = view
      const shelved = frame.getByLabel('Shelved')
      await expect(shelved).toHaveValue(shown)
      // A date is the day stored, in the browser's zone and the host's alike.
      await expect(frame.getByLabel('Published')).toHaveValue('1965-08-01')

      await shelved.fill('2024-03-01T23:30')
      await frame.getByRole('button', { name: /Done/ }).click()

      expect((await view.waitForToolCall('update_model')).arguments).toEqual({
        model: 'book',
        record_id: '1',
        attributes: { shelved_at: sent }
      })
    })
  }

  test('a host that changes its time zone while an edit is open shows the untouched moment in the new zone', async ({
    openApp
  }) => {
    const view = await openApp(
      'edit_model_app',
      { model: 'book', record_id: '1' },
      { hostContext: { ...LIGHT_HOST, timeZone: 'Asia/Kolkata' } }
    )
    const { frame } = view
    const shelved = frame.getByLabel('Shelved')
    await expect(shelved).toHaveValue('2024-03-02T05:00')

    await view.setHostContext({ ...LIGHT_HOST, timeZone: 'America/Los_Angeles' })
    await expect(shelved).toHaveValue('2024-03-01T15:30')
    await expect(frame.getByLabel('Published')).toHaveValue('1965-08-01')

    // The moment is the one stored, so a save of the title alone sends the title alone.
    await frame.getByRole('textbox', { name: /Title/ }).fill('Dune Messiah')
    await frame.getByRole('button', { name: /Done/ }).click()
    expect((await view.waitForToolCall('update_model')).arguments).toEqual({
      model: 'book',
      record_id: '1',
      attributes: { title: 'Dune Messiah' }
    })
  })
})

const WCAG_22_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']

const HOSTS: Array<[string, McpUiHostContext]> = [
  ['light, with host style variables', LIGHT_HOST],
  ['dark, with host style variables', DARK_HOST],
  ['light, without host style variables', { theme: 'light' }],
  ['dark, without host style variables', { theme: 'dark' }]
]

/** What axe finds in the open view, violations and results it could not decide alike. */
async function axeFindings(page: Page, state: string, within?: string): Promise<string[]> {
  const results = await new AxeBuilder({ page })
    .include(within ? ['#host iframe', within] : '#host iframe')
    .withTags(WCAG_22_AA)
    .analyze()
  return [
    ...results.violations.map((result) => ['violation', result] as const),
    ...results.incomplete.map((result) => ['incomplete', result] as const)
  ].flatMap(([kind, result]) =>
    result.nodes.map((node) => `${state}: ${kind} ${result.id} at ${JSON.stringify(node.target)}`)
  )
}

test('the new and edit views leave axe nothing to judge, in light and dark, with and without host style variables', async ({
  openApp,
  page
}) => {
  test.setTimeout(120_000)
  const findings: string[] = []
  for (const [host, hostContext] of HOSTS) {
    const created = await openApp('new_model_app', { model: 'book', mode: 'form' }, { hostContext })
    await expect(created.frame.getByRole('heading', { level: 1 })).toHaveText('Create Books')
    findings.push(...(await axeFindings(page, `new (${host})`)))

    const edited = await openApp(
      'edit_model_app',
      { model: 'book', record_id: '1' },
      { hostContext }
    )
    await expect(edited.frame.getByRole('textbox', { name: /Title/ })).toHaveValue('Dune')
    findings.push(...(await axeFindings(page, `edit (${host})`)))
  }
  expect(findings).toEqual([])
})

test.describe('the searchable select and a refused field, in every host theme', () => {
  test.use({
    apps: {
      fixtures: { book: {}, author: AUTHORS },
      models: { book: ShelvedBook, author: Author }
    }
  })

  test('the open list and a refused field leave axe nothing to judge', async ({
    openApp,
    page
  }) => {
    test.setTimeout(120_000)
    const findings: string[] = []
    for (const [host, hostContext] of HOSTS) {
      const view = await openApp('new_model_app', { model: 'book', mode: 'form' }, { hostContext })
      const { frame } = view
      await frame.getByRole('textbox', { name: /Title/ }).fill('Neuromancer')
      await frame.getByRole('spinbutton', { name: 'Rating' }).fill('9')
      const author = frame.getByRole('combobox', { name: /Author/ })
      await author.click()
      await page.keyboard.type('Author 2')
      await page.keyboard.press('Enter')
      await frame.getByRole('button', { name: /Done/ }).click()
      await expect(frame.getByRole('alert')).toHaveText('1 field is not valid')

      findings.push(...(await axeFindings(page, `a field refused (${host})`)))

      // The open list covers the fields below it, whose contrast is then
      // not for a person to read: the list itself is checked.
      await author.click()
      await page.keyboard.press('ArrowDown')
      await expect(frame.getByRole('listbox')).toBeVisible()
      findings.push(...(await axeFindings(page, `the list open (${host})`, '#author_id-listbox')))
    }
    expect(findings).toEqual([])
  })
})
