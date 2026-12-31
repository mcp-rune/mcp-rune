> **Customization:** swap via `dataLayer:` on `ToolRegistry`; `createServer` gives the apps the same data layer. Default adapter is `ModelService` (next chapter); an `InMemoryDataLayer` stub ships for tests. This is the deployer's main backend seam.

# Data layer

This chapter is the entry point to Part II. [Chapter 4](../04-tools/the-three-layers.md) introduced `DataLayer` as the per-request backend I/O interface every Tool and App consumes; this chapter covers what's behind it, which built-in implementations ship, and how to swap one in.

`DataLayer` is the seam between mcp-rune's projection layer (polymorphic CRUD tools, prompt strategies, schema-driven apps, domain workflows) and any concrete data backend. It declares the operations the projection layer needs; the default implementation is `ModelService` wrapping an `ApiClient` (covered in the [next chapter](./model-service.md)), but you can swap in an in-memory stub, a fetch-only adapter, or a third-party library wrapper without changing tools, prompts, or apps.

The seam exists because the projection layer is what makes mcp-rune unique, while the data layer overlaps heavily with mature client-side libraries (Warp Drive / Ember Data, Zodios, ts-rest, etc.). Naming it lets you choose the adapter without forking the framework, and a single typed surface makes the boundary auditable.

At a glance, the seam and what sits above and below it:

<!-- illustration: data-layer#seam -->

```
   ┌────────────────────────────────────────────────────┐
   │   Projection layer                                 │
   │     tools · prompts · apps · workflows             │
   └──────────────────────┬─────────────────────────────┘
                          │   reads/writes through ONLY
                          ▼
   ┌────────────────────────────────────────────────────┐
   │   DataLayer  (interface)                           │
   │     create · find · list · update · delete         │
   │     listNormalized · searchNormalized · ...        │
   │     dispatch / buildPayload  (escape hatches)      │
   └──────────────────────┬─────────────────────────────┘
                          │
                          ▼
   ┌────────────────────────────────────────────────────┐
   │   Default adapter: ModelService                    │
   │     ├─ ApiClient   (HTTP verbs against URLs)       │
   │     └─ Convention  (payload / association shape)   │
   └────────────────────────────────────────────────────┘
```

The projection layer never imports `ApiClient`, `SearchService`, or a `Convention` directly — `DataLayer` is the only seam it crosses. Swap the adapter (in-memory stub, fetch-only, third-party wrapper) without touching anything above the line.

> [`ModelLayer`](./model-layer.md) is the read-only peer seam for static model metadata — sync, no I/O, and unlike `DataLayer` it is **not** swappable on the Registry. Tools and apps consume both: `this.dataLayer` for I/O, `this.modelLayer('book')` for the static reads.

## The Interface

```ts file=src/layers/data-layer.ts check=skip reason=shape
import type { DataLayer } from '@mcp-rune/mcp-rune/data-layer'

interface DataLayer {
  // CRUD
  create(model, attributes, options?)
  find(model, recordId, options?)
  list(model, filters?, pagination?, options?)
  update(model, recordId, attributes, options?)
  delete(model, recordId, options?)

  // Normalized read surface — the projection layer consumes these for reads
  listNormalized(model, filters?, pagination?, options?)
  searchNormalized(model, query?, filters?, pagination?, options?)
  lookupNormalized(model, query, options?)
  groupSearchNormalized(group, query, options?)

  // Escape hatches
  dispatch(method, url, payload?, params?, options?)
  dispatchRead?(method, url, payload?, params?, options?) // a request that only reads, whatever its method
  buildPayload(model, modelConfig, attrs)

  // Request validation — filters and nested resources are checked at the seam
  validateFilters(model, filters)
  normalizeFilters(model, filters)
  validateNestedResource(parentModel, childResource)

  readonly models: ModelsRegistry
  readonly defaultConvention: BaseConvention
  readonly endpointResolver: EndpointResolver // for extensions that resolve their own URLs
}
```

```js file=src/layers/data-layer.js
/**
 * The seam between the projection layer (polymorphic CRUD tools, prompt
 * strategies, schema-driven apps) and any concrete data backend. Reads
 * flow through the four `*Normalized` methods; writes through CRUD.
 *
 * @typedef {Object} DataLayer
 * @property {(model: string, attributes: Object, options?: Object) => Promise<Object>} create
 * @property {(model: string, recordId: string, options?: Object) => Promise<Object>} find
 * @property {(model: string, filters?: Object, pagination?: Object, options?: Object) => Promise<Object>} list
 * @property {(model: string, recordId: string, attributes: Object, options?: Object) => Promise<Object>} update
 * @property {(model: string, recordId: string, options?: Object) => Promise<Object>} delete
 * @property {(model: string, filters?: Object, pagination?: Object, options?: Object) => Promise<NormalizedListResponse>} listNormalized
 * @property {(model: string, query?: string, filters?: Object, pagination?: Object, options?: Object) => Promise<NormalizedListResponse>} searchNormalized
 * @property {(model: string, query: string, options?: { perPage?: number }) => Promise<NormalizedListResponse>} lookupNormalized
 * @property {(group: string, query: string, options?: { perPage?: number, models?: string[] }) => Promise<NormalizedListResponse>} groupSearchNormalized
 * @property {(method: string, url: string, payload?: Object, params?: Object, options?: Object) => Promise<Object>} dispatch
 * @property {(method: string, url: string, payload?: Object, params?: Object, options?: Object) => Promise<Object>} [dispatchRead]  a request that only reads, whatever its method
 * @property {(model: string, modelConfig: Object, attrs: Object) => Object} buildPayload
 * @property {(model: string, filters?: Object) => FilterValidationResult} validateFilters
 * @property {(model: string, filters?: Object) => (Object | undefined)} normalizeFilters
 * @property {(parentModel: string, childResource: string) => NestedValidationResult} validateNestedResource
 * @property {ModelsRegistry} models
 * @property {BaseConvention} defaultConvention  wire-format default resolved at construction
 * @property {EndpointResolver} endpointResolver  for extensions that resolve their own URLs
 */
```

Every CRUD method returns `Promise<Record<string, unknown>>`; the four `*Normalized` methods return `Promise<NormalizedListResponse>` (`{ records, pagination }`). Adapters are responsible for their own response normalization upstream of this boundary; the projection layer treats payloads as opaque.

The read surface splits by intent: `listNormalized` for "give me a page", `searchNormalized` for "find records matching a text query and/or filters", `lookupNormalized` for "single-model typeahead", `groupSearchNormalized` for "multi-model typeahead across a configured group". Base adapters without a search backend may delegate `searchNormalized` and `lookupNormalized` to `listNormalized`; `groupSearchNormalized` requires group config, so base adapters throw a clear error. The [`SearchEnabledDataLayer`](#adding-search-to-the-default-adapter) decorator is what actually implements text-search routing.

Filter validation also lives at the seam: `validateFilters` checks each filter key against the model's declared filterable attributes (including enum values), `normalizeFilters` splits comma-separated enum strings, and `validateNestedResource` checks a nested-resource name against the parent model's declared associations. Because these are interface members rather than adapter internals, every adapter — the default `ModelService`, the in-memory stub, or your own — enforces the same request validation the projection layer relies on.

## Error contract

Backend failures cross the seam as a typed taxonomy ([the data access record](../../adr/data-access.md)), so projection code branches on error class instead of duck-typing transport shapes:

- **`DataLayerError`** — base class for every backend-failure error the seam throws; carries the `model` the operation failed on.
- **`RecordNotFoundError`** — a record lookup the backend answered with 404; carries `model` and `recordId`, with a message like `No book found with id "9"`.
- **`MissingRequiredFieldsError`** — a create refused before it reached the backend because the attributes lack required fields; carries `missingFields`, so a tool can ask the user for them. Every adapter throws it, the in-memory stub included.
- **`ApiRequestError`** — any other backend failure; carries the HTTP `status` and `messages` already parsed through the **failing model's** convention (the server-wide default only applies when no model convention is declared).

```ts file=src/errors.ts
import {
  ApiRequestError,
  DataLayerError,
  MissingRequiredFieldsError,
  RecordNotFoundError,
  translateApiError
} from '@mcp-rune/mcp-rune/data-layer'
```

```js file=src/errors.js
import {
  ApiRequestError,
  DataLayerError,
  MissingRequiredFieldsError,
  RecordNotFoundError,
  translateApiError
} from '@mcp-rune/mcp-rune/data-layer'
```

Translation happens exactly once, at the adapter boundary: the default `ModelService` funnels every request through one internal `_call` helper that passes rejections to `translateApiError`, which maps a 404 on a record-scoped call to `RecordNotFoundError` and everything else to `ApiRequestError` — always preserving the original rejection on `cause`. Rejections without a `response` (network failures, timeouts, programming errors) pass through untouched. Above the seam, tools and apps never parse error bodies.

## How the projection layer reaches the DataLayer

The framework's apps, tools, prompts and domain workflows reach the backend only through this interface, and [the lint guard](../04-tools/the-three-layers.md#the-lint-guard) states and enforces that rule on them; and extending `DataLayer` with a method, implemented in the adapters or in a decorator like [`SearchEnabledDataLayer`](#adding-search-to-the-default-adapter), is the way to give them a new capability. What is specific to the data layer:

- **`ToolRegistry`** wraps the configured DataLayer factory output in `SearchEnabledDataLayer`, and `createServer` hands the apps that same data layer (`AppRegistry` refuses `dataLayer`, `searchGroups` and `defaultShaper`); app handlers see only `context.dataLayer`, tools only the bound seam. There is no `context.searchClient`.
- **`BaseTool.requireDataLayer()`** is the way for a tool to read the seam. It throws if the tool ran without authentication, and it never hands back an `ApiClient`.
- **`InMemoryDataLayer`** has no HTTP transport and no search engine, so code that reaches past the interface fails when run against the stub, at test time rather than in production.

The same projection-layer code therefore runs against `ModelService` (HTTP), `InMemoryDataLayer` (tests) and any `DataLayer` you write, and "what can a tool ask the data layer to do?" is answered by reading one TypeScript file.

## The Default Adapter

`ModelService` (`@mcp-rune/mcp-rune/model-service`) implements `DataLayer` by composing:

- `ApiClient` for HTTP transport
- `EndpointResolver` for URL composition (per-action override → collection override → parent path → namespace → base)
- `BaseConvention` for payload wrapping and association resolution (JSON:API or your own)

If you don't configure anything, `ToolRegistry` instantiates `ModelService` automatically and applies any `ApiExtension` mixins (`custom-actions`, etc.).

### Adding search to the default adapter

Plain `ModelService` has no notion of search endpoints — it delegates `searchNormalized` and `lookupNormalized` to `listNormalized` and throws on `groupSearchNormalized`. The `search` ApiExtension ships a decorator that wraps any `DataLayer` and routes the three search-related methods through `SearchService`:

```ts file=src/registry.ts check=skip reason=scaffold
import { ModelService } from '@mcp-rune/mcp-rune/model-service'
import { withSearchEnabledDataLayer } from '@mcp-rune/mcp-rune/api-extensions/search'

const base = new ModelService({ apiClient, models, namespace })
const dataLayer = withSearchEnabledDataLayer(base, { searchGroups, defaultShaper })
```

```js file=src/registry.js
import { ModelService } from '@mcp-rune/mcp-rune/model-service'
import { withSearchEnabledDataLayer } from '@mcp-rune/mcp-rune/api-extensions/search'

const base = new ModelService({ apiClient, models, namespace })
const dataLayer = withSearchEnabledDataLayer(base, { searchGroups, defaultShaper })
```

`ToolRegistry` does this automatically — every authenticated tool, and every app handler `createServer` registers beside it, receives a `dataLayer` already wrapped, built from the `searchGroups` / `defaultShaper` options on its config. Calling `withSearchEnabledDataLayer` yourself is only needed when composing a `DataLayer` outside a registry (tests, custom hosting).

The decorator is a thin proxy: every CRUD method forwards to the base adapter; the three search methods route through `SearchService.search` / `.lookup` / `.groupSearch`. A model that declares no text search is listed through the base adapter, with its namespace and endpoint overrides, and a text query on it is refused with a `DataLayerError`. Apps cannot tell whether they're talking to a raw `ModelService` or the search-enabled wrapper — they call `dataLayer.searchNormalized` either way.

## Swapping the Adapter

`ToolRegistry` accepts a `dataLayer` factory option. `createServer` hands the apps the `DataLayer` it builds, so one factory serves tools and apps; `AppRegistry` takes none:

```ts file=src/registry.ts check=skip reason=scaffold
import { createInMemoryDataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

const registry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, custom_tool: MyTool },
  models: MODEL_CLASSES,
  createApiClient: (token) => createApiClient(token, { apiUrl }),
  dataLayer: createInMemoryDataLayer({
    fixtures: {
      book: {
        '1': { id: '1', title: 'Clean Code', author: 'Bob Martin' }
      }
    }
  })
})
```

```js file=src/registry.js
import { createInMemoryDataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

const registry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, custom_tool: MyTool },
  models: MODEL_CLASSES,
  createApiClient: (token) => createApiClient(token, { apiUrl }),
  dataLayer: createInMemoryDataLayer({
    fixtures: {
      book: {
        1: { id: '1', title: 'Clean Code', author: 'Bob Martin' }
      }
    }
  })
})
```

The factory signature is:

```ts file=src/data-layer-factory.ts check=skip reason=shape
type DataLayerFactory = (ctx: {
  apiClient?: ApiClient
  models: ModelsRegistry
  namespace?: string
  defaultConvention?: BaseConvention
  logger?: ToolLogger
  signal?: AbortSignal
}) => DataLayer
```

```js file=src/data-layer-factory.js
/**
 * The factory ToolRegistry calls to build a DataLayer, for tools and apps.
 * `apiClient` is populated whenever `createApiClient` is configured;
 * adapters that don't need HTTP can ignore it.
 *
 * @typedef {Object} DataLayerFactoryCtx
 * @property {ApiClient} [apiClient]
 * @property {ModelsRegistry} models
 * @property {string} [namespace]
 * @property {BaseConvention} [defaultConvention]
 * @property {ToolLogger} [logger]
 * @property {AbortSignal} [signal]
 *
 * @typedef {(ctx: DataLayerFactoryCtx) => DataLayer} DataLayerFactory
 */
```

`apiClient` is passed by the registry whenever `createApiClient` is configured. Adapters that don't need HTTP (in-memory stub, library-backed wrappers) can ignore it. `defaultConvention` carries the server-wide wire-format default set on the registry; the default `ModelService` factory consumes it, and custom factories may honor or ignore it (same contract as `namespace`). `signal` is the abort signal of the MCP request the data layer serves, aborted when the client cancels the call or disconnects; the default adapter hands it to the API client on reads only, never on a write, so a write once sent completes. The full rules are in the JSDoc of `DataLayerFactoryContext` in `src/mcp/data-layer/data-layer.ts`.

## Using DataLayer in a Custom Tool

```ts file=src/tools/archive-project-tool.ts
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

export class ArchiveProjectTool extends BaseTool {
  // Inherits BaseTool's static requiresAuth = true, so the registry injects
  // an authenticated DataLayer per invocation.
  override get name() {
    return 'archive_project'
  }

  override async execute(args: Record<string, unknown>) {
    const { project_id } = args as { project_id: string }
    const dataLayer = this.requireDataLayer()
    const archived = await dataLayer.dispatch('POST', `/projects/${project_id}/archive`)
    return this.formatResponse(archived)
  }
}
```

```js file=src/tools/archive-project-tool.js
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

export class ArchiveProjectTool extends BaseTool {
  // Inherits BaseTool's static requiresAuth = true, so the registry injects
  // an authenticated DataLayer per invocation.
  get name() {
    return 'archive_project'
  }

  async execute(args) {
    const { project_id } = args
    const dataLayer = this.requireDataLayer()
    const archived = await dataLayer.dispatch('POST', `/projects/${project_id}/archive`)
    return this.formatResponse(archived)
  }
}
```

`requireDataLayer()` returns the bound `DataLayer` and throws `Error('Not authenticated. Please authenticate first.')` if the tool ran without authentication. For typed CRUD, prefer the named methods over `dispatch`:

```ts file=src/book.ts check=skip reason=member
const book = await this.requireDataLayer().find('book', '42')
const books = await this.requireDataLayer().list(
  'book',
  { status: 'unread' },
  { page: 1, perPage: 20 }
)
```

```js file=src/book.js
const book = await this.requireDataLayer().find('book', '42')
const books = await this.requireDataLayer().list(
  'book',
  { status: 'unread' },
  { page: 1, perPage: 20 }
)
```

## In-Memory Stub for Tests

`InMemoryDataLayer` (also exported from `@mcp-rune/mcp-rune/data-layer`) is the reference adapter for offline tool tests, and `createInMemoryDataLayer({ fixtures })` is the same adapter as a `DataLayerFactory` you pass to a registry's `dataLayer:` option. `loadFixturesFromJson(path)` reads fixtures from a JSON file. The stub holds its records in process memory and matches filters exactly (an array value matches any of its elements).

```ts file=src/__tests__/find-tool.test.ts
import { InMemoryDataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { FindRecordsTool } from '@mcp-rune/mcp-rune/tools'

const dataLayer = new InMemoryDataLayer({
  models: { book: { api: { endpoint: 'books' } } },
  fixtures: { book: { '1': { id: '1', title: 'Clean Code' } } }
})

const tool = new FindRecordsTool({ dataLayer, models: dataLayer.models })
const result = await tool.execute({ model: 'book', record_id: '1' })
```

```js file=src/__tests__/find-tool.test.js
import { InMemoryDataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { FindRecordsTool } from '@mcp-rune/mcp-rune/tools'

const dataLayer = new InMemoryDataLayer({
  models: { book: { api: { endpoint: 'books' } } },
  fixtures: { book: { 1: { id: '1', title: 'Clean Code' } } }
})

const tool = new FindRecordsTool({ dataLayer, models: dataLayer.models })
const result = await tool.execute({ model: 'book', record_id: '1' })
```

The stub is deliberately convention-free — it does not implement link decoration or any other API-specific shape. Use it to verify projection-layer behavior, not to mock a particular backend.

It also honors the seam's [error contract](#error-contract): `find`, `update`, and `delete` throw `RecordNotFoundError` for missing records, so error-handling paths behave the same under test as against the default adapter.

## Writing Your Own Adapter

An adapter is any class or object that satisfies the `DataLayer` interface. Minimal example wrapping a fetch-based REST client:

```ts file=src/adapters/fetch-data-layer.ts check=skip reason=elision
import { jsonApiConvention } from '@mcp-rune/mcp-rune/data-layer'
import type {
  DataLayer,
  NormalizedListResponse,
  PaginationParams
} from '@mcp-rune/mcp-rune/data-layer'
import type { ModelsRegistry } from '@mcp-rune/mcp-rune/tools'
import { EndpointResolver } from '@mcp-rune/mcp-rune/model-service'

export class FetchDataLayer implements DataLayer {
  readonly models: ModelsRegistry
  readonly endpointResolver = new EndpointResolver()
  readonly defaultConvention = jsonApiConvention

  constructor(
    public baseUrl: string,
    models: ModelsRegistry
  ) {
    this.models = models
  }

  async create(model: string, attributes: Record<string, unknown>) {
    const endpoint = this.models[model]!.api.endpoint
    const res = await fetch(`${this.baseUrl}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(attributes)
    })
    return res.json()
  }

  // ... find / list / update / delete / dispatch / buildPayload,
  // plus validateFilters / normalizeFilters / validateNestedResource

  async listNormalized(
    model: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams
  ): Promise<NormalizedListResponse> {
    const raw = await this.list(model, filters, pagination)
    return { records: raw.data ?? [], pagination: raw.meta ?? { page: 1, per_page: 20, total: 0 } }
  }

  // No text-search backend on this adapter — wrap with `withSearchEnabledDataLayer`
  // if you want `dataLayer.searchNormalized` to honor a query.
  async searchNormalized(
    model: string,
    _query?: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams
  ) {
    return this.listNormalized(model, filters, pagination)
  }

  async lookupNormalized(model: string, _query: string, options?: { perPage?: number }) {
    return this.listNormalized(model, undefined, { page: 1, perPage: options?.perPage ?? 10 })
  }

  async groupSearchNormalized(
    _group: string,
    _query: string,
    _options?: { perPage?: number; models?: string[] }
  ): Promise<NormalizedListResponse> {
    throw new Error('Group search requires the search ApiExtension')
  }
}
```

```js file=src/adapters/fetch-data-layer.js
import { jsonApiConvention } from '@mcp-rune/mcp-rune/data-layer'
import { EndpointResolver } from '@mcp-rune/mcp-rune/model-service'

export class FetchDataLayer {
  endpointResolver = new EndpointResolver()
  defaultConvention = jsonApiConvention

  constructor(baseUrl, models) {
    this.baseUrl = baseUrl
    this.models = models
  }

  async create(model, attributes) {
    const endpoint = this.models[model].api.endpoint
    const res = await fetch(`${this.baseUrl}/${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(attributes)
    })
    return res.json()
  }

  // ... find / list / update / delete / dispatch / buildPayload,
  // plus validateFilters / normalizeFilters / validateNestedResource

  async listNormalized(model, filters, pagination) {
    const raw = await this.list(model, filters, pagination)
    return { records: raw.data ?? [], pagination: raw.meta ?? { page: 1, per_page: 20, total: 0 } }
  }

  async searchNormalized(model, _query, filters, pagination) {
    return this.listNormalized(model, filters, pagination)
  }

  async lookupNormalized(model, _query, options) {
    return this.listNormalized(model, undefined, { page: 1, perPage: options?.perPage ?? 10 })
  }

  async groupSearchNormalized(_group, _query, _options) {
    throw new Error('Group search requires the search ApiExtension')
  }
}
```

Custom adapters should throw the seam's [error taxonomy](#error-contract) rather than leaking transport errors: raise `RecordNotFoundError` when a record-scoped call comes back empty, and `ApiRequestError` for other backend failures — adapters whose rejections carry an `ApiClient`-shaped `response` can reuse `translateApiError` instead of hand-rolling the mapping. The in-memory stub throws `RecordNotFoundError` too, so tests that swap adapters exercise the same contract your production adapter must honor.

Adapters that already speak HTTP can usually subclass `ModelService` and override the convention or endpoint-resolution behavior instead of reimplementing the whole interface. To add text search, compose with `withSearchEnabledDataLayer` rather than reimplementing the routing chain.

## Why Conventions Stay Below the Seam

The `BaseConvention` interface (`jsonApiConvention` or your own) is **not** part of `DataLayer`. Conventions are consumed by:

- The default `ModelService.buildPayload` (internal to the default adapter)
- Prompt and app schema generators that read `modelConfig.api.convention` as static metadata for deriving form schemas and field documentation

A non-HTTP adapter (in-memory stub, GraphQL-backed adapter) has no use for hypermedia link generation but still needs to satisfy the projection layer's static introspection. Keeping conventions out of the runtime seam preserves that asymmetry.
