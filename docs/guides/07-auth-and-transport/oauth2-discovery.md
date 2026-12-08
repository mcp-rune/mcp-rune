# OAuth 2.0 Discovery Flow

This document describes the OAuth 2.0 flow implemented by servers built on mcp-rune's `HttpServer`, with explicit citations of the RFCs each route implements. It is the canonical, current reference for the HTTP transport's authentication story.

## Overview

Any server built on mcp-rune's `HttpServer` (`src/mcp/http-server.ts`) with OAuth enabled acts as an **OAuth 2.0 Resource Server**. It:

- Exposes RFC 9728 Protected Resource Metadata, whose `authorization_servers` names the upstream authorization server's issuer, as declared in the metadata discovered at `oauth.authServerUrl`.
- Validates bearer tokens on `/mcp` via token introspection against the authorization server, accepting a token only when it was issued for this resource by the advertised issuer (see [Token validation](#token-validation)).
- Rate limits every route but the health route after authentication, and binds each stateful session to the principal that opened it (see [Rate limiting and sessions](#rate-limiting-and-sessions)).
- Judges each token's scopes against those the requested tool, prompt or app declares, when scope enforcement is on (see [Scopes](#scopes)).

It does not present itself as the authorization server. A client fetches the authorization server's metadata (RFC 8414, or OpenID Connect Discovery) from the issuer itself, checks that the `issuer` in it equals the identifier it built the URL from, and authorizes, exchanges its code and registers there, sending the `resource` parameter (RFC 8707) and PKCE (RFC 7636) as the MCP authorization specification requires of it. The MCP server serves no authorization server metadata of its own.

A browser-based client, such as the MCP Inspector, therefore calls the authorization server's metadata, token and registration endpoints cross-origin, with `fetch` from its own page; only the authorization endpoint is reached by a top-level redirect. The authorization server's CORS policy must allow the client's origin on those endpoints, or the browser blocks the responses and sign-in fails before any token is issued. A client that is not a browser page is unaffected.

The MCP server never issues tokens itself (except via the M2M `/mcp/m2m/token` convenience endpoint, which is a thin wrapper around the authorization server's Client Credentials grant). All user authentication and token issuance happens on the authorization server.

`oauth.authServerUrl` must therefore be the authorization server's issuer identifier, reachable by clients. `OAuthService` discovers the authorization server from it and rejects metadata whose `issuer` differs; Protected Resource Metadata then advertises that `issuer` exactly as the authorization server declares it, since a client compares it character for character (RFC 8414 §3.3). Until the first discovery succeeds, the Protected Resource Metadata route answers `503` with `Retry-After` rather than name an issuer it has not verified; once discovered, the issuer is cached and still served while the authorization server is down.

**The authorization server must serve OpenID Connect Discovery at `{issuer}/.well-known/openid-configuration`.** `OAuthService` discovers it there only. An authorization server that serves only RFC 8414 metadata at `/.well-known/oauth-authorization-server` is not supported: discovery fails, and Protected Resource Metadata answers `503`. The requirement lifts once the server falls back to RFC 8414 metadata, a fork [ADR 0019](../../architecture/decisions/0019-resource-server-authorization.md) leaves open; the design and the alternatives weighed are there too.

## RFC Map

| RFC | Title | Route(s) exposed | Implementation |
| --- | --- | --- | --- |
| RFC 6749 | The OAuth 2.0 Authorization Framework | `GET /oauth/authorize`, `POST /oauth/token` (not advertised; for clients configured with them) | `src/mcp/middleware/oauth-router.ts` — authorize redirect, token proxy |
| RFC 7591 | OAuth 2.0 Dynamic Client Registration Protocol (DCR) | `POST /oauth/register` (deprecated, not advertised) | `src/mcp/middleware/oauth-router.ts` — see [Client registration](#client-registration) |
| RFC 7636 | Proof Key for Code Exchange (PKCE) | Between client and authorization server | The client sends `code_challenge`/`code_verifier` to the authorization server |
| RFC 8414 | OAuth 2.0 Authorization Server Metadata | None: served by the authorization server at its issuer | The issuer is named in `authorization_servers` |
| RFC 8707 | Resource Indicators for OAuth 2.0 | `resource` bound on `/oauth/authorize` and `/oauth/token`; audience checked at introspection | `src/mcp/middleware/oauth-router.ts`, `src/oauth2/service.ts` |
| RFC 7662 | OAuth 2.0 Token Introspection | Called by the MCP server on the issuer's introspection endpoint; `aud` and `iss` judged | `src/oauth2/service.ts` — `introspectToken()` |
| RFC 9728 | OAuth 2.0 Protected Resource Metadata | `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp` | `src/mcp/middleware/oauth-router.ts` — both forms share one handler |
| RFC 6750 | Bearer Token Usage | `WWW-Authenticate` on `/mcp`: `scope` on 401, `error="insufficient_scope"` on 403 | `src/mcp/middleware/oauth-router.ts` — `sendUnauthorized()`, `sendInsufficientScope()` |
| MCP Authorization spec 2026-07-28 | MCP-specific framing of the above | `WWW-Authenticate` on `/mcp` with `resource_metadata` and `scope` parameters | `src/mcp/middleware/mcp-auth.ts`, `src/mcp/scope-enforcement.ts` |

## End-to-End Discovery Flow

<!-- illustration: oauth2-discovery-flow#flow -->

```
Client                                    MCP Server                         Auth Server (issuer)
------                                    ----------                         --------------------
  |  POST /mcp (no token)                    |                                  |
  | ---------------------------------------> |                                  |
  |                  401 Unauthorized        |                                  |
  |  WWW-Authenticate: Bearer                |                                  |
  |    resource_metadata=                    |                                  |
  |      ".../.well-known/oauth-protected-   |                                  |
  |       resource/mcp"        (RFC 9728 §3.1)                                  |
  | <--------------------------------------- |                                  |
  |                                          |                                  |
  |  GET /.well-known/oauth-protected-       |                                  |
  |      resource/mcp           (RFC 9728 §3.1)                                 |
  | ---------------------------------------> |                                  |
  |  { resource,                             |                                  |
  |    authorization_servers: [issuer] }     |                                  |
  | <--------------------------------------- |                                  |
  |                                          |                                  |
  |  GET {origin}/.well-known/oauth-authorization-server{path}  (RFC 8414 §3.1) |
  | --------------------------------------------------------------------------> |
  |  { issuer, authorization_endpoint, token_endpoint, ... }                    |
  |  issuer == the identifier the URL was built from    <-- checked by client   |
  | <-------------------------------------------------------------------------- |
  |                                          |                                  |
  |  client_id: pre-registered, or the URL of the client's own                  |
  |  Client ID Metadata Document (DCR at the issuer only as a fallback)         |
  |                                          |                                  |
  |  GET authorization_endpoint   (RFC 6749 + RFC 7636 PKCE + RFC 8707 resource)|
  | --------------------------------------------------------------------------> |
  |  (user authenticates; redirect to the client with code and iss)             |
  |                                          |                                  |
  |  POST token_endpoint          (code_verifier + resource)                    |
  | --------------------------------------------------------------------------> |
  |  { access_token, refresh_token }                                            |
  | <-------------------------------------------------------------------------- |
  |                                          |                                  |
  |  POST /mcp + Authorization: Bearer ...   |                                  |
  | ---------------------------------------> | --- introspect (cached) -------> |
  |  Session created, MCP tools served       | <------------------------------- |
```

The client builds the authorization server's metadata URL from the issuer by RFC 8414 §3.1 path insertion: the well-known suffix goes between the issuer's origin and its path, never after the path. For the issuer `https://auth.example.com/realms/acme`, that is `https://auth.example.com/.well-known/oauth-authorization-server/realms/acme`; for an issuer with no path, `https://auth.example.com/.well-known/oauth-authorization-server`. A client that finds nothing there tries OpenID Connect Discovery next, in the forms the MCP authorization specification lists, among them `{issuer}/.well-known/openid-configuration`, the one document `OAuthService` itself reads.

## RFC 9728 §3.1 Path-Insertion and the "Why Two Routes?" Quirk

RFC 9728 §3.1 defines how to build the Protected Resource Metadata URL for a resource whose URL has a **non-root path**:

> The well-known path component (`.well-known/oauth-protected-resource`) is inserted **between the origin and the resource path**, not appended at the root.

Example for this repo:

| Resource URL (the `/mcp` endpoint) | Canonical metadata URL (RFC 9728 §3.1) |
| --- | --- |
| `http://localhost:4100/mcp` | `http://localhost:4100/.well-known/oauth-protected-resource/mcp` |
| `https://example.com/my-mcp-server/mcp` | `https://example.com/.well-known/oauth-protected-resource/my-mcp-server/mcp` |

`buildResourceMetadataUrl()` in `src/mcp/middleware/oauth-router.ts` constructs this form, and `sendUnauthorized()` advertises it in the `WWW-Authenticate: Bearer resource_metadata="…"` header whenever `/mcp` is hit without a token.

### Both forms are served

The router registers the same handler on **two paths**:

1. `/.well-known/oauth-protected-resource` — origin-only, legacy/fallback form.
2. `/.well-known/oauth-protected-resource/mcp` — RFC 9728 §3.1 canonical form for the `${baseUrl}/mcp` resource.

**Why serve both?** Because the two groups of clients in the wild behave differently:

- **Strict clients** (aligned with MCP spec 2025-06-18) parse the `resource_metadata` parameter from the `WWW-Authenticate` header and fetch it verbatim. They hit the `/mcp`-suffixed URL and expect a 200. If the server did not serve this form, these clients would fail discovery entirely.
- **MCP Inspector** (up to current versions) implements an extra-spec fallback: if the path-suffixed URL 404s, it retries the origin-only URL. This behavior is **not required by RFC 9728** and must not be relied upon in new client implementations. mcp-rune serves the origin-only form so the existing Inspector workflow keeps working.

### Diagnostic: the two log lines

If your logs show this pair:

```
GET /.well-known/oauth-protected-resource       → 200 / 304
GET /.well-known/oauth-protected-resource/mcp   → 404
```

…the server is advertising the §3.1 URL in `WWW-Authenticate` but not serving it. MCP Inspector hides the problem via its fallback, but strict clients break. The fix is exactly what mcp-rune does: register both forms with the same handler. See `src/mcp/middleware/oauth-router.ts` around the `protectedResourceHandler` definition and the `__tests__/lib/mcp/middleware/oauth-router.spec.ts` spec that covers the §3.1 path.

## Path-Prefixed Deployments (`/my-mcp-server/mcp` rather than `/mcp`)

`.well-known` URIs are **origin-scoped** by RFC 8615 and re-affirmed by RFC 9728 §3.1: they live at the root of the host, with the resource path appended _after_ the well-known segment, never nested inside a sub-path. That means a server reverse-proxied under a non-root path **cannot** serve its own Protected Resource Metadata at the canonical URL — the framework's HTTP listener simply never sees requests for `/.well-known/...` once an upstream proxy is routing only `/my-mcp-server/*` to it.

When `HttpServer` is constructed with a non-empty `pathPrefix`, the OAuth router auto-skips registering the PRM endpoints (`serveProtectedResourceMetadata: false`). The `WWW-Authenticate` header continues to advertise the correct origin-rooted URL via `buildResourceMetadataUrl()`, and the operator is responsible for serving that URL from the reverse proxy.

Example for a deployment at `https://example.com/my-mcp-server/mcp`:

| Element | Value |
| --- | --- |
| Resource URL | `https://example.com/my-mcp-server/mcp` |
| Canonical PRM URL (RFC 9728 §3.1) | `https://example.com/.well-known/oauth-protected-resource/my-mcp-server/mcp` |
| `WWW-Authenticate` (emitted by mcp-rune on 401) | `Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource/my-mcp-server/mcp"` |
| Served by | **Upstream reverse proxy**, _not_ mcp-rune |

Minimal nginx snippet to serve the PRM JSON at the origin root:

```nginx
location = /.well-known/oauth-protected-resource/my-mcp-server/mcp {
    default_type application/json;
    add_header Access-Control-Allow-Origin *;
    return 200 '{"resource":"https://example.com/my-mcp-server/mcp","authorization_servers":["https://auth.example.com"]}';
}
```

`authorization_servers` holds the authorization server's issuer exactly as its metadata declares it, never the MCP server's origin.

For the root-mount case (`pathPrefix` empty / unset), nothing changes: mcp-rune serves both PRM forms itself.

## Client registration

A client needs a `client_id` at the authorization server before it authorizes. The MCP authorization specification (revision 2026-07-28) names three ways, in the order a client should try them:

1. **Pre-registration.** The client is registered with the authorization server ahead of time, and is configured with its `client_id` (and secret, for a confidential client). Use this for clients you operate or know in advance.
2. **Client ID Metadata Documents.** The client uses an HTTPS URL as its `client_id`; the URL serves a JSON document naming the client and its `redirect_uris`, which the authorization server fetches and validates. Use this for clients with no prior relationship to your authorization server, when that server advertises `client_id_metadata_document_supported`.
3. **Dynamic Client Registration (RFC 7591)**, deprecated: a fallback for authorization servers that support neither.

All three happen between the client and the authorization server; the MCP server takes no part. Configure your authorization server to accept pre-registered clients and Client ID Metadata Documents.

`POST /oauth/register` still forwards a registration request to the authorization server, and logs a deprecation warning each time it is used. No metadata advertises it, so only a client configured with that URL reaches it. It stays while the specification keeps Dynamic Client Registration, at least until 2027-07-28; [ADR 0019](../../architecture/decisions/0019-resource-server-authorization.md) states the condition for removing it.

The opt-in `cimd` extension is not part of client registration for MCP clients: an MCP client hosts its own metadata document. The extension serves a Client ID Metadata Document on the MCP server's own origin, for an OAuth client whose identity belongs there. See [Extensions (HTTP)](../10-extensions/extensions-http.md#the-built-in-cimd-extension).

## Token validation

The server introspects every bearer token presented on `/mcp` at the introspection endpoint of the issuer it discovered (RFC 7662), and accepts it only when the response is active and:

- its `aud` names this server's resource URI, `${baseUrl}/mcp` (RFC 8707): a token issued for another resource is refused, so a token a client obtained for some other server cannot be replayed here;
- its `iss`, when present, equals the issuer discovered at `oauth.authServerUrl`, character for character: the same value Protected Resource Metadata advertises in `authorization_servers`. A token whose introspection names another issuer is refused.

RFC 7662 makes `iss` optional, and many authorization servers leave it out. A response without `iss` is judged by its audience alone: it came from the discovered issuer's own introspection endpoint, over a connection the server authenticated to, so the issuer is the one that answered. Requiring `iss` would refuse every token from those authorization servers. The reasoning is in [ADR 0019](../../architecture/decisions/0019-resource-server-authorization.md).

A refused token is answered like a missing one, with the 401 of the [Unauthorized Response Contract](#unauthorized-response-contract); the mismatch is logged and sent to error tracking as an `AudienceMismatchError` or `IssuerMismatchError`.

Only an introspection response, a `200` whose body says whether the token is active, decides the token. Anything else says nothing about the token: a network failure, a timeout, any other status, `401`, `403` and `429` included, or a body that is not an introspection response, is answered `503` `temporarily_unavailable` with `Retry-After`, as while the authorization server cannot be discovered, and the client keeps its token. `Retry-After` is the authorization server's own, at most 5 minutes, when it sends one, otherwise 30 seconds. A refused introspection is logged with its status and OAuth error code; a `401` or `invalid_client` means the authorization server refused this server's client credentials, `oauth.clientId` and `oauth.clientSecret`. The failure is not cached, so the next request introspects again.

Introspection answers are cached for 60 seconds (`INTROSPECTION_CACHE_TTL_MS` in `OAuthService`), an inactive answer included, so a client sending the same token several times a second costs one introspection. An active result is never served past the token's `exp`, so an expired token is refused at once. The cache is keyed on a SHA-256 digest of the token, never the token itself, and revoking a token through `OAuthService.revokeToken` drops its entry. **A token revoked at the authorization server directly takes up to the cache lifetime, 60 seconds, to be refused**: until its entry lapses, the server keeps accepting it without asking.

## Rate limiting and sessions

Every route `HttpServer` serves but the health route is rate limited, the Protected Resource Metadata, OAuth, cache-stats and extension routes as well as `/mcp`, and the limiter runs after authentication:

- a request on `/mcp` with an active token counts against the principal its introspection names: its `sub`, else its `client_id`. A principal may make 1000 requests per 15-minute window, whatever token, client or address it uses, so the users behind one NAT do not share a limit, and every client of one user, and every token it refreshes to, spends one count. An interactive session costs its tool calls plus a few requests of its own (initialize, the initialized notification, the stream, the termination);
- every other request counts against its address, which may make 1000 requests per window: the unauthenticated routes, and a request to `/mcp` without an active token. Requests carrying different invalid tokens from one address share that one limit.

A limited request is answered `429 Too Many Requests` with a JSON-RPC error body and a `Retry-After` header giving the seconds until the window ends, and every limited route's response carries the `RateLimit` and `RateLimit-Policy` headers (IETF draft 7). The health route, `GET /health`, is outside the limiter, so an orchestrator's probe keeps answering whatever else its address sends.

What this accepts:

- **An address at its limit gets `429` in place of a `401` challenge or a metadata document until the window ends.** A client behind it sees no `WWW-Authenticate` on `/mcp` and cannot fetch Protected Resource Metadata, so it cannot start authorization until `Retry-After` has passed. A request with an active token is counted against its principal, not the address, and is still served.
- **Every request carrying an unknown token costs one introspection at the authorization server, before and after the address limit is reached.** The limiter runs after authentication, so it bounds what the server answers, not what it asks upstream: 10,000 distinct invalid tokens from one address get 1,000 answers of `401` and 9,000 of `429`, and cost 10,000 introspections. The introspection cache does not help, since each token is new. Shield the authorization server with its own rate limit or one at the reverse proxy; [ADR 0019](../../architecture/decisions/0019-resource-server-authorization.md) explains why the server does not check the address before introspecting.
- **Behind a reverse proxy, every caller shares one address unless Express trusts the proxy.** Every request's address is the proxy's, so all unauthenticated traffic spends one count. Set `httpServer.app.set('trust proxy', 1)` (or the hop count or proxy addresses of your deployment) so the address is the client's.

The stateful Streamable HTTP transport keeps a session per client. A session answers only the principal that opened it: a request naming a session another principal opened is answered `404 Not Found`, on `POST`, `GET` and `DELETE` alike, as is a request naming a session that does not exist or has ended. The 404 says nothing about whether the session exists, and the transport specification asks a client that gets one to open a new session. A request on its own session with a new token for the same principal, after a refresh, is served, and the session uses the new token from then on. A `GET` or `DELETE` without an `Mcp-Session-Id` header is answered `400`.

**Binding a session and limiting per user require `sub` in the introspection response.** RFC 7662 makes `sub` optional. When the authorization server leaves it out, the client named by `client_id` is the principal: every user of a shared client is then one principal, so any of them can use or terminate another's session, and all of them spend one rate count. The fallback is there for a caller without a user, a client-credentials token that names only its client, which keeps its session and its count across token renewal. If your authorization server omits `sub` from user tokens, configure it to return `sub`.

## Scopes

A tool, prompt or app declares the OAuth scopes a token must hold to use it, next to its definition:

- a tool: `static requiredScopes = ['tasks:write']` on its `BaseTool` subclass;
- a prompt: `static requiredScopes = ['books:read']` on its `BasePrompt` subclass;
- an app: `requiredScopes: ['books:read']` on its `AppDefinition`.

Nothing is enforced until `HttpServer`, in OAuth mode, is handed the registries that hold those definitions through its `scopes` option, with the implications the authorization server's scopes follow:

```ts file=examples/oauth2-discovery-01.ts
import { HttpServer } from '@mcp-rune/mcp-rune/server'

new HttpServer({
  port: 4100,
  oauth,
  mcp: mcpConfig,
  scopes: {
    toolRegistry,
    promptRegistry,
    appRegistry,
    implications: { 'tasks:write': ['tasks:read'] }
  }
}).start()
```

```js file=examples/oauth2-discovery-01.js
import { HttpServer } from '@mcp-rune/mcp-rune/server'
new HttpServer({
  port: 4100,
  oauth,
  mcp: mcpConfig,
  scopes: {
    toolRegistry,
    promptRegistry,
    appRegistry,
    implications: { 'tasks:write': ['tasks:read'] }
  }
}).start()
```

The server then reads the JSON-RPC body of every request on `/mcp`. A `tools/call` needs the scopes of the named tool or app, a `prompts/get` or a `completion/complete` whose reference names a prompt those of that prompt. Every other method the server answers needs none: the session handshake (`initialize`, `ping`), the catalogues (`tools/list`, `prompts/list`, `resources/list`, `resources/templates/list`), and `resources/read`, which serves an app's static UI bundle while its records arrive through the guarded `tools/call`; do not serve guarded content as a resource. A token holding every required scope, directly or through an implication, is served; an operation that declares no scope is callable by any valid token. Implications are followed transitively: with `{ 'tasks:admin': ['tasks:write'], 'tasks:write': ['tasks:read'] }`, a `tasks:admin` token satisfies a tool that requires `tasks:read`. Passing `scopes` without `oauth` throws at construction: token mode has no per-request token to judge.

A prompt's scopes guard its content on every route that hands it out, not only `prompts/get`. A tool whose call reads a prompt requires that prompt's scopes as well as its own: the bundled form-strategy tools add the scopes of the prompt they are asked for by name or by model. A tool of your own that hands out another operation's content states what a call requires by overriding `static requiredScopesFor(args, registries)` on its `BaseTool` subclass; the default returns `requiredScopes`.

A token's scopes are read from the `scope` member of the authorization server's introspection response (RFC 7662), which that RFC makes optional: scope enforcement requires the authorization server to return it. A token whose introspection response omits `scope` holds no scope, so it is refused every scoped operation with `403 insufficient_scope`, and step-up cannot clear that refusal; it still calls every operation that declares none.

A valid token that lacks a required scope is refused, naming every scope the operation requires so a client can request them all in one step-up authorization:

```
HTTP/1.1 403 Forbidden
WWW-Authenticate: Bearer error="insufficient_scope", scope="projects:write tasks:write", resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"
Content-Type: application/json

{ "error": "insufficient_scope", "error_description": "This operation requires the scopes: projects:write tasks:write." }
```

Protected Resource Metadata lists in `scopes_supported` the minimal set basic use needs: the scopes of `oauth.scopes`, never `offline_access`, which governs refresh-token issuance between the client and the authorization server and grants nothing on this resource. A client that has no challenge to go by requests that set, and reaches an operation needing more by step-up after a 403. Keep `oauth.scopes` to what every session needs, and declare the rest on the operations that need it. The design and the options weighed are in [ADR 0019](../../architecture/decisions/0019-resource-server-authorization.md).

## Unauthorized Response Contract

Every request to `/mcp` without a valid bearer token receives:

```
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="tasks:write"
Content-Type: application/json

{ "error": "unauthorized", "error_description": "Authentication required. See WWW-Authenticate header for authorization server details." }
```

The `scope` parameter holds the scopes the requested operation declares, or, for an operation that declares none (such as `initialize`), the `scopes_supported` set; it is left out when both are empty and never holds `offline_access`. This matches the MCP authorization specification and RFC 9728 §5.1. The `resource_metadata` URL is always the §3.1 path-inserted form.

## Related Files

| File | Role |
| --- | --- |
| `src/mcp/middleware/oauth-router.ts` | Express router with the Protected Resource Metadata and remaining OAuth routes + `buildResourceMetadataUrl` / `sendUnauthorized` helpers |
| `src/mcp/http-server.ts` | HTTP server entry point; mounts the OAuth router and the `/mcp` auth middleware, and takes the `scopes` option |
| `src/mcp/middleware/mcp-auth.ts` | Introspects the bearer token on `/mcp` and resolves its principal, then answers 401 or 403, judging its scopes against the requested operation's |
| `src/mcp/middleware/rate-limit.ts` | The one limiter every route but the health route passes, keyed on the principal or the address |
| `src/mcp/middleware/mcp-handler.ts` | Stateful sessions, each answering only the principal that opened it |
| `src/mcp/scope-enforcement.ts` | How tools, prompts and apps declare `requiredScopes`, and which scopes a JSON-RPC request needs |
| `src/oauth2/scopes.ts` | Scope parsing, implications and the missing-scope comparison |
| `src/oauth2/service.ts` | OAuth client logic: token introspection with the audience and issuer checks, client-credentials grant, resource indicator handling |
| `src/oauth2/token-identity.ts` | The token digest the introspection cache keys on, and the principal an introspection names |
| `__tests__/lib/mcp/middleware/oauth-router.spec.ts` | Route-level unit tests, including RFC 9728 §3.1 coverage |
