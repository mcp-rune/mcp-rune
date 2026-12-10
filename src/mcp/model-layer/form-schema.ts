/**
 * Model form — the fields of a model a client can show the user as a form,
 * derived from `static attributes`, for a tool asking the user for them
 * through a form elicitation.
 *
 *   class Book extends BaseModel {
 *     static attributes = {
 *       title:  { type: 'string', required: true, label: 'Title' },
 *       status: { type: 'enum', required: true, enumValues: ['reading', 'completed'] },
 *       review: { type: 'json' }
 *     }
 *   }
 *
 *   formOf(Book, ['title', 'status', 'review']) →
 *     { fields: ['title', 'status'], unaskable: ['review'],
 *       schema: z.object({ title: z.string(), status: z.enum([...]) }) }
 *
 * A form is a flat object of strings, numbers, booleans and enums. A field
 * is asked for when its kind is one of those: string, text, email, url,
 * date, datetime, integer, decimal, rating, boolean, enum, or an array with
 * `enumValues`. An association, a JSON, binary or deployer kind, an array of
 * anything else, and an attribute declared `secret` are never asked for: the
 * specification forbids a secret in a form. Every field asked for is
 * required but a boolean, which a form cannot leave unanswered.
 */

import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import type { AttributeDefinition } from '#src/mcp/models/model-definitions.js'
import type { ModelClassLike } from '#src/mcp/schema/types.js'

export interface ModelForm {
  /** The fields the form asks for, in the order they were named. */
  readonly fields: string[]
  /** The fields named that a form cannot ask for, in the order they were named. */
  readonly unaskable: string[]
  /** The fields named that are declared `secret`, which no one may ask the user for. */
  readonly secret: string[]
  /** The form as a flat Zod object, each field titled by its `label` and described by its `description`. */
  readonly schema: z.ZodObject
  /**
   * The value a field the user left unanswered takes: `false` for each
   * boolean, since a checkbox left unticked sends nothing.
   */
  readonly unanswered: Record<string, unknown>
}

const DEFAULT_RATING_MAX = 5

function choices(definition: AttributeDefinition): [string, ...string[]] | undefined {
  const values = definition.enumValues
  return values && values.length > 0 ? (values as [string, ...string[]]) : undefined
}

function ratingField(definition: AttributeDefinition): ZodTypeAny {
  return z
    .number()
    .int()
    .min(0)
    .max(definition.max ?? DEFAULT_RATING_MAX)
}

function fieldOf(definition: AttributeDefinition): ZodTypeAny | undefined {
  if (definition.secret) return undefined
  const values = choices(definition)
  switch (definition.type) {
    case 'string':
    case 'text':
    case 'enum':
      return values ? z.enum(values) : z.string()
    case 'email':
      return z.email()
    case 'url':
      return z.url()
    case 'date':
      return z.iso.date()
    case 'datetime':
      return z.iso.datetime({ offset: true })
    case 'integer':
      return definition.format === 'rating' ? ratingField(definition) : z.number().int()
    case 'decimal':
      return z.number()
    case 'rating':
      return ratingField(definition)
    case 'boolean':
      return z.boolean().optional()
    case 'array':
      return values ? z.array(z.enum(values)) : undefined
    default:
      return undefined
  }
}

function described(field: ZodTypeAny, definition: AttributeDefinition): ZodTypeAny {
  const { label, description } = definition
  if (!label && !description) return field
  return field.meta({ ...(label && { title: label }), ...(description && { description }) })
}

/** The form asking for `names` of `model`'s attributes. */
export function formOf(model: ModelClassLike, names: readonly string[]): ModelForm {
  const attributes = (model.attributes ?? {}) as Record<string, AttributeDefinition | undefined>
  const fields: string[] = []
  const unaskable: string[] = []
  const secret: string[] = []
  const shape: Record<string, ZodTypeAny> = {}
  const unanswered: Record<string, unknown> = {}
  for (const name of names) {
    const definition = Object.hasOwn(attributes, name) ? attributes[name] : undefined
    const field = definition && typeof definition === 'object' ? fieldOf(definition) : undefined
    if (definition?.secret) secret.push(name)
    if (field === undefined) {
      unaskable.push(name)
      continue
    }
    fields.push(name)
    shape[name] = described(field, definition!)
    if (definition!.type === 'boolean') unanswered[name] = false
  }
  return { fields, unaskable, secret, schema: z.object(shape), unanswered }
}
