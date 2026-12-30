/**
 * Dates as the list and detail views show them, in a browser whose time zone
 * and locale are set per context: a date-only value is the day stored, west
 * and east of UTC, and a host that names its locale and time zone has dates
 * shown in them rather than in the browser's.
 */

import { Book, LIGHT_HOST } from '../__fixtures__/bookshelf-apps.js'
import { expect, test } from './harness/index.js'

/** The bookshelf's book, with the day it was published and the moment it was shelved. */
class DatedBook extends Book {
  static override attributes = {
    ...Book.attributes,
    published_on: { type: 'date', label: 'Published' },
    shelved_at: { type: 'datetime', label: 'Shelved' }
  }
  static override defaultColumns = ['title', 'published_on', 'shelved_at']
}

const DATED_BOOKS = {
  models: { book: DatedBook },
  fixtures: {
    book: {
      '1': {
        id: '1',
        title: 'Dune',
        published_on: '1965-08-01',
        shelved_at: '2024-03-01T23:30:00Z'
      }
    }
  }
}

test.use({ apps: DATED_BOOKS, locale: 'en-US' })

for (const timezoneId of ['America/Los_Angeles', 'Pacific/Auckland']) {
  test.describe(`in a browser in ${timezoneId}`, () => {
    test.use({ timezoneId })

    test('a date-only value shows the same day in every time zone', async ({ openApp }) => {
      const list = await openApp('find_model_app', { model: 'book' })
      await expect(list.frame.getByRole('cell', { name: 'Dune', exact: true })).toBeVisible()
      await expect(list.frame.getByRole('cell', { name: 'Aug 1, 1965', exact: true })).toBeVisible()

      const detail = await openApp('show_model_app', { model: 'book', ids: ['1'] })
      await expect(detail.frame.getByRole('heading', { name: 'Book Detail' })).toBeVisible()
      await expect(detail.frame.getByText('Aug 1, 1965', { exact: true })).toBeVisible()
    })
  })
}

test.describe('in a browser in America/New_York', () => {
  test.use({ timezoneId: 'America/New_York' })

  test("dates follow the host's locale and time zone", async ({ openApp }) => {
    // Without them, the browser's: the moment shelved is still the evening of 1 March.
    const browsers = await openApp('find_model_app', { model: 'book' })
    await expect(
      browsers.frame.getByRole('cell', { name: 'Mar 1, 2024, 6:30 PM', exact: true })
    ).toBeVisible()

    const view = await openApp(
      'find_model_app',
      { model: 'book' },
      { hostContext: { ...LIGHT_HOST, locale: 'de-DE', timeZone: 'Asia/Tokyo' } }
    )
    await expect(
      view.frame.getByRole('cell', { name: '02.03.2024, 08:30', exact: true })
    ).toBeVisible()
    await expect(view.frame.getByRole('cell', { name: '01.08.1965', exact: true })).toBeVisible()
  })
})
