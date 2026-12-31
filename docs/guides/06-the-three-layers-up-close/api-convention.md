> **Customization:** per-model via `static api.convention`, server-wide via `defaultConvention:` on `ToolRegistry`, whose data layer the apps share. Ships `jsonApiConvention` (also exported as `defaultConvention`). Write a custom one for hypermedia (HAL-style) APIs, flat envelopes, or proprietary wrappers.

# API convention

A **convention** owns everything wire-format-specific about your API: how request payloads are wrapped, how association IDs translate into the form your backend expects, how list responses are unpacked into `{ records, pagination }`, and how error bodies are read.

[`ModelService`](./model-service.md) (the default `DataLayer` implementation) composes a convention with an [`ApiClient`](./api-client.md) and an endpoint resolver. A convention is a subclass of `BaseConvention`, exported from `@mcp-rune/mcp-rune/api-conventions`.

mcp-rune ships one convention, `jsonApiConvention` (also exported as `defaultConvention`), in `src/mcp/data-layer/api-conventions/`: Rails-style JSON wrapping, with request bodies under the model key (`{ book: {…} }`), flat `{rel}_id` / `{singular}_ids` foreign keys, and list responses read from `{ data: [...], meta: {...} }`.

You write a custom convention when your API:

- Is hypermedia-driven (HAL-style `_embedded`, `_links`).
- Uses flat unwrapped payloads and a hand-rolled pagination scheme (`{ items, page, total }`).
- Has an idiosyncratic envelope beyond the `{ data: [...], meta: {...} }` lists `jsonApiConvention` reads.

The seam isolates that idiosyncrasy. Tools, prompts, apps, and the form-app iframes never see your envelope — they see normalized records. The same `belongsTo` and `hasMany` declarations produce different wire payloads depending on which convention is active:

<!-- illustration: api-convention#conv -->

```
                  Internal record
              ┌────────────────────────┐
              │ Book {                 │
              │   title: "Clean Code", │
              │   author: <Author#7>,  │  ← belongsTo
              │   tags:   [<Tag#1>,    │  ← hasMany
              │           <Tag#3>]     │
              │ }                      │
              └───────────┬────────────┘
                          │
            ┌─────────────┴─────────────┐
            ▼                           ▼
        HAL                     jsonApiConvention
   ┌─────────────────────┐   ┌─────────────────────────┐
   │  {                  │   │  {                      │
   │    title: "...",    │   │    book: {              │
   │    author_link:     │   │      title: "...",      │
   │      "/authors/7",  │   │      author_id: 7,      │
   │    author_id: 7,    │   │      tag_ids: [1, 3]    │
   │    tag_ids: [1, 3]  │   │    }                    │
   │  }                  │   │  }                      │
   │                     │   │                         │
   │  belongsTo:         │   │  belongsTo:             │
   │   {rel}_link +      │   │   {rel}_id              │
   │   {rel}_id          │   │                         │
   │                     │   │  hasMany:               │
   │  hasMany:           │   │   {singular}_ids[]      │
   │   {singular}_ids[]  │   │                         │
   └─────────────────────┘   └─────────────────────────┘
```

Tools and prompts above the convention only see the _internal_ record — they never branch on the wire format. A custom convention is a single class; nothing in the layer above changes.

## The Interface

`BaseConvention` declares these methods. The first five throw until you implement them; the rest have defaults.

| Method | Default | Called by |
| --- | --- | --- |
| `get name()` | throws | identification |
| `resolveAssociationFields(relName, relConfig, overrides)` | throws | schema derivation |
| `resolveAssociationValues(attrs, belongsTo, apiBaseUrl)` | throws | payload building, before submit |
| `buildRequestPayload(model, attrs)` | throws | payload building |
| `normalizeListResponse(response, { page, perPage })` | throws | every list and search |
| `serializeListParams({ page, perPage, filters })` | flat `{ ...filters, page, per_page }` | `ModelService.list`, form apps |
| `parseErrorResponse(response)` | strings pass through, objects are JSON-dumped | `translateApiError`, into `ApiRequestError.messages` |
| `flattenExpandedResources(records, associations, fields)` | returns the records unchanged | analysis ingest |
| `extractNestedRecords(response, attributes)` | reads `data`, then `records`, or the array | analysis ingest of nested resources |
| `cleanResponse(data)` | returns the data unchanged | not called by the framework; `jsonApiConvention` strips `_links` |

```ts file=src/conventions/my-convention.ts check=skip reason=shape
import {
  BaseConvention,
  type ErrorResponse,
  type FieldDefinition,
  type NormalizedListResponse
} from '@mcp-rune/mcp-rune/api-conventions'
import type { BelongsToAssociation, HasManyAssociation } from '@mcp-rune/mcp-rune/models'

class MyConvention extends BaseConvention {
  get name(): string {
    return 'my-convention'
  }

  resolveAssociationFields(
    relName: string,
    relConfig: BelongsToAssociation | HasManyAssociation,
    overrides?: Record<string, Partial<FieldDefinition>>
  ): Record<string, FieldDefinition>

  resolveAssociationValues(
    attrs: Record<string, unknown>,
    belongsTo?: Record<string, BelongsToAssociation>,
    apiBaseUrl?: string
  ): Record<string, unknown>

  buildRequestPayload(model: string, attrs: Record<string, unknown>): Record<string, unknown>

  normalizeListResponse(
    response: Record<string, unknown> | unknown[],
    options: { page: number; perPage: number }
  ): NormalizedListResponse

  // Optional overrides
  parseErrorResponse(response: ErrorResponse): string[]
}
```

```js file=src/conventions/my-convention.js
import { BaseConvention } from '@mcp-rune/mcp-rune/api-conventions'

class MyConvention extends BaseConvention {
  get name() {
    return 'my-convention'
  }
  // resolveAssociationFields, resolveAssociationValues, buildRequestPayload and
  // normalizeListResponse are required; see the signatures in the table above.
}
```

## Method Roles

### `resolveAssociationFields(relName, relConfig, overrides?)`

Drives schema derivation: given a model's association config, return the field definitions prompts and forms use. `jsonApiConvention` emits one `{rel}_id` field per `belongsTo` and one `{singular}_ids` array per `hasMany`. A hypermedia convention may emit two fields for a `belongsTo`, `{rel}_link` (the URL) and `{rel}_id`, when its API needs the link on submit.

### `resolveAssociationValues(attrs, belongsTo?, apiBaseUrl?)`

Runs at submit time inside `ModelService`, before payload construction, translating the LLM's or form's `_id` fields into the convention's wire fields. `jsonApiConvention` returns the attributes untouched, since its API accepts `_id` directly. A hypermedia convention rewrites `author_id: 7` to `author_link: "https://api.example.com/authors/7"`.

### `buildRequestPayload(model, attrs)`

Wraps the attribute hash into the API's request body: `{ [model]: attrs }` for `jsonApiConvention`, the flat hash for APIs that wrap on the server.

### `normalizeListResponse(response, { page, perPage })`

Unpacks a list response into `{ records, pagination }`. Pagination is a `PaginationInfo`: `{ page, per_page, total, total_pages? }`. Tools and apps never see raw response envelopes. The options argument comes in camelCase (`page`, `perPage`, mirroring `PaginationParams`), while the returned `PaginationInfo` is snake_case, mirroring the wire-format pagination meta.

### `serializeListParams({ page, perPage, filters })`

Turns a list call into query params. A backend that paginates as `page[number]` / `page[size]`, or nests filters under `q[...]`, overrides it so the pagination shape lives at the convention rather than in the data layer ([the data access record](../../adr/data-access.md)):

```ts file=examples/page-number-convention.ts
import { BaseConvention } from '@mcp-rune/mcp-rune/api-conventions'

class PageNumberConvention extends BaseConvention {
  override serializeListParams({ page = 1, perPage = 20, filters = {} }) {
    return { ...filters, 'page[number]': page, 'page[size]': perPage }
  }
}
```

```js file=examples/page-number-convention.js
import { BaseConvention } from '@mcp-rune/mcp-rune/api-conventions'

class PageNumberConvention extends BaseConvention {
  serializeListParams({ page = 1, perPage = 20, filters = {} }) {
    return { ...filters, 'page[number]': page, 'page[size]': perPage }
  }
}
```

### `parseErrorResponse(response)`

Turns a non-2xx response into a flat list of error message strings. Its consumer is `translateApiError`, which runs once at the `ModelService` boundary and packs the parsed list into `ApiRequestError.messages`. `jsonApiConvention` reads `{ error }`, `{ errors: [...] }` and Rails-style `{ errors: { field: [...] } }`; override it when your API has another error envelope.

### `flattenExpandedResources`, `extractNestedRecords`, `cleanResponse`

The analysis ingest tools call `flattenExpandedResources` (promote an expanded association's scalar fields to `{association}_{field}` top-level keys) and `extractNestedRecords` (find the records array in a nested-resource response). Override them when your envelope inlines associations or names the records key differently. `cleanResponse(data)` strips protocol noise (`jsonApiConvention` removes `_links` recursively); the framework's own request path does not call it, so strip what you must in `normalizeListResponse`.

## Worked Example: Hypermedia Convention

A HAL-style API wraps lists in `_embedded.{collection}` and represents associations as URLs, not IDs.

```ts file=src/conventions/hypermedia-convention.ts
import {
  BaseConvention,
  type FieldDefinition,
  type NormalizedListResponse
} from '@mcp-rune/mcp-rune/api-conventions'
import type { BelongsToAssociation, HasManyAssociation } from '@mcp-rune/mcp-rune/models'

export class HypermediaConvention extends BaseConvention {
  get name() {
    return 'hypermedia'
  }

  resolveAssociationFields(
    relName: string,
    relConfig: BelongsToAssociation | HasManyAssociation,
    overrides: Record<string, Partial<FieldDefinition>> = {}
  ): Record<string, FieldDefinition> {
    if ('many' in relConfig && relConfig.many) {
      const name = `${relName}_ids`
      return {
        [name]: {
          name,
          type: 'array',
          required: relConfig.required ?? false,
          description: relConfig.description ?? `IDs of related ${relName}`,
          items: { type: 'integer' },
          ...overrides[name]
        }
      }
    }
    const linkName = `${relName}_link`
    const idName = `${relName}_id`
    return {
      [linkName]: {
        name: linkName,
        type: 'string',
        format: 'url',
        required: relConfig.required ?? false,
        description: `Link to the related ${relConfig.target_model}`,
        ...overrides[linkName]
      },
      [idName]: {
        name: idName,
        type: 'integer',
        required: false,
        description: `Convenience: parsed ID of ${linkName}`,
        ...overrides[idName]
      }
    }
  }

  resolveAssociationValues(
    attrs: Record<string, unknown>,
    belongsTo: Record<string, BelongsToAssociation> = {},
    apiBaseUrl?: string
  ): Record<string, unknown> {
    const out = { ...attrs }
    for (const [relName, relConfig] of Object.entries(belongsTo)) {
      const idKey = `${relName}_id`
      const linkKey = `${relName}_link`
      if (out[idKey] !== undefined && out[linkKey] === undefined) {
        const collection = relConfig.endpoint ?? `${relConfig.target_model}s`
        out[linkKey] = `${apiBaseUrl}/${collection}/${out[idKey]}`
      }
      delete out[idKey]
    }
    return out
  }

  buildRequestPayload(_model: string, attrs: Record<string, unknown>): Record<string, unknown> {
    return attrs // the server expects flat payloads
  }

  normalizeListResponse(
    response: Record<string, unknown> | unknown[],
    { page, perPage }: { page: number; perPage: number }
  ): NormalizedListResponse {
    if (Array.isArray(response)) {
      return {
        records: response as Record<string, unknown>[],
        pagination: { page, per_page: perPage, total: response.length, total_pages: 1 }
      }
    }
    const embedded = (response._embedded ?? {}) as Record<string, unknown>
    const collectionKey = Object.keys(embedded)[0]
    const records = (collectionKey ? embedded[collectionKey] : []) as Record<string, unknown>[]
    const total = (response.total as number | undefined) ?? records.length
    const totalPages = Math.max(1, Math.ceil(total / perPage))
    return { records, pagination: { page, per_page: perPage, total, total_pages: totalPages } }
  }
}

export const hypermediaConvention = new HypermediaConvention()
```

```js file=src/conventions/hypermedia-convention.js
import { BaseConvention } from '@mcp-rune/mcp-rune/api-conventions'

export class HypermediaConvention extends BaseConvention {
  get name() {
    return 'hypermedia'
  }

  resolveAssociationFields(relName, relConfig, overrides = {}) {
    if ('many' in relConfig && relConfig.many) {
      const name = `${relName}_ids`
      return {
        [name]: {
          name,
          type: 'array',
          required: relConfig.required ?? false,
          description: relConfig.description ?? `IDs of related ${relName}`,
          items: { type: 'integer' },
          ...overrides[name]
        }
      }
    }
    const linkName = `${relName}_link`
    const idName = `${relName}_id`
    return {
      [linkName]: {
        name: linkName,
        type: 'string',
        format: 'url',
        required: relConfig.required ?? false,
        description: `Link to the related ${relConfig.target_model}`,
        ...overrides[linkName]
      },
      [idName]: {
        name: idName,
        type: 'integer',
        required: false,
        description: `Convenience: parsed ID of ${linkName}`,
        ...overrides[idName]
      }
    }
  }

  resolveAssociationValues(attrs, belongsTo = {}, apiBaseUrl) {
    const out = { ...attrs }
    for (const [relName, relConfig] of Object.entries(belongsTo)) {
      const idKey = `${relName}_id`
      const linkKey = `${relName}_link`
      if (out[idKey] !== undefined && out[linkKey] === undefined) {
        const collection = relConfig.endpoint ?? `${relConfig.target_model}s`
        out[linkKey] = `${apiBaseUrl}/${collection}/${out[idKey]}`
      }
      delete out[idKey]
    }
    return out
  }

  buildRequestPayload(_model, attrs) {
    return attrs // the server expects flat payloads
  }

  normalizeListResponse(response, { page, perPage }) {
    if (Array.isArray(response)) {
      return {
        records: response,
        pagination: { page, per_page: perPage, total: response.length, total_pages: 1 }
      }
    }
    const embedded = response._embedded ?? {}
    const collectionKey = Object.keys(embedded)[0]
    const records = collectionKey ? embedded[collectionKey] : []
    const total = response.total ?? records.length
    const totalPages = Math.max(1, Math.ceil(total / perPage))
    return { records, pagination: { page, per_page: perPage, total, total_pages: totalPages } }
  }
}

export const hypermediaConvention = new HypermediaConvention()
```

## Worked Example: Flat REST Convention

For a flat REST API (`{ items: [...], page, total }` lists, unwrapped POST bodies) the same shape applies with less code. Conventions are plain classes with no framework registration, so it reuses `jsonApiConvention.resolveAssociationFields` for the association fields:

```ts file=src/conventions/flat-rest-convention.ts
import {
  BaseConvention,
  jsonApiConvention,
  type FieldDefinition,
  type NormalizedListResponse
} from '@mcp-rune/mcp-rune/api-conventions'
import type { BelongsToAssociation, HasManyAssociation } from '@mcp-rune/mcp-rune/models'

class FlatRestConvention extends BaseConvention {
  get name() {
    return 'flat-rest'
  }

  resolveAssociationFields(
    relName: string,
    relConfig: BelongsToAssociation | HasManyAssociation,
    overrides: Record<string, Partial<FieldDefinition>> = {}
  ): Record<string, FieldDefinition> {
    return jsonApiConvention.resolveAssociationFields(relName, relConfig, overrides)
  }

  resolveAssociationValues(attrs: Record<string, unknown>): Record<string, unknown> {
    return attrs
  }

  buildRequestPayload(_model: string, attrs: Record<string, unknown>): Record<string, unknown> {
    return attrs
  }

  normalizeListResponse(
    response: Record<string, unknown> | unknown[],
    { page, perPage }: { page: number; perPage: number }
  ): NormalizedListResponse {
    const records = (Array.isArray(response) ? response : (response.items ?? [])) as Record<
      string,
      unknown
    >[]
    const total = Array.isArray(response)
      ? records.length
      : Number(response.total ?? records.length)
    return {
      records,
      pagination: {
        page,
        per_page: perPage,
        total,
        total_pages: Math.max(1, Math.ceil(total / perPage))
      }
    }
  }
}

export const flatRestConvention = new FlatRestConvention()
```

```js file=src/conventions/flat-rest-convention.js
import { BaseConvention, jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'

class FlatRestConvention extends BaseConvention {
  get name() {
    return 'flat-rest'
  }

  resolveAssociationFields(relName, relConfig, overrides = {}) {
    return jsonApiConvention.resolveAssociationFields(relName, relConfig, overrides)
  }

  resolveAssociationValues(attrs) {
    return attrs
  }

  buildRequestPayload(_model, attrs) {
    return attrs
  }

  normalizeListResponse(response, { page, perPage }) {
    const records = Array.isArray(response) ? response : (response.items ?? [])
    const total = Array.isArray(response)
      ? records.length
      : Number(response.total ?? records.length)
    return {
      records,
      pagination: {
        page,
        per_page: perPage,
        total,
        total_pages: Math.max(1, Math.ceil(total / perPage))
      }
    }
  }
}

export const flatRestConvention = new FlatRestConvention()
```

## Wiring

Attach a convention to a model with `static api.convention`; the framework looks up `Model.api.convention` per call, so different models in one server can use different conventions:

```ts file=src/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune'
import { hypermediaConvention } from './conventions/hypermedia-convention.js'

class Book extends BaseModel {
  static singularName = 'book'

  static api = {
    endpoint: 'books',
    convention: hypermediaConvention
  }
}
```

```js file=src/book.js
import { BaseModel } from '@mcp-rune/mcp-rune'
import { hypermediaConvention } from './conventions/hypermedia-convention.js'

class Book extends BaseModel {
  static singularName = 'book'

  static api = {
    endpoint: 'books',
    convention: hypermediaConvention
  }
}
```

If every model uses the same custom convention, pass it once as `defaultConvention:` on `ToolRegistry`; the apps use the same data layer, so they need no copy. It is forwarded into the `DataLayer` factory, where the default `ModelService` adapter applies it to any model that does not declare `api.convention`:

```ts file=src/server.ts check=skip reason=scaffold
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'
import { hypermediaConvention } from './conventions/hypermedia-convention.js'

const registry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book, author: Author },
  createApiClient,
  defaultConvention: hypermediaConvention
})
```

```js file=src/server.js
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'
import { hypermediaConvention } from './conventions/hypermedia-convention.js'

const registry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book, author: Author },
  createApiClient,
  defaultConvention: hypermediaConvention
})
```

The fallback chain per call is: model `api.convention` → registry `defaultConvention` → `jsonApiConvention`.

## Testing a Convention

Conventions are pure classes with no framework dependencies; unit-test the methods directly, for example `resolveAssociationValues({ title: 'A', author_id: 7 }, { author: { target_model: 'author', endpoint: 'authors' } }, 'https://api.example.com')` against the `author_link` you expect. To exercise a convention through the data layer, construct a `ModelService` over a stub `ApiClient`, an object with the five verbs that records what it is asked:

```ts file=__tests__/flat-rest-convention.spec.ts
import { describe, expect, it } from 'vitest'
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import type { ApiClient } from '@mcp-rune/mcp-rune/core'
import { ModelService } from '@mcp-rune/mcp-rune/model-service'
import { flatRestConvention } from '../src/conventions/flat-rest-convention.js'

class Book extends BaseModel {
  static override api = { endpoint: 'books' }
}

describe('flatRestConvention', () => {
  it('sends the attributes at the top level', async () => {
    const calls: unknown[][] = []
    const record = async (...args: unknown[]) => {
      calls.push(args)
      return { id: '1' }
    }
    const apiClient = {
      get: record,
      post: record,
      put: record,
      patch: record,
      delete: record
    } as unknown as ApiClient

    const service = new ModelService({
      apiClient,
      models: { book: Book },
      defaultConvention: flatRestConvention
    })
    await service.create('book', { title: 'Dune' })

    expect(calls[0]).toEqual(['books', { title: 'Dune' }])
  })
})
```

```js file=__tests__/flat-rest-convention.spec.js
import { describe, expect, it } from 'vitest'
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { ModelService } from '@mcp-rune/mcp-rune/model-service'
import { flatRestConvention } from '../src/conventions/flat-rest-convention.js'

class Book extends BaseModel {
  static api = { endpoint: 'books' }
}

describe('flatRestConvention', () => {
  it('sends the attributes at the top level', async () => {
    const calls = []
    const record = async (...args) => {
      calls.push(args)
      return { id: '1' }
    }
    const apiClient = { get: record, post: record, put: record, patch: record, delete: record }

    const service = new ModelService({
      apiClient,
      models: { book: Book },
      defaultConvention: flatRestConvention
    })
    await service.create('book', { title: 'Dune' })

    expect(calls[0]).toEqual(['books', { title: 'Dune' }])
  })
})
```

Conventions sit inside `ModelService`, not inside `ApiClient`: the client knows nothing about the wire format, it only does HTTP. You can swap the [`ApiClient`](./api-client.md) without touching your convention, and write a new convention without touching your client. See also [API configuration](./api-configuration.md) for how `Model.api` is shaped.
