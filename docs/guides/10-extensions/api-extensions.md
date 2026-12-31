# API Extensions

An **API extension** contributes MCP tools and `ModelService` methods on top of the framework's built-in CRUD pipeline: custom non-CRUD verbs, a search subsystem, GraphQL field selection, bulk operations, RPC-style endpoints. It is the model-layer parallel of [`HttpExtension`](./extensions-http.md) and follows the same authoring contract.

This guide is the conceptual reference: what an `ApiExtension` is, what the framework guarantees, and the registration and reading contracts. For a step-by-step walkthrough of writing one, see [Authoring extensions](./authoring-extensions.md); for copy-pasteable starting points, see the [Extension recipes](./extension-recipes.md).

## Architecture overview

Seven pieces work together. Author-facing pieces are on the left; framework-facing pieces are on the right.

<!-- illustration: api-extensions#wire -->

```
       ┌──────────────────────────────────────────────────────────────┐
       │                          your extension                      │
       │                                                              │
       │  xxxConfig({...})  ─────►   getXxxConfig(model)              │
       │   (typed helper)             (typed reader, structural)      │
       │        │                                │                    │
       │        │                                ▼                    │
       │        │                     ┌──────────────────────┐        │
       │        │                     │  capability getters  │        │
       │        │                     │  (filter consumers)  │        │
       │        │                     └──────────────────────┘        │
       │        │                                                     │
       │        │                     xxxExtension(): ApiExtension    │
       │        │                                │                    │
       │        │                                ▼                    │
       │        │                     register(ctx) ─► tools + mixin  │
       │        │                                                     │
       │        │                     createXxxService(dataLayer, …)  │
       │        │                       (optional factory)            │
       │        ▼                                                     │
       │        │                                                     │
       └────────┼─────────────────────────────────────────────────────┘
                │                                ▲
                ▼                                │ registers
       ┌──────────────────────┐         ┌────────┴──────────────┐
       │ BaseModel.extensions │         │ ToolRegistry({        │
       │ {                    │         │   apiExtensions: {    │
       │   'xxx': …config…    │ ◄──────┤    'xxx': xxxExt()    │
       │ }                    │  reads  │   }                   │
       └──────────────────────┘         │ })                    │
                                        └───────────────────────┘
```

| Piece | Owned by | Read by | Purpose |
| --- | --- | --- | --- |
| **`xxxConfig({...})`** typed helper | extension | model authors | Gives `extensions['xxx']` slot type-safe values |
| **`getXxxConfig(model)`** typed reader | extension | tools/apps/anyone | Single read site; structural (works on `ModelConfig`, `AppModelClass`, `SearchModelClass`) |
| **Capability getters** (`getXxxableModelNames`, etc.) | extension | tools that need "which models support X?" | Filter `models` registry by extension config |
| **`xxxExtension()`** factory | extension | server author | Returns `ApiExtension`; registered on `ToolRegistry` |
| **`createXxxService(dataLayer, options?)`** factory (optional) | extension | extension itself + other consumers | Central construction site for long-lived service instances (only needed when the extension exposes a service that's used outside its tools, e.g. `SearchService`) |
| **`BaseModel.extensions['xxx']`** slot | framework | typed reader | Per-model config bag, namespaced by extension key |
| **`ToolRegistry({ apiExtensions: {...} })`** | framework | server author | Single opt-in site; runs `register(ctx)` once at boot with capability validation and dedupe |

The two built-in extensions show what this looks like in practice:

- **[`custom-actions`](../../../src/mcp/data-layer/api-extensions/custom-actions/custom-actions.ts)** — single-file extension; contributes one MCP tool (`model_action`) and one mixin (`action()` on `ModelService`).
- **[`search`](../../../src/mcp/data-layer/api-extensions/search/extension.ts)** — directory-shaped extension; contributes two MCP tools (`search_records`, `get_filters_guide`), a `createSearchService` factory, and a `SearchEnabledDataLayer` decorator through which apps and tools reach search as `dataLayer.searchNormalized` and never import `SearchService`.

## The `ModelService` mixin contract

When your extension contributes a mixin via `ctx.registerModelServiceMixin(...)`, the mixin function receives a `ModelService` instance and returns a map of methods to `Object.assign` onto it. The mixin should compose these **public** members instead of reaching into private internals:

| Member | Purpose |
| --- | --- |
| `service.apiClient` | The underlying CRUD client (`get`, `post`, `put`, `patch`, `delete`, `baseUrl`) |
| `service.endpointResolver` | `pathForType(model, config)`, `applyNamespace(config, path)`, plus the CRUD `resolveCollection` / `resolveRecord` helpers |
| `service.models` | Read-only view of the models registry |
| `service.buildPayload(model, modelConfig, attrs)` | Convention-aware payload wrapping (handles association resolution) |
| `service.dispatch(method, url, payload?, params?, options?)` | HTTP dispatch through the configured `ApiClient` |

Anything prefixed with `_` (e.g. `_apiClient`, `_resolver`) is not part of the contract and may change without a release note.

## What an ApiExtension is

An `ApiExtension` is an object with a `register(ctx)` function. `ToolRegistry` calls `register()` once at construction, hands it a narrowed context object, and threads its contributions (tool classes, `ModelService` mixins) into the registry.

API extensions contribute capabilities at the `DataLayer` seam: MCP tools, mixin methods on the data layer that compose `EndpointResolver` and `ApiClient`, configuration that lives on individual models. They are **not** the place for HTTP-layer concerns (routes, route-scoped middleware) — those belong to [`HttpExtension`](./extensions-http.md).

## What the framework guarantees

mcp-rune never auto-registers an API extension. There is no plugin discovery, no scanning of `node_modules`, no env-var sniffing that wires things up behind your back, no convention-based loading. An extension runs **if and only if** you pass it in the `apiExtensions` option on `ToolRegistry`. Conversely, if you don't pass it, it definitely is not running.

This is deliberate: the answer to "what tools are actually registered in this server?" is always answerable by reading one call site — the `new ToolRegistry({...})` constructor argument.

## The registration contract

Register API extensions through the `apiExtensions` option on `ToolRegistry`. The shape is `{ [name]: ApiExtension }` — a plain object keyed by an identifier you choose.

```ts file=src/registry.ts check=skip reason=scaffold
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { customActionsExtension } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import { searchExtension } from '@mcp-rune/mcp-rune/api-extensions/search'

new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient,
  apiExtensions: {
    'custom-actions': customActionsExtension(),
    search: searchExtension()
  }
})
```

```js file=src/registry.js
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { customActionsExtension } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import { searchExtension } from '@mcp-rune/mcp-rune/api-extensions/search'

new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient,
  apiExtensions: {
    'custom-actions': customActionsExtension(),
    search: searchExtension()
  }
})
```

The two built-in API extensions are `customActionsExtension` and `searchExtension`; both keep their per-model config in the `extensions` bag, through `customActionsConfig({...})` and `searchConfig({...})`.

The key (`'custom-actions'` above) is the extension's identifier for the lifetime of this registry. It is:

- **Used for log lines** (`ApiExtension "custom-actions" registered`).
- **The dedupe primitive** — object semantics guarantee you cannot register the same key twice.
- **Stable** — built-in extensions document their conventional key. For your own extensions, pick something descriptive (`'graphql-fields'`, `'tenant-scoping'`).

Registration happens in object insertion order, which is the order JavaScript guarantees for string keys.

## The context object

```ts file=src/api-extension-context.ts check=skip reason=shape
// import type { ApiExtensionContext } from '@mcp-rune/mcp-rune/api-extensions'

interface ApiExtensionContext {
  name: string // the key you registered the extension under
  models: ModelsRegistry // read-only view of the registry
  serverContext: ServerContext // server name, description, etc.
  logger: typeof logger
  registerTool(name: string, ToolClass: ToolClass): void
  registerModelServiceMixin(mixin: ModelServiceMixin): void
  registerSummaryStrategy(strategy: SummaryStrategy): void
}
```

```js file=src/api-extension-context.js
/**
 * The context object handed to an ApiExtension's `register(ctx)` function.
 * Narrowed by design — extensions can break their own tools but cannot
 * reach into other extensions' state or the underlying ToolRegistry.
 *
 * @typedef {Object} ApiExtensionContext
 * @property {string} name             key you registered the extension under
 * @property {ModelsRegistry} models   read-only view of the registry
 * @property {ServerContext} serverContext   server name, description, etc.
 * @property {typeof logger} logger
 * @property {(name: string, ToolClass: ToolClass) => void} registerTool
 * @property {(mixin: ModelServiceMixin) => void} registerModelServiceMixin
 * @property {(strategy: SummaryStrategy) => void} registerSummaryStrategy
 */
```

What the context deliberately does **not** expose:

- Raw access to `ToolRegistry` internals. Extensions get narrowed collectors (`registerTool`, `registerModelServiceMixin`, `registerSummaryStrategy`); they cannot mutate `_toolClasses` directly or reach into the gate list.
- Other extensions' contributions. There is no "extension registry" you can iterate at runtime.
- The server. Tool registration happens later, via `registerTools(mcpServer, ...)`.

This narrowing is deliberate. Extensions can break their own tools, but they cannot break the host.

## `requires` capabilities

Declare host capabilities your extension depends on:

```ts file=src/extensions/my-extension.ts
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'

export function myExtension(): ApiExtension {
  return {
    requires: [],
    register(ctx) {
      /* ... */
    }
  }
}
```

```js file=src/extensions/my-extension.js
export function myExtension() {
  return {
    requires: [],
    register(ctx) {
      /* ... */
    }
  }
}
```

No capability is defined for an API extension (`ApiExtensionCapability` is `never`), so `requires` stays empty. The field keeps the contract identical to `HttpExtension`'s, and an unknown capability fails at boot rather than at tool-call time.

## Contribution channels

### Tools

```ts file=examples/api-extensions-03.ts
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

class GraphqlSelectTool extends BaseTool {
  // name, inputSchema and execute(), as for any tool
}

export const graphqlExtension: ApiExtension = {
  register(ctx) {
    ctx.registerTool('graphql_select', GraphqlSelectTool)
  }
}
```

```js file=examples/api-extensions-03.js
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

class GraphqlSelectTool extends BaseTool {
  // name, inputSchema and execute(), as for any tool
}

export const graphqlExtension = {
  register(ctx) {
    ctx.registerTool('graphql_select', GraphqlSelectTool)
  }
}
```

Tool names must be **globally unique** across core tools and all registered extensions. Collisions throw at boot with both extension keys in the error — never silent overwrites.

The contributed `ToolClass` follows the same contract as core tools: it extends `BaseTool`, declares its static booleans — `requiresAuth` (default `true`), and where relevant `requiresVectorStorage` / `requiresDomainRegistry` / `requiresPromptRegistry` — exposes `inputSchema`, and implements `execute()`. Tools registered through extensions go through the same auth pipeline, interceptor chain, and tracing wrapper as core tools.

### `ModelService` mixins

```ts file=src/config.ts
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'

export const publishExtension: ApiExtension = {
  register(ctx) {
    ctx.registerModelServiceMixin((service) => {
      const publish = async (model: string, recordId: string) => {
        const modelConfig = service.models[model]
        if (!modelConfig) throw new Error(`Unknown model: ${model}`)
        const base = service.endpointResolver.pathForType(model, modelConfig)
        return service.dispatch('POST', `${base}/${recordId}/publish`)
      }
      return { publish: publish as unknown as (...args: unknown[]) => unknown }
    })
  }
}
```

```js file=src/config.js
export const publishExtension = {
  register(ctx) {
    ctx.registerModelServiceMixin((service) => {
      const publish = async (model, recordId) => {
        const modelConfig = service.models[model]
        if (!modelConfig) throw new Error(`Unknown model: ${model}`)
        const base = service.endpointResolver.pathForType(model, modelConfig)
        return service.dispatch('POST', `${base}/${recordId}/publish`)
      }
      return { publish }
    })
  }
}
```

A mixin is a function `(service) => Record<string, Function>`. The host applies each returned method to the lazily-constructed `ModelService` instance via `Object.assign`. A mixin composes the members listed in [the `ModelService` mixin contract](#the-modelservice-mixin-contract); anything prefixed with `_` is not part of it.

Mixin method names must be **globally unique** across all registered extensions. Collisions throw at `ToolRegistry` boot with both extension keys in the error — never silent overwrites. The collision check invokes each mixin factory once at boot with a sentinel `ModelService` purely to read the contributed method names; the real `service` is bound lazily per tool instance.

### Summary strategies

```ts file=src/extensions/reading-progress.ts
import type { ApiExtension, SummaryStrategy } from '@mcp-rune/mcp-rune/api-extensions'

function summarizeBooks(records: ReadonlyArray<Record<string, unknown>>): string {
  return records.map((book) => `${book.title} by ${book.author} (${book.genre})`).join('; ')
}

const readingProgressStrategy: SummaryStrategy = {
  name: 'reading-progress',
  description: 'Prose summary of a page of books: title, author, genre.',
  appliesTo: (input) => input.model === 'book',
  generate: (input) => ({
    finding: `Page ${input.page}: ${input.records.length} books — ${summarizeBooks(input.records)}`,
    metadata: { page: input.page, model: input.model }
  })
}

export const readingProgressExtension: ApiExtension = {
  register(ctx) {
    ctx.registerSummaryStrategy(readingProgressStrategy)
  }
}
```

```js file=src/extensions/reading-progress.js
function summarizeBooks(records) {
  return records.map((book) => `${book.title} by ${book.author} (${book.genre})`).join('; ')
}

const readingProgressStrategy = {
  name: 'reading-progress',
  description: 'Prose summary of a page of books: title, author, genre.',
  appliesTo: (input) => input.model === 'book',
  generate: (input) => ({
    finding: `Page ${input.page}: ${input.records.length} books — ${summarizeBooks(input.records)}`,
    metadata: { page: input.page, model: input.model }
  })
}

export const readingProgressExtension = {
  register(ctx) {
    ctx.registerSummaryStrategy(readingProgressStrategy)
  }
}
```

A `SummaryStrategy` is a deterministic pure function (sync or async, but no LLM or network I/O) that takes a page of stored records and produces a `{ finding, metadata }` to persist as an `analysis_memories` row. Strategies become callable on `analysis_ingest` (via `summary_strategy` / `summary_strategies`) and on `analysis_summarize` (which re-runs them against already-ingested data without re-fetching).

Strategy names must be **globally unique** across built-ins and all extensions — kebab-case, starting with a letter. Collisions throw at boot with both owner keys in the error.

The optional `appliesTo(input)` returns `false` to silently skip the strategy for a given page — useful when a multi-strategy ingest passes e.g. `['distribution', 'temporal', 'entity-extraction']` and not every page has the prerequisites for each.

See [Summary Strategies](../09-retrieval-and-graphrag/summary-strategies.md) for the full catalog of built-ins, the strategy interface, and an authoring walkthrough.

Mixins run lazily: the registry's default `DataLayer` factory wraps `ModelService` and applies mixins per tool invocation — each authenticated call gets a fresh `DataLayer` built from the fresh `ApiClient`. Tools reach mixin methods via `this.requireDataLayer()`; there is no `tool.modelService` member, and mixin state does not leak between invocations.

## Model configuration: the `extensions` bag

Per-model config for an extension lives on `BaseModel.extensions`, keyed by the extension's registration name:

```ts file=src/models/book-model.ts
import { customActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import { searchConfig } from '@mcp-rune/mcp-rune/api-extensions/search'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class BookModel extends BaseModel {
  static api = { endpoint: 'books', namespace: 'api/v1' } // pure CRUD
  static extensions = {
    'custom-actions': customActionsConfig({
      actions: { publish: { path: ':id/publish' } }
    }),
    search: searchConfig({
      lookup: { endpoint: 'api/v1/books/autocomplete', fields: ['title'], queryParam: 'q' }
    })
  }
}
```

```js file=src/models/book-model.js
import { customActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import { searchConfig } from '@mcp-rune/mcp-rune/api-extensions/search'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class BookModel extends BaseModel {
  static api = { endpoint: 'books', namespace: 'api/v1' } // pure CRUD
  static extensions = {
    'custom-actions': customActionsConfig({
      actions: { publish: { path: ':id/publish' } }
    }),
    search: searchConfig({
      lookup: { endpoint: 'api/v1/books/autocomplete', fields: ['title'], queryParam: 'q' }
    })
  }
}
```

Text search is declared, never guessed. `lookup.endpoint` or `query` (an endpoint or a group) says where typed text goes; `lookup.fields` alone names the fields a picker shows. A model that declares neither is not offered by `pick_model_app`, and a text query on it is refused. An API that filters its list by a parameter declares the list itself: `lookup: { endpoint: 'api/v1/books', fields: ['title'], queryParam: 'title' }`. Search and lookup endpoints are written in full, since `namespace` applies only to the model's own endpoint.

Each extension exports a typed helper (`customActionsConfig`, `searchConfig`) that returns the value for its slice. The bag itself is typed as `Record<string, unknown>` — type safety lives at the call site via the helper.

### Why a namespaced bag

A namespaced bag (`extensions: { 'custom-actions': {...} }`) instead of flat keys on the model keeps two extensions from fighting over a key like `actions`, lets each extension change its config shape without touching the core `ApiConfig` type, and makes ownership visible in the model file's imports. The typed helper (`customActionsConfig({...})`) recovers the autocomplete a raw object literal would lack, even though the bag is typed `Record<string, unknown>`.

### Naming convention

Every extension exports a pair of functions named by what the extension does, not by what it extends:

- `xxxExtension()` returns the `ApiExtension`, registered once in `ToolRegistry.apiExtensions`.
- `xxxConfig({...})` returns a typed config blob, placed per model in `Model.extensions['xxx']`.

Examples: `customActionsExtension()` with `customActionsConfig({...})`, `searchExtension()` with `searchConfig({...})`. Helpers carry no `api` prefix: the bag name, the import path and the `ApiExtension` type already say it.

### Reading the config

Each extension exports a typed getter that reads its slice from the bag and returns `undefined` when the extension's key is absent, so core code such as `list_models` tolerates the extension being unregistered:

```ts file=src/config/get-actions-config.ts
import type { CustomActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import type { ModelConfig } from '@mcp-rune/mcp-rune/tools'

export function getActionsConfig(model: ModelConfig): CustomActionsConfig | undefined {
  return model.extensions?.['custom-actions'] as CustomActionsConfig | undefined
}
```

```js file=src/config/get-actions-config.js
export function getActionsConfig(model) {
  return model.extensions?.['custom-actions']
}
```

## The custom-actions extension

`customActionsExtension()` is the built-in extension for non-CRUD verbs (publish, archive, export, bulk actions). It registers the `model_action` tool and an `action()` method on `ModelService`, and it reads each model's `extensions['custom-actions']` slice. Register it once on the registry and declare actions on the models:

```ts file=src/models/book.ts
import { customActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Book extends BaseModel {
  static api = { endpoint: 'books' }

  static extensions = {
    'custom-actions': customActionsConfig({
      actions: {
        publish: { path: ':id/publish', description: 'Publish a draft book' },
        archive: { path: ':id/archive', method: 'PATCH' },
        approve_chapter: { path: ':id/chapters/:chapter_id/approve' },
        bulk_publish: { path: 'bulk-publish', recordLevel: false, rawPayload: true }
      }
    })
  }
}
```

```js file=src/models/book.js
import { customActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Book extends BaseModel {
  static api = { endpoint: 'books' }

  static extensions = {
    'custom-actions': customActionsConfig({
      actions: {
        publish: { path: ':id/publish', description: 'Publish a draft book' },
        archive: { path: ':id/archive', method: 'PATCH' },
        approve_chapter: { path: ':id/chapters/:chapter_id/approve' },
        bulk_publish: { path: 'bulk-publish', recordLevel: false, rawPayload: true }
      }
    })
  }
}
```

### ActionDefinition

`ActionDefinition` is exported from `@mcp-rune/mcp-rune/api-extensions/custom-actions`.

```ts file=src/action-definition.ts check=skip reason=shape
// import type { ActionDefinition } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

interface ActionDefinition {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  recordLevel?: boolean
  description?: string
  rawPayload?: boolean
}
```

```js file=src/action-definition.js
/**
 * A custom action declared under `extensions['custom-actions']` via
 * `customActionsConfig()`. The path supports `:id` and arbitrary
 * `:param` substitution.
 *
 * @typedef {Object} ActionDefinition
 * @property {'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'} [method]
 * @property {string} path
 * @property {boolean} [recordLevel]
 * @property {string} [description]
 * @property {boolean} [rawPayload]
 */
```

| Field | Default | Meaning |
| --- | --- | --- |
| `method` | `'POST'` | The HTTP method. |
| `path` | required | URL template with Rails-style named parameters, resolved against the model's base endpoint. `:id` is filled from `recordId`, any other `:param_name` from `pathParams`. |
| `recordLevel` | `true` | Whether the action operates on one record. A hint for tooling: it does not change resolution, since `:id` is substituted only when a `recordId` is given. |
| `description` | none | Listed per action in the `model_action` tool description, so the LLM knows what each action does. |
| `rawPayload` | `false` | When `true`, `attributes` are sent as given, without the convention's wrapping. |

`ActionResolver.resolveAction()` substitutes `:id` from `recordId`, then every remaining `:param_name` from `pathParams`, and throws when a placeholder is left unresolved. It prepends the model's base endpoint unless `recordId` is a compound ID (it contains `/` and already encodes the full hierarchy), then applies the effective namespace:

| `recordId` | `pathParams` | `path` | URL |
| --- | --- | --- | --- |
| `'42'` | none | `':id/publish'` | `books/42/publish` |
| `'42'` | `{ chapter_id: '5' }` | `':id/chapters/:chapter_id/approve'` | `books/42/chapters/5/approve` |
| none | `{ genre: 'fantasy', year: '2026' }` | `'stats/:genre/:year/generate'` | `books/stats/fantasy/2026/generate` |
| `'books/42/chapters/7'` | none | `':id/publish'` | `books/42/chapters/7/publish` |

### Calling an action

`ModelService.action(model, name, options?)` resolves the URL, wraps `attributes` through the model's convention for POST, PUT and PATCH (unless `rawPayload`), and dispatches:

```ts file=examples/api-extensions-actions.ts check=skip reason=scaffold
await modelService.action('book', 'publish', { recordId: '42' })
// → POST books/42/publish

await modelService.action('book', 'archive', {
  recordId: '42',
  attributes: { reason: 'outdated' }
})
// → PATCH books/42/archive with { "book": { "reason": "outdated" } }

await modelService.action('book', 'bulk_publish', { attributes: { ids: [1, 2, 3] } })
// → POST books/bulk-publish with { "ids": [1, 2, 3] }
```

```js file=examples/api-extensions-actions.js
await modelService.action('book', 'publish', { recordId: '42' })
// → POST books/42/publish
await modelService.action('book', 'archive', {
  recordId: '42',
  attributes: { reason: 'outdated' }
})
// → PATCH books/42/archive with { "book": { "reason": "outdated" } }
await modelService.action('book', 'bulk_publish', { attributes: { ids: [1, 2, 3] } })
// → POST books/bulk-publish with { "ids": [1, 2, 3] }
```

`options` also takes `pathParams` and `params` (query parameters, used by GET actions). An action the model does not declare throws `UnknownActionError`, which the extension exports. `readOnly` models still run actions, because the mixin checks only that the model exists.

### The `model_action` tool

The tool takes `model` (an enum of the models that declare actions), `action`, and the optional `record_id` (compound IDs allowed), `attributes`, `path_params` and `params`. Its description lists every declared action with its method and `description`, so the LLM discovers them without a separate call.

What is stable, and the `peerDependencies` range to pin when you publish an extension as a package, is stated once in [Stability and peer dependencies](./extensibility.md#stability-and-peer-dependencies).
