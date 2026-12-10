/**
 * The form a model layer builds for a set of a model's fields
 *
 * A form elicitation is a flat object of strings, numbers, booleans and
 * enums. `modelLayer(name).formFor(fields)` splits the fields it is given
 * into those a form can ask for, typed by their kind, titled by `label` and
 * described by `description`, and those it cannot: an attribute of a kind no
 * flat form expresses, one the model does not declare, and one declared
 * `secret`, which the specification forbids asking for in a form. Every field
 * asked for is required but a boolean, which the form shows preset to `false`.
 */

import { createModelLayer } from '#src/mcp/model-layer/model-layer.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { AttributesConfig } from '#src/mcp/models/model-definitions.js'
import { formElicitation } from '#src/mcp/protocol/index.js'

class Book extends BaseModel {
  static override attributes: AttributesConfig = {
    title: { type: 'string', label: 'Title', description: 'The title on the cover' },
    summary: { type: 'text' },
    contact: { type: 'email' },
    website: { type: 'url' },
    published_on: { type: 'date' },
    shelved_at: { type: 'datetime' },
    pages: { type: 'integer' },
    price: { type: 'decimal' },
    stars: { type: 'integer', format: 'rating', max: 10 },
    score: { type: 'rating' },
    signed: { type: 'boolean' },
    status: { type: 'enum', enumValues: ['reading', 'completed'] },
    formats: { type: 'array', enumValues: ['hardcover', 'ebook'] },
    layout: { type: 'json' },
    cover: { type: 'base64' },
    tags: { type: 'array' },
    password: { type: 'string', secret: true }
  }
}

const formFor = (fields: string[]) => createModelLayer(Book).formFor(fields)

const requestedSchema = (fields: string[]) =>
  formElicitation('Fill in the book', formFor(fields).schema).params.requestedSchema

describe('the form for a set of fields', () => {
  it('each kind a flat form expresses is asked for as a form field', () => {
    const fields = [
      'title',
      'summary',
      'contact',
      'website',
      'published_on',
      'shelved_at',
      'pages',
      'price',
      'stars',
      'score',
      'signed',
      'status',
      'formats'
    ]

    expect(formFor(fields)).toMatchObject({ fields, unaskable: [] })
    expect(requestedSchema(fields).properties).toMatchObject({
      title: { type: 'string', title: 'Title', description: 'The title on the cover' },
      summary: { type: 'string' },
      contact: { type: 'string', format: 'email' },
      website: { type: 'string', format: 'uri' },
      published_on: { type: 'string', format: 'date' },
      shelved_at: { type: 'string', format: 'date-time' },
      pages: { type: 'integer' },
      price: { type: 'number' },
      stars: { type: 'integer', minimum: 0, maximum: 10 },
      score: { type: 'integer', minimum: 0, maximum: 5 },
      signed: { type: 'boolean' },
      status: { type: 'string', enum: ['reading', 'completed'] },
      formats: { type: 'array', items: { type: 'string', enum: ['hardcover', 'ebook'] } }
    })
  })

  it('a JSON, binary or free array attribute, and one the model does not declare, cannot be asked for', () => {
    expect(formFor(['title', 'layout', 'cover', 'tags', 'author'])).toMatchObject({
      fields: ['title'],
      unaskable: ['layout', 'cover', 'tags', 'author']
    })
  })

  it('an attribute declared secret is never put in a form', () => {
    const form = formFor(['title', 'password'])

    expect(form).toMatchObject({ fields: ['title'], unaskable: ['password'] })
    expect(Object.keys(requestedSchema(['title', 'password']).properties)).toEqual(['title'])
  })

  it('every field asked for is required but a boolean', () => {
    expect(requestedSchema(['title', 'signed', 'pages']).required).toEqual(['title', 'pages'])
  })

  it('a text field asked for cannot be answered empty', () => {
    expect(requestedSchema(['title', 'summary']).properties).toMatchObject({
      title: { type: 'string', minLength: 1 },
      summary: { type: 'string', minLength: 1 }
    })
    expect(formFor(['title']).schema.safeParse({ title: '' }).success).toBe(false)
  })

  it('a boolean field is shown preset to false, the value an answer leaving it unset records', () => {
    expect(requestedSchema(['signed']).properties.signed).toEqual({
      type: 'boolean',
      default: false
    })
    expect(formFor(['signed']).schema.parse({})).toEqual({ signed: false })
  })
})
