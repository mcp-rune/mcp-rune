# Extensions

mcp-rune supports **opt-in HTTP extensions** that add routes and route-scoped middleware on top of the framework's built-in OAuth, status, and MCP transport endpoints. Use extensions to ship optional features (a built-in example is [CIMD](../../../src/extensions/cimd.ts)) without pulling them into the framework's core surface.

This guide covers the `HttpExtension` API. There is currently no separate `McpExtension` for protocol-level concerns; that interface will be added if and when a real consumer needs it.

> **Looking for a worked example?** The [Extension Recipes Cookbook](./extension-recipes.md#add-an-http-route-inside-the-same-process) has a copy-pasteable `whoami` extension and the `HttpServer` wire-up in both TS and JS.

## What an HttpExtension is

An `HttpExtension` is an object with a `register(ctx)` function. The framework calls `register()` once during `HttpServer` construction, hands it a pre-created Express `Router` and a narrowed context object, and mounts the resulting router at the server's path prefix.

Extensions are HTTP-layer features: routes, route-scoped middleware, response handlers. They are **not** the place for MCP protocol concerns (tools, prompts, resources) — those belong to the registries passed to `createServer()`.

## What the framework guarantees

mcp-rune never auto-registers an extension. There is no plugin discovery, no scanning of `node_modules`, no env-var sniffing that wires things up behind your back, no convention-based loading. An extension runs **if and only if** you pass it in the `extensions` option on `HttpServer`. Conversely, if you don't pass it, it definitely is not running.

This is deliberate: the answer to "what is actually serving requests in this server?" is always answerable by reading one call site — the `new HttpServer({...})` constructor argument. No surprises from `node_modules`, no implicit behavior from environment variables, no plugin manifest hidden in a config file.

The built-in `cimdExtension` (see [The built-in CIMD extension](#the-built-in-cimd-extension) below) follows this contract like any third-party extension would: it ships in the framework's package, but mcp-rune itself does not enable it. The consumer decides.

## The registration contract

Register extensions through the `extensions` option on `HttpServer`. The shape is `{ [name]: HttpExtension }` — a plain object keyed by an identifier you choose.

```ts file=src/server.ts
import { HttpServer } from '@mcp-rune/mcp-rune/server'
import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'

new HttpServer({
  port: 3000,
  oauth: new OAuthService({
    /* ... */
  }),
  mcp: {
    /* ... */
  },
  extensions: {
    cimd: cimdExtension({ redirectUris: ['https://app.example.com/cb'] })
  }
})
```

```js file=src/server.js
import { HttpServer } from '@mcp-rune/mcp-rune/server'
import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'

new HttpServer({
  port: 3000,
  oauth: new OAuthService({
    /* ... */
  }),
  mcp: {
    /* ... */
  },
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

```ts file=src/http-extension-context.ts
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

Extensions mount **after** the built-in OAuth router and the status router, and **before** the MCP transport endpoint:

```
1. Global middleware (Origin check, CORS, security headers, body parsers, request ID, logger)
2. OAuth router (well-known endpoints, /oauth/*)              -- built-in
3. Status router (/health, /cache-stats)                       -- built-in
4. Your extensions, in object insertion order                  -- opt-in
5. /mcp transport route (auth + handler)                       -- built-in
6. Error handler                                               -- built-in
```

Consequences:

- An extension that registers `/oauth/client-metadata.json` will **never** be reached — the built-in OAuth router matches first.
- An extension that registers `/mcp` will **never** intercept MCP traffic — the framework's per-route `app.all(${prefix}/mcp, ...)` is added after extensions but Express still routes the framework's exact-path handler regardless. Either way, the MCP transport is protected.
- Two extensions registering the same path: the one declared first in the object wins.

## A worked example

A request-ID echo extension that adds a small helper endpoint at `/whoami` for debugging:

```ts file=src/extensions/whoami-extension.ts
import type { HttpExtension } from '@mcp-rune/mcp-rune/extensions'

export function whoamiExtension(): HttpExtension {
  return {
    register(ctx) {
      ctx.router.get('/whoami', (req, res) => {
        ctx.logger.info('whoami requested', {
          service: ctx.mcpName,
          requestId: (req as { requestId?: string }).requestId
        })
        res.json({
          server: ctx.mcpName,
          baseUrl: ctx.baseUrl,
          oauthMode: ctx.oauth !== null
        })
      })
    }
  }
}

// Register:
new HttpServer({
  port: 3000,
  oauth,
  mcp,
  extensions: {
    whoami: whoamiExtension()
  }
})
```

```js file=src/extensions/whoami-extension.js
export function whoamiExtension() {
  return {
    register(ctx) {
      ctx.router.get('/whoami', (req, res) => {
        ctx.logger.info('whoami requested', {
          service: ctx.mcpName,
          requestId: req.requestId
        })
        res.json({
          server: ctx.mcpName,
          baseUrl: ctx.baseUrl,
          oauthMode: ctx.oauth !== null
        })
      })
    }
  }
}
// Register:
new HttpServer({
  port: 3000,
  oauth,
  mcp,
  extensions: {
    whoami: whoamiExtension()
  }
})
```

That's a complete extension — interface, factory, registration. No decorators, no DI container, no plugin manifest.

## The built-in CIMD extension

The built-in `cimd` extension serves a Client ID Metadata Document at `GET /oauth/client-metadata.json`, whose `client_id` is that URL. It gives an OAuth client an identity on the MCP server's own origin: an authorization server that supports Client ID Metadata Documents fetches the document, checks the redirect URIs a client presents against `redirectUris`, and admits it without pre-registration or Dynamic Client Registration. Use it for a client you operate and want identified by this server's origin, such as a first-party app whose callback you list in `redirectUris`.

```ts file=examples/extensions-04.ts
import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'

new HttpServer({
  oauth,
  mcp,
  extensions: {
    cimd: cimdExtension({
      redirectUris: ['https://app.example.com/callback'],
      clientName: 'My MCP Server', // defaults to mcp.name
      scope: 'read write' // defaults to oauth.scopes
    })
  }
})
```

```js file=examples/extensions-04.js
import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'
new HttpServer({
  oauth,
  mcp,
  extensions: {
    cimd: cimdExtension({
      redirectUris: ['https://app.example.com/callback'],
      clientName: 'My MCP Server', // defaults to mcp.name
      scope: 'read write' // defaults to oauth.scopes
    })
  }
})
```

When `cimdExtension()` is called with no options, all fields fall back to defaults derived from the host's `baseUrl`, `mcp.name`, and `oauth.scopes`.

**What it is not**: it is not how MCP clients register with your authorization server. In the MCP authorization specification each MCP client hosts its own metadata document and uses its URL as its `client_id`; the MCP server takes no part (see [Client registration](../07-auth-and-transport/oauth2-discovery.md#client-registration)). Nothing in the framework reads this document either: the server's own `OAuthService` authenticates with its pre-registered `clientId`. So the framework makes you opt in.

Source: [`src/extensions/cimd.ts`](../../../src/extensions/cimd.ts).

## Stability

`HttpExtension`, `HttpExtensionContext` and the built-in `cimdExtension` are **stable** ([stability tiers](../11-reference/subpath-imports.md#stability-tiers)): a change that breaks them is made only in a major release and listed under `### BREAKING` in `CHANGELOG.md`. A new member of the context, or a new capability for `requires`, is added in a minor release. The Client ID Metadata Document `cimdExtension` serves follows an IETF draft: its path and fields may change in a minor release to follow the draft, listed in the changelog.

If you publish an extension as a separate package, pin a `peerDependencies` range on the major version you built against:

```json
{
  "peerDependencies": {
    "@mcp-rune/mcp-rune": "^1.0.0"
  }
}
```
