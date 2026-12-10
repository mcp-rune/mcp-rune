/**
 * The JSON Schema each kind declares for its value as the backend sends it,
 * which a model's record schema types its attributes with.
 *
 * The contract: every built-in kind declares one; a deployer's kind that
 * declares none leaves its attributes unconstrained, so a record schema
 * never refuses a value the framework cannot describe.
 */

import { Ajv2020 } from 'ajv/dist/2020.js'

import { createModelLayer } from '#src/mcp/model-layer/model-layer.js'
import { registerKind } from '#src/mcp/models/kinds/index.js'
import { KIND_REGISTRY } from '#src/mcp/models/kinds/registry.js'

const builtIn = [...KIND_REGISTRY.entries()]

it('every built-in kind declares the JSON Schema of its wire value', () => {
  const declared = builtIn.map(([name, kind]) => ({
    name,
    schema: typeof kind.jsonSchema === 'function' ? typeof kind.jsonSchema({}) : 'none'
  }))

  expect(builtIn.length).toBeGreaterThan(0)
  expect(declared).toEqual(builtIn.map(([name]) => ({ name, schema: 'object' })))
})

it("a deployer's kind that declares no JSON Schema leaves its attributes unconstrained", () => {
  registerKind('isbn', { label: 'ISBN' })
  const layer = createModelLayer({
    api: { endpoint: 'books' },
    attributes: { isbn: { type: 'isbn' } }
  })
  const validate = new Ajv2020({ strict: false }).compile(layer.recordSchema)

  for (const value of ['978-0441013593', 9780441013593, null, { prefix: 978 }]) {
    expect(validate({ isbn: value })).toBe(true)
  }
  expect(layer.kindContradiction({ isbn: 9780441013593 })).toBeUndefined()
})
