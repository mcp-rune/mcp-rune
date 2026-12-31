> **Customization:** the default `DataLayer` adapter. Swap the whole DataLayer via `dataLayer:` on the Registry, or extend just this one (custom convention, custom endpoint resolution) by subclassing `ModelService`.

# Model service

`ModelService` is the **default `DataLayer` implementation** — the adapter your server uses unless you swap something else in. It composes three smaller primitives (`EndpointResolver`, `ApiClient`, and a convention) into the polymorphic CRUD surface every Tool and App calls.

You don't construct `ModelService` directly inside a tool — that would violate the layer discipline from [chapter 4](../04-tools/the-three-layers.md). You construct it in `config.ts` and pass it to the registry through the `dataLayer:` factory. Inside a tool, what you see is just `this.dataLayer`. This chapter is about the seam where `ModelService` _is_ constructed and what each of its collaborators does.

## The shape

```
   DataLayer (interface)
        ▲
        │ implements
        │
   ┌────┴─────────────────────────────────────────┐
   │  ModelService                                 │
   │                                                │
   │   find/list/dispatch dispatches on action,    │
   │   resolves URL via EndpointResolver,          │
   │   shapes payload via Convention,              │
   │   sends HTTP via ApiClient                    │
   │                                                │
   └────┬──────────┬──────────────────┬───────────┘
        │          │                  │
        ▼          ▼                  ▼
  EndpointResolver  Convention        ApiClient
  (URLs from        (payload shape    (HTTP verbs
   model name +      per model         against
   action)           or server-wide)   URLs)
```

`ModelService` itself is a thin orchestrator. The three pieces it composes are what you'd actually customize.

**Errors.** `ModelService` is also the seam's single error-translation point: every request funnels through one internal `_call` helper that passes rejections to `translateApiError`, producing `RecordNotFoundError` for record-scoped 404s and `ApiRequestError` for everything else — with the response body parsed by the failing model's convention and the original rejection preserved on `cause`. The full taxonomy is documented in the data layer chapter's [error contract](./data-layer.md#error-contract).

## When to use the default

The default `ModelService` is the right pick when:

- Your backend follows the bundled JSON:API-style convention, or you've written a custom convention against the convention seam.
- Each model maps to one endpoint, the `api.endpoint` it declares (`books`), used verbatim.
- Auth is bearer-token on the request and your `ApiClient` knows how to attach it.

When any of those isn't true, you have two options: extend `ModelService` via the seams below, or write your own `DataLayer` implementation entirely. The latter is one class with the methods listed in the [data layer chapter](./data-layer.md); the former is the path covered in the rest of this guide.

## `EndpointResolver` — URL composition

`EndpointResolver` answers "what URL backs `find('book', 42)`?" It does this via a layered resolution chain, from explicit overrides down to convention-based defaults:

1. **Per-action endpoint override** declared on the model's `static api.endpoints` (`create`, `update`, `delete`).
2. **Collection or record override** (`api.endpoints.collection`, `api.endpoints.record` with `:id`).
3. **Parent path** (collections) or **compound ID** (records): the `parentPath` given at the call site, or a `recordId` that contains `/`, for nested resources (`books/42/chapters`, `books/42/chapters/7`).
4. **Namespace + `pathForType`**: the registry `namespace` plus the model's `api.endpoint` (`books` → `/books`, `/books/:id`).

A model declared `standalone: false` with no parent path is refused with a `MissingParentError`. Custom-action URLs are resolved by [the custom-actions extension](../10-extensions/api-extensions.md#the-custom-actions-extension), which composes `pathForType()` and `applyNamespace()`.

You rarely touch `EndpointResolver` directly. You touch it indirectly when you declare a model's `api.endpoint`, when you wire `namespace:` on the registry, or when you declare `endpoints:` for non-standard CRUD paths. The [API configuration guide](./api-configuration.md) covers the declarative surface.

## `ApiClient` — HTTP verbs

`ApiClient` is the seam between `ModelService` and the actual HTTP library. The contract is small: `get`, `post`, `patch`, `put`, `delete`, each taking a URL and options, each returning a response object. You supply the client; the framework ships none.

`ApiClient` is its own seam because the right HTTP client is opinionated: some teams want fetch, some want an internal axios wrapper with custom retry or telemetry, some want a typed contract layer like ts-rest. The seam is the same for all of them; [API client](./api-client.md) covers the contract and the per-request lifecycle.

## Convention — wire shape

A convention answers "what does the payload look like on the wire?" Flat REST puts the model fields at the top level; `jsonApiConvention` wraps them under the model key (`{ book: { … } }`). Your custom convention can do anything in between.

The **default convention lives on `DataLayer`**. You set it with `ToolRegistry`'s `defaultConvention:` option, which forwards into the `dataLayer` factory; a per-model override is `static api.convention`.

```ts file=src/task.ts
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'
import { BaseModel } from '@mcp-rune/mcp-rune/models'

// File: tasks/models/task.ts
export class Task extends BaseModel {
  static override api = { endpoint: 'tasks', convention: jsonApiConvention }
  // …
}
```

```js file=src/task.js
import { jsonApiConvention } from '@mcp-rune/mcp-rune/api-conventions'
import { BaseModel } from '@mcp-rune/mcp-rune/models'
// File: tasks/models/task.ts
export class Task extends BaseModel {
  static api = { endpoint: 'tasks', convention: jsonApiConvention }
}
```

The convention contract — `buildRequestPayload`, `resolveAssociationFields` / `resolveAssociationValues`, `normalizeListResponse`, `serializeListParams`, `parseErrorResponse` — is covered in [API convention](./api-convention.md).

## Swapping `ModelService` out

For most deployments you keep `ModelService` and customize its three collaborators. For two cases you want to bypass it entirely:

- **Tests / quickstart** — the in-memory `DataLayer` ([in-memory stub](./data-layer.md#in-memory-stub-for-tests)). No `ModelService`, no `ApiClient`, no convention. The bookshelf quickstart uses it.
- **Wrapping a third-party client library** — Warp Drive / Ember Data, Zodios, ts-rest, an internal company data layer. Wrap the library's CRUD surface in something that satisfies the `DataLayer` interface and pass it to the registry. The projection layer doesn't notice.

In both cases you skip `ModelService` and supply a different `DataLayer` directly. Same one-line swap in `config.ts`.

## Adding search

`ModelService` covers CRUD. Search (free-text, filter pass-through, lookup, group search) is a separate concern bolted on by `SearchEnabledDataLayer`, which wraps any base `DataLayer` (in-memory or `ModelService`). `ToolRegistry` applies the wrap automatically to every per-request DataLayer, and the apps use that data layer — configure it with `searchGroups` / `defaultShaper` on the `ToolRegistry` config; the wrapper routes `searchNormalized`, `lookupNormalized`, `groupSearchNormalized` through `SearchService`. See [data layer](./data-layer.md) for the wiring.

## What's next

The next chapter, [API client](./api-client.md), goes one level deeper into the HTTP seam — when to write a custom client, what the contract looks like, and how to wire bearer tokens without leaking that concern above the seam.
