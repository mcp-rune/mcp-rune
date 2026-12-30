/**
 * What a write of a model's attributes must not carry. Reached through
 * `modelLayer(name).writeRefusal(attributes)`, which the tools that write
 * attributes ask before they send anything.
 *
 * Today that is a `url` attribute whose scheme is not one of
 * `LINK_SCHEMES` (http, https, mailto), the schemes a view renders as a
 * link: the `url` kind's own `validate`, applied to the attributes the write
 * supplies and to no other.
 */

import '#src/mcp/models/kinds/index.js'

import { getKind, kindOptsFrom } from '#src/mcp/models/kinds/index.js'
import type { AttributeDefinition } from '#src/mcp/models/model-definitions.js'
import type { ModelClassLike } from '#src/mcp/schema/types.js'

/** The attribute a write must not carry, and why, in words naming it. */
export interface WriteRefusal {
  attribute: string
  message: string
}

/** The first of `attributes` a write of `model` must not carry; `undefined` when none. */
export function writeRefusal(
  model: ModelClassLike,
  attributes: Record<string, unknown>
): WriteRefusal | undefined {
  const declared = (model.attributes ?? {}) as Record<string, AttributeDefinition | unknown>
  for (const [name, value] of Object.entries(attributes ?? {})) {
    const definition = declared[name]
    if (definition === null || typeof definition !== 'object') continue
    const { type } = definition as AttributeDefinition
    if (typeof type !== 'string' || type.toLowerCase() !== 'url') continue
    const error = getKind('url').validate(value, kindOptsFrom(definition as AttributeDefinition))
    if (error) return { attribute: name, message: `${name} ${error}` }
  }
  return undefined
}
