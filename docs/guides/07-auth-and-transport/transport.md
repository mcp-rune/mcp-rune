# Transport & Observability

mcp-rune supports both MCP transports from the same server factory — your tools, prompts, and apps work identically whether they run locally over stdio or remotely over HTTP. Production-grade logging, tracing, and error tracking are wired into the framework via vendor-agnostic facades so you can swap adapters without changing call sites.

## Dual transport

Use `StdioServer` for local development (the host process spawns mcp-rune as a child — Claude Desktop, Cursor, VS Code):

```ts file=examples/transport-01.ts
import { StdioServer } from '@mcp-rune/mcp-rune/server'

new StdioServer({
  accessToken: process.env.ACCESS_TOKEN,
  mcp: mcpConfig
}).start()
```

```js file=examples/transport-01.js
import { StdioServer } from '@mcp-rune/mcp-rune/server'
new StdioServer({
  accessToken: process.env.ACCESS_TOKEN,
  mcp: mcpConfig
}).start()
```

Use `HttpServer` for remote, multi-user deployments protected by OAuth:

```ts file=examples/transport-02.ts
import { HttpServer } from '@mcp-rune/mcp-rune/server'

new HttpServer({
  port: 4100,
  oauth,
  mcp: mcpConfig
}).start()
```

```js file=examples/transport-02.js
import { HttpServer } from '@mcp-rune/mcp-rune/server'
new HttpServer({
  port: 4100,
  oauth,
  mcp: mcpConfig
}).start()
```

Both servers accept the same `mcp` configuration. Tool/prompt/app registries are transport-agnostic; the only reason to branch on transport is when you wire surface-level concerns like rate limiting (`HttpServer` only) or token sources (`StdioServer` uses an env var, `HttpServer` uses the OAuth flow).

See the [OAuth 2.0 Discovery guide](./oauth2-discovery.md) for the auth story attached to `HttpServer`.

### Rate limits and sessions

`HttpServer` rate limits every route it serves but `/health`, after authentication: a request with an active token counts against its principal, across all its tokens and clients (1000 requests per 15 minutes), any other request against its address (1000 per 15 minutes). A limited request is answered `429` with `Retry-After`, so an address at its limit gets no `401` challenge and no metadata until the window ends. A stateful session answers only the principal that opened it, and a request naming an unknown session, or another principal's, is answered `404`. Behind a reverse proxy, set Express's `trust proxy` on `httpServer.app`, or every caller shares the proxy's address and one count. The [OAuth 2.0 Discovery guide](./oauth2-discovery.md#rate-limiting-and-sessions) has the details.

### Allowed origins

`HttpServer` validates the `Origin` header of every request before any route runs, as the MCP Streamable HTTP transport requires, so a page on another site cannot reach the server through DNS rebinding. A request whose `Origin` is not allowed gets `403 Forbidden` with a JSON-RPC error body; a request with no `Origin`, which is what non-browser MCP clients send, is always served.

The allow-list is the `corsOrigins` option, a comma-separated list of origins that also drives the CORS headers. The server's own origin, taken from `baseUrl`, is always allowed. With `corsOrigins` unset, development also allows loopback origins (`localhost`, `127.0.0.1` and `[::1]` on any port), so local browser tools such as the MCP Inspector work, and production (`isProduction: true`) refuses every origin but its own, so a browser-based client in production needs its origin listed.

## Observability

Five built-in capabilities cover the production basics:

- **Structured logging** — Winston with JSON and text formats, daily file rotation when `LOG_FILE_ENABLED=true`. At bootstrap the logger honors `LOG_LEVEL`, `LOG_FORMAT`, `LOG_FILE_FORMAT`, `LOG_FILE_ENABLED`, and `NODE_ENV` directly (the usual convention for a logging subsystem, so `LOG_LEVEL=debug npx tsx server.ts` just works). To bring these under your validated config object instead, spread `frameworkConfigSchema` (from `@mcp-rune/mcp-rune/core`) into your schema and call `configureLogging({ ...config.logging, production: config.runtime.environment === 'production' })` after `loadConfig()` — injected values then supersede the env. See [Config schema](#config-schema).
- **Distributed tracing** — vendor-agnostic facade with a Langfuse adapter included. Wire a different backend by implementing the tracing interface. Install it with `npm install @langfuse/otel @langfuse/tracing "@opentelemetry/sdk-node@<0.300"`, and start it with `await tracing.initTracing({ publicKey, secretKey, serviceName, version })`.
- **Error tracking** — same facade pattern, with a Sentry adapter included. Install `@sentry/node` to use it, and start it with `await errorTracking.initErrorTracking({ dsn, environment, serviceName, version })`.
- **Request ID correlation** — `X-Request-ID` flows across all services so you can stitch together a single request across logs, traces, and errors.
- **Embeddings** — local `all-MiniLM-L6-v2` model for semantic search; no network round-trip and no per-call cost. Optional, used by the analysis layer.

Neither package is installed with mcp-rune, and neither is loaded until its `init` call receives keys: without keys, each `init` resolves `false` and the facade does nothing. With keys and without the package, the `init` call rejects with an error naming the packages to install.

```ts file=examples/transport-03.ts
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
