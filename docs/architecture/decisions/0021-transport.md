# 0021. Serve revisions 2026-07-28 and 2025-11-25 from one stateless endpoint, with state at process scope

- Status: Accepted
- Date: 2026-12-09
- Related: epic #407, #433, #434, #435, [ADR-0019](0019-resource-server-authorization.md), [ADR-0020](0020-one-seam-around-the-mcp-sdk.md)

## Context

Revision 2026-07-28 of the MCP specification has no `initialize` handshake and no session. Every request carries its protocol version and the client's capabilities, `server/discover` is mandatory, GET and DELETE on the endpoint, stream resumption, `ping`, `logging/setLevel`, `resources/subscribe` and every server-initiated request are gone, and a server asks the client for input through a result that requires it. Cross-request state is reached through handles the server mints and the client passes back as ordinary tool arguments (SEP-2567).

The framework's HTTP server was stateful. `HttpServer` built one server per session, a session manager held the sessions, a request handler owned POST, GET and DELETE and bound each session to its principal (ADR 0019), and state outside the protocol seam lived on a server instance: the selection store, the state a tool-flow extension keeps, and boot validation, which ran on every build (ADR 0020). A 2026-07-28 client had nothing to talk to: no `server/discover`, no `resultType`, no header checked against the body, no `subscriptions/listen`.

The SDK's 2.x packages serve both revisions. Its 1.x line stays on 2025-11-25 and gets fixes until at least 2027-01-27. Of the hosts checked on 2026-12-09, only Claude Code negotiates 2026-07-28 by default: VS Code and Cursor speak 2025-11-25 only, ChatGPT and Claude's hosted connectors publish no newer revision, and the MCP Inspector and the SDK's own client open with the 2025 handshake unless told otherwise.

No decision record owned the transport: ADR 0020 owns the SDK seam and ADR 0019 owns authorization, including session binding. This record is the transport's, and later transport decisions amend it.

## Decision

**One endpoint serves both revisions, judged per request, with no session.** The HTTP server answers each request through the SDK's per-request handler (`createMcpHandler`, with its default `legacy: 'stateless'`), which serves a 2026-07-28 request on the modern path and a 2025-11-25 request statelessly from the same server factory. Revision 2025-11-25 allows a server that issues no session id and answers GET and DELETE with `405`, so a 2025 client is served within its revision. The stdio server serves both through the SDK's stdio entry (`serveStdio`, with its default `legacy: 'serve'`), where the opening exchange fixes each connection's revision. The session manager and the session binding of ADR 0019 go; their stateless equivalent is that every request is authenticated and judged on its own, and state is reached only through a handle bound to its principal.

**Cross-request state lives at process scope, partitioned by principal and addressed by handle.** A selection, collected form data, or any state a tool-flow extension keeps between calls is stored once per process, under the principal that created it, and reached through a handle the server mints and the client passes back as a tool argument. It is never keyed by a session id and never kept on a server instance, since a server instance lives for one request.

The framework's own state follows that rule. The selection store is held by the `AppRegistry` and the form-data store by the Center-of-Control extension, each built once at the composition root, behind an interface whose in-memory default a multi-process deployment replaces with shared storage. A handle is 128 random bits, base64url; an entry expires 30 minutes after its last write, a principal holds at most 100 entries, oldest dropped first, and a selection at most 10,000 IDs, the limits being constants in the store, as the rate limits are (ADR 0019). A handle another principal presents is answered exactly as an unknown one. The principal reaches the stores from the request scope, bound by the HTTP server from what authentication resolved, never from what a deployer's server factory forwards: a factory that dropped it would put every OAuth caller in one partition. Token mode and stdio serve one caller and keep one partition.

**Validation and tool-flow extensions run once per process, before the server listens.** `createServer` validates a set of registries and applies its tool-flow extensions the first time it sees the set, and remembers the context the extensions provide for every later build; a refused set is not remembered. `HttpServer.start()` and `StdioServer.start()` build one server before they listen or read stdin, so a configuration that boot validation refuses rejects `start()` and the process never listens, instead of failing each request.

### The transport as built

- **The seam builds the entries** (`src/mcp/protocol/index.ts`). `createHttpRequestHandler(build)` wraps `createMcpHandler(factory, { legacy: 'stateless' })` with `toNodeHandler`; `serveStdioConnection(build)` wraps `serveStdio(factory)`. Each calls `build` with the request's era (`modern` or `legacy`), the client it names, and, over HTTP, the auth the framework attached. The client is read from the request's envelope, or from the `initialize` that opens a 2025-11-25 exchange; over stdio, from the message that opened the connection. Over HTTP the request's token and principal travel as the SDK's `authInfo`, so the factory reads them per request without any state shared between requests.
- **`HttpServer` mounts the handler after its own middleware**: origin check, authentication, rate limiter, then the `/mcp` step that answers `401` or `403` (ADR 0019). It calls the handler with the parsed body and the request's token and principal. Its `createServer` option is called once per request with `{ transport, era, client, principal, getAccessToken }`, where `getAccessToken` returns that request's token. Shutdown closes the handler, which ends exchanges in flight and closes open `subscriptions/listen` streams with their final result. The `/sse` tombstone is gone.
- **The SDK answers the protocol edges.** On the modern path it checks `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` against the body (`400`, `-32020`), answers `server/discover`, stamps `resultType` and the server's identity on every result, and serves `subscriptions/listen`. GET and DELETE are answered `405`, and a session header is ignored on both paths.
- **`server/discover` lists 2026-07-28 only.** Its `supportedVersions` are the revisions a client may claim in the envelope of its next requests; a 2025-11-25 client never sends one, and opens with `initialize` instead, which the same endpoint answers. Listing 2025-11-25 there would invite a client to send an envelope the modern path refuses. The SDK's discover handler lists only the modern revisions for that reason, and the framework keeps it.
- **Logging follows the revision.** A server built for a 2026-07-28 request declares `logging`, so a tool's log message reaches the client only when the request names a log level in `_meta`, as the revision requires. A server built for 2025-11-25 declares none, as before, so nothing a 2025-11-25 client did not ask for reaches it.
- **Observability is per request**: the log context, the error-tracking client context and the tracing context carry the client the request names, its era, its transport and its request id. There is no session id.
- **Conformance.** A stateless 2025-11-25 endpoint issues no session id, which the revision allows; the suite's `server-sse-multiple-streams` scenario needs one, and stands in the baseline with that reason.

**A tool's input request reaches a 2026-07-28 client over any transport, and a 2025-11-25 client over stdio only.** A stateless 2025 exchange over HTTP has no channel for a server-initiated request, so a 2025-11-25 client over HTTP gets an error result naming the capability the server cannot reach.

## Options considered

- **Serve 2026-07-28 only** (`legacy: 'reject'`): rejected while most hosts speak only 2025-11-25; a 2026-only server is unreachable from VS Code, Cursor and, as far as anything published shows, ChatGPT and Claude's hosted connectors.
- **Keep the sessionful 2025 transport beside a stateless 2026 handler** (`isLegacyRequest` routing to a session transport in front of a strict handler): rejected as the default. It keeps two state models, the session manager and the session binding for one revision only, and its one gain is pushing input requests to 2025 clients over HTTP, a feature the framework does not have.
- **Serve both revisions per request from one handler**: chosen. One factory and one state model serve both revisions, and nothing outlives a request but what the process holds by principal and handle.

## Consequences

- The seam's handshake- and session-shaped exports, `onClientInitialized`, `createHttpSessionTransport` and `createStdioTransport` (ADR 0020), are gone; the client identity each request carries and the per-request entries replace them. `HttpServer.sessions`, `SessionManager`, `SessionEntry` and `HttpSessionTransport` are removed, and the `/health` route no longer reports active sessions.
- Cache hints (`ttlMs`, `cacheScope`) are the SDK's defaults until the framework sets them, and a tool's input request is not yet served; both follow in later changes under epic #407.
- `server/discover` and `subscriptions/listen` are classified for scope enforcement, `initialize` and `ping` stay classified for 2025 traffic, the removed methods stay unhandled and unclassified, and the rate limiter's keys do not change (ADR 0019).
- A deployer that keeps state between calls stores it by principal and hands the client a handle; a deployment running several processes behind a load balancer shares that store between them.
- **Reopen to drop 2025-11-25** once VS Code, Cursor, ChatGPT and Claude's hosted connectors negotiate 2026-07-28 by default, and only while the SDK line in use still serves it until then.
- **Reopen to bring back a sessionful 2025 leg** if a deployer needs input requests from 2025 clients over HTTP. Done right, it routes `isLegacyRequest` traffic to a session transport per principal and every other request to the strict handler, and keeps session binding for that leg only.
