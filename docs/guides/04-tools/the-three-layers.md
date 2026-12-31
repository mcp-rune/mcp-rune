# The three layers

Chapter 3 ended with a Prompt that knows how to read a Model. This chapter — the foundation for everything in Tools and Apps — answers the next question: _what does the code that actually runs see at runtime?_ The answer is **three peer interfaces**, injected per request, that every Tool and App receives and that the lint guard holds Prompts and `ApiExtension`s to as well.

Inside the framework, the projection folders may not import `resolveDerivedFields` or `extractEdgesFromRecord`: its eslint config forbids it, and keeps `ApiClient` out by review, as [the lint guard](#the-lint-guard) says. That config is not published, and `@mcp-rune/mcp-rune/models` exports `resolveDerivedFields`, so in your own tool the layers are the way in by convention. What you write instead is `this.dataLayer.find(...)`, `this.modelLayer('book').resolveDerivedFields(...)`, `this.analysisLayer('book').extractEdges(...)`. The three layers are how your tool reaches the rest of the framework.

## The shape

Every `BaseTool` constructor receives the same `ToolDependencies` bag, and the three layers are three of its slots:

File: `src/mcp/tools/base-tool.ts`

```ts file=src/tool-dependencies.ts check=skip reason=shape
// import type { ToolDependencies } from '@mcp-rune/mcp-rune/tools'

export interface ToolDependencies {
  /** Per-request backend I/O. Absent for tools with `requiresAuth = false`. */
  dataLayer?: DataLayer
  /** Per-model-bound, synchronous model-config reads. */
  modelLayer?: ModelLayerFactory
  /** Per-model-bound, per-request analysis projections. */
  analysisLayer?: AnalysisLayerFactory
  // …
}
```

```js file=src/tool-dependencies.js
/**
 * Types are a TypeScript-only artifact — no JS runtime equivalent.
 * The contract below is duck-typed at runtime.
 *
 * export interface ToolDependencies {
 *   /** Per-request backend I/O. Absent for tools with `requiresAuth = false`. */
 *   dataLayer?: DataLayer
 *   /** Per-model-bound, synchronous model-config reads. */
 *   modelLayer?: ModelLayerFactory
 *   /** Per-model-bound, per-request analysis projections. */
 *   analysisLayer?: AnalysisLayerFactory
 *   // …
 * }
 */
```

`ToolRegistry` constructs each layer per request, threads them in, and `BaseTool` exposes them as instance fields. From the tool's point of view they are simply `this.dataLayer`, `this.modelLayer`, `this.analysisLayer`.

```
              ┌──────────────────────────┐
              │  Tool / App              │  (projection layer — what you write)
              └────┬──────────┬────────┬─┘
                   │          │        │
       this.dataLayer  this.modelLayer  this.analysisLayer
       (per request)  (name) per call   (name) per call
                   │          │        │
        ┌──────────▼──┐  ┌────▼────┐  ┌▼─────────────┐
        │  DataLayer  │  │ Model-  │  │ Analysis-    │
        │  backend    │  │ Layer   │  │ Layer        │
        │  I/O        │  │ reads   │  │ projections  │
        └──────────┬──┘  └────┬────┘  └──┬───────────┘
                   │          │          │
                   ▼          ▼          ▼
                ┌──────────────────────────┐
                │      Model declaration   │
                └──────────────────────────┘
```

## `DataLayer` — backend I/O

**Lifetime:** constructed per authenticated request. Carries the request's access token (when applicable). The same instance threads through every tool invocation in that request.

**Surface:**

- `find` / `list` / `listNormalized` / `searchNormalized` — read
- `create` / `update` / `delete` — write
- `dispatch(method, url, payload?, params?)` — raw HTTP for non-CRUD verbs and custom endpoints
- `lookupNormalized` / `groupSearchNormalized` — cross-model search
- `buildPayload(model, modelConfig, attrs)` — convention-aware payload assembly

Failures cross the seam as typed `DataLayerError` subclasses — `RecordNotFoundError` and `ApiRequestError` (with `.status`) — whose messages were already parsed through the failing model's convention ([the data access record](../../adr/data-access.md)). Tools never duck-type transport errors; `formatError()` just renders them.

**In a tool:**

```ts file=src/layer.ts check=skip reason=member
override async execute(args: { id: string }): Promise<ToolResult> {
  const layer = this.requireDataLayer()
  const book = await layer.find('book', args.id)
  return this.formatResponse(book)
}
```

```js file=src/layer.js
async execute(args) {
  const layer = this.requireDataLayer()
  const book = await layer.find('book', args.id)
  return this.formatResponse(book)
}
```

`requireDataLayer()` throws when the tool ran without auth — the form-strategy tools declare `static requiresAuth = false`, because they're stateless and have no business hitting the backend.

**What's behind it:** built-in implementations are `createInMemoryDataLayer` (the stub used in the quickstart), `ModelService` (the default HTTP adapter, wrapping `ApiClient` + `EndpointResolver` + convention), and `SearchEnabledDataLayer` (the wrapper that adds search/lookup methods on top of either base). `ToolRegistry` wraps every per-request `DataLayer` in `SearchEnabledDataLayer` automatically, so tools always see the `*Normalized` methods. [Part II, chapter 6](../06-the-three-layers-up-close/data-layer.md) covers them in detail.

## `ModelLayer` — per-model model-config reads

**Lifetime:** synchronous, no I/O, cached per model class. Constructed via the `ModelLayerFactory` — `this.modelLayer('book')` returns a layer bound to the `Book` class for the duration of the call.

**Surface:**

- `resolveDerivedFields(records)` → flattens `derived: { from, field }` declarations in place

Kind descriptors are not on this surface: kinds are shared vocabulary ([the models record](../../adr/models.md)) — read them directly via `getKind` / `kindOptsFrom` / `resolveInputType` from `@mcp-rune/mcp-rune/models`.

**In a tool:**

```ts file=src/data.ts check=skip reason=member
override async execute(args: { model: string; record_id: string }) {
  const data = this.requireDataLayer()
  const layer = this.modelLayer?.(args.model)
  const record = await data.find(args.model, args.record_id)
  layer?.resolveDerivedFields([record])
  // …
}
```

```js file=src/data.js
async execute(args) {
  const data = this.requireDataLayer()
  const layer = this.modelLayer?.(args.model)
  const record = await data.find(args.model, args.record_id)
  layer?.resolveDerivedFields([record])
  // …
}
```

**Why it exists:** chapter 2's [Definition vs consumption](../02-the-model/definition-vs-consumption.md) showed that helpers that _read_ a model live in `src/mcp/model-layer/`. `ModelLayer` is the public face of that folder. Projection-layer code must consume the interface, never import `resolveDerivedFields` or `collectValidFieldNames` directly.

## `AnalysisLayer` — per-model analysis projections

**Lifetime:** per-model-bound _and_ per-request, because its methods do I/O and need the authenticated `DataLayer`. `this.analysisLayer('book')` returns a layer bound to `Book` plus this request's data layer.

**Surface:**

- `extractEdges(record, options?)` → graph edges derived from associations
- `buildEmbeddingText(record, options?)` → text used by vector-embedding tools
- `walkHops(rootRecords, options)` → async-generator BFS across declared associations, fetching destination records through this request's `DataLayer` (cycle-safe, per-hop fan-out capped)

**In a tool:**

```ts file=src/book.ts check=skip reason=member
override async execute(args: { id: string }) {
  const book = await this.requireDataLayer().find('book', args.id)
  const edges = this.analysisLayer?.('book').extractEdges(book) ?? []
  return this.formatResponse({ book, edges })
}
```

```js file=src/book.js
async execute(args) {
  const book = await this.requireDataLayer().find('book', args.id)
  const edges = this.analysisLayer?.('book').extractEdges(book) ?? []
  return this.formatResponse({ book, edges })
}
```

**Why it exists:** edge extraction and embedding-text assembly are analysis concerns that, like `ModelLayer`'s reads, belong behind one per-model interface, which keeps projection-layer code from poking at the internals. The `analysis_*` tool family (covered in Part III) is the principal consumer.

## Why domain knowledge isn't a fourth layer

`DomainRegistry` is passed to tools as `this.domainRegistry`, but it does not follow the layer pattern and has no corresponding `domain-layer/` folder. Two reasons:

1. **It is not a projection over per-request context.** `ModelLayer` derives schema from model classes; `AnalysisLayer` builds embedding text from records. `DomainRegistry` is stateless and has no equivalent per-request state to project.

2. **Its storage backend may have no local config.** A `DataLayer` or `ModelLayer` always projects _local_ definitions. Remote `DomainAdapter` implementations (PGVector, Qdrant) retrieve items from a database — there is nothing local to project. Calling that a "layer" would leave a `domain-layer/` folder empty downstream.

The storage backend is therefore called a `DomainAdapter` (see `src/mcp/domain/adapters/`), following the adapter pattern rather than the layer pattern.

## The lint guard

Projection code (`src/mcp/apps`, `src/mcp/tools`, `src/mcp/prompts` and `src/mcp/data-layer/api-extensions`) reaches model config and analysis only through these interfaces, and apps, tools and prompts reach the backend only through `DataLayer`. `ABSTRACTION_SCOPES` in `eslint.config.js` holds the rule as `no-restricted-imports` blocks:

- In all four folders, importing the model-layer helpers (`resolveDerivedFields`, `collectValidFieldNames`, `derivePromptSchema` and the validators) or the analysis-layer helpers (edge extraction, embedding text, multi-hop fetch, the graph stratifiers) fails the build.
- In apps, tools and prompts, though not in api-extensions, which compose the concrete adapters, the files that hold `ModelService`, `EndpointResolver` and `SearchService` are refused too. `ApiClient` is kept behind the `DataLayer` interface by review.
- `ABSTRACTION_EXEMPT` lists the two boot-time validators, which run before any layer is constructed, and the tool registry, which builds the default adapter. A new boot-time validator is added there.
- Kind helpers (`getKind`, `kindOptsFrom`, `resolveInputType`) are deliberately not restricted, since kinds are shared vocabulary ([the models record](../../adr/models.md)).

If a method you need is missing from one of the three interfaces, the rule is **extend the interface** rather than reach past it. A new helper file is open to import until its pattern is added to the guard, and `__tests__/lint/layer-guard.spec.ts` keeps the blocks from going inert.

A second table, `LAYERS`, orders the whole source tree. Every folder of `src` belongs to a layer in it (foundation, runtime, vocabulary, the three layers, projection, server, entry), imports only from its own layer and those below it, and `__tests__/lint/import-direction.spec.ts` fails an upward import or a cycle. [`AGENTS.md`](../../../AGENTS.md) states the rules and names the guard that holds each.

## When each layer is `undefined`

`ToolDependencies` declares all three as optional because not every tool needs all three:

- **`requiresAuth = false` tools** (the form-strategy tools) get no `dataLayer` and no `analysisLayer`. They're stateless and the framework wouldn't have a token for them anyway. They get `modelLayer` because it's synchronous and stateless — useful for derived-field flattening even at validate time.
- **CRUD tools** get all three.
- **Bare unit tests** that instantiate a tool with `new MyTool({})` get none, which is by design — every dependency is constructor-injected, so test setup is explicit.

Inside a tool, `this.requireDataLayer()` is the idiomatic way to assert presence. For the other two, fall back to a clear error or no-op when absent.

## What's next

You now know what every tool actually sees at runtime. The next chapter, [Polymorphic tools](./polymorphic-tools.md), looks at the nine bundled tools: what they are, how they use the three layers, and why so few tools are enough to serve every model you define.
