/**
 * What a view reads from a failed tool call
 *
 * `app-init.ts` holds the one reading of a failed result's text. A view's
 * status bar shows the message `readToolResult` answers; the form also shows
 * a message beside each field the payload names, through `parseToolError`.
 * Both read the payload the same way: the text itself when it is not JSON,
 * the payload's `error` when that is text, otherwise the `message` of its
 * `error` or of the payload.
 *
 * Without it, the form read a failed submit with a parser of its own, which
 * printed an `error` object as `[object Object]`, and said "Submission
 * failed" for a payload whose `error` was text beside its per-field `errors`.
 */

import { Window } from 'happy-dom'

import { parseToolError, readToolResult } from '#src/mcp/apps/shared/app-init.js'

function failed(payload?: unknown) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return { isError: true, content: payload === undefined ? [] : [{ type: 'text', text }] }
}

function statusBar(): HTMLElement {
  return new Window().document.createElement('div') as unknown as HTMLElement
}

describe('parseToolError', () => {
  it('answers null for a call that did not fail', () => {
    expect(parseToolError({ content: [{ type: 'text', text: '{"id":"7"}' }] })).toBeNull()
    expect(parseToolError(undefined)).toBeNull()
  })

  it('reads a plain-text error as its message, which is what the data tools answer', () => {
    expect(parseToolError(failed('Title has already been taken'))).toEqual({
      fieldErrors: {},
      message: 'Title has already been taken'
    })
  })

  it('answers no message for a failure that says nothing, so the form uses its own wording', () => {
    expect(parseToolError(failed())).toEqual({ fieldErrors: {}, message: undefined })
  })

  it.each([
    ['an error that is text', { error: 'The book is archived' }, 'The book is archived'],
    [
      'the message of an error object',
      { error: { message: 'Rating is out of range' } },
      'Rating is out of range'
    ],
    ['the message of the payload', { message: 'The shelf is full' }, 'The shelf is full'],
    [
      'an error before a message',
      { message: 'Request failed', error: 'The book is archived' },
      'The book is archived'
    ]
  ])('reads %s', (_, payload, message) => {
    expect(parseToolError(failed(payload))).toEqual({ fieldErrors: {}, message })
  })

  it('reads the message of each field a payload names, joining a field with several', () => {
    const errors = { title: ["can't be blank", 'is too short'], rating: 'must be 1 to 5' }

    expect(parseToolError(failed({ errors }))).toEqual({
      fieldErrors: { title: "can't be blank; is too short", rating: 'must be 1 to 5' },
      message: undefined
    })
  })

  it('reads the fields under an error object, with the message beside them', () => {
    const payload = { error: { message: 'Validation failed', errors: { title: ['is taken'] } } }

    expect(parseToolError(failed(payload))).toEqual({
      fieldErrors: { title: 'is taken' },
      message: 'Validation failed'
    })
  })

  it('reads an error that is text beside the fields as the message', () => {
    const payload = { error: 'Validation failed', errors: { title: ['is taken'] } }

    expect(parseToolError(failed(payload))).toEqual({
      fieldErrors: { title: 'is taken' },
      message: 'Validation failed'
    })
  })

  it('reads JSON that is not an object as text', () => {
    expect(parseToolError(failed('null'))).toEqual({ fieldErrors: {}, message: 'null' })
    expect(parseToolError(failed('[1,2]'))).toEqual({ fieldErrors: {}, message: '[1,2]' })
  })
})

describe('the message a status bar shows and the one a form shows', () => {
  it.each([
    ['plain text', 'Title has already been taken'],
    ['an error that is text', { error: 'The book is archived' }],
    ['an error object', { error: { message: 'Rating is out of range' } }],
    ['a message', { message: 'The shelf is full' }],
    ['a message and an error', { message: 'Request failed', error: 'The book is archived' }]
  ])('are the same for %s', (_, payload) => {
    const result = failed(payload)

    expect(readToolResult(result, statusBar()).error).toBe(parseToolError(result)?.message)
  })

  it('a failure that says nothing is named by each in its own words', () => {
    const read = readToolResult(failed(), statusBar())

    expect(read).toEqual({ data: undefined, error: 'The tool call failed', failed: true })
    expect(parseToolError(failed())?.message).toBeUndefined()
  })

  it('a failed call that names a code answers it beside its message', () => {
    const read = readToolResult(
      failed({ error: 'The selection has expired', code: 'selection_not_found' }),
      statusBar()
    )

    expect(read).toEqual({
      data: undefined,
      error: 'The selection has expired',
      code: 'selection_not_found',
      failed: true
    })
  })
})
