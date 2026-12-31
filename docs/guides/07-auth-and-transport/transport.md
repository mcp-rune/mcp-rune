# Transport & Observability

mcp-rune supports both MCP transports from the same server factory — your tools, prompts, and apps work identically whether they run locally over stdio or remotely over HTTP. Production-grade logging, tracing, and error tracking are wired into the framework via vendor-agnostic facades so you can swap adapters without changing call sites.

## Dual transport

Use `StdioServer` for local development (the host process spawns mcp-rune as a child — Claude Desktop, Cursor, VS Code). A scaffolded project starts it in `src/servers/local.ts`, which loads `.env` before it imports anything that reads the environment and takes the token from the loaded config:

```ts file=src/servers/local.ts check=scaffold
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Load .env BEFORE importing modules that read process.env at module load.
// quiet: dotenv v17+ otherwise prints to stdout, which corrupts the MCP stdio stream.
dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { StdioServer } = await import('@mcp-rune/mcp-rune/server')
const { config, mcpConfig } = await import('../config.js')

const accessToken = config.transport.local.accessToken
if (!accessToken) {
  console.error('ACCESS_TOKEN env var is required for the stdio server.')
  process.exit(1)
}

const server = new StdioServer({
  accessToken,
  mcp: mcpConfig
})

server.start().catch((err: Error) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

```js file=src/servers/local.js
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Load .env BEFORE importing modules that read process.env at module load.
// quiet: dotenv v17+ otherwise prints to stdout, which corrupts the MCP stdio stream.
dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { StdioServer } = await import('@mcp-rune/mcp-rune/server')
const { config, mcpConfig } = await import('../config.js')

const accessToken = config.transport.local.accessToken
if (!accessToken) {
  console.error('ACCESS_TOKEN env var is required for the stdio server.')
  process.exit(1)
}

const server = new StdioServer({
  accessToken,
  mcp: mcpConfig
})

server.start().catch((err) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

Use `HttpServer` for remote, multi-user deployments protected by OAuth. A scaffolded project starts it in `src/servers/remote.ts`, in the same order:

```ts file=src/servers/remote.ts check=scaffold
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')

const port = config.transport.remote.port
const baseUrl = config.transport.remote.baseUrl ?? `http://localhost:${port}`
const isProduction = config.runtime.environment === 'production'

const server = new HttpServer({
  port,
  baseUrl,
  pathPrefix: config.transport.remote.pathPrefix,
  oauth: createOAuthService({ redirectUri: `${baseUrl}/oauth/callback` }),
  mcp: mcpConfig,
  isProduction,
  corsOrigins: config.http.corsOrigins
})

server.start().catch((err: Error) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

```js file=src/servers/remote.js
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')

const port = config.transport.remote.port
const baseUrl = config.transport.remote.baseUrl ?? `http://localhost:${port}`
const isProduction = config.runtime.environment === 'production'

const server = new HttpServer({
  port,
  baseUrl,
  pathPrefix: config.transport.remote.pathPrefix,
  oauth: createOAuthService({ redirectUri: `${baseUrl}/oauth/callback` }),
  mcp: mcpConfig,
  isProduction,
  corsOrigins: config.http.corsOrigins
})

server.start().catch((err) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

Both servers accept the same `mcp` configuration. Tool/prompt/app registries are transport-agnostic; the only reason to branch on transport is when you wire surface-level concerns like rate limiting (`HttpServer` only) or token sources (`StdioServer` uses an env var, `HttpServer` uses the OAuth flow).

See the [OAuth 2.0 Discovery guide](./oauth2-discovery.md) for the auth story attached to `HttpServer`.

### One endpoint, both revisions, no session

`HttpServer` answers MCP at `/mcp` (and at the base path under a `pathPrefix`). The one endpoint serves protocol revision 2026-07-28 and revision 2025-11-25, judged per request, and a client on an older revision at that revision:

- A request carrying the 2026-07-28 envelope in `_meta` is served on the modern path. Its `MCP-Protocol-Version`, `Mcp-Method` and, for `tools/call`, `prompts/get` and `resources/read`, `Mcp-Name` headers must agree with the body, or it is refused with `400` and `-32020`. `server/discover` names the server's capabilities and the revision such a request may claim, every result carries `resultType`, and `subscriptions/listen` opens a stream that is acknowledged and closed gracefully when the server shuts down.
- Any request without that envelope is served on the stateless path that revision 2025-11-25 allows: a client's `initialize` is answered, and every later request is answered on its own, with no session id issued.
- A client on an older revision the SDK supports, such as 2025-06-18 or 2025-03-26, is served on that same path, not as a 2025-11-25 client: `initialize` answers with the `protocolVersion` it asked for, no session id is issued, and it lists and calls tools through the same handlers. A 2025-06-18 client sends its revision in `MCP-Protocol-Version`; a 2025-03-26 client sends none. Over stdio a 2024-11-05 client's `initialize` is answered at 2024-11-05 in the same way.
- A body that is not valid JSON is answered `400` with a JSON-RPC parse error (`-32700`), JSON that is not a request object or a batch `400` with an invalid request (`-32600`), one over 100 kB `413`, and any other body the parser refuses its own status, each a JSON-RPC error with `id: null`.
- `GET` and `DELETE` on the endpoint are answered `405`, and an `Mcp-Session-Id` header is ignored. The SSE endpoint, `/sse`, is not served.

`mcp.createServer` is called once per request, with `{ transport, era, client, principal, getAccessToken }`: the revision the request is served under (`modern` or `legacy`), the client it names, the caller its token names, and a callback resolving the token that request's tools reach the backend with: in OAuth mode one issued for the backend for that caller, never the client's own (see [Backend tokens](./oauth2-discovery.md#backend-tokens)), and the configured token otherwise. `StdioServer` calls it once per connection, whose opening message fixes the revision. The `mcpConfig` declaration of `src/config.ts` passes the object on, spreading `request` into `createServer`, which the file imports as `createServerFactory`:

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

Validation and tool-flow extensions run once per set of registries, not per request, and `start()` builds one server before it listens, so a configuration boot validation refuses rejects `start()` and the process never listens. Nothing a server keeps outlives its request: state that must, such as an app's selection, is held by the process, partitioned by principal and reached through a handle the client passes back ([the protocol record](../../adr/protocol.md)). A deployment running several processes behind a load balancer shares that store between them.

A tool's log message reaches a 2026-07-28 client only when its request names a log level in `_meta`; a 2025-11-25 server declares no `logging` capability.

`client.rendersViews` says whether the host renders MCP App views, read from the capabilities the request declares: `true` when they include the Apps extension, `false` when they omit it, absent when none were declared. A 2026-07-28 request declares them in its envelope, over HTTP and over stdio, so it is always known. Over stdio, a 2025-11-25 connection's `initialize` declares them for the connection. Over HTTP, a 2025-11-25 request after its `initialize` declares none, so it is absent there, and the apps are served as for a host whose support is unknown ([the apps record](../../adr/apps.md)). Spreading the request into `createServer`, as above, passes it on.

### Cache hints

A 2026-07-28 client may reuse `server/discover`, `tools/list`, `prompts/list`, `resources/list` and `resources/templates/list` for as long as the result's `ttlMs` says, and share it with other callers only when its `cacheScope` is `public`. `createServer` takes them from its `cache` option, `{ ttlMs, scope }`, and defaults to five minutes and `private`: the framework cannot tell whether a deployer builds different registries for different callers, and a `private` result is never shared across authorization contexts. Declare `scope: 'public'` only when every caller gets the same lists, by adding the `cache` line to the `createServerFactory` call in the `mcpConfig` declaration of `src/config.ts`:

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
      appRegistry,
      cache: { ttlMs: 60_000, scope: 'public' }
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
      appRegistry,
      cache: { ttlMs: 60_000, scope: 'public' }
    })
  }
}
```

An app's `ui://` view is its static bundle, the same for every caller, so `resources/read` of it is `public` for the same `ttlMs`, whatever `scope` says; an app's `getHtml` must not vary by caller. When `HttpServer` lists each caller only what its scopes allow (`scopes.filterLists`, see the [OAuth 2.0 Discovery guide](./oauth2-discovery.md#listing-each-caller-only-what-its-scopes-allow)), the lists vary by caller: `scope: 'public'` is refused at start, and the views are read `private`. A 2025-11-25 result carries no cache fields.

### The request state key

A tool that [asks the user for input](../04-tools/tool-creation.md#asking-the-user-for-input) hands the client a request state, which comes back on the client's retry. The server seals it with HMAC-SHA256 under the `requestState` option's key, bound to the caller, the tool and its arguments, for ten minutes, and refuses a state that fails any of those checks with `-32602`, before the tool runs.

Every process that may receive a retry must hold the same key. A deployment running several processes behind a load balancer sets it on each, from a secret store: at least 32 random bytes, never a passphrase, since whoever guesses the key can forge any state. In `src/servers/remote.ts`, read it once `.env` is loaded and pass it as `requestState`:

```ts file=src/servers/remote.ts check=scaffold
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')

const port = config.transport.remote.port
const baseUrl = config.transport.remote.baseUrl ?? `http://localhost:${port}`
const isProduction = config.runtime.environment === 'production'

// Every process that may receive a retry holds the same key.
const requestStateKey = process.env.REQUEST_STATE_KEY
if (!requestStateKey) throw new Error('REQUEST_STATE_KEY is not set')

const server = new HttpServer({
  port,
  baseUrl,
  pathPrefix: config.transport.remote.pathPrefix,
  oauth: createOAuthService({ redirectUri: `${baseUrl}/oauth/callback` }),
  mcp: mcpConfig,
  isProduction,
  corsOrigins: config.http.corsOrigins,
  requestState: { key: requestStateKey }
})

server.start().catch((err: Error) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

```js file=src/servers/remote.js
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')

const port = config.transport.remote.port
const baseUrl = config.transport.remote.baseUrl ?? `http://localhost:${port}`
const isProduction = config.runtime.environment === 'production'

// Every process that may receive a retry holds the same key.
const requestStateKey = process.env.REQUEST_STATE_KEY
if (!requestStateKey) throw new Error('REQUEST_STATE_KEY is not set')

const server = new HttpServer({
  port,
  baseUrl,
  pathPrefix: config.transport.remote.pathPrefix,
  oauth: createOAuthService({ redirectUri: `${baseUrl}/oauth/callback` }),
  mcp: mcpConfig,
  isProduction,
  corsOrigins: config.http.corsOrigins,
  requestState: { key: requestStateKey }
})

server.start().catch((err) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

`openssl rand -base64 32` makes one; its base64 text is read as UTF-8, 44 bytes. A key shorter than 32 bytes, or one byte repeated, is refused when the server is constructed; whether a key's bytes are otherwise random cannot be told from them, so choosing them is the deployer's part. Without the option, each process draws a random key at start and `HttpServer` logs a warning naming `requestState.key`: one process seals and verifies correctly, but a retry reaching another process, or the same one after a restart, is refused. `StdioServer` takes the same option and warns about nothing, since the one process serving a stdio connection receives every retry.

To rotate the key, deploy the new one to every process. A state sealed under the old key is refused, so an input request in flight at that moment, at most ten minutes old, fails once and the user calls the tool again.

### Rate limits

`HttpServer` rate limits every route it serves but `/health`, after authentication: a request with an active token counts against its principal, across all its tokens and clients (1000 requests per 15 minutes), any other request against its address (1000 per 15 minutes). A limited request is answered `429` with `Retry-After`, so an address at its limit gets no `401` challenge and no metadata until the window ends. Every request is authenticated, rate limited and scope-checked on its own. Behind a reverse proxy, set Express's `trust proxy` on `httpServer.app`, or every caller shares the proxy's address and one count. The [OAuth 2.0 Discovery guide](./oauth2-discovery.md#rate-limiting-and-requests) has the details.

### Allowed origins

`HttpServer` validates the `Origin` header of every request before any route runs, as the MCP Streamable HTTP transport requires, so a page on another site cannot reach the server through DNS rebinding. A request whose `Origin` is not allowed gets `403 Forbidden` with a JSON-RPC error body; a request with no `Origin`, which is what non-browser MCP clients send, is always served.

The allow-list is the `corsOrigins` option, a comma-separated list of origins that also drives the CORS headers. The server's own origin, taken from `baseUrl`, is always allowed. With `corsOrigins` unset, development also allows loopback origins (`localhost`, `127.0.0.1` and `[::1]` on any port), so local browser tools such as the MCP Inspector work, and production (`isProduction: true`) refuses every origin but its own, so a browser-based client in production needs its origin listed.

## Observability

Five built-in capabilities cover the production basics:

- **Structured logging** — Winston with JSON and text formats, daily file rotation when `LOG_FILE_ENABLED=true`. At bootstrap the logger honors `LOG_LEVEL`, `LOG_FORMAT`, `LOG_FILE_FORMAT`, `LOG_FILE_ENABLED`, and `NODE_ENV` directly (so `LOG_LEVEL=debug npx tsx server.ts` works without any config). To bring these under your validated config object instead, spread `frameworkConfigSchema` (from `@mcp-rune/mcp-rune/core`) into your schema and call `configureLogging({ ...config.logging, production: config.runtime.environment === 'production' })` after `loadConfig()` — injected values then supersede the env. See [Config schema](#config-schema).
- **Distributed tracing** — vendor-agnostic facade with a Langfuse adapter included. Wire a different backend by implementing the tracing interface. Install it with `npm install @langfuse/otel @langfuse/tracing "@opentelemetry/sdk-node@<0.300"`, and start it with `await tracing.initTracing({ publicKey, secretKey, serviceName, version })`. A client that traces its own work and sends a W3C `traceparent` in a `tools/call` request's `_meta` gets the tool's span as a child of its own, so the tracing backend shows the call inside the client's trace. A well-formed `traceparent` gives the tool's span the client's trace id and parent and marks it sampled. Under the default sampler every call is recorded either way; under a parent-based ratio sampler (`parentbased_traceidratio`) a call carrying the header is recorded whatever the ratio; under a plain trace-id ratio sampler (`traceidratio`) the trace id the client names decides. A sampler is set only through `OTEL_TRACES_SAMPLER`, since `initTracing` takes none.
- **Error tracking** — same facade pattern, with a Sentry adapter included. Install `@sentry/node` to use it, and start it with `await errorTracking.initErrorTracking({ dsn, environment, serviceName, version })`.
- **Request ID correlation** — `X-Request-ID` flows across all services so you can stitch together a single request across logs, traces, and errors.
- **Embeddings** — local `all-MiniLM-L6-v2` model for semantic search; no network round-trip and no per-call cost. Optional, used by the analysis layer.

Neither package is installed with mcp-rune, and neither is loaded until its `init` call receives keys: without keys, each `init` resolves `false` and the facade does nothing. With keys and without the package, the `init` call rejects with an error naming the packages to install.

```ts file=examples/transport-03.ts check=skip reason=scaffold
import { logger, tracing, errorTracking } from '@mcp-rune/mcp-rune/runtime'

logger.info('request received', { requestId, model: 'book' })

await tracing.traceToolCall('create_book', input, async () => createBook(input))

errorTracking.captureException(err, { tags: { tool: 'create_model' } })
```

```js file=examples/transport-03.js
import { logger, tracing, errorTracking } from '@mcp-rune/mcp-rune/runtime'
logger.info('request received', { requestId, model: 'book' })
await tracing.traceToolCall('create_book', input, async () => createBook(input))
errorTracking.captureException(err, { tags: { tool: 'create_model' } })
```

See [`database-reference.md`](../11-reference/database-reference.md) for the full environment-variable reference covering log level, log format, and database options.

## Config schema

`loadConfig(schema)` (from `@mcp-rune/mcp-rune/core`) reads env vars through one declarative schema, collects **all** validation errors at once, masks sensitive values in `toString()`, and returns a frozen config object. The framework reads no env vars of its own for app/business config — you inject everything via constructors — with one deliberate exception: the logger.

The logger honors the standard logging env vars at bootstrap (so logging works before any config is loaded, and `LOG_LEVEL=debug` behaves as expected). To fold those vars into your validated config instead, spread `frameworkConfigSchema` and hand the result to `configureLogging()` — the injected values then supersede the bootstrap, and there is no silent env fallback for anything you declared:

```ts file=examples/transport-04.ts
import { loadConfig, frameworkConfigSchema } from '@mcp-rune/mcp-rune/core'
import { logger } from '@mcp-rune/mcp-rune/runtime'

// The resolved shape of the schema below: loadConfig returns an untyped
// Config, so the project narrows it once, at the boundary.
interface AppConfig {
  api: { url: string }
  // From frameworkConfigSchema:
  logging: {
    level: string
    format?: 'text' | 'json'
    fileFormat?: 'text' | 'json'
    fileEnabled: boolean
  }
  runtime: { environment: string }
}

export const config = loadConfig({
  ...frameworkConfigSchema, // logging.{level,format,fileFormat,fileEnabled}, runtime.environment
  api: { url: { env: 'API_URL', default: 'http://localhost:4001' } }
  // ...rest of your app schema
}) as unknown as AppConfig & { toString(): string }

logger.configureLogging({
  ...config.logging,
  production: config.runtime.environment === 'production'
})
```

```js file=examples/transport-04.js
import { loadConfig, frameworkConfigSchema } from '@mcp-rune/mcp-rune/core'
import { logger } from '@mcp-rune/mcp-rune/runtime'

export const config = loadConfig({
  ...frameworkConfigSchema, // logging.{level,format,fileFormat,fileEnabled}, runtime.environment
  api: { url: { env: 'API_URL', default: 'http://localhost:4001' } }
  // ...rest of your app schema
})

logger.configureLogging({
  ...config.logging,
  production: config.runtime.environment === 'production'
})
```
