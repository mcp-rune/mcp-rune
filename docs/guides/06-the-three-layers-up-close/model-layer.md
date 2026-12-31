> **Customization:** none — this chapter is informational. The deployer-facing seam for I/O is [`DataLayerFactory`](./data-layer.md) on `ToolRegistry`, which also serves the apps. `ModelLayer` is constructed internally from `models:` on the Registry; you cannot replace it. Read this chapter to understand what `this.modelLayer?.('book')` does inside your own tools, prompts, and apps.

# Model layer

`ModelLayer` is the synchronous, no-I/O peer of `DataLayer`. Where `DataLayer` answers "fetch me records," `ModelLayer` answers the static questions about one model: which `derived: { from, field }` declarations to flatten onto fetched records, what JSON Schema a record has, whether a record's values fit their kinds, which form asks the user for some fields, and which attribute a write must not carry.

Inside any tool, app, prompt, or `ApiExtension`, the call is the same:

```ts file=src/layer.ts check=skip reason=member
const layer = this.modelLayer?.('book')
layer?.resolveDerivedFields([r]) // Flattens derived: { from, field } in place
```

```js file=src/layer.js
const layer = this.modelLayer?.('book')
layer?.resolveDerivedFields([r]) // Flattens derived: { from, field } in place
```

Its surface is deliberately small. Kind descriptors — the parse/validate/describe/input machinery per attribute type — are **not** behind this layer: kinds are shared vocabulary ([the models record](../../adr/models.md)), read directly from `src/mcp/models/kinds/`. See [Attributes & kinds](../02-the-model/attributes-and-kinds.md) for that surface.

## What you use it for

### Flatten derived fields after a find/list

When a model declares `derived: { from, field }` on an attribute (e.g. `author_name` derived from `author.name`), the API payload arrives nested. `resolveDerivedFields` walks each record and promotes the nested value to the top level — in place, for performance. Call it after fetching and before handing records to the LLM.

```ts file=src/tools/show-book-tool.ts check=skip reason=member
override async execute(args: Record<string, unknown>) {
  const { record_id } = args as { record_id: string }
  const data = this.requireDataLayer()
  const layer = this.modelLayer?.('book')
  const record = await data.find('book', record_id)
  layer?.resolveDerivedFields([record])
  return this.structuredResponse({ model: 'book', record })
}
```

```js file=src/tools/show-book-tool.js
async execute(args) {
  const { record_id } = args
  const data = this.requireDataLayer()
  const layer = this.modelLayer?.('book')
  const record = await data.find('book', record_id)
  layer?.resolveDerivedFields([record])
  return this.structuredResponse({ model: 'book', record })
}
```

### Check records and writes against the model

The other four members answer questions the built-in data tools ask on every call:

- `recordSchema` is the JSON Schema of one record as the backend sends it: `id`, each attribute typed by its kind or `null`, and the association fields. No property is required and undeclared ones are allowed.
- `kindContradiction(record)` returns the first attribute whose value is neither `null` nor of its kind's wire shape, or `undefined` when every value fits.
- `formFor(fields)` returns the form a client can show the user for those fields: the fields a flat form expresses and those it cannot, which include every attribute declared `secret`.
- `writeRefusal(attributes)` returns the first supplied attribute a write must not carry, with a message naming it, or `undefined`. It checks `url` attributes against the allowed schemes (http, https, mailto).

### Kind lookups happen beside it, not through it

When your code knows the model and attribute names at runtime — for example, a tool that describes one attribute identified by argument — read the kind descriptor directly. Kinds are boot-static and pure, and the same call works for prompt-only fields that no model declares, which is why they are vocabulary rather than a layer method.

```ts file=src/tools/describe-attribute-tool.ts
import { getKind, kindOptsFrom } from '@mcp-rune/mcp-rune/models'
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

export class DescribeAttributeTool extends BaseTool {
  override get name() {
    return 'describe_attribute'
  }

  override async execute(args: Record<string, unknown>) {
    const { model, record_id, attribute } = args as {
      model: string
      record_id: string
      attribute: string
    }
    const data = this.requireDataLayer()
    const record = await data.find(model, record_id)
    const attr = this.getModelConfig(model)?.attributes?.[attribute]
    const kind = getKind(attr?.type, attr?.format)
    return this.structuredResponse({
      attribute,
      kind: kind.label,
      value: kind.describe(record[attribute], attr && kindOptsFrom(attr))
    })
  }
}
```

```js file=src/tools/describe-attribute-tool.js
import { getKind, kindOptsFrom } from '@mcp-rune/mcp-rune/models'
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

export class DescribeAttributeTool extends BaseTool {
  get name() {
    return 'describe_attribute'
  }

  async execute(args) {
    const { model, record_id, attribute } = args
    const data = this.requireDataLayer()
    const record = await data.find(model, record_id)
    const attr = this.getModelConfig(model)?.attributes?.[attribute]
    const kind = getKind(attr?.type, attr?.format)
    return this.structuredResponse({
      attribute,
      kind: kind.label,
      value: kind.describe(record[attribute], attr && kindOptsFrom(attr))
    })
  }
}
```

If the attribute isn't declared on the model, `getKind` throws `UnknownKindError` — the loud-failure guard for code paths boot validation can't see.

### Validate user-supplied keys before they hit the backend

Rejecting unknown `filters:` keys at the seam is `DataLayer`'s job — call `dataLayer.validateFilters(model, filters)` (see the [Data layer](./data-layer.md) chapter). It runs against the same model declaration, but it belongs to the I/O seam because the legal-key question only matters on the way to the backend.

## Why `ModelLayer` is separate from `DataLayer`

`ModelLayer` is sync, has no per-request state, and never reaches the network. Keeping the synchronous metadata reads on a separate interface keeps `DataLayer` honest: every method on `DataLayer` is `Promise`-typed, which signals to readers that the seam is the I/O boundary. Sync helpers like `resolveDerivedFields` would muddy that signal if it lived there.

## Interface reference

File: `src/mcp/model-layer/model-layer.ts`

```ts file=src/layers/model-layer.ts check=skip reason=shape
export interface ModelLayer {
  /** The Model class this layer is bound to. */
  readonly model: ModelClassLike

  /** Flatten `derived: { from, field }` declarations on a list of records (in place). */
  resolveDerivedFields(records: Record<string, unknown>[]): Record<string, unknown>[]

  /** The JSON Schema of one record of the bound model. */
  readonly recordSchema: JsonSchema

  /** The first attribute of `record` not of its kind's wire shape. */
  kindContradiction(record: Record<string, unknown>): KindContradiction | undefined

  /** The form for filling in `fields`, with the fields a flat form cannot express. */
  formFor(fields: readonly string[]): ModelForm

  /** The first attribute a write must not carry, with a message naming it. */
  writeRefusal(attributes: Record<string, unknown>): WriteRefusal | undefined
}
```

```js file=src/layers/model-layer.js
// Types are a TypeScript-only artifact — no JS runtime equivalent.
// The contract below is duck-typed at runtime.
//
// export interface ModelLayer {
//   // The Model class this layer is bound to.
//   readonly model: ModelClassLike
//
//   // Flatten `derived: { from, field }` declarations on a list of records (in place).
//   resolveDerivedFields(records: Record<string, unknown>[]): Record<string, unknown>[]
//
//   // The JSON Schema of one record of the bound model.
//   readonly recordSchema: JsonSchema
//
//   // The first attribute of `record` not of its kind's wire shape.
//   kindContradiction(record: Record<string, unknown>): KindContradiction | undefined
//
//   // The form for filling in `fields`, with the fields a flat form cannot express.
//   formFor(fields: readonly string[]): ModelForm
//
//   // The first attribute a write must not carry, with a message naming it.
//   writeRefusal(attributes: Record<string, unknown>): WriteRefusal | undefined
// }
```

Every method operates on the model bound at construction. There's no `(modelName, …)` first argument — that binding happens once, via the factory.

### What it doesn't do

- **No I/O.** No `find`, `list`, or `dispatch`. If you find yourself wanting a `ModelLayer` method that needs the backend, you actually want `DataLayer`.
- **No kind resolution.** Kinds are shared vocabulary read via `getKind` / `kindOptsFrom` / `resolveInputType` from `src/mcp/models/kinds/` — see [the models record](../../adr/models.md) for why they are not a layer method.
- **No mutation of model state.** `resolveDerivedFields` mutates the records you pass in (in place, for performance) but never touches the model class itself.
- **No analysis projections.** Edge extraction, embedding text, hop walks — those are `AnalysisLayer`'s domain.

### The factory

`ModelLayer` instances are produced by a factory bound to your `models:` registry. The factory is constructed once at server boot and reused for every request — every `ModelLayer` it returns is cached per model class, because nothing it does depends on who's calling or what session is active.

```ts file=src/model-layer-factory.ts check=skip reason=shape
type ModelLayerFactory = (modelName: string) => ModelLayer
```

```js file=src/model-layer-factory.js
// Types are a TypeScript-only artifact — no JS runtime equivalent.
// The contract below is duck-typed at runtime.
//
// type ModelLayerFactory = (modelName: string) => ModelLayer
```

You don't construct or override this factory. The framework calls `createModelLayerFactory(models)` internally from `ToolRegistry` / `AppRegistry`, then threads `this.modelLayer` into every tool, app, prompt, and `ApiExtension` it dispatches. The customization path for "I want a different backend" is `DataLayerFactory`; the customization path for "I want to declare a new attribute kind" is `AppRegistry({ kinds })` (see [Attributes & kinds](../02-the-model/attributes-and-kinds.md)).

## For framework contributors

If you are contributing to mcp-rune itself (not a deployer extending a server), and you need a new sync read against a model's static configuration, the rule is: **extend the interface**, not reach past it — and first prove the read has a real consumer.

1. Add the method to `src/mcp/model-layer/model-layer.ts`.
2. Implement it in the factory.
3. Add any new internal helper to the guard's patterns, so that [the lint guard](../04-tools/the-three-layers.md#the-lint-guard) refuses it in the framework's projection code.

The framework's projection-layer code reads these helpers only through `ModelLayer`; [the lint guard](../04-tools/the-three-layers.md#the-lint-guard) refuses the direct import there, and names the kinds exception.

## What's next

`ModelLayer` covers the static, synchronous half of model consumption. The next chapter, [Analysis layer](./analysis-layer.md), covers the dynamic, per-request half: edge extraction, embedding text, and the projections that the analysis pipeline in Part III runs on top of.
