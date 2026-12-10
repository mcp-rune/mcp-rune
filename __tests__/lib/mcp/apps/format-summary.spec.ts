/**
 * The summary helpers an app author words a result with, exported from `./apps`.
 *
 * `formatAppSummary` says the view's controls (`viewContext`) as they are
 * where the host renders views, as a condition where that is unknown, and
 * not at all where it renders none; `extractIds` answers a record's id, or
 * `'?'` for one without; `appResponseMeta` marks the payload transient only
 * where the host renders views. These are public commitments, so each is
 * stated here under its own name.
 */

import { appResponseMeta, extractIds, formatAppSummary } from '#src/apps.js'

const CONTROLS = 'Users may click Send Selection.'

function summaryFor(rendersViews: boolean | undefined): string {
  return formatAppSummary({
    toolName: 'find_model_app',
    count: 2,
    ids: ['1', '2'],
    viewContext: CONTROLS,
    ...(rendersViews !== undefined && { rendersViews })
  })
}

describe('formatAppSummary', () => {
  it("a summary for a host whose support is unknown states the view's controls only as a condition", () => {
    const summary = summaryFor(undefined)

    expect(summary).toContain(`If the view was shown: ${CONTROLS}`)
    expect(summary).toMatch(/may not have been shown/)
  })

  it("a summary for a host that renders views states the view's controls as they are", () => {
    const summary = summaryFor(true)

    expect(summary).toContain(CONTROLS)
    expect(summary).not.toContain('If the view was shown')
  })

  it("a summary for a host that renders no view leaves the view's controls out", () => {
    expect(summaryFor(false)).not.toContain('Send Selection')
  })
})

describe('extractIds', () => {
  it('extractIds answers each record id, and a question mark for a record without one', () => {
    expect(extractIds([{ id: '1' }, { id: 2 }, { title: 'Untitled' }, { id: null }])).toEqual([
      '1',
      2,
      '?',
      '?'
    ])
  })
})

describe('appResponseMeta', () => {
  it('appResponseMeta marks the payload transient only for a host that renders views', () => {
    expect(appResponseMeta('Displayed 2 records.', true)).toEqual({
      _meta: { context: { lifecycle: 'transient', summary: 'Displayed 2 records.' } }
    })
    expect(appResponseMeta('Found 2 records.', false)).toEqual({})
    expect(appResponseMeta('Found 2 records.', undefined)).toEqual({})
  })
})
