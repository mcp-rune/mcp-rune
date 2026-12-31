/**
 * What a write of a model's attributes must not carry. Reached through
 * `modelLayer(name).writeRefusal(attributes)`, which the tools that write
 * attributes ask before they send anything.
 *
 * A value of an attribute of the `url` kind (resolved as `getKind` resolves
 * it, so `{ type: 'string', format: 'url' }` and a deployer's `url:<format>`
 * narrowing count) that parses as an absolute URL, as a browser parses it,
 * whose scheme is not one of `URL_ATTRIBUTE_SCHEMES` (http, https). A value
 * that is not an absolute URL (`example.com/a`, `/uploads/cover.png`) is
 * written as before, and the view shows it as text. Only the attributes the
 * write supplies are checked. `validate_form` runs the kind's own `validate`,
 * which for `type: 'url'` and `format: 'url'` refuses the same schemes and
 * also a value that is not an absolute URL, and for a deployer's narrowing is
 * whatever that kind declares.
 */

import '#src/mcp/models/kinds/index.js'

import { kindKey, URL_ATTRIBUTE_SCHEMES } from '#src/mcp/models/kinds/index.js'
import type { AttributeDefinition } from '#src/mcp/models/model-definitions.js'
import type { ModelClassLike } from '#src/mcp/schema/types.js'

/** The attribute a write must not carry, and why, in words naming it. */
export interface WriteRefusal {
  attribute: string
  message: string
}

function isUrlKind({ type, format }: AttributeDefinition): boolean {
  const key = kindKey(type as string | undefined, format)
  return key !== undefined && key.split(':')[0] === 'url'
}

/** The scheme of `value` when it parses as an absolute URL; `undefined` otherwise. */
function schemeOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  try {
    return new URL(value).protocol
  } catch {
    return undefined
  }
}

/** The first of `attributes` a write of `model` must not carry; `undefined` when none. */
export function writeRefusal(
  model: ModelClassLike,
  attributes: Record<string, unknown>
): WriteRefusal | undefined {
  const declared = (model.attributes ?? {}) as Record<string, unknown>
  for (const [name, value] of Object.entries(attributes ?? {})) {
    const definition = declared[name]
    if (definition === null || typeof definition !== 'object') continue
    if (!isUrlKind(definition as AttributeDefinition)) continue
    const scheme = schemeOf(value)
    if (scheme !== undefined && !URL_ATTRIBUTE_SCHEMES.has(scheme)) {
      return { attribute: name, message: `${name} must be an http or https URL` }
    }
  }
  return undefined
}
