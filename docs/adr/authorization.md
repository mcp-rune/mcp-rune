# Authorization

**Status:** Accepted · **Decision log:** #498

## Context

In OAuth mode `HttpServer` is an OAuth resource server under revision 2026-07-28 of the MCP authorization specification: it validates the access token each request presents, judges the scopes of the operation the request names, and advertises its authorization server in Protected Resource Metadata (RFC 9728). It is not an authorization server, and a client authorizes, registers and exchanges its code at the upstream issuer. `OAuthService` (`src/oauth2/service.ts`) is the server's client of that issuer, and the backend the tools call sits behind it too. Token mode (a static credential) and stdio (credentials from the environment) have no per-request token and judge nothing below.

## Decisions

### Each tool, prompt and app declares the scopes it requires, and `HttpServer` judges them before the transport.

`static requiredScopes` on `BaseTool` and `BasePrompt` and `requiredScopes` on `AppDefinition` are all-of lists, empty by default; a tool states what one call needs through `static requiredScopesFor(args, registries)`, and a tool whose call reads a prompt adds that prompt's scopes, as the bundled form-strategy tools do. Enforcement is opt-in: `HttpServer`'s `scopes` option names the registries and the implications (`src/mcp/scope-enforcement.ts`), and passing it in token mode throws. The `/mcp` middleware judges the JSON-RPC body, a batch by the union, so a refusal is an HTTP `403` with `WWW-Authenticate: Bearer error="insufficient_scope"` naming every scope the operation requires, followed, for a 2025-11-25 request, by the scopes the token already holds, since that revision's clients re-authorize with the challenge alone; a `401` names the operation's scopes or the basic set. Every method the server handles under either revision is classified as guarded or unguarded for a stated reason, and a test fails on a handled method left unclassified; the catalogues, the 2025-11-25 handshake, `server/discover`, `subscriptions/listen` and an app's UI resource are unguarded. Implications are a deployer's map, followed transitively (`{ 'tasks:admin': ['tasks:write'], 'tasks:write': ['tasks:read'] }`), compared in `src/oauth2/scopes.ts`. `scopes_supported` is `oauth.scopes` without `offline_access`, which grants nothing on this resource and is never advertised, challenged or required. Judging scopes needs `scope` in the introspection response: a token whose response omits it holds none.

### A deployer may list each caller only what its scopes satisfy, and what it is not listed is unknown to it.

With `scopes.filterLists`, the middleware hands the token's expanded scopes to `createServer` as `grantedScopes`, and the server built for the request registers only the tools, apps and views they satisfy and reads prompts through a view holding only the prompts they satisfy. A call to an operation the caller is not listed passes the middleware and is answered as an unknown name, never a `403` that would confirm it exists; the framework's own text, workflows included, names nothing the caller is not listed. `HttpServer` checks that each request's server was built for its granted scopes and refuses `start()` when the callback ignores them; the lists and the views are `private` (see the protocol record), and `grantedScopes` with a `public` cache is refused. It suits an authorization server that grants every scope a user holds at sign-in, since a client never steps up to an operation it is not shown, and is off by default.

### Protected Resource Metadata names the upstream issuer, and the server serves no authorization server metadata.

`authorization_servers` holds the `issuer` of the metadata `OAuthService` discovers at `oauth.authServerUrl`, exactly as declared, since a client compares it character for character (RFC 8414 §3.3); until discovery succeeds the route answers `503` with `Retry-After`. `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` are not served on the MCP origin; `GET /oauth/authorize`, `POST /oauth/token` and `POST /oauth/register` remain for a client configured with them by hand, forwarding to the endpoints the discovered metadata advertises when each is an absolute `https:` URL, or `http:` where a plain-HTTP authorization server is allowed, and answering `404` otherwise; no metadata advertises them.

### Discovery reads the OpenID Connect document first, then the RFC 8414 one.

`OAuthService` reads `{issuer}/.well-known/openid-configuration`, and when the authorization server answers it without a usable document (a `4xx`, a redirect, which is not followed, a `204`, a body that is not JSON, or JSON with no `issuer`) it reads the RFC 8414 document, the suffix inserted before the issuer's path, validating the `issuer` in either. A server error, a timeout or a network failure means the server is unavailable, not that the document is absent, and a document naming another issuer is a mismatch; neither is retried at another URL. Revision 2026-07-28 names the RFC 8414 form the default, and an authorization server may publish either.

### Under a path prefix the server is one resource by default, and the base path is a resource of its own only by option.

`HttpServer` answers at `${baseUrl}/mcp` and at the base path, and serves at the origin root the Protected Resource Metadata of each resource it accepts, so every `401` points at a document naming a resource whose tokens it accepts. By default that is `oauth.resourceUri` alone, for both endpoints: the bare prefix URL often names a sibling API, whose tokens must not pass here and which a deployment may use as its backend. `basePathResource` declares the base path a resource of its own, for a client configured with it: its `401` points at a document naming `baseUrl`, the URL that client connected to (RFC 9728 §3.3), tokens bound to `baseUrl` are accepted, and a backend resource equal to it is refused at construction.

### In production the authorization server is reached over HTTPS unless the deployer allows plain HTTP by name.

`HttpServer` with `isProduction` refuses an `oauth.authServerUrl` that is not `https:`, and its OAuth proxies use only `https:` endpoints. `allowPlainHttpAuthorizationServer` allows plain HTTP for an authorization server behind the deployer's own TLS and keeps every other production default; turning production off to reach one would also drop HSTS, admit loopback origins past the origin check when `corsOrigins` lists none, and put the error message in a `500`.

### Pre-registration and Client ID Metadata Documents are what the guides present; Dynamic Client Registration is deprecated.

`POST /oauth/register` forwards a registration and logs the deprecation each time; no metadata advertises it, and it stays while the specification keeps Dynamic Client Registration. The `cimd` extension serves a Client ID Metadata Document on the MCP origin, an identity for a client the deployer operates there; nothing in the framework reads it, and it is kept as a published export with a use the specification allows.

### A client without a user obtains its token at the authorization server.

No route issues a token or adds the server's own client credentials to a request it forwards; a machine client registers at the authorization server with the client-credentials grant and its own credentials. In OAuth mode every server declares `io.modelcontextprotocol/oauth-client-credentials` under `capabilities.extensions`, through the seam's `declareClientCredentialsExtension`. Its token is validated like any other, and its principal is its `client_id`.

### `OAuthService` is the resource server's client of its authorization server, and nothing more.

It discovers, introspects, revokes and exchanges tokens for the backend, with the client authentication those need; it runs no sign-in flow and keeps no token store, since a stateless endpoint has no session to key one by. Migration `001 create_oauth_sessions` stays, as migrations are append-only, and nothing in the framework reads or writes the table.

### The server never forwards the client's token to the backend.

A tool or app reaches the backend with a token issued for the backend: by RFC 8693 token exchange at the discovered issuer (`oauth.backend: { resource?, audience?, scope? }`, `src/oauth2/token-exchange.ts`), or through the deployer's `backendToken` function for any other grant; `HttpServer` in OAuth mode refuses to construct with neither or both. A `resource` or `audience` identifying this server, after RFC 3986 normalisation or as `oauth.clientId`, is refused at construction, and a returned token equal to the client's is refused by digest, so passthrough cannot be configured. The exchange runs lazily, through the `getAccessToken` handed to `createServer`, and only a `Bearer` access token is accepted; an OAuth error throws `BackendTokenExchangeError` naming its code, and an unreachable authorization server `AuthorizationServerUnavailableError`. Backend tokens are cached per process by principal and client-token digest, at most 1000, until `expires_in` less 30 seconds (60 seconds without one), with concurrent callers sharing one exchange and no failure cached. The authorization server must cap the backend token at what the subject is entitled to, since the configured `scope` is requested for every caller.

### A token is accepted only when introspection says active, its `aud` names this server, and its `iss`, when present, is the discovered issuer.

The issuer is compared with the one discovered, character for character, and one issuer is trusted; a response without `iss` is judged by its audience, since the discovered issuer's own endpoint answered over an authenticated connection. The audience is compared with `oauth.resourceUri` as a parsed URL, so the case of scheme and host, a default port or a trailing slash do not matter. An inactive token or a mismatch is a `401` whose challenge names `error="invalid_token"`, a mismatch logged as `IssuerMismatchError` or `AudienceMismatchError` and cached as inactive. Only a `200` introspection response decides a token; a network failure, a timeout, any other status, a `401`/`403` on the server's own credentials, a `429` or a malformed body is `AuthorizationServerUnavailableError`, answered `503` `temporarily_unavailable` with `Retry-After`, never cached. Results are cached by the token's SHA-256 digest (`src/oauth2/token-identity.ts`) for up to 60 seconds and never past `exp`; an access token in the query string is refused.

### One limiter covers every route but `/health`, after authentication, keyed by principal or address.

On `/mcp` authentication introspects and attaches the principal, the limiter runs, then the step answering `401` or `403`; elsewhere the limiter is mounted application-wide, and a test fails on a route answering without it. The principal is the introspection's `sub`, else its `client_id`, else the token's digest: a principal and an address may each make 1000 requests per 15 minutes, constants in `src/mcp/middleware/rate-limit.ts`. Per-user limits and state partitions need `sub` from the authorization server; behind a reverse proxy the deployer sets Express's `trust proxy` on `HttpServer.app`.

### An HTTP extension neither answers nor observes a request on an MCP path.

`HttpServer` registers the MCP transport route, authentication and handler, before the extension routers, and it answers every request on an MCP path (`/mcp`, or under a path prefix `${prefix}/mcp` and the prefix itself) or passes an error on, so no extension route or middleware is reached by one; Express tries routes in registration order, and an extension registered first would answer in place of the `401` challenge and the refusal of an `access_token` query parameter. The extension routers sit after the built-in OAuth and status routers, which they cannot mask, and before the error handlers, which an error an extension route throws reaches. The order is stated in [HTTP extensions](../guides/10-extensions/extensions-http.md#mount-ordering-and-isolation-guarantees).

### Every request is authenticated, limited and judged on its own.

The endpoint keeps no session: each request's token is introspected through the cache, counted against its principal and judged against its operation, and its tools reach the backend with a backend token for that principal and token. Cross-request state is reached through a handle bound to the principal that created it (see the protocol record).

### `src/oauth2-ref` is an unpublished teaching reference, equal to the production service in signatures only.

It is untyped JavaScript, outside the TypeScript build, the tarball, the exports map and coverage, beside the production service it explains. Its suite, `__tests__/lib/oauth2-interchangeability.spec.ts`, checks method names and arities, and nothing more: it validates no token, discovers only an RFC 8414 document at a URL appended to the issuer, has no default resource, and still stores tokens by MCP session in `oauth_sessions`, so its comments say it is no replacement and `HttpServer` must not be given it.

## Rejected

- A proxy issuer on the MCP origin, or redirecting its well-known URLs upstream: the upstream issuer names itself in every token and response, so a validating client rejects either.
- A token route for machine clients, even with client authentication: a client that can authenticate can ask the authorization server itself.
- Removing the registration proxy or the `cimd` extension before the specification drops registration: a configured client breaks for no gain.
- Middleware an extension places in front of the MCP endpoint, by mounting its router first: a deployer's extension could answer for the endpoint or read every request's token by accident, such as a page served at `/` under a path prefix.
- Exempting the `401` challenge and Protected Resource Metadata from the address limit: they would be unlimited for any caller, and the challenge is where a flood of invalid tokens lands; an address at its limit gets `429` with `Retry-After` in their place until the window ends, while a request with an active token from it is counted against its principal.
- Requiring `iss` in introspection, or comparing it with `oauth.authServerUrl` as configured: many servers omit it, and discovery tolerates a trailing slash the configured string would refuse.
- Limiting before authentication by address, keying on the raw token, or 100 per principal: users behind one NAT share a limit, invalid tokens escape it, and an assistant's normal use hits it.
- Scope implication by naming convention, or any-of lists per operation: the vocabulary is the authorization server's, and a challenge cannot say "one of these".
- Judging scopes in the tool pipeline, or declaring them in one map on `HttpServer`: a tool error inside a `200` is no step-up signal, and a map drifts from the operations it guards.
- Filtering lists by default, or answering a hidden operation with `403`: users granted the minimal set would never step up, and a `403` reveals what is hidden.
- `scopes_supported` as every declared scope: every user would be asked for everything up front.
- An opt-out that forwards the client's token, a check only at call time, an eager exchange in the middleware, or a cache keyed by principal alone: the first ships a MUST NOT, and the others cost a broken start, needless exchanges, or a broader token reused for a narrower one.
- Accepting tokens bound to the bare prefix URL by default: it often names a sibling API, and a deployment whose backend is that API would stop starting.
- Falling back to RFC 8414 after a server error or a timeout: the authorization server is unavailable, and asking it twice only doubles the wait.
- Relocating, deleting, or behaviour-testing `src/oauth2-ref`: it explains this repository's service beside it, at a cost proportional to a reader.

## Left open

- Dynamic Client Registration's proxy: reopens on 2027-07-28 and goes once a published revision removes registration.
- Third-party authorization through URL-mode elicitation: reopens when a tool needs a user's token for a service other than the backend; it needs a client per provider, a connect route that checks the signed-in `sub`, and an encrypted store by principal and provider.
- A per-user stored grant for the backend, the server running its own authorization-code flow for the backend audience: reopens when a deployer's backend sits behind a different authorization server, as the third-party case above; behind the same one, exchange needs no second consent and no stored refresh token.
- A durable or shared backend-token store: reopens if an authorization server's exchange rate limits are seen to bind; until then a token any request can obtain again buys one exchange per process, at the cost of a credential at rest and a database hop on every call.
- Enterprise-Managed Authorization: asks nothing new of a resource server; reopens to advertise it when a deployment's authorization server accepts ID-JAGs through the jwt-bearer grant.
- DPoP: reopens when SEP-1932 is accepted, DPoP reaches Beta, and the authorization server issues bound tokens.
- More than one trusted issuer: reopens when a deployment's authorization server introspects tokens of several issuers.
- Remembering introspection failures, as discovery does: reopens if failures are seen to overload a recovering authorization server.
- Several backends, a check of the exchanged token's audience, or per-tool downscoping: reopen when a deployer's tools reach two backends, an authorization server maps a backend onto this server's audience, or a backend's scopes are finer than the server's.
- Middleware in front of the MCP endpoint as a named `HttpServer` option: reopens when a deployer needs to observe or refuse MCP requests before the transport answers them.
- Guarding `resources/read`: reopens when a deployer serves guarded content as a resource.
- Judging scopes beside the operation: reopens when the SDK's transport can carry an HTTP status from inside a handler.
- Promoting `src/oauth2-ref` to real traffic or publication: it must first be typed under the strict config and covered by behavioural conformance tests.

## References

`src/mcp/http-server.ts`, `src/mcp/scope-enforcement.ts`, `src/mcp/middleware/`, `src/oauth2/`, `src/extensions/cimd.ts`, `src/oauth2-ref/`; `__tests__/lib/mcp/scope-enforcement.spec.ts`, `__tests__/lib/mcp/scope-filtered-lists.spec.ts`, `__tests__/lib/mcp/token-validation.spec.ts`, `__tests__/lib/mcp/backend-tokens.spec.ts`, `__tests__/lib/mcp/machine-clients.spec.ts`, `__tests__/lib/mcp/rate-limiting.spec.ts`, `__tests__/lib/mcp/extensions/http-extension-isolation.spec.ts`, `__tests__/lib/mcp/authorization-server-discovery.spec.ts`, `__tests__/lib/mcp/authorization-discovery-flow.spec.ts`, `__tests__/lib/mcp/token-checks.spec.ts`, `__tests__/lib/oauth2-interchangeability.spec.ts`.
