/**
 * Record Schema — the JSON Schema of one record of a model as the backend
 * sends it, derived from `static attributes` and `static associations`.
 *
 *   class Book extends BaseModel {
 *     static attributes   = { pages: { type: 'integer', description: 'Page count' } }
 *     static associations = { belongsTo: { author: { target_model: 'author' } } }
 *   }
 *
 *   recordSchemaOf(Book).schema →
 *     { type: 'object',
 *       properties: {
 *         id:        { type: ['string', 'integer'], … },
 *         pages:     { anyOf: [{ type: 'integer' }, { type: 'null' }], description: 'Page count' },
 *         author:    { description: … },                       // belongsTo, untyped
 *         author_id: { description: … } },
 *       additionalProperties: true }
 *
 * Each attribute is typed by its kind's `jsonSchema`, or `null`; a kind
 * declaring none leaves it unconstrained. No property is required, since a
 * caller may pick a subset of fields, and undeclared properties are allowed,
 * since backends return links, ids and expanded associations beside the
 * attributes. Reached through `modelLayer(name).recordSchema`.
 */

import '#src/mcp/models/kinds/index.js'

import { getKind, kindOptsFrom, UnknownKindError } from '#src/mcp/models/kinds/index.js'
import type { AttributeDefinition } from '#src/mcp/models/model-definitions.js'
import { matchesJsonSchema } from '#src/mcp/protocol/index.js'
import type { JsonSchema } from '#src/mcp/protocol/protocol-definitions.js'
import type { ModelClassLike } from '#src/mcp/schema/types.js'

/** An attribute whose value a record must carry in its kind's wire shape. */
interface TypedAttribute {
  name: string
  kind: string
  schema: JsonSchema
}

export interface DerivedRecordSchema {
  schema: JsonSchema
  typed: TypedAttribute[]
}

/** The attribute whose value contradicts its kind, and that kind. */
export interface KindContradiction {
  attribute: string
  kind: string
}

interface DescribedAssociation {
  target_model?: string
  description?: string
}

const derivedSchemas = new WeakMap<ModelClassLike, DerivedRecordSchema>()

function kindSchemaOf(definition: AttributeDefinition): JsonSchema | undefined {
  if (!definition.type) return undefined
  try {
    const schema = getKind(definition.type, definition.format).jsonSchema?.(
      kindOptsFrom(definition)
    )
    return schema && Object.keys(schema).length > 0 ? schema : undefined
  } catch (error) {
    if (error instanceof UnknownKindError) return undefined
    throw error
  }
}

function kindName(definition: AttributeDefinition): string {
  return definition.format ? `${definition.type} (format ${definition.format})` : definition.type
}

function attributeDescription(definition: AttributeDefinition): string | undefined {
  if (definition.description) return definition.description
  if (definition.derived)
    return `Copied from ${definition.derived.from}.${definition.derived.field}`
  return undefined
}

function associationProperties(model: ModelClassLike): Record<string, JsonSchema> {
  const properties: Record<string, JsonSchema> = {}
  const belongsTo = (model.associations?.belongsTo ?? {}) as Record<string, DescribedAssociation>
  for (const [name, association] of Object.entries(belongsTo)) {
    const target = association.target_model ?? name
    properties[name] = { description: association.description ?? `The associated ${target}` }
    properties[`${name}_id`] = { description: `The id of the associated ${target}` }
  }
  const hasMany = (model.associations?.hasMany ?? {}) as Record<string, DescribedAssociation>
  for (const [name, association] of Object.entries(hasMany)) {
    const target = association.target_model ?? name
    properties[name] = {
      description: association.description ?? `The associated ${target} records`
    }
  }
  return properties
}

function deriveRecordSchema(model: ModelClassLike): DerivedRecordSchema {
  const properties: Record<string, JsonSchema> = {
    id: { type: ['string', 'integer'], description: 'The record id' },
    ...associationProperties(model)
  }
  const typed: TypedAttribute[] = []
  for (const [name, definition] of Object.entries(model.attributes ?? {})) {
    if (definition === null || typeof definition !== 'object') continue
    const kind = kindSchemaOf(definition)
    const description = attributeDescription(definition)
    properties[name] = {
      ...(kind && { anyOf: [kind, { type: 'null' }] }),
      ...(description && { description })
    }
    if (kind) typed.push({ name, kind: kindName(definition), schema: kind })
  }
  const description = (model as { description?: unknown }).description
  return {
    schema: {
      type: 'object',
      ...(typeof description === 'string' && description && { description }),
      properties,
      additionalProperties: true
    },
    typed
  }
}

/** The record schema of `model`, derived once per model class. */
export function recordSchemaOf(model: ModelClassLike): DerivedRecordSchema {
  let derived = derivedSchemas.get(model)
  if (!derived) {
    derived = deriveRecordSchema(model)
    derivedSchemas.set(model, derived)
  }
  return derived
}

/**
 * The first attribute of `record` whose value is neither `null` nor of its
 * kind's wire shape, with that kind; `undefined` when every value fits.
 */
export function kindContradiction(
  model: ModelClassLike,
  record: Record<string, unknown>
): KindContradiction | undefined {
  for (const { name, kind, schema } of recordSchemaOf(model).typed) {
    const value = record[name]
    if (value === undefined || value === null) continue
    if (!matchesJsonSchema(schema, value)) return { attribute: name, kind }
  }
  return undefined
}
