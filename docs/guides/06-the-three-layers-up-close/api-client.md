> **Customization:** pass your own `ApiClient` via `createApiClient:` on `ToolRegistry`; the apps use the same data layer. The framework ships no client: you supply it. Sits below `DataLayer`; projection-layer code never sees it directly.

# API client

`ApiClient` is the universal CRUD HTTP contract `ModelService` ([covered earlier in this chapter](./model-service.md)) depends on. It sits one layer below the [`DataLayer`](./data-layer.md) seam — projection-layer code never imports it directly; only `ModelService` does. `DataLayer` is "data operations against models"; `ApiClient` is "HTTP verbs against URLs."

The framework ships no `ApiClient`: you write one over `fetch`, axios, or whatever reaches your backend (per-tenant headers, request signing, mTLS, a non-HTTP bridge), and hand its factory to the registry. For tests, skip it and use the [in-memory `DataLayer`](./data-layer.md#in-memory-stub-for-tests).

The lifecycle is per-request — never reuse a client across users:

<!-- illustration: api-client#lifecycle -->

```
   ┌─────────────────┐                ┌─────────────────┐
   │  Incoming MCP   │                │ Its access token│
   │  tool request   │                │ (bearer / env)  │
   └────────┬────────┘                └────────┬────────┘
            │                                  │
            │   request                        │
            └─────────────────┬────────────────┘
                              │
                              ▼
              ┌──────────────────────────────┐
              │  getAccessToken()            │
              │   → a token for the backend, │
              │     for this request's caller│
              └──────────────┬───────────────┘
                             │
                             ▼
              ┌──────────────────────────────┐
              │  createApiClient(token)      │
              │   → ApiClient instance       │
              └──────────────┬───────────────┘
                             │  (lifetime = ONE request)
                             ▼
              ┌──────────────────────────────┐
              │  ModelService (DataLayer)    │
              │  apiClient.get / post / ...  │
              └──────────────────────────────┘
```

The factory is the only contract the framework cares about: `ToolRegistry` calls it as `createApiClient(token)` and hands the client to the default `DataLayer` (`ModelService`); tools and apps reach it only through that `DataLayer`. The framework calls this factory **once per request**, so the token stays bound to a single user's call and never bleeds between concurrent callers.

## The Interface

```ts file=src/request-options.ts check=skip reason=shape
// import type { ApiClient, RequestOptions } from '@mcp-rune/mcp-rune/core'

interface RequestOptions {
  signal?: AbortSignal
  [key: string]: unknown
}

interface ApiClient {
  baseUrl?: string
  get(
    url: string,
    params?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  post(
    url: string,
    data?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  put(
    url: string,
    data?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  patch(
    url: string,
    data?: Record<string, unknown>,
    options?: RequestOptions
  ): Promise<Record<string, unknown>>
  delete(url: string, options?: RequestOptions): Promise<Record<string, unknown>>
}
```

```js file=src/request-options.js
/**
 * Optional per-request context, passed through to your transport.
 * `signal` is set by the framework on reads.
 *
 * @typedef {Object} RequestOptions
 * @property {AbortSignal} [signal]
 */

/**
 * Universal CRUD HTTP contract. Every authenticated tool, every MCP App,
 * and ModelService itself depend on a JS object exposing these methods.
 * Implementations should throw on non-2xx responses.
 *
 * @typedef {Object} ApiClient
 * @property {string} [baseUrl]
 * @property {(url: string, params?: Object, options?: RequestOptions) => Promise<Object>} get
 * @property {(url: string, data?: Object, options?: RequestOptions) => Promise<Object>} post
 * @property {(url: string, data?: Object, options?: RequestOptions) => Promise<Object>} put
 * @property {(url: string, data?: Object, options?: RequestOptions) => Promise<Object>} patch
 * @property {(url: string, options?: RequestOptions) => Promise<Object>} delete
 */
```

Five methods, all returning `Promise<Record<string, unknown>>`. The framework treats payloads as opaque — response normalization is the [convention's](./api-convention.md) job, not the client's.

Errors, though, have a declared contract: `ApiClientHttpError` (import it from `@mcp-rune/mcp-rune/core`). A client that fails an HTTP call must throw an `Error` carrying an optional `response` property shaped `{ status?: number; data?: unknown }`. That shape is what `ModelService` translates at the adapter boundary into the typed DataLayer taxonomy ([the data access record](../../adr/data-access.md)): a 404 on a record-scoped call becomes `RecordNotFoundError`, and every other HTTP failure becomes `ApiRequestError` with the body parsed through the failing model's convention — both classes, plus `translateApiError` itself, export from `@mcp-rune/mcp-rune/data-layer`. An error with no `response` (a network failure, a timeout, or a client that throws some other shape) forfeits typed errors, and does so visibly: it surfaces to projection code as-is rather than as a typed domain error.

`RequestOptions` is intentionally open: a custom tool or app can pass any key, and your client can pluck what it needs. mcp-rune sets one key of its own, `signal`, on reads: an `AbortSignal` aborted when the MCP client cancels its call or disconnects. Hand it to your HTTP library, as the fetch client below does, and a cancelled call stops its backend read; a client that ignores it reads to the end. No write carries it, so a write once sent completes.

## The `createApiClient` Factory

The framework never holds onto a single `ApiClient` instance. Tools that require authentication receive a fresh one **per request**, produced by a factory you provide:

```ts file=src/api-client-factory.ts check=skip reason=shape
// import type { ApiClientFactory } from '@mcp-rune/mcp-rune/tools'

type ApiClientFactory = (token: string) => ApiClient
```

```js file=src/api-client-factory.js
/**
 * A factory the framework calls per request to produce a fresh ApiClient.
 * The token argument is the OAuth access token (or whatever your
 * `getAccessToken` callback returns).
 *
 * @typedef {(token: string) => ApiClient} ApiClientFactory
 */
```

The token is the one your `getAccessToken` callback returns (with OAuth, a token issued for your backend). Your factory is responsible for injecting auth headers, the base URL, and any per-request transport setup.

## Where It Plugs In

`ToolRegistry` accepts the factory. The [fetch client below](#worked-example-fetch-based-client) is what `myCustomClient` stands for:

```ts file=src/registries/tool-registry.ts check=skip reason=scaffold
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'

const toolRegistry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient: (token) => myCustomClient(token, { apiUrl })
})
```

```js file=src/registries/tool-registry.js
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
const toolRegistry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient: (token) => myCustomClient(token, { apiUrl })
})
```

The apps take no factory of their own. `createServer` hands each app call the `DataLayer` the `ToolRegistry` builds from this factory, so an app invocation calls it exactly as a tool invocation does. `AppRegistry` has no `createApiClient` option.

## Worked Example: Fetch-Based Client

A minimal `fetch` implementation with bearer-token auth and a tenant header:

```ts file=your-server/api-client.ts
import type { ApiClient, ApiClientHttpError, RequestOptions } from '@mcp-rune/mcp-rune/core'

interface FetchClientOpts {
  apiUrl: string
  tenant?: string
}

export function createFetchClient(token: string, opts: FetchClientOpts): ApiClient {
  const baseUrl = opts.apiUrl.replace(/\/$/, '')

  function headers(): HeadersInit {
    const h: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }
    if (opts.tenant) h['X-Tenant'] = opts.tenant
    return h
  }

  function buildQuery(params?: Record<string, unknown>): string {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params ?? {})) if (v != null) qs.set(k, String(v))
    return qs.size ? `?${qs}` : ''
  }

  async function request<T>(
    method: string,
    path: string,
    body?: unknown,
    options?: RequestOptions
  ): Promise<T> {
    const url = `${baseUrl}${path.startsWith('/') ? path : '/' + path}`
    const res = await fetch(url, {
      method,
      headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      // Aborted when the MCP client cancels the call; set on reads only.
      signal: options?.signal
    })
    if (!res.ok) {
      const data = await res.json().catch(() => undefined)
      const err = new Error(
        `${method} ${url} failed: ${res.status} ${res.statusText}`
      ) as ApiClientHttpError
      err.response = { status: res.status, data }
      throw err
    }
    if (res.status === 204) return {} as T
    return res.json() as Promise<T>
  }

  return {
    baseUrl,
    get: (url, params, options) =>
      request('GET', `${url}${buildQuery(params)}`, undefined, options),
    post: (url, data, options) => request('POST', url, data, options),
    put: (url, data, options) => request('PUT', url, data, options),
    patch: (url, data, options) => request('PATCH', url, data, options),
    delete: (url, options) => request('DELETE', url, undefined, options)
  }
}
```

```js file=your-server/api-client.js
export function createFetchClient(token, opts) {
  const baseUrl = opts.apiUrl.replace(/\/$/, '')

  function headers() {
    const h = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }
    if (opts.tenant) h['X-Tenant'] = opts.tenant
    return h
  }

  function buildQuery(params) {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(params ?? {})) if (v != null) qs.set(k, String(v))
    return qs.size ? `?${qs}` : ''
  }

  async function request(method, path, body, options) {
    const url = `${baseUrl}${path.startsWith('/') ? path : '/' + path}`
    const res = await fetch(url, {
      method,
      headers: headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
      // Aborted when the MCP client cancels the call; set on reads only.
      signal: options?.signal
    })
    if (!res.ok) {
      const data = await res.json().catch(() => undefined)
      // ApiClientHttpError contract: { response?: { status?, data? } }
      const err = new Error(`${method} ${url} failed: ${res.status} ${res.statusText}`)
      err.response = { status: res.status, data }
      throw err
    }
    if (res.status === 204) return {}
    return res.json()
  }

  return {
    baseUrl,
    get: (url, params, options) =>
      request('GET', `${url}${buildQuery(params)}`, undefined, options),
    post: (url, data, options) => request('POST', url, data, options),
    put: (url, data, options) => request('PUT', url, data, options),
    patch: (url, data, options) => request('PATCH', url, data, options),
    delete: (url, options) => request('DELETE', url, undefined, options)
  }
}
```

The factory closes over `apiUrl` and `tenant` at startup; the token rotates per request. Register it as `createApiClient: (token) => createFetchClient(token, { apiUrl, tenant })`.

## Composing with `OAuthService`

When OAuth is enabled, the token comes from the [`OAuthService`](../07-auth-and-transport/oauth2-discovery.md#backend-tokens) — you don't fetch it in the factory. `createApiClient` receives a token issued for your backend, never the token the MCP client presented: that one's audience is the MCP server, and the MCP authorization specification forbids passing it on. `HttpServer` calls your `mcp.createServer` factory once per request, with a request whose `getAccessToken` callback resolves the backend token for that request's caller, exchanged at the authorization server (RFC 8693) for the backend named in `OAuthService`'s `backend` option. The `mcpConfig` declaration of `src/config.ts` spreads `request` into `createServer`, which the file imports as `createServerFactory` and which hands `getAccessToken` to `ToolRegistry.registerTools`:

```ts file=src/config.ts check=scaffold
export const mcpConfig = {
  name: SERVER_NAME,
  promptRegistry,
  closeDatabase,

  createServer(request: McpServerRequest) {
    return createServerFactory({
      name: SERVER_NAME,
      version: SERVER_VERSION,
      ...request,
      toolRegistry,
      promptRegistry,
      appRegistry
    })
  }
}
```

```js file=src/config.js
export const mcpConfig = {
  name: SERVER_NAME,
  promptRegistry,
  closeDatabase,

  createServer(request) {
    return createServerFactory({
      name: SERVER_NAME,
      version: SERVER_VERSION,
      ...request,
      toolRegistry,
      promptRegistry,
      appRegistry
    })
  }
}
```

`registerTools` calls `getAccessToken` once per tool invocation, then invokes `createApiClient(token)`, so your factory doesn't know OAuth exists. The exchange happens only when a tool or app reaches the backend, and its result is cached per caller and client token until shortly before it expires. Your backend must accept only tokens whose audience names it. An authorization server that offers no token exchange is served through `HttpServer`'s `backendToken` option instead. The framework offers no way to act as another user: whose records a call reaches is decided by its token alone.

## `SearchApiClient`: The Read-Only Subset

`SearchApiClient` is a narrower type for a client that serves only reads:

```ts file=src/clients/search-api-client.ts check=skip reason=shape
// import type { SearchApiClient } from '@mcp-rune/mcp-rune/core'

type SearchApiClient = Pick<ApiClient, 'get' | 'post'>
```

```js file=src/clients/search-api-client.js
/**
 * Read-only subset of ApiClient: only `get` and `post` are required.
 *
 * @typedef {Pick<ApiClient, 'get' | 'post'>} SearchApiClient
 */
```

`@mcp-rune/mcp-rune/core` exports the type for a search-only client of your own, such as an Elasticsearch bridge; the framework itself takes no `SearchApiClient`: `SearchService` is built over a `DataLayer`, and `createApiClient` returns a full `ApiClient`.

## Don't Reach Past the Interface

Tools and apps receive a `DataLayer`, not an `ApiClient`: handlers use `this.dataLayer` and `context.dataLayer`. Code that is handed an `ApiClient`, such as a `ModelService` mixin, should not import a concrete client class, sniff for axios, or call `baseUrl` to construct URLs itself — the `EndpointResolver` owns URL composition.

If you find yourself needing behavior the interface doesn't expose, the answer is almost always one of:

1. Add the concern to your client's implementation of an existing method (auth header injection, request logging — these stay invisible to callers).
2. Move the concern into the convention (response normalization, association resolution).
3. Add it to an [ApiExtension](../10-extensions/api-extensions.md) (new tools, `ModelService` mixins).

Extending the `ApiClient` interface itself — adding a sixth method — is a framework-level decision, not a deployer-level one.

---

**Related guides:**

- [DataLayer Guide](./data-layer.md) — the layer above `ApiClient` that adds model awareness.
- [Custom API Convention](./api-convention.md) — response normalization and payload wrapping live here, not in the client.
- [Model service](./model-service.md) — how `ModelService` composes `ApiClient` + `EndpointResolver` + convention.
- [OAuth 2.0 Discovery Flow](../07-auth-and-transport/oauth2-discovery.md) — where the token in `createApiClient(token)` comes from.
