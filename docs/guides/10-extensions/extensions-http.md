# HTTP Extensions

mcp-rune supports **opt-in HTTP extensions** that add routes and route-scoped middleware beside the framework's built-in OAuth, status, and MCP transport endpoints, never in front of them ([Mount ordering and isolation guarantees](#mount-ordering-and-isolation-guarantees)). Use extensions to ship optional features (a built-in example is [CIMD](../../../src/extensions/cimd.ts)) without pulling them into the framework's core surface.

`HttpExtension` is the HTTP-level seam. MCP protocol concerns (tools, prompts, resources) belong to the registries passed to `createServer()`.

> **Looking for a worked example?** The [extension recipes](./extension-recipes.md#add-an-http-route-inside-the-same-process) has a copy-pasteable `whoami` extension and the `HttpServer` wire-up in both TS and JS.

## What an HttpExtension is

An `HttpExtension` is an object with a `register(ctx)` function. The framework calls `register()` once during `HttpServer` construction, hands it a pre-created Express `Router` and a narrowed context object, and mounts the resulting router at the server's path prefix.

Extensions are HTTP-layer features: routes, route-scoped middleware, response handlers.

## What the framework guarantees

mcp-rune never auto-registers an extension. There is no plugin discovery, no scanning of `node_modules`, no env-var sniffing that wires things up behind your back, no convention-based loading. An extension runs **if and only if** you pass it in the `extensions` option on `HttpServer`. Conversely, if you don't pass it, it definitely is not running.

The answer to "what is actually serving requests in this server?" is always the one call site, the `new HttpServer({...})` argument.

The built-in `cimdExtension` (see [The built-in CIMD extension](#the-built-in-cimd-extension) below) follows this contract like any third-party extension would: it ships in the framework's package, but mcp-rune itself does not enable it. The consumer decides.

## The registration contract

Register extensions through the `extensions` option on `HttpServer`. The shape is `{ [name]: HttpExtension }` — a plain object keyed by an identifier you choose.

```ts file=src/server.ts check=skip reason=elision
import { HttpServer } from '@mcp-rune/mcp-rune/server'
import { OAuthService } from '@mcp-rune/mcp-rune/oauth2'
import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'

new HttpServer({
  port: 3000,
  oauth: new OAuthService({/* ... */}),
  mcp: {/* ... */},
  extensions: {
    cimd: cimdExtension({ redirectUris: ['https://app.example.com/cb'] })
  }
})
```

```js file=src/server.js
import { HttpServer } from '@mcp-rune/mcp-rune/server'
import { OAuthService } from '@mcp-rune/mcp-rune/oauth2'
import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'

new HttpServer({
  port: 3000,
  oauth: new OAuthService({/* ... */}),
  mcp: {/* ... */},
  extensions: {
    cimd: cimdExtension({ redirectUris: ['https://app.example.com/cb'] })
  }
})
```

The key (`'cimd'` above) is the extension's identifier for the lifetime of this server. It is:

- **Used for log lines** (`Extension "cimd" registered`).
- **The dedupe primitive** — object semantics guarantee you cannot register the same key twice.
- **Stable** — built-in extensions document their conventional key. For your own extensions, pick something descriptive (`'rate-limit-by-tenant'`, `'admin-routes'`).

Registration happens in object insertion order, which is the order JavaScript guarantees for string keys.

## The context object

```ts file=src/http-extension-context.ts check=skip reason=shape
// import type { HttpExtensionContext } from '@mcp-rune/mcp-rune/extensions'

interface HttpExtensionContext {
  name: string // the key you registered the extension under
  router: Router // pre-created Express Router, mounted at pathPrefix
  baseUrl: string // server origin + pathPrefix, no trailing slash
  pathPrefix: string // '' or e.g. '/api'
  mcpName: string // mcp.name from HttpServer config
  oauth: OAuthService | null // null in token mode
  logger: typeof logger
}
```

```js file=src/http-extension-context.js
/**
 * The context object handed to an HttpExtension's `register(ctx)` function.
 * Narrowed by design — extensions own a Router but cannot mutate global
 * middleware, error handlers, or other extensions' state.
 *
 * @typedef {Object} HttpExtensionContext
 * @property {string} name             key you registered the extension under
 * @property {Router} router           pre-created Express Router, mounted at pathPrefix
 * @property {string} baseUrl          server origin + pathPrefix, no trailing slash
 * @property {string} pathPrefix       '' or e.g. '/api'
 * @property {string} mcpName          `mcp.name` from HttpServer config
 * @property {OAuthService | null} oauth   `null` in token mode
 * @property {typeof logger} logger
 */
```

What the context deliberately does **not** expose:

- The raw Express `app`. Extensions get a fresh `Router` they own; they cannot mutate global middleware, error handlers, or body parsers.
- The MCP server instance. One is built per request; HTTP extensions are server-lifetime.
- Direct access to other extensions' state.

This narrowing is deliberate. It is the framework's contract: extensions can break their own routes, but they cannot break the host.

## `requires` capabilities

Declare host capabilities your extension depends on:

```ts file=src/extensions/my-extension.ts
import type { HttpExtension } from '@mcp-rune/mcp-rune/extensions'

export function myExtension(): HttpExtension {
  return {
    requires: ['oauth'],
    register(ctx) {
      /* ... */
    }
  }
}
```

```js file=src/extensions/my-extension.js
export function myExtension() {
  return {
    requires: ['oauth'],
    register(ctx) {
      /* ... */
    }
  }
}
```

Currently the only capability is `'oauth'`, which asserts that the host was constructed with an `OAuthService`. If the host is in token mode and an extension declares `requires: ['oauth']`, `HttpServer` throws at construction time with the extension's key in the message. Boot-time failure is the right default — a missing capability surfacing as a 404 at runtime is harder to diagnose than a clear startup error.

## Mount ordering and isolation guarantees

Extensions mount **after** the built-in OAuth and status routers and the MCP transport route, and **before** the error handlers. Express tries the layers in this order:

```
1. Global middleware                              -- built-in
2. OAuth router (/.well-known/*, /oauth/*)        -- built-in
3. Status router (/health, /cache-stats)          -- built-in
4. MCP transport route (auth + handler)           -- built-in
5. Your extensions, in object insertion order     -- opt-in
6. Error handlers                                 -- built-in
```

The global middleware is, in order, the Origin check, the security headers, CORS, MCP authentication (on the MCP paths only), the rate limiter (on every path but `/health`), the body parsers, the request ID and the request logger. The OAuth router is mounted in OAuth mode only. The error handlers are the authorization-server-unavailable handler, which answers 503, then the server's error handler.

The MCP paths are `/mcp`, or under a `pathPrefix` `${pathPrefix}/mcp` and the prefix itself, matched in any letter case and with or without a trailing slash.

Consequences:

- An extension route on an MCP path is never reached. The transport route answers every request on an MCP path that the global middleware lets through, with the MCP reply, a 401 or 403 challenge, a 400 for an `access_token` query parameter, or an error passed to the error handlers, so it never hands one on to an extension. Under a `pathPrefix`, this includes a route on `/`: the prefix itself is the base-path MCP endpoint.
- An extension's path-less middleware (`ctx.router.use(fn)`) never runs for a request on an MCP path, nor for a request a built-in route answers. It runs for every other request that reaches the extension's router, including those for paths no route serves.
- An extension cannot mask a route the OAuth or status router serves: that router answers first. A path those routers do not serve, such as `/oauth/client-metadata.json` that the built-in `cimd` extension serves, is the extension's to take. In token mode there is no OAuth router, so `/oauth/*` is free.
- An extension route answers behind the global middleware of step 1: the Origin check, the security headers, CORS, the rate limiter and the body limits apply to it as to every route.
- An error an extension route throws, or passes to `next(err)`, reaches the server's error handlers, which answer an ordinary error with a 500 and a JSON body, unless the extension's own four-argument error middleware on its router (`ctx.router.use((err, req, res, next) => ...)`) answers it first.
- Two extensions registering the same path: the one declared first in the object answers, unless it calls `next()`.

Middleware in front of the MCP endpoint is not offered to extensions; [the authorization record](../../adr/authorization.md#an-http-extension-neither-answers-nor-observes-a-request-on-an-mcp-path) states why.

## A worked example

The [recipes page](./extension-recipes.md#add-an-http-route-inside-the-same-process) has a complete `whoami` extension: the interface, the factory and the `HttpServer` registration, in TypeScript and JavaScript.

## The built-in CIMD extension

The built-in `cimd` extension serves a Client ID Metadata Document at `GET /oauth/client-metadata.json`, whose `client_id` is that URL. It gives an OAuth client an identity on the MCP server's own origin: an authorization server that supports Client ID Metadata Documents fetches the document, checks the redirect URIs a client presents against `redirectUris`, and admits it without pre-registration or Dynamic Client Registration. Use it for a client you operate and want identified by this server's origin, such as a first-party app whose callback you list in `redirectUris`. Add it to the `HttpServer` of `src/servers/remote.ts`, imported after `.env` is loaded as the file's other imports are:

```ts file=src/servers/remote.ts check=scaffold
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')
const { cimdExtension } = await import('@mcp-rune/mcp-rune/extensions/cimd')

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
  corsOrigins: config.http.corsOrigins,
  extensions: {
    cimd: cimdExtension({
      redirectUris: ['https://app.example.com/callback'],
      clientName: 'My MCP Server', // defaults to mcp.name
      scope: 'read write' // defaults to oauth.scopes
    })
  }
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
const { cimdExtension } = await import('@mcp-rune/mcp-rune/extensions/cimd')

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
  corsOrigins: config.http.corsOrigins,
  extensions: {
    cimd: cimdExtension({
      redirectUris: ['https://app.example.com/callback'],
      clientName: 'My MCP Server', // defaults to mcp.name
      scope: 'read write' // defaults to oauth.scopes
    })
  }
})

server.start().catch((err) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

When `cimdExtension()` is called with no options, all fields fall back to defaults derived from the host's `baseUrl`, `mcp.name`, and `oauth.scopes`.

**What it is not**: it is not how MCP clients register with your authorization server. In the MCP authorization specification each MCP client hosts its own metadata document and uses its URL as its `client_id`; the MCP server takes no part (see [Client registration](../07-auth-and-transport/oauth2-discovery.md#client-registration)). Nothing in the framework reads this document either: the server's own `OAuthService` authenticates with its pre-registered `clientId`. So the framework makes you opt in.

Source: [`src/extensions/cimd.ts`](../../../src/extensions/cimd.ts).

## Stability

See [Stability and peer dependencies](./extensibility.md#stability-and-peer-dependencies).
