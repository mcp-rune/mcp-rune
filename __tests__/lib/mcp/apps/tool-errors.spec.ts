/**
 * What a view reads from a failed tool call
 *
 * `app-init.ts` reads a failed result's text, and nothing else does, in the
 * two ways the views have always read it. A view's status bar shows the
 * message `readToolResult` answers: the payload's `error` when that is text,
 * otherwise the `message` of its `error` or of the payload, otherwise the
 * text. A form that sends its own record reads it through `parseToolError`:
 * the fields the payload names, and as its message a top-level `message`
 * before `error`. The two agree on plain text and on a payload that has one
 * of `error` and `message`, and differ on a payload that has both.
 *
 * What each form shows for each text is the table of `view-paths.spec.ts`;
 * here are the function's own answers.
 *
 * Without it, a reader merged from the two could take either order for
 * both, and one of the two would show its user a different message.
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
      'a message before an error',
      { message: 'Request failed', error: 'The book is archived' },
      'Request failed'
    ],
    [
      'a message before the message of an error object',
      { message: 'Request failed', error: { message: 'Rating is out of range' } },
      'Request failed'
    ],
    ['a message that is a number', { message: 42 }, '42'],
    [
      'the text for an error object that has no message',
      { error: { code: 1 } },
      '{"error":{"code":1}}'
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

  it('reads a message that is not text beside the fields as its text', () => {
    expect(parseToolError(failed({ message: 42, errors: { title: 'bad' } }))).toEqual({
      fieldErrors: { title: 'bad' },
      message: '42'
    })
  })

  it('reads JSON that is not an object as text, and a JSON string as that string', () => {
    expect(parseToolError(failed('null'))).toEqual({ fieldErrors: {}, message: 'null' })
    expect(parseToolError(failed('[1,2]'))).toEqual({ fieldErrors: {}, message: '[1,2]' })
    expect(parseToolError(failed('4.20'))).toEqual({ fieldErrors: {}, message: '4.20' })
    expect(parseToolError(failed('"The book is archived"'))).toEqual({
      fieldErrors: {},
      message: 'The book is archived'
    })
    expect(parseToolError(failed('""'))).toEqual({ fieldErrors: {}, message: '""' })
  })
})

describe('the message a status bar shows and the one a form shows', () => {
  it.each([
    ['plain text', 'Title has already been taken'],
    ['an error that is text', { error: 'The book is archived' }],
    ['an error object', { error: { message: 'Rating is out of range' } }],
    ['a message', { message: 'The shelf is full' }]
  ])('are the same for %s', (_, payload) => {
    const result = failed(payload)

    expect(readToolResult(result, statusBar()).error).toBe(parseToolError(result)?.message)
  })

  it('differ for a payload with both: the status bar reads the error, the form the message', () => {
    const result = failed({ message: 'Request failed', error: 'The book is archived' })

    expect(readToolResult(result, statusBar()).error).toBe('The book is archived')
    expect(parseToolError(result)?.message).toBe('Request failed')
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
