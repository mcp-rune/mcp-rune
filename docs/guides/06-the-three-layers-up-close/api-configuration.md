# API configuration

This guide is the reference for the `static api` block on a `BaseModel`: `endpoint`, `convention`, `namespace`, `readOnly`, `parent`, `standalone`, per-action `endpoints` overrides, and compound IDs. It pairs with three sibling guides in this chapter: [Model service](./model-service.md) routes against the `api` block, [API client](./api-client.md) ships the requests, and [API convention](./api-convention.md) decides the wire format. Non-CRUD verbs (publish, archive, bulk actions) are not part of `static api`: they are the [`custom-actions` extension](../10-extensions/api-extensions.md#the-custom-actions-extension).

## Overview

`EndpointResolver` walks a layered chain to produce the URL for any `(model, action)` pair. First match wins:

<!-- illustration: api-config#chain -->

```
   Resolve endpoint for (model, action)
                 │
                 ▼
   ┌────────────────────────────┐  yes
   │ Per-action override?       │ ──────▶ endpoints[<action>]
   │ api.endpoints[<action>]    │
   └─────────────┬──────────────┘
                 │ no
                 ▼
   ┌────────────────────────────┐  yes
   │ Collection override?       │ ──────▶ endpoints.collection
   │ api.endpoints.collection   │
   └─────────────┬──────────────┘
                 │ no
                 ▼
   ┌────────────────────────────┐  yes
   │ Parent path at call site?  │ ──────▶ parentPath as given
   │ options.parentPath         │
   └─────────────┬──────────────┘
                 │ no
                 ▼
   ┌────────────────────────────┐
   │ Default                    │
   │   namespace + api.endpoint │
   │   used verbatim — nothing  │
   │   pluralizes               │
   └────────────────────────────┘
```

Later steps only fire when the prior one declined to provide a path. Record operations (find, update, delete) swap the parent-path step for a compound-ID check: a `recordId` containing `/` is used as the path, with only the namespace applied.

Every model declares a `static api` configuration that describes how it maps to a REST API:

```ts file=src/models/book.ts
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'
import { type ApiConfig, BaseModel } from '@mcp-rune/mcp-rune/models'

class Book extends BaseModel {
  static api: ApiConfig = {
    endpoint: 'books',
    convention: jsonApiConvention,
    namespace: 'api/v1',
    endpoints: { create: 'books/draft' }
  }
}
```

```js file=src/models/book.js
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Book extends BaseModel {
  static api = {
    endpoint: 'books',
    convention: jsonApiConvention,
    namespace: 'api/v1',
    endpoints: { create: 'books/draft' }
  }
}
```

This configuration is consumed by:

- **`EndpointResolver`** builds URLs from the model config and the action context.
- **`ModelService`** orchestrates CRUD through the resolver, the convention and the `ApiClient`.
- **The convention** formats request payloads and normalizes responses.

---

## ApiConfig reference

```ts file=src/config/api-config.ts check=skip reason=shape
// import type { ApiConfig } from '@mcp-rune/mcp-rune/models'

interface ApiConfig {
  /** Base API path for this model (e.g., 'books'). */
  endpoint: string
  convention?: BaseConvention
  readOnly?: boolean
  /** Parent model name(s) for nested resources. */
  parent?: string | string[]
  /** Whether the model has a standalone (non-nested) endpoint. Default: true. */
  standalone?: boolean
  /** API namespace prefix (e.g., 'api/v1'). Overrides server-wide default. */
  namespace?: string
  /** Per-action endpoint overrides for non-standard API paths. */
  endpoints?: EndpointOverrides
}
```

```js file=src/config/api-config.js
/**
 * The full shape of `static api` on a model. `endpoint` is required;
 * every other field is optional — see the per-field sections below for
 * resolution rules and defaults.
 *
 * @typedef {Object} ApiConfig
 * @property {string} endpoint
 * @property {BaseConvention} [convention]
 * @property {boolean} [readOnly]
 * @property {string | string[]} [parent]
 * @property {boolean} [standalone]
 * @property {string} [namespace]
 * @property {EndpointOverrides} [endpoints]
 */
```

### endpoint

**Type:** `string`, required.

The base API path for this model, used by `EndpointResolver.pathForType()` as the default path segment. Nothing pluralizes it: the value is used verbatim.

```ts file=examples/api-config-guide-02.ts check=skip reason=member
static api = { endpoint: 'books' }
// → GET /books, POST /books, PATCH /books/:id, DELETE /books/:id
```

```js file=examples/api-config-guide-02.js
api = { endpoint: 'books' }
// → GET /books, POST /books, PATCH /books/:id, DELETE /books/:id
```

### convention

**Type:** `BaseConvention`, optional.

Fallback chain: model `api.convention`, then the registry's `defaultConvention`, then `jsonApiConvention`. The convention controls how request payloads are built (`buildRequestPayload`), how association values are transformed (`resolveAssociationValues`), and how list responses are extracted and paginated (`normalizeListResponse`).

```ts file=examples/api-config-guide-03.ts check=skip reason=member
static api = { endpoint: 'books', convention: jsonApiConvention }
// create payload: { "book": { "title": "Test" } }

static api = { endpoint: 'books', convention: flatRestConvention }
// create payload: { "title": "Test" }
```

```js file=examples/api-config-guide-03.js
api = { endpoint: 'books', convention: jsonApiConvention }
// create payload: { "book": { "title": "Test" } }
api = { endpoint: 'books', convention: flatRestConvention }
// create payload: { "title": "Test" }
```

`flatRestConvention` is a custom convention: the framework only ships `jsonApiConvention`. The [flat REST worked example](./api-convention.md#worked-example-flat-rest-convention) has its full implementation.

### readOnly

**Type:** `boolean`, optional (default `false`).

When `true`, `ModelService` refuses create, update and delete on this model with a `ModelReadOnlyError`. Custom actions are not blocked by `readOnly`: the `custom-actions` mixin only checks that the model exists, so a read-only model can still expose a GET action.

```ts file=examples/api-config-guide-04.ts check=skip reason=member
static api = { endpoint: 'genres', readOnly: true }
// create/update/delete → throws ModelReadOnlyError
```

```js file=examples/api-config-guide-04.js
api = { endpoint: 'genres', readOnly: true }
// create/update/delete → throws ModelReadOnlyError
```

### parent / standalone

**Type:** `parent: string | string[]`, `standalone: boolean` — **Optional**

Configure nested resource relationships. The examples domain has no nested-only model, so the `Chapter` and `Note` models on this page are invented.

- `parent` — names the parent model(s) this resource is nested under
- `standalone: false` — this model has no standalone endpoint; a `parentPath` is required for collection operations

```ts file=src/chapter.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Chapter extends BaseModel {
  static api = {
    endpoint: 'chapters',
    parent: 'book',
    standalone: false
  }
}

// List: requires parentPath → GET /books/42/chapters
// Find: uses compound ID → GET /books/42/chapters/7
// Create: requires parentPath → POST /books/42/chapters
```

```js file=src/chapter.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Chapter extends BaseModel {
  static api = {
    endpoint: 'chapters',
    parent: 'book',
    standalone: false
  }
}
// List: requires parentPath → GET /books/42/chapters
// Find: uses compound ID → GET /books/42/chapters/7
// Create: requires parentPath → POST /books/42/chapters
```

When `standalone` is `false` and no `parentPath` is provided, `EndpointResolver` throws `MissingParentError`.

Multiple parents are supported:

```ts file=examples/api-config-guide-06.ts check=skip reason=member
static api = {
  endpoint: 'notes',
  parent: ['book', 'author'],
  standalone: false
}
```

```js file=examples/api-config-guide-06.js
api = {
  endpoint: 'notes',
  parent: ['book', 'author'],
  standalone: false
}
```

### namespace

**Type:** `string` — **Optional**

Per-model API namespace prefix. Overrides the server-wide namespace configured on `EndpointResolver`.

```ts file=examples/api-config-guide-07.ts check=skip reason=member
// Server-wide namespace: 'api/v1'
static api = { endpoint: 'books', namespace: 'api/v2' }
// → api/v2/books (model-level overrides server-wide)
```

```js file=examples/api-config-guide-07.js
api = { endpoint: 'books', namespace: 'api/v2' }
// → api/v2/books (model-level overrides server-wide)
```

### endpoints (CRUD overrides)

**Type:** `EndpointOverrides`, optional.

Per-action endpoint overrides for APIs with non-standard CRUD paths.

```ts file=src/endpoint-overrides.ts check=skip reason=shape
// import type { EndpointOverrides } from '@mcp-rune/mcp-rune/models'

interface EndpointOverrides {
  collection?: string // list + create (unless overridden)
  record?: string // find + update + delete (unless overridden), :id substituted
  create?: string // create only — highest priority for collection ops
  update?: string // update only — highest priority for record ops, :id substituted
  delete?: string // delete only — highest priority for record ops, :id substituted
}
```

```js file=src/endpoint-overrides.js
/**
 * Per-action endpoint overrides for APIs with non-standard CRUD paths.
 * Resolution priority (highest first): per-action override → `collection`
 * / `record` → default. Explicit overrides bypass namespace.
 *
 * @typedef {Object} EndpointOverrides
 * @property {string} [collection] list + create (unless overridden)
 * @property {string} [record] find + update + delete (unless overridden), `:id` substituted
 * @property {string} [create] create only — highest priority for collection ops
 * @property {string} [update] update only — highest priority for record ops, `:id` substituted
 * @property {string} [delete] delete only — highest priority for record ops, `:id` substituted
 */
```

Resolution priority (highest first):

| Action | Resolution Order                                      |
| ------ | ----------------------------------------------------- |
| list   | `endpoints.collection` → default                      |
| create | `endpoints.create` → `endpoints.collection` → default |
| find   | `endpoints.record` → default                          |
| update | `endpoints.update` → `endpoints.record` → default     |
| delete | `endpoints.delete` → `endpoints.record` → default     |

```ts file=examples/api-config-guide-09.ts check=skip reason=member
static api = {
  endpoint: 'books',
  endpoints: {
    collection: 'catalogue/book-items',
    record: 'catalogue/book-items/:id',
    create: 'books/draft',
    update: 'books/:id/revise',
    delete: 'books/:id/archive'
  }
}

// list   → catalogue/book-items
// create → books/draft              (per-action > collection)
// find   → catalogue/book-items/123
// update → books/123/revise         (per-action > record)
// delete → books/123/archive        (per-action > record)
```

```js file=examples/api-config-guide-09.js
api = {
  endpoint: 'books',
  endpoints: {
    collection: 'catalogue/book-items',
    record: 'catalogue/book-items/:id',
    create: 'books/draft',
    update: 'books/:id/revise',
    delete: 'books/:id/archive'
  }
}
// list   → catalogue/book-items
// create → books/draft              (per-action > collection)
// find   → catalogue/book-items/123
// update → books/123/revise         (per-action > record)
// delete → books/123/archive        (per-action > record)
```

**Note:** Explicit overrides bypass namespace — they are treated as full paths.

---

## EndpointResolver

`EndpointResolver` consolidates URL building into one class with layered resolution chains.

### CRUD resolution chain

**Collection operations** (list, create):

1. Per-action override (`endpoints.create` for create)
2. Collection override (`endpoints.collection`)
3. Parent path (the `parentPath` given at the call site, for nested collections)
4. Namespace plus `pathForType` (the default endpoint)

**Record operations** (find, update, delete):

1. Per-action override (`endpoints.update`, `endpoints.delete`) with `:id` substitution
2. Record override (`endpoints.record`) with `:id` substitution
3. Compound ID (a `recordId` containing `/`), used as the path with only the namespace applied
4. Namespace plus `pathForType` plus `/recordId`

A collection or record that hits a per-action or collection/record override is used as written, without the namespace. A nested-only model (`standalone: false`) with no `parentPath` throws `MissingParentError`.

### Namespace resolution

The effective namespace is the model's `api.namespace`, else the one the resolver was constructed with, else none.

```ts file=src/resolver.ts check=skip reason=scaffold
import { EndpointResolver } from '@mcp-rune/mcp-rune/model-service'

const resolver = new EndpointResolver({ namespace: 'api/v1' })

resolver.resolveCollection({ model: 'book', modelConfig }) // → 'api/v1/books'

// modelConfig.api.namespace = 'api/v2'
resolver.resolveCollection({ model: 'book', modelConfig }) // → 'api/v2/books'
```

```js file=src/resolver.js
import { EndpointResolver } from '@mcp-rune/mcp-rune/model-service'

const resolver = new EndpointResolver({ namespace: 'api/v1' })

resolver.resolveCollection({ model: 'book', modelConfig }) // → 'api/v1/books'

// modelConfig.api.namespace = 'api/v2'
resolver.resolveCollection({ model: 'book', modelConfig }) // → 'api/v2/books'
```

Extensions that resolve their own URLs compose the same logic through the resolver's public `pathForType()` and `applyNamespace()`.

### Custom pathForType

Override it in a subclass for APIs with different naming conventions:

```ts file=src/dasherized-resolver.ts
import { EndpointResolver } from '@mcp-rune/mcp-rune/model-service'

class DasherizedResolver extends EndpointResolver {
  override pathForType(model: string): string {
    return model.replace(/_/g, '-') + 's'
  }
}
```

```js file=src/dasherized-resolver.js
import { EndpointResolver } from '@mcp-rune/mcp-rune/model-service'

class DasherizedResolver extends EndpointResolver {
  pathForType(model) {
    return model.replace(/_/g, '-') + 's'
  }
}
```

---

## ModelService

`ModelService` composes `EndpointResolver`, the convention and `ApiClient`. It is the orchestrator for CRUD, and the base that API extensions add methods to.

### CRUD operations

```ts file=examples/api-config-guide-18.ts check=skip reason=scaffold
await modelService.create('book', { title: 'Test', author: 'Author' })
await modelService.find('book', '123')
await modelService.list('book', { status: 'active' }, { page: 2, perPage: 10 })
await modelService.update('book', '123', { title: 'Updated' })
await modelService.delete('book', '123')

// Nested resources:
await modelService.create('chapter', { title: 'Beginnings' }, { parentPath: 'books/42/chapters' })
await modelService.find('chapter', 'books/42/chapters/7') // compound ID
```

```js file=examples/api-config-guide-18.js
await modelService.create('book', { title: 'Test', author: 'Author' })
await modelService.find('book', '123')
await modelService.list('book', { status: 'active' }, { page: 2, perPage: 10 })
await modelService.update('book', '123', { title: 'Updated' })
await modelService.delete('book', '123')
// Nested resources:
await modelService.create('chapter', { title: 'Beginnings' }, { parentPath: 'books/42/chapters' })
await modelService.find('chapter', 'books/42/chapters/7') // compound ID
```

### Domain errors

| Error | When | Properties |
| --- | --- | --- |
| `UnknownModelError` | Model name not in registry | `availableModels: string[]` |
| `ModelReadOnlyError` | Write CRUD on a read-only model | none |
| `MissingParentError` | Nested-only model without `parentPath` | `EndpointResolver` throws the class with `model`, `childEndpoint` and `parentModels: string[]`; `ModelService` rethrows the same instance when none of the parent models has an endpoint registered, and otherwise a plain `Error` named `MissingParentError` with the parent endpoints in its message and none of those properties, so match on `name`, not `instanceof` |
| `DataLayerError` | Base class for every backend-failure error the seam throws | `model?: string` |
| `RecordNotFoundError` | Record-scoped call the backend answered with 404 | `recordId?: string` (extends `DataLayerError`) |
| `ApiRequestError` | Any other backend failure with an HTTP response | `status?: number`, `messages: string[]` (extends `DataLayerError`) |
| `MissingRequiredFieldsError` | Create missing required attributes, thrown by every adapter | `missingFields: string[]` (extends `DataLayerError`) |

The typed seam-error taxonomy (`DataLayerError`, `RecordNotFoundError`, `ApiRequestError`, `MissingRequiredFieldsError`, and the `translateApiError` helper) is exported from `@mcp-rune/mcp-rune/data-layer`. `UnknownActionError` belongs to the [`custom-actions` extension](../10-extensions/api-extensions.md#the-custom-actions-extension).

---

## Server-wide defaults

The server-wide namespace and the default convention are set on `ToolRegistry`, which forwards them into the data layer's factory context; a model's own `api.namespace` and `api.convention` win over both.

```ts file=src/registry.ts check=skip reason=scaffold
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

const registry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book },
  createApiClient,
  namespace: 'api/v1',
  defaultConvention: jsonApiConvention
})
```

```js file=src/registry.js
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'

const registry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book },
  createApiClient,
  namespace: 'api/v1',
  defaultConvention: jsonApiConvention
})
```

---

## Convention integration

`ModelService` uses the model's convention to wrap `create()` and `update()` payloads via `convention.buildRequestPayload(model, attrs)`. The convention also transforms association values (for example `_id` fields into the shape the API expects), normalizes list responses with `normalizeListResponse()`, and parses errors with `parseErrorResponse()`.

### Error parsing

Each convention knows its API's error response shape, and parsing happens once, at the adapter boundary, not in the tool layer. `ModelService` wraps every `ApiClient` call in `_call`, which routes transport failures through `translateApiError` using the failing model's convention (`api.convention`, falling back to the service's `defaultConvention`). A record-scoped 404 becomes `RecordNotFoundError`; any other HTTP failure becomes `ApiRequestError` with `messages` already parsed through the convention. `BaseTool.formatError()` renders `error.message` and logs `ApiRequestError.status`; it never touches the convention. See [the data access record](../../adr/data-access.md) for the position.

The convention method receives an `ErrorResponse` object (`{ status?, data? }`) and returns a flat `string[]` of messages. The base implementation passes strings through, stringifies other primitives and JSON-dumps objects:

```ts file=src/data.ts check=skip reason=member
import type { ErrorResponse } from '@mcp-rune/mcp-rune/api-conventions'

parseErrorResponse(response: ErrorResponse): string[] {
  const data = response.data
  if (data === undefined || data === null) return []
  if (typeof data === 'string') return [data]
  if (typeof data !== 'object') return [String(data)]
  return [JSON.stringify(data, null, 2)]
}
```

```js file=src/data.js
parseErrorResponse(response) {
  const data = response.data
  if (data === undefined || data === null) return []
  if (typeof data === 'string') return [data]
  if (typeof data !== 'object') return [String(data)]
  return [JSON.stringify(data, null, 2)]
}
```

`jsonApiConvention` handles the Rails error shapes:

| API response shape                          | Parsed output               |
| ------------------------------------------- | --------------------------- |
| `{ error: "Not found" }`                    | `["Not found"]`             |
| `{ errors: { title: ["can't be blank"] } }` | `["title: can't be blank"]` |
| `{ errors: ["msg1", "msg2"] }`              | `["msg1", "msg2"]`          |

A custom convention overrides `parseErrorResponse` to read its API's own error envelope. `ApiRequestError` joins the parsed messages with semicolons and appends the HTTP status, falling back to `Unknown error` when the convention returned nothing:

```
title: can't be blank; status: is not included in the list (422)
```

The format is built for an LLM reader: `isError: true` already signals the failure, so no "Error:" prefix is added.

---

## Compound IDs and nested resources

Nested resources are handled through compound IDs and `parentPath`.

```ts file=src/chapter.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Chapter extends BaseModel {
  static api = {
    endpoint: 'chapters',
    parent: 'book',
    standalone: false
  }
}
```

```js file=src/chapter.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Chapter extends BaseModel {
  static api = {
    endpoint: 'chapters',
    parent: 'book',
    standalone: false
  }
}
```

Collection operations take a `parentPath`:

```ts file=examples/api-config-guide-22.ts check=skip reason=scaffold
await modelService.list('chapter', {}, {}, { parentPath: 'books/42/chapters' })
await modelService.create('chapter', attrs, { parentPath: 'books/42/chapters' })
```

```js file=examples/api-config-guide-22.js
await modelService.list('chapter', {}, {}, { parentPath: 'books/42/chapters' })
await modelService.create('chapter', attrs, { parentPath: 'books/42/chapters' })
```

Record operations take a compound ID:

```ts file=examples/api-config-guide-23.ts check=skip reason=scaffold
await modelService.find('chapter', 'books/42/chapters/7')
await modelService.update('chapter', 'books/42/chapters/7', attrs)
await modelService.delete('chapter', 'books/42/chapters/7')
```

```js file=examples/api-config-guide-23.js
await modelService.find('chapter', 'books/42/chapters/7')
await modelService.update('chapter', 'books/42/chapters/7', attrs)
await modelService.delete('chapter', 'books/42/chapters/7')
```

The compound-ID helpers are exported from `@mcp-rune/mcp-rune/model-service`:

```ts file=examples/api-config-guide-25.ts
import { buildCompoundId, buildCollectionPath, parseId } from '@mcp-rune/mcp-rune/model-service'

buildCompoundId('books', '42', 'chapters', '7') // → 'books/42/chapters/7'
buildCollectionPath('books', '42', 'chapters') // → 'books/42/chapters'
parseId('books/42/chapters/7', 'chapters') // → { isCompound: true, leafId: '7', ... }
```

```js file=examples/api-config-guide-25.js
import { buildCompoundId, buildCollectionPath, parseId } from '@mcp-rune/mcp-rune/model-service'
buildCompoundId('books', '42', 'chapters', '7') // → 'books/42/chapters/7'
buildCollectionPath('books', '42', 'chapters') // → 'books/42/chapters'
parseId('books/42/chapters/7', 'chapters') // → { isCompound: true, leafId: '7', ... }
```

---

## Examples

### Standard REST model

```ts file=src/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Book extends BaseModel {
  static api = { endpoint: 'books' }
}
// list   → GET /books
// create → POST /books
// find   → GET /books/123
// update → PATCH /books/123
// delete → DELETE /books/123
```

```js file=src/book.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Book extends BaseModel {
  static api = { endpoint: 'books' }
}
// list   → GET /books
// create → POST /books
// find   → GET /books/123
// update → PATCH /books/123
// delete → DELETE /books/123
```

### Nested-only model

```ts file=src/chapter.ts check=skip reason=scaffold
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Chapter extends BaseModel {
  static api = {
    endpoint: 'chapters',
    parent: 'book',
    standalone: false
  }
}

// List and create need a parentPath:
await modelService.list('chapter', {}, {}, { parentPath: 'books/42/chapters' })
// → GET books/42/chapters

// Find, update and delete take the compound ID:
await modelService.find('chapter', 'books/42/chapters/7')
// → GET books/42/chapters/7
```

```js file=src/chapter.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Chapter extends BaseModel {
  static api = {
    endpoint: 'chapters',
    parent: 'book',
    standalone: false
  }
}
// List and create need a parentPath:
await modelService.list('chapter', {}, {}, { parentPath: 'books/42/chapters' })
// → GET books/42/chapters
// Find, update and delete take the compound ID:
await modelService.find('chapter', 'books/42/chapters/7')
// → GET books/42/chapters/7
```

### Read-only model

```ts file=src/genre.ts check=skip reason=scaffold
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Genre extends BaseModel {
  static api = { endpoint: 'genres', readOnly: true }
}

await modelService.find('genre', '42') // → GET /genres/42
await modelService.create('genre', {}) // → throws ModelReadOnlyError
```

```js file=src/genre.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'

class Genre extends BaseModel {
  static api = { endpoint: 'genres', readOnly: true }
}
await modelService.find('genre', '42') // → GET /genres/42
await modelService.create('genre', {}) // → throws ModelReadOnlyError
```
