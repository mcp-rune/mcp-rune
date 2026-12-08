# 0019. The HTTP server is an OAuth resource server: it judges each operation's scopes and leaves authorization to the upstream issuer

- Status: Accepted
- Date: 2026-12-08
- Related: #404, #413, #414

## Context

Revision 2026-07-28 of the MCP authorization specification asks a server acting as an OAuth resource server to judge the scopes of the access token it is presented, to refuse a token lacking them with `403` and `WWW-Authenticate: Bearer error="insufficient_scope"` (RFC 6750 §3.1), to put `scope` in its challenges, and to list in Protected Resource Metadata only the minimal scope set basic use needs.

`HttpServer` (`src/mcp/http-server.ts`) introspected the token on `/mcp` and checked its audience, but never read its `scope`: any valid token could call any tool. Its 401 challenge carried only `resource_metadata`, and `scopes_supported` echoed `oauth.scopes` verbatim, `offline_access` included.

Three questions had to be settled: where an operation's requirement is declared, where it is judged, and how a broader scope satisfies a narrower one.

The same revision settles how a client finds and validates the authorization server. Protected Resource Metadata (RFC 9728) names it in `authorization_servers`; the client builds the RFC 8414 or OpenID Connect Discovery URL from that issuer identifier, and must reject a metadata document whose `issuer` is not identical to it (RFC 8414 §3.3). Before redirecting, the client records that issuer, and compares the `iss` the authorization response carries against it (RFC 9207). The specification asks nothing of a resource server beyond its own metadata and token validation.

`createOAuthRouter` (`src/mcp/middleware/oauth-router.ts`) named the MCP server's own origin in `authorization_servers` and proxied the upstream metadata at that origin, with the endpoints rewritten to its own `/oauth/*` routes but the upstream `issuer` kept. A client that validates the issuer had to reject the document it was sent to; one that did not was steered through a proxy whose `iss` it could never match.

The revision also deprecates Dynamic Client Registration (RFC 7591) in favour of Client ID Metadata Documents and pre-registration. Under the specification's feature lifecycle policy it stays, as an optional fallback, for at least twelve months after the revision: until 2027-07-28. The server proxied registration at `POST /oauth/register`, and shipped an opt-in `cimd` extension (`src/extensions/cimd.ts`) whose purpose was stated as a testing convenience.

## Decision

### Scopes

**Each tool, prompt and app declares the scopes it requires; `HttpServer` judges them before the request reaches the MCP transport; a deployer-supplied implication map lets a broader scope satisfy narrower ones.**

- **Declaration sits on the definition.** `static requiredScopes` on `BaseTool` and `BasePrompt`, `requiredScopes` on `AppDefinition`, each defaulting to none. A declaration is an all-of list: the token must satisfy every scope in it.
- **Enforcement is opt-in at the composition root.** `HttpServer`'s `scopes` option names the registries that hold the definitions and the implications (`src/mcp/scope-enforcement.ts` documents the path). Without it, every valid token may call every operation, as before. Passing it in token mode throws, since there is no per-request token to judge.
- **Judgement happens in the `/mcp` auth middleware**, from the JSON-RPC body: `tools/call` needs the named tool's and app's scopes, `prompts/get` and a `completion/complete` whose reference names a prompt that prompt's. A batch needs the union. A tool states what one call requires through `static requiredScopesFor(args, registries)`, which defaults to its `requiredScopes`. Refusing there is what lets the answer be an HTTP `403` with a challenge a client acts on; once the SDK transport has the request, a refusal could only be a JSON-RPC error.
- **Every request method the server handles is classified, guarded or deliberately unguarded.** `src/mcp/scope-enforcement.ts` maps each guarded method to the scopes it needs and lists the unguarded ones in sets named for their reason: the session handshake, the catalogues, and an app's UI resource. A guard test fails when the server handles a method absent from that classification, since a method nobody classified would otherwise need no scope. A method the server has no handler for needs no scope and is answered by the SDK as not found.
- **An operation that hands out a prompt's content requires that prompt's scopes, whichever route reaches it.** A tool whose call reads a prompt, by name or by the model it is bound to, adds that prompt's scopes in its `requiredScopesFor`; the bundled form-strategy tools do. Without this, a token refused a prompt on `prompts/get` read the same content through a tool that declares no scope.
- **The 403 challenge names every scope the operation requires, not only the missing ones**, with `resource_metadata`, so a client requests them all in one step-up.
- **The 401 challenge carries `scope`**: the operation's scopes, or the minimal set for an operation that declares none.
- **Implications are an explicit map, followed transitively**: `{ 'tasks:admin': ['tasks:write'], 'tasks:write': ['tasks:read'] }` lets a `tasks:admin` token call a tool requiring `tasks:read`. The comparison lives in `src/oauth2/scopes.ts`.
- **`scopes_supported` is `oauth.scopes` without `offline_access`.** `offline_access` governs refresh-token issuance between client and authorization server and grants nothing on this resource, so it is never advertised, never put in a challenge, and never required, even if an operation declares it.

### Authorization server discovery

**Protected Resource Metadata names the upstream issuer, and the server serves no authorization server metadata of its own.**

- `authorization_servers` holds the `issuer` of the metadata `OAuthService` discovers at `oauth.authServerUrl`, exactly as the authorization server declares it. `openid-client` rejects metadata whose `issuer` differs from `oauth.authServerUrl` after URL normalisation, which tolerates a trailing slash; a client compares the strings character for character (RFC 8414 §3.3), so the advertised value is the declared one, never the configured one.
- Until that discovery first succeeds, the Protected Resource Metadata route answers `503` with `Retry-After` and names no authorization server, rather than guess an issuer. Once discovered, the issuer is cached and still served while the authorization server is down.
- **The authorization server must serve OpenID Connect Discovery at `{issuer}/.well-known/openid-configuration`.** `OAuthService` discovers it there only (`openid-client`'s `oidc` algorithm). Against an authorization server that serves only RFC 8414 metadata at `/.well-known/oauth-authorization-server`, discovery fails, so Protected Resource Metadata answers `503` and no client gets past it, although a client alone would have found the metadata. This requirement lifts once `OAuthService` falls back to RFC 8414 metadata, a fork deliberately left open below.
- `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` are not served. Whatever authorization server metadata a client reaches while discovering this server carries an `issuer` equal to the identifier it built the URL from; an integration test discovers it as a client does, from the 401 challenge, and judges every document it reaches, the MCP server's own origin included.
- A client authorizes, exchanges its code and registers at the issuer's own endpoints, sending `resource` and PKCE itself, as the specification requires of every client.
- `GET /oauth/authorize` and `POST /oauth/token` stay, binding `resource` for a client configured with them by hand; no metadata advertises them.

### Client registration

**Pre-registration and Client ID Metadata Documents are what the guides present; Dynamic Client Registration is deprecated, and its proxy stays and logs the deprecation.**

- `POST /oauth/register` forwards the request and logs a warning naming the deprecation each time it is used. No metadata advertises it.
- **Removal reopens on 2027-07-28**, the earliest date the specification's feature lifecycle allows Dynamic Client Registration to be removed, and is done once a published revision of the specification has removed it. Until then a client configured with the route keeps working.
- The `cimd` extension stays, with its purpose stated in its module and in the extensions guide: it serves a Client ID Metadata Document on the MCP server's origin, an identity for an OAuth client the deployer operates there. Nothing in the framework reads it, and it is not how MCP clients register, since each hosts its own document. It is kept because it is a published export with a use the specification allows; removing it would break deployers for no gain in compliance.
- This repository scaffolds no client registration defaults; the guides are where pre-registration and Client ID Metadata Documents are presented.

## Options considered

**Keep a proxy that is a consistent issuer** (serve the metadata at the MCP origin with `issuer` rewritten to that origin) — rejected. The upstream authorization server still puts its own identifier in the `iss` of every authorization response (RFC 9207) and in every token, so a client that records the proxy as the issuer rejects the response, and the server would claim to be an authorization server it is not. Making it consistent means the proxy re-issuing responses as its own, that is, becoming an authorization server, which the specification does not ask of a resource server.

**Redirect the MCP origin's well-known URLs to the upstream metadata** — rejected. The document reached carries the upstream issuer, not the identifier the client built the URL from, so a validating client rejects it all the same.

**Fall back to RFC 8414 metadata when OpenID Connect Discovery fails** — deliberately left open. It reopens when a deployer needs an authorization server that serves only RFC 8414 metadata. Done right, `OAuthService` tries the `oidc` algorithm, then `oauth2` (the well-known suffix inserted before the issuer's path, RFC 8414 §3.1), validates the `issuer` in either, caches whichever succeeded, and the guide drops the requirement.

**Remove the registration proxy now** — rejected. The specification keeps Dynamic Client Registration until at least 2027-07-28, and a client configured with the route would break with nothing gained before then.

**Remove the `cimd` extension** — rejected: it has no in-tree consumer, but it is a published export with a use the specification allows.

**Implication by naming convention** (a prefix such as `tasks` implying `tasks:read`, or `:write` implying `:read`) — rejected. The scope vocabulary belongs to the authorization server, and a resource server that infers hierarchy from names imposes a scheme the authorization server may not follow, silently granting what was never meant.

**Any-of alternatives in each declaration** (`requiredScopes: [['tasks:read'], ['tasks:write']]`) — rejected. It expresses the same hierarchy, but repeats it on every operation that needs a narrower scope, where one map states it once; and a challenge cannot say "one of these", so the 403 would have to pick.

**Rely on the authorization server to expand scopes into the token** — kept as a deployment choice, not the mechanism. A server whose authorization server already issues `tasks:read` alongside `tasks:write` passes no implications. Many do not, and the specification places judging scopes on the resource server.

**Special-case the tools that read prompts in the middleware** — rejected. The middleware would have to know each such tool's name and arguments; the tool owns what its call reaches, and a deployer's own tool states it the same way.

**Judge inside the tool pipeline** (an interceptor in `ToolRegistry`) — rejected. It answers with a tool error inside a `200`, which no client treats as a step-up signal, and it would not cover prompts or apps.

**Declare requirements in one map on `HttpServer`** (`{ add_task: ['tasks:write'] }`) — rejected. It separates the requirement from the operation it guards, so renaming or adding a tool can leave it unguarded without any sign at the definition.

**`scopes_supported` as the union of every declared scope** — rejected. A client with no challenge requests `scopes_supported`, so listing everything would ask every user for every permission up front, which the specification's minimal-set guidance exists to prevent.

## Consequences

- A server that declares scopes and passes `scopes` starts refusing tokens that lack them: a breaking change for deployers who add declarations, flagged in the CHANGELOG.
- Scope enforcement requires the authorization server to return `scope` in its introspection response, which RFC 7662 makes optional. A token whose response omits it holds no scope: it is refused every scoped operation with `403 insufficient_scope`, which step-up cannot clear, and still calls every operation that declares none.
- `tools/list` and `prompts/list` still show operations a token cannot call; filtering lists by scope is not part of this decision.
- Built-in tools and apps declare no scopes of their own; a bundled tool that reads a prompt requires that prompt's. A deployer guards one by subclassing a tool (`static override requiredScopes`) or re-registering an app with `requiredScopes` set.
- An app's UI resource (`resources/read`) is not guarded: it is the app's static bundle, the same for every token, and the scope guards the app's tool call, which is where data is read or written. A deployer who serves record data or other guarded content as a resource, or through a resource template, must not rely on scope enforcement for it until `resources/read` is guarded.
- `resources/list` and `resources/templates/list`, like the other catalogues, are not guarded.
- Revisit when the SDK's server transport can carry an HTTP status from inside a handler, which would let judgement move next to the operation without losing the `403`.
- A client that discovered the authorization server through the MCP server's origin, or registered through it, now discovers the upstream issuer and must hold a `client_id` there; the specification already requires a client to re-register when `authorization_servers` changes. A breaking change, flagged in the CHANGELOG.
- The issuer discovered at `oauth.authServerUrl` is advertised to clients, so `oauth.authServerUrl` must be the issuer at a URL they can reach, not an address internal to the deployment, and the authorization server must serve OpenID Connect Discovery there.
- A deployment behind a path prefix serves Protected Resource Metadata from its reverse proxy, and names the upstream issuer in it.
