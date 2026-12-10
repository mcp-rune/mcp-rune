# 0019. The HTTP server is an OAuth resource server: it judges each operation's scopes and leaves authorization to the upstream issuer

- Status: Accepted
- Date: 2026-12-08
- Related: #404, #408, #409, #413, #414, #415, #435, #452, [ADR-0006](0006-oauth2-ref-maintenance-contract.md), [ADR-0021](0021-transport.md)

## Context

Revision 2026-07-28 of the MCP authorization specification asks a server acting as an OAuth resource server to judge the scopes of the access token it is presented, to refuse a token lacking them with `403` and `WWW-Authenticate: Bearer error="insufficient_scope"` (RFC 6750 §3.1), to put `scope` in its challenges, and to list in Protected Resource Metadata only the minimal scope set basic use needs.

`HttpServer` (`src/mcp/http-server.ts`) introspected the token on `/mcp` and checked its audience, but never read its `scope`: any valid token could call any tool. Its 401 challenge carried only `resource_metadata`, and `scopes_supported` echoed `oauth.scopes` verbatim, `offline_access` included.

Three questions had to be settled: where an operation's requirement is declared, where it is judged, and how a broader scope satisfies a narrower one.

With scopes judged, `tools/list`, `prompts/list` and `resources/list` still listed every operation to every caller, including those its token could never call, and each one the model tried cost a refused call. The specification lets a server list each caller what it may use, and asks that a list which varies by caller be cached `private`.

The same revision settles how a client finds and validates the authorization server. Protected Resource Metadata (RFC 9728) names it in `authorization_servers`; the client builds the RFC 8414 or OpenID Connect Discovery URL from that issuer identifier, and must reject a metadata document whose `issuer` is not identical to it (RFC 8414 §3.3). Before redirecting, the client records that issuer, and compares the `iss` the authorization response carries against it (RFC 9207). The specification asks nothing of a resource server beyond its own metadata and token validation.

`createOAuthRouter` (`src/mcp/middleware/oauth-router.ts`) named the MCP server's own origin in `authorization_servers` and proxied the upstream metadata at that origin, with the endpoints rewritten to its own `/oauth/*` routes but the upstream `issuer` kept. A client that validates the issuer had to reject the document it was sent to; one that did not was steered through a proxy whose `iss` it could never match.

Token validation, rate limiting and sessions had gaps of their own. `OAuthService.introspectToken` (`src/oauth2/service.ts`) checked a token's audience but not its issuer, and keyed its introspection cache on the raw token. The rate limiter covered only `/mcp`, ran before authentication and keyed on a hash of the Authorization header, so a caller sending a different invalid token on each request was never limited, and the metadata, OAuth and status routes had no limit. A stateful session (`src/mcp/middleware/mcp-handler.ts`) answered any valid token that named its id, and a POST naming an unknown session opened a new one instead of the `404` the Streamable HTTP transport requires.

`createOAuthRouter` also mounted `POST /mcp/m2m/token`, which took no client authentication: it requested a token from the authorization server with the MCP server's own client credentials, for this server's resource and `oauth.scopes`, and returned it to the caller. That token passed introspection, so wherever the authorization server allowed the client-credentials grant to the server's own client, anyone who could reach the server could call every operation those scopes allowed, as principal `client_id`. The revision's OAuth Client Credentials extension, stable at 2026-07-28, has a client without a user obtain its token at the authorization server, authenticated by its own credentials; the server only validates that token and may advertise the extension.

`OAuthService` (`src/oauth2/service.ts`) also carried outbound sign-in flows nothing in the framework called: a local flow that opened a browser and listened for the callback, a remote pair that built an authorization URL and handled its callback, a refresh, a user-info fetch and a token lookup. Each requested tokens from this server's own authorization server for this server's own audience, and stored them through a token store (`PostgresqlAdapter`, the `oauth_sessions` table) keyed by an MCP session id, which the endpoint no longer has (ADR 0021).

The revision also deprecates Dynamic Client Registration (RFC 7591) in favour of Client ID Metadata Documents and pre-registration. Under the specification's feature lifecycle policy it stays, as an optional fallback, for at least twelve months after the revision: until 2027-07-28. The server proxied registration at `POST /oauth/register`, and shipped an opt-in `cimd` extension (`src/extensions/cimd.ts`) whose purpose was stated as a testing convenience.

## Decision

### Scopes

**Each tool, prompt and app declares the scopes it requires; `HttpServer` judges them before the request reaches the MCP transport; a deployer-supplied implication map lets a broader scope satisfy narrower ones.**

- **Declaration sits on the definition.** `static requiredScopes` on `BaseTool` and `BasePrompt`, `requiredScopes` on `AppDefinition`, each defaulting to none. A declaration is an all-of list: the token must satisfy every scope in it.
- **Enforcement is opt-in at the composition root.** `HttpServer`'s `scopes` option names the registries that hold the definitions and the implications (`src/mcp/scope-enforcement.ts` documents the path). Without it, every valid token may call every operation, as before. Passing it in token mode throws, since there is no per-request token to judge.
- **Judgement happens in the `/mcp` auth middleware**, from the JSON-RPC body: `tools/call` needs the named tool's and app's scopes, `prompts/get` and a `completion/complete` whose reference names a prompt that prompt's. A batch needs the union. A tool states what one call requires through `static requiredScopesFor(args, registries)`, which defaults to its `requiredScopes`. Refusing there is what lets the answer be an HTTP `403` with a challenge a client acts on; once the SDK transport has the request, a refusal could only be a JSON-RPC error.
- **Every request method the server handles is classified, guarded or deliberately unguarded.** `src/mcp/scope-enforcement.ts` maps each guarded method to the scopes it needs and lists the unguarded ones in sets named for their reason: the 2025-11-25 handshake, the catalogues (`server/discover` among them), `subscriptions/listen`, and an app's UI resource. The classification covers the methods the server handles under both revisions it serves, and a retry of `tools/call` is judged like the first call, by the tool it names. A guard test fails when the server handles a method absent from that classification under either revision, since a method nobody classified would otherwise need no scope. A method the server has no handler for needs no scope and is answered by the SDK as not found.
- **An operation that hands out a prompt's content requires that prompt's scopes, whichever route reaches it.** A tool whose call reads a prompt, by name or by the model it is bound to, adds that prompt's scopes in its `requiredScopesFor`; the bundled form-strategy tools do. Without this, a token refused a prompt on `prompts/get` read the same content through a tool that declares no scope.
- **The 403 challenge names every scope the operation requires, not only the missing ones**, with `resource_metadata`, so a client requests them all in one step-up.
- **The 401 challenge carries `scope`**: the operation's scopes, or the minimal set for an operation that declares none.
- **Implications are an explicit map, followed transitively**: `{ 'tasks:admin': ['tasks:write'], 'tasks:write': ['tasks:read'] }` lets a `tasks:admin` token call a tool requiring `tasks:read`. The comparison lives in `src/oauth2/scopes.ts`.
- **`scopes_supported` is `oauth.scopes` without `offline_access`.** `offline_access` governs refresh-token issuance between client and authorization server and grants nothing on this resource, so it is never advertised, never put in a challenge, and never required, even if an operation declares it.

### Lists filtered by scope

**A deployer may list each caller only the tools, prompts and apps its token's scopes satisfy; off by default, and when on, whatever a caller is not listed is answered as a name the server does not know.**

- **The trade-off is incremental step-up.** Protected Resource Metadata advertises the minimal set, and a client asks for a broader scope only when a call is refused, which it never makes for an operation it is not shown. Filtering therefore suits a deployment whose authorization server grants a user every scope they hold at sign-in, and is opt-in: `filterLists: true` on `HttpServer`'s `scopes` option.
- **The server is built for the caller.** The auth middleware expands the token's scopes by the implications, and `HttpServer` hands them to the `createServer` option as `grantedScopes`, which passes them on to `createServer`. The server built for the request registers only the tools and apps whose declared scopes they satisfy, only the views those apps serve, and reads prompts through a view of the prompt registry that holds only the prompts they satisfy, for `prompts/list`, `prompts/get`, `completion/complete` and every tool that reads prompts. A tool is listed by its static `requiredScopes`; the scopes its `requiredScopesFor` adds for one call are judged per call, as without the option.
- **Listing and calling agree, and a refusal reveals nothing.** The middleware requires no scope for an operation the granted scopes would not list, and none for a prompt they would not list when a tool's call names it, so the request reaches the server built for it, which does not hold the operation and answers with the specification's error for an unknown name. A `403` naming the operation's scopes would confirm that it exists, and which scopes reach it. An unauthenticated request is granted nothing, so its 401 challenge names the basic set whatever it names.
- **Nothing the caller receives names what it is not listed.** The framework's own text is written for the caller: the tools read prompts through the view, the workflow tools are handed, per request, the tools the caller is listed, warn against substituting only those app tools, and offer only the workflows whose every step, and every tool their guidance sends the model to, the caller is listed; any other workflow is answered as one that does not exist.
- **A server not filtered for the request is refused.** With the option on, an operation the middleware let through as unknown would be served by a server that holds it, so `HttpServer` checks that the server the `createServer` option built was filtered by the request's granted scopes, and fails the request otherwise; `start()` builds one server first, for a scope no token grants, so a callback that drops `grantedScopes` or passes a fixed set rejects `start()`, and one that hands a request a server built for another, as a cache of servers might, fails that request without serving it.
- **The lists vary by caller, so they are never shared.** They are `private`, as by default, and `createServer` refuses `grantedScopes` with `cache: { scope: 'public' }`, which rejects `start()` (ADR 0021). An app's view is read `private` in a filtered server, since whether a caller may read it depends on its token.
- **A deployment that declares no scope lists what it lists without the option**, since every definition's empty requirement is satisfied; so does stdio, which has no token and passes no granted scopes.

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

### Machine clients

**A client without a user obtains its token at the authorization server, with the client-credentials grant and its own credentials; the server issues no token, and advertises the OAuth Client Credentials extension in OAuth mode.**

- `POST /mcp/m2m/token` and `OAuthService.getClientCredentialsToken` are removed. No route issues a token or adds the server's own client credentials to a request it forwards: `POST /oauth/token` passes on only the caller's own client authentication.
- `HttpServer` declares `io.modelcontextprotocol/oauth-client-credentials` under `capabilities.extensions` on every server it builds in OAuth mode, through the seam's `declareClientCredentialsExtension`, so it appears in `server/discover` and in a 2025-11-25 `initialize` result. Token mode and stdio declare none: they have no token to validate.
- A machine client's token is introspected, audience- and issuer-checked and scope-judged like any other. It names no `sub`, so its principal is its `client_id` (see Rate limiting).
- The machine client is registered at the authorization server in its own right, with the grant enabled, tokens bound to this server's resource, and the scopes its tools declare. The server's own client is not one: its credentials authenticate introspection, and an authorization server should not grant it client-credentials tokens for this resource.

### Outbound authorization

**`OAuthService` is the resource server's client of its authorization server and nothing more: discovery, introspection, revocation, token exchange for the backend (see Backend tokens) and the client authentication they use. The session-keyed sign-in flows and the token store are removed.**

- Removed: `startLocalAuthFlow`, `getAuthorizationUrlForRemote`, `handleRemoteCallback`, `refreshAccessToken`, `getUserInfo`, `getValidAccessToken`, the token store functions, `BaseTokenStoreAdapter` and `PostgresqlAdapter`. None served a caller of the framework, none fits a stateless endpoint, and a stdio server takes its credentials from the environment, as the specification advises, rather than open a browser.
- Migration `001 create_oauth_sessions` stays, since migrations are append-only; nothing reads or writes the table, and a deployment may drop it.
- The reference implementation (`src/oauth2-ref`) drops its mirror of the removed methods, and its signature-parity suite follows the reduced interface (ADR 0006).

**Third-party authorization through URL-mode elicitation is deferred.** A tool that needs a user's token for a service other than the backend would have the server act as that service's OAuth client. Done right:

- a per-provider OAuth client, registered at that provider, with its redirect on the server's origin;
- a connect route on the server's origin that signs the browser in at this server's authorization server and compares its `sub` with the principal the elicitation was minted for, as the specification's phishing section requires, before it starts the provider's flow;
- tokens stored at process scope by principal and provider, shared by every process behind the endpoint, encrypted at rest, and never sent to the client;
- a tool that answers a URL elicitation whose sealed request state names the provider, and checks the store on the retry.

Reopen when a deployer's tool needs a user-authorized token for a service other than the backend.

**Enterprise-Managed Authorization is deferred.** The extension is stable at revision 2026-07-28 and clients support it; every requirement falls on the authorization server, which exchanges the client's identity assertion (an ID-JAG, through the jwt-bearer grant) for an ordinary token audience-restricted to this server, which the server already accepts. Nothing is built. Reopen to advertise the extension when a deployment's authorization server accepts the jwt-bearer grant with ID-JAGs.

**Sender-constrained tokens (DPoP) are deferred.** DPoP is an Experimental authorization extension and its profile for MCP, SEP-1932, an open draft. Reopen when SEP-1932 is accepted and DPoP reaches Beta, and the authorization server in use issues DPoP-bound tokens.

### Backend tokens

**The server never forwards the client's token to the backend. A tool or app reaches the backend with a token issued for the backend, obtained for the calling principal by RFC 8693 token exchange at the discovered authorization server, or through the deployer's own `backendToken` function for any other grant.**

- The MCP authorization specification (revision 2026-07-28, "Access Token Privilege Restriction") says a server calling an upstream API "MUST NOT pass through the token it received from the MCP client"; the upstream needs "a separate token, issued by the upstream authorization server". It names no mechanism.
- `OAuthService` takes `backend: { resource?, audience?, scope? }`, one of `resource` or `audience` required, since some authorization servers take only `audience` (Keycloak's standard token exchange has no `resource`). `resource` is validated as RFC 8707 requires. A `resource` or `audience` that identifies this server is refused at construction, since a token for it is the client's token by another name: either one equal to this server's own resource once both are normalised as RFC 3986 §6.2.2–6.2.3 compares URIs (scheme and host case, a default port, a trailing slash), or equal to `oauth.clientId`, which some authorization servers put in the audience of the tokens they issue for this server. `backendToken(subjectToken, principal)` sends `subject_token` and `requested_token_type` as access tokens, with this server's client authentication, through `openid-client`'s `genericGrantRequest` on the discovered configuration (`src/oauth2/token-exchange.ts`). Only a response whose `issued_token_type` is an access token and whose `token_type` is `Bearer` is accepted. The configured `scope` is requested for every caller: RFC 8693 leaves the scope issued to the authorization server's policy, so the authorization server must cap the backend token at what the subject is entitled to, which the guide states as a requirement on it.
- The seam is the `getAccessToken` `HttpServer` hands `createServer`, which every tool and app reaches the backend through: the deployer's `createApiClient` keeps its signature and receives the backend token. It resolves lazily, so a request that never reaches the backend never exchanges.
- `HttpServer` in OAuth mode refuses to construct without `oauth.backend` or `backendToken`, and with both. Whatever either returns is compared with the client's token by digest and refused when equal, so passthrough cannot be configured, even through the function. Token mode (a static backend credential) and stdio (credentials from the environment) are not passthrough and are unchanged.
- An OAuth error response (`invalid_grant`, `invalid_target`, `invalid_scope`, `unauthorized_client`, `invalid_request`) throws `BackendTokenExchangeError` carrying the code, which fails the tool call with an error naming it, never one saying the client's token is invalid: it was valid for this server. A network failure, a timeout, a `429`, a `5xx`, or a refusal of this server's client credentials throws `AuthorizationServerUnavailableError`, as introspection does. Logs name the status and the code, never a token.
- The backend token is cached in memory, per process, keyed by the principal and the client token's digest, never a token; at most 1000 entries, oldest dropped first; until `expires_in` less 30 seconds, or 60 seconds when the response has none. Concurrent callers with one key share one exchange; a failure is not cached. Every request carries the client's token, so a backend token can always be obtained again: nothing needs to survive a restart or be shared between processes, and no credential is written at rest. The principal in the key makes "never another user's token" hold by construction rather than by the authorization server's behaviour; the client token's digest gives a new client token, possibly with narrower scopes, a backend token of its own.

### Token validation

**A token is accepted only when its introspection response is active, names this server's resource in `aud`, and, when it names an issuer, names the one discovered at `oauth.authServerUrl`.**

- **The issuer is compared with the one discovered**, the `issuer` of the metadata `OAuthService` discovers, which is what Protected Resource Metadata advertises in `authorization_servers`, character for character. Not with `oauth.authServerUrl` as configured: discovery already tolerates a trailing slash between the two, and the identifier clients are told to trust is the declared one. One issuer is trusted; a token whose introspection names any other is inactive.
- **An introspection response without `iss` is judged by its audience alone.** RFC 7662 makes `iss` optional and many authorization servers omit it. The response comes from the introspection endpoint in the discovered issuer's own metadata, over a connection the server authenticates to as a client of that issuer, so the issuer is the one that answered. Requiring `iss` would refuse every token from those authorization servers and buy nothing the channel does not already establish.
- **A mismatch is answered as an invalid token**: `401` with the usual challenge, logged and sent to error tracking as `IssuerMismatchError`, beside the existing `AudienceMismatchError`, and cached as inactive so a repeated token costs one introspection.
- **Introspection has two outcomes: an answer, or the authorization server unavailable.** Only an introspection response, a `200` whose body says `active` or not, decides the token; RFC 7662 reports an invalid token that way. Anything else is not a verdict on the token: a network failure, a timeout, any other status, or a body that is not an introspection response throws `AuthorizationServerUnavailableError`, answered `503` `temporarily_unavailable` with `Retry-After` like a failed discovery, so a client keeps its token instead of restarting sign-in. That includes a `401` or `403`, which concerns this server's own client credentials, and a `429`, which concerns the authorization server's load: read as an invalid token, a wrong client secret would send every user back through sign-in and one rate-limit spike would sign every active user out. The log line for a refused introspection names the status and the OAuth error code, and says when this server's client credentials were refused. `Retry-After` reports the upstream's own `Retry-After` when it sends one, at most 5 minutes, otherwise the discovery retry period; the failure is neither cached nor remembered: the next request introspects again. Sharing discovery's failure memory would spare a down server those requests, at the cost of state that refuses valid tokens for the whole period after a single failed request; it reopens if introspection failures are seen to overload a recovering authorization server.
- **The introspection cache is keyed on the token's SHA-256 digest** (`src/oauth2/token-identity.ts`), never the token: a raw token held as a map key is a credential in every heap snapshot.

### Rate limiting

**One limiter covers every route but the health route and runs after authentication; it keys on the authenticated principal, and on the address for everything else.**

- On `/mcp`, authentication runs first and never answers: it introspects the token and attaches the principal. The limiter runs next, then the step that answers `401` or `403`. Every other route has no authentication, so the limiter is mounted application-wide, before the routers and extensions, and a route registered later cannot escape it. A test enumerates the routes the server registers and fails when one answers without the limiter, other than the one named exception.
- **The health route is outside the limiter.** An orchestrator probes it from an address it shares with other traffic; counted, a flood from that address, or the address's own clients, would turn the probe red and restart a healthy server. It reads no token and returns no data worth enumerating.
- **The principal is the introspection's `sub`, else its `client_id`, else the token's digest** when the authorization server names neither. One issuer is trusted, so `sub` identifies a principal without it.
- **Partitioning state and limiting per user require `sub` in the introspection response.** RFC 7662 makes `sub` optional. Without it the client is the principal: every user of a shared client, such as one public client many people sign in through, is one principal, so all of them reach one partition of the state the process keeps by principal (ADR 0021) and spend one rate count. The fallback exists for the caller that has no user: a client-credentials token names only its client, and keying on the client lets that caller keep its state and its count across token renewal, where keying on the token would open a new principal at every renewal. A deployment whose authorization server omits `sub` from user tokens must configure it to return `sub`, or accept per-client partitioning and limiting.
- **The count moved from per token to per principal: a principal may make 1000 requests per 15 minutes, across all its tokens and clients.** `/mcp` allowed 100 per token, so each client and each refreshed token started a fresh count, and one principal holding several tokens multiplied its limit. Counted per principal, every client of one user shares the count, and a refresh no longer clears it, so the number is raised to stay out of reach of interactive use: an assistant making a tool call every ten seconds spends about 90 requests a window, a 2025-11-25 client adds its `initialize` and initialized notification, and a user may run several clients at once. 1000 leaves that an order of magnitude of headroom and still stops a runaway loop within minutes.
- **An address may make 1000 requests per 15 minutes.** The address limit is shared by everything one address sends without an active token, every client behind one NAT or proxy included: an order of magnitude above what one client's discovery and challenges cost.
- **Accepted: an address at its limit gets `429`, with `Retry-After`, in place of a `401` challenge or a metadata document until the window ends.** Exempting the challenge and Protected Resource Metadata would leave them unlimited for any caller, and the challenge is where a flood of invalid tokens lands. A request with an active token from that address is counted against its principal and still served.
- **Accepted: behind a reverse proxy, every caller shares one address unless the deployer sets Express's `trust proxy`.** The server cannot tell a proxy it should trust from a client forging `X-Forwarded-For`, so trusting the header is the deployer's decision.
- **The limits are constants in `src/mcp/middleware/rate-limit.ts`, not options**: `HttpServer` had no rate-limit option to honour, no deployer has asked to tune them, and a deployer behind a reverse proxy sets Express's `trust proxy` on `HttpServer.app`, which needs no option of ours.

### Requests

**Every request is authenticated, rate limited and judged on its own, and state that outlives a request is reached only through a handle bound to its principal.**

- The endpoint keeps no session (ADR 0021): no request is served on the strength of an earlier one. Each request's token is introspected (through the cache), counted against its principal, and judged against the scopes of the operation it names, at `/mcp` and at the base path under a prefix.
- A request's tools reach the backend with a backend token obtained for that request's principal and token (see Backend tokens), never the token the client presented and never one obtained for another principal or another token, so concurrent callers never share one and a refreshed token gets its own backend token from the next request on.
- Cross-request state, such as an app's selection or collected form data, is stored under the principal that created it and reached through a server-minted handle (#434); a handle another principal presents is answered exactly as an unknown one. In token mode and over stdio there is no principal and one partition serves the one caller.
- `GET` and `DELETE` on the endpoint are answered `405`, and a session id a client sends is ignored, so a request learns nothing from naming one.

## Options considered

**Keep a proxy that is a consistent issuer** (serve the metadata at the MCP origin with `issuer` rewritten to that origin) — rejected. The upstream authorization server still puts its own identifier in the `iss` of every authorization response (RFC 9207) and in every token, so a client that records the proxy as the issuer rejects the response, and the server would claim to be an authorization server it is not. Making it consistent means the proxy re-issuing responses as its own, that is, becoming an authorization server, which the specification does not ask of a resource server.

**Redirect the MCP origin's well-known URLs to the upstream metadata** — rejected. The document reached carries the upstream issuer, not the identifier the client built the URL from, so a validating client rejects it all the same.

**Fall back to RFC 8414 metadata when OpenID Connect Discovery fails** — deliberately left open. It reopens when a deployer needs an authorization server that serves only RFC 8414 metadata. Done right, `OAuthService` tries the `oidc` algorithm, then `oauth2` (the well-known suffix inserted before the issuer's path, RFC 8414 §3.1), validates the `issuer` in either, caches whichever succeeded, and the guide drops the requirement.

**Keep a token route that requires the caller's client authentication** — rejected. A caller able to authenticate as a client can ask the authorization server itself; the route would only make the server a token proxy that the extension does not ask for.

**Reuse the session-keyed sign-in flows for third-party authorization** — rejected. They request tokens for this server's own audience from its own authorization server, and key them by a session the endpoint no longer has; each would have to be rewritten.

**Remove the registration proxy now** — rejected. The specification keeps Dynamic Client Registration until at least 2027-07-28, and a client configured with the route would break with nothing gained before then.

**Remove the `cimd` extension** — rejected: it has no in-tree consumer, but it is a published export with a use the specification allows.

**Require `iss` in every introspection response** — rejected. RFC 7662 makes it optional, many authorization servers omit it, and the introspection endpoint the server authenticates to already establishes which issuer answered.

**Compare `iss` with `oauth.authServerUrl` as configured** — rejected. Discovery accepts metadata whose `issuer` differs from it by a trailing slash, and the identifier clients are told to trust is the declared one, so a comparison with the configured string would refuse that issuer's own tokens.

**Rate limit before authentication, keyed on the address** — rejected. Every user behind one NAT or proxy would share one limit on `/mcp`, the problem keying on the caller exists to solve.

**Key the limiter on the token** — rejected. Any string is a token until introspected, so a caller sending a new invalid token each time was never limited; and one principal holding several tokens multiplied its limit.

**Keep 100 per principal** — rejected. Shared across a user's clients and surviving a refresh, it is reached by an assistant making about 95 tool calls in 15 minutes, which locks that user out of every client until the window ends.

**Implication by naming convention** (a prefix such as `tasks` implying `tasks:read`, or `:write` implying `:read`) — rejected. The scope vocabulary belongs to the authorization server, and a resource server that infers hierarchy from names imposes a scheme the authorization server may not follow, silently granting what was never meant.

**Any-of alternatives in each declaration** (`requiredScopes: [['tasks:read'], ['tasks:write']]`) — rejected. It expresses the same hierarchy, but repeats it on every operation that needs a narrower scope, where one map states it once; and a challenge cannot say "one of these", so the 403 would have to pick.

**Rely on the authorization server to expand scopes into the token** — kept as a deployment choice, not the mechanism. A server whose authorization server already issues `tasks:read` alongside `tasks:write` passes no implications. Many do not, and the specification places judging scopes on the resource server.

**Special-case the tools that read prompts in the middleware** — rejected. The middleware would have to know each such tool's name and arguments; the tool owns what its call reaches, and a deployer's own tool states it the same way.

**Judge inside the tool pipeline** (an interceptor in `ToolRegistry`) — rejected. It answers with a tool error inside a `200`, which no client treats as a step-up signal, and it would not cover prompts or apps.

**Declare requirements in one map on `HttpServer`** (`{ add_task: ['tasks:write'] }`) — rejected. It separates the requirement from the operation it guards, so renaming or adding a tool can leave it unguarded without any sign at the definition.

**Filter lists by default** — rejected. Behind an authorization server that grants the minimal set at sign-in, a user would never see, and so never step up to, an operation needing more.

**Refuse a call to a hidden operation with `403` and a challenge, as for a listed one** — rejected. It keeps step-up for a client that knows the name, but tells any caller which operations exist and which scopes reach them, which hiding the list exists to withhold; a deployment that needs step-up leaves the option off.

**`scopes_supported` as the union of every declared scope** — rejected. A client with no challenge requests `scopes_supported`, so listing everything would ask every user for every permission up front, which the specification's minimal-set guidance exists to prevent.

**Let a deployer opt out of token exchange and forward the client's token** (`allowTokenPassthrough: true`, reported at start-up) — rejected. It ships a switch for a specification MUST NOT, and every deployer who flips it to get started keeps it; the `backendToken` function covers every authorization server the opt-out was for.

**Fail only at call time when no backend token source is configured** — rejected. A misconfigured server would start, pass its health check and fail every tool call.

**Exchange eagerly in the `/mcp` middleware** — rejected. It costs an exchange for every list and discover, and a refusal there would be a `401` telling the client its valid token is bad.

**A durable or shared backend token store** (Postgres keyed by principal, or a store interface with a shared default) — rejected. A durable copy of a token that is re-obtainable on every request buys one exchange per process per token, and costs a credential at rest, a database for every OAuth deployment, and a network hop on every tool call. Reopen if an authorization server's exchange rate limits are seen to bind.

**Key the cache by principal alone** — rejected: a user's new client token with narrower scopes would reuse the backend token obtained from a broader one.

**A per-user stored grant** (the server runs its own authorization-code flow for the backend audience and keeps each user's refresh token) — deferred. It is the third-party authorization through URL-mode elicitation deferred under Outbound authorization, needed only when the backend sits behind a different authorization server; for a backend behind the same one, exchange needs no second consent, no stored refresh token and no connect route. Reopen when a deployer's backend sits behind a different authorization server.

**One backend per server** — left open. Reopen when a deployer's tools reach two backends. Done right, `backend` takes a map keyed by resource and the data layer names the one it calls.

**Checking the exchanged token's audience** (introspect the backend token and refuse it when its `aud` names this server) — left open. The construction-time refusal catches every configuration that names this server; an authorization server that maps a backend's name onto this server's audience on its own would pass it. Reopen if one is seen to. Done right, it costs one introspection per exchange, cached with the backend token.

**Per-tool downscoping of the backend token** — left open. Reopen when a backend's scopes are finer than the server's. Done right, a tool's `requiredScopes` select the backend scope requested.

## Consequences

- A server that declares scopes and passes `scopes` starts refusing tokens that lack them: a breaking change for deployers who add declarations, flagged in the CHANGELOG.
- Scope enforcement requires the authorization server to return `scope` in its introspection response, which RFC 7662 makes optional. A token whose response omits it holds no scope: it is refused every scoped operation with `403 insufficient_scope`, which step-up cannot clear, and still calls every operation that declares none.
- Without `filterLists`, `tools/list`, `prompts/list` and `resources/list` show operations a token cannot call, and a client learns what an operation needs from its `403`. With it, a caller sees only what it may use, and cannot step up to an operation it is not shown.
- With `filterLists`, while a prompt is hidden from a caller, no text a prompt registry writes reaches it, since a deployer's may name that prompt: the guide list and the required prompts' restrictions in the `create_model` and `update_model` descriptions are written from the granted prompts, in the format `BasePromptRegistry` uses, the bulk recommendations are left out, and an unknown guide gets the default error. A caller granted every prompt is served the registry's own text.
- Built-in tools and apps declare no scopes of their own; a bundled tool that reads a prompt requires that prompt's. A deployer guards one by subclassing a tool (`static override requiredScopes`) or re-registering an app with `requiredScopes` set.
- An app's UI resource (`resources/read`) is not guarded: it is the app's static bundle, the same for every token, and the scope guards the app's tool call, which is where data is read or written. A deployer who serves record data or other guarded content as a resource, or through a resource template, must not rely on scope enforcement for it until `resources/read` is guarded.
- `resources/list` and `resources/templates/list`, like the other catalogues, are not guarded.
- Revisit when the SDK's server transport can carry an HTTP status from inside a handler, which would let judgement move next to the operation without losing the `403`.
- A client that discovered the authorization server through the MCP server's origin, or registered through it, now discovers the upstream issuer and must hold a `client_id` there; the specification already requires a client to re-register when `authorization_servers` changes. A breaking change, flagged in the CHANGELOG.
- The issuer discovered at `oauth.authServerUrl` is advertised to clients, so `oauth.authServerUrl` must be the issuer at a URL they can reach, not an address internal to the deployment, and the authorization server must serve OpenID Connect Discovery there.
- A deployment behind a path prefix serves Protected Resource Metadata from its reverse proxy, and names the upstream issuer in it.
- A token whose introspection names an issuer other than the discovered one is refused with `401`, where it was accepted: a breaking change for a deployment whose authorization server introspects tokens of several issuers, flagged in the CHANGELOG. Such a deployment needs one `HttpServer` per issuer, or a reopening of this decision with a list of trusted issuers.
- An introspection result is cached for up to 60 seconds and never past the token's `exp`, so a token revoked at the authorization server, rather than through `OAuthService.revokeToken`, is still accepted until its entry lapses, up to 60 seconds.
- Authentication precedes the limiter, so a flood of distinct invalid tokens from one address costs one introspection per request, past the address limit too: the limiter answers `429` only once the token has been introspected. Bounding that load is the authorization server's or the reverse proxy's job; an address check ahead of introspection would bring back the shared limit for users behind one NAT that keying on the principal removes.
- Every route but `/health` now answers `429` past its limit; a deployer whose clients share an address, behind a reverse proxy, must trust the proxy so the address is the client's. Flagged in the CHANGELOG.
- A request is judged on its own: `GET` and `DELETE` on the endpoint answer `405`, and a session id is ignored where it was answered `404`. Flagged in the CHANGELOG.
- `POST /mcp/m2m/token` answers `404`. A machine client that used it registers at the authorization server and obtains its token there. A breaking change and a security fix, flagged in the CHANGELOG.
- The sign-in flows, the token store and their exports are gone from `@mcp-rune/mcp-rune/oauth2`, and the `open` dependency with them. Flagged in the CHANGELOG.
- The authorization server must allow this server's client the token-exchange grant for subject tokens issued for this server, and issue tokens for the backend that keep the user's subject; the backend must accept only tokens whose audience names it. `HttpServer` in OAuth mode without `oauth.backend` or `backendToken` refuses to construct. A breaking change, flagged in the CHANGELOG with its migration.
- A backend token adds one round trip to the authorization server per client token per process, the first time a request with it reaches the backend.
