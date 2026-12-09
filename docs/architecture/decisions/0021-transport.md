# 0021. Serve revisions 2026-07-28 and 2025-11-25 from one stateless endpoint, with state at process scope

- Status: Accepted
- Date: 2026-12-09
- Related: epic #407, #433, #434, #435, [ADR-0019](0019-resource-server-authorization.md), [ADR-0020](0020-one-seam-around-the-mcp-sdk.md)

## Context

Revision 2026-07-28 of the MCP specification has no `initialize` handshake and no session. Every request carries its protocol version and the client's capabilities, `server/discover` is mandatory, GET and DELETE on the endpoint, stream resumption, `ping`, `logging/setLevel`, `resources/subscribe` and every server-initiated request are gone, and a server asks the client for input through a result that requires it. Cross-request state is reached through handles the server mints and the client passes back as ordinary tool arguments (SEP-2567).

The framework's HTTP server is stateful. `HttpServer` (`src/mcp/http-server.ts`) builds one server per session, `src/mcp/session-manager.ts` holds the sessions, `src/mcp/middleware/mcp-handler.ts` owns POST, GET and DELETE and binds each session to its principal (ADR 0019), and state outside the protocol seam lives on a server instance: the selection store, the state a tool-flow extension keeps, and boot validation, which runs on every build (ADR 0020).

The SDK's 2.x packages serve both revisions. Its 1.x line stays on 2025-11-25 and gets fixes until at least 2027-01-27. Of the hosts checked on 2026-12-09, only Claude Code negotiates 2026-07-28 by default: VS Code and Cursor speak 2025-11-25 only, ChatGPT and Claude's hosted connectors publish no newer revision, and the MCP Inspector and the SDK's own client open with the 2025 handshake unless told otherwise.

No decision record owned the transport: ADR 0020 owns the SDK seam and ADR 0019 owns authorization, including session binding. This record is the transport's, and later transport decisions amend it.

## Decision

**One endpoint serves both revisions, judged per request, with no session.** The HTTP server answers each request through the SDK's per-request handler (`createMcpHandler`, with its default `legacy: 'stateless'`), which serves a 2026-07-28 request on the modern path and a 2025-11-25 request statelessly from the same server factory. Revision 2025-11-25 allows a server that issues no session id and answers GET and DELETE with `405`, so a 2025 client is served within its revision. The stdio server serves both through the SDK's stdio entry (`serveStdio`, with its default `legacy: 'serve'`), where the opening exchange fixes each connection's revision. The session manager and the session binding of ADR 0019 go; their stateless equivalent is that every request is authenticated and judged on its own, and state is reached only through a handle bound to its principal.

**Cross-request state lives at process scope, partitioned by principal and addressed by handle.** A selection, collected form data, or any state a tool-flow extension keeps between calls is stored once per process, under the principal that created it, and reached through a handle the server mints and the client passes back as a tool argument. It is never keyed by a session id and never kept on a server instance, since a server instance lives for one request.

The framework's own state follows that rule. The selection store is held by the `AppRegistry` and the form-data store by the Center-of-Control extension, each built once at the composition root, behind an interface whose in-memory default a multi-process deployment replaces with shared storage. A handle is 128 random bits, base64url; an entry expires 30 minutes after its last write, a principal holds at most 100 entries, oldest dropped first, and a selection at most 10,000 IDs, the limits being constants in the store, as the rate limits are (ADR 0019). A handle another principal presents is answered exactly as an unknown one. The principal reaches the stores from the request scope, bound by the HTTP server from what authentication resolved, never from what a deployer's server factory forwards: a factory that dropped it would put every OAuth caller in one partition. Token mode and stdio serve one caller and keep one partition.

**Validation and tool-flow extensions run once per process, before the server listens.** A configuration that boot validation refuses stops the process instead of failing each request.

**A tool's input request reaches a 2026-07-28 client over any transport, and a 2025-11-25 client over stdio only.** A stateless 2025 exchange over HTTP has no channel for a server-initiated request, so a 2025-11-25 client over HTTP gets an error result naming the capability the server cannot reach.

## Options considered

- **Serve 2026-07-28 only** (`legacy: 'reject'`): rejected while most hosts speak only 2025-11-25; a 2026-only server is unreachable from VS Code, Cursor and, as far as anything published shows, ChatGPT and Claude's hosted connectors.
- **Keep the sessionful 2025 transport beside a stateless 2026 handler** (`isLegacyRequest` routing to a session transport in front of a strict handler): rejected as the default. It keeps two state models, the session manager and the session binding for one revision only, and its one gain is pushing input requests to 2025 clients over HTTP, a feature the framework does not have.
- **Serve both revisions per request from one handler**: chosen. One factory and one state model serve both revisions, and nothing outlives a request but what the process holds by principal and handle.

## Consequences

- The move is staged: #433 moves the framework onto the SDK 2.x and Apps 2.x packages, still answering 2025-11-25 over the sessionful transport; #434 moves the selection and form stores to process scope; #435 replaces the sessionful HTTP transport with the per-request handler and removes sessions.
- The seam's handshake- and session-shaped exports, `onClientInitialized` and `createHttpSessionTransport` (ADR 0020), are replaced in #435 by the client identity each request carries and a per-request handler.
- `server/discover` and `subscriptions/listen` are classified for scope enforcement, `initialize` and `ping` stay classified for 2025 traffic, the removed methods stay unhandled and unclassified, and the rate limiter's keys do not change (ADR 0019).
- A deployer that keeps state between calls stores it by principal and hands the client a handle; a deployment running several processes behind a load balancer shares that store between them.
- **Reopen to drop 2025-11-25** once VS Code, Cursor, ChatGPT and Claude's hosted connectors negotiate 2026-07-28 by default, and only while the SDK line in use still serves it until then.
- **Reopen to bring back a sessionful 2025 leg** if a deployer needs input requests from 2025 clients over HTTP. Done right, it routes `isLegacyRequest` traffic to a session transport per principal and every other request to the strict handler, and keeps session binding for that leg only.
