// @vitest-environment happy-dom

/**
 * The chips that summarize a list's active filters
 *
 * `renderFilterChips` draws one chip per active filter, labelled from the
 * filter's definition, and `formatFilterValue` words its value: a list, a
 * range, quoted text, or a humanized enum value.
 *
 * Without it, only the values the view journeys filter by were worded by a
 * test: a range with one bound, a numeric range and an empty one were not.
 */

import {
  formatFilterValue,
  formatRangeValue,
  renderFilterChips
} from '#src/mcp/apps/shared/filter-chips.js'
import { pluralize, required, shownSummary } from '#src/mcp/apps/shared/helpers.js'

describe('formatFilterValue', () => {
  it('humanizes an enum value, and each value of a list', () => {
    expect(formatFilterValue('want_to_read', { type: 'enum' })).toBe('Want To Read')
    expect(formatFilterValue(['reading', 'want_to_read'], {})).toBe('Reading, Want To Read')
  })

  it('quotes free text, and shows a number as it is', () => {
    expect(formatFilterValue('dune', { type: 'text' })).toBe('"dune"')
    expect(formatFilterValue(4, { type: 'number' })).toBe('4')
  })

  it('words a range by the bounds it carries', () => {
    expect(
      formatFilterValue({ from: '2024-01-01', to: '2024-12-31' }, { type: 'date_range' })
    ).toBe('2024-01-01 — 2024-12-31')
    expect(formatRangeValue({ from: '2024-01-01' }, { type: 'date_range' })).toBe('from 2024-01-01')
    expect(formatRangeValue({ to: '2024-12-31' }, { type: 'date_range' })).toBe('until 2024-12-31')
    expect(formatRangeValue({ min: 3 }, { type: 'number_range' })).toBe('≥ 3')
    expect(formatRangeValue({ max: 5 }, { type: 'number_range' })).toBe('≤ 5')
    expect(formatRangeValue({ min: 3, max: 5 }, { type: 'number_range' })).toBe('3 — 5')
    expect(formatRangeValue({}, { type: 'number_range' })).toBe('(any)')
  })
})

describe('renderFilterChips', () => {
  function chips(container: HTMLElement): string[] {
    return [...container.querySelectorAll('.mr-badge')].map((chip) => chip.textContent ?? '')
  }

  it('draws a chip per filter, labelled from its definition or its name', () => {
    const container = document.createElement('div')

    renderFilterChips(
      container,
      { status: 'reading', min_rating: 4 },
      { status: { label: 'Reading status', type: 'enum' } }
    )

    expect(chips(container)).toEqual(['Reading status Reading', 'Min Rating 4'])
  })

  it('escapes a value, which a person typed', () => {
    const container = document.createElement('div')

    renderFilterChips(container, { title: '<b>dune</b>' }, { title: { type: 'text' } })

    expect(container.querySelector('b')).toBeNull()
    expect(chips(container)).toEqual(['Title "<b>dune</b>"'])
  })

  it('replaces the chips already there, unless asked to add to them', () => {
    const container = document.createElement('div')
    renderFilterChips(container, { status: 'reading' }, {})

    renderFilterChips(container, { rating: 5 }, {}, { append: true })
    expect(chips(container)).toEqual(['Status Reading', 'Rating 5'])

    renderFilterChips(container, { rating: 5 }, {})
    expect(chips(container)).toEqual(['Rating 5'])
  })
})

describe('the words of a list summary', () => {
  it('pluralizes a model name the way the titles do', () => {
    expect(['book', 'category', 'day', 'class', 'box', 'branch', 'wish'].map(pluralize)).toEqual([
      'books',
      'categories',
      'days',
      'classes',
      'boxes',
      'branches',
      'wishes'
    ])
  })

  it('says what a list shows, with the page when there is one', () => {
    expect(shownSummary({ shown: 20, total: 134, model: 'book', page: 2 })).toBe(
      'Showing 20 of 134 books, page 2'
    )
    expect(shownSummary({ shown: 1, total: 1, model: 'reading_list' })).toBe(
      'Showing 1 of 1 reading list'
    )
  })
})

describe('required', () => {
  it('answers a value that is there, an empty one included', () => {
    expect(required('book', 'model')).toBe('book')
    expect(required('', 'model')).toBe('')
    expect(required(0, 'total')).toBe(0)
  })

  it('throws, naming what is missing, for a value a result did not carry', () => {
    expect(() => required(null, 'model')).toThrow(new TypeError('The view has no model'))
    expect(() => required(undefined, 'options')).toThrow(new TypeError('The view has no options'))
  })
})
