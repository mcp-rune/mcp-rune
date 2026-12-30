# Protocol

**Status:** Accepted · **Decision log:** #497

## Context

The framework speaks MCP through the SDK's 2.x packages (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`) and the MCP Apps package, and serves revisions 2026-07-28 and 2025-11-25. Revision 2026-07-28 has no handshake and no session: every request carries its version and the client's capabilities, `server/discover` is mandatory, and a server asks for input through a result that requires it. Of the hosts checked, Claude Code and Claude's hosted connectors negotiate 2026-07-28; VS Code and Cursor speak 2025-11-25 only, and ChatGPT publishes no newer revision. This record states how the framework reaches the SDK, which protocol types it owns, how one endpoint serves both revisions, and how a tool call runs.

## Decisions

### One Node module imports the SDK, and the view bundles have a seam of their own.

`src/mcp/protocol/index.ts` imports the SDK and the Apps server helpers and offers a typed function, written in framework types, for each thing the framework does with the protocol; it re-exports no SDK type, and a need it does not meet is met by a new function there. The views run in the host's iframe and are inlined by Vite, so `src/mcp/apps/shared/apps-client.js` re-exports the Apps client names they use, and nothing else in `src` imports the `@modelcontextprotocol/` scope. A lint rule refuses the scope elsewhere, `@typescript-eslint/explicit-module-boundary-types` holds every export of the seam to declared types, and two tests read what lint cannot: every import under `src`, dynamic and type-only included, and the emitted declarations of every public subpath.

### The framework declares the public protocol types.

`src/mcp/protocol/protocol-definitions.ts` imports no SDK package and declares `ToolResult` and its content blocks, `ToolAnnotations`, `ToolNotification`, `McpServerHandle`, `ProtocolTransport`, `McpServerRequest`, `ProtocolEra`, `ClientIdentity`, the input-required types and the rest a public signature holds, each exported by name from a public subpath; compile-time checks in the seam prove each fits the SDK type it stands for. `McpServerHandle` is structural (`connect`, `close`), and `assertServerHandle` refuses, at registration, a handle that is neither one `createServer` built nor an SDK `McpServer`. `ToolResult.structuredContent` stays an object, though the SDK types it `unknown` for 2026-07-28: every envelope the framework answers is one, and a 2025-11-25 client receives the same.

### A tool describes itself and its result.

`BaseTool` declares a `title`, `static icons` and an `outputSchema`, which the seam compiles once with the SDK's validator; the SDK lists it and answers a complete result that does not validate with an error result. `structuredResponse` returns the value as `structuredContent` and its serialized JSON as the one text block, since several hosts show the model only one of them. The data tools serve every model through one tool, so each output schema is per tool with a per-model union inside: a record's schema comes from `ModelLayer.recordSchema`, each attribute typed by its kind's `jsonSchema` of the wire value, nullable, none required, extra properties allowed; a value its kind contradicts fails `find_records` with an error result naming the model, the attribute and the kind.

### No tool acts as another user, and none takes an argument it does not declare.

A call reaches the records its token reaches: no tool takes an argument naming a user to act as, and the data layer's request options carry none, so only the deployer's backend, judging the token, decides what a caller may reach. The seam builds every tool's input schema as a strict object, so a call naming an undeclared argument is refused before the tool runs or the backend is reached, rather than run as another call with it dropped.

### One stateless endpoint serves both revisions, judged per request.

The HTTP server answers through the SDK's per-request handler (`createMcpHandler` with `legacy: 'stateless'`): a 2026-07-28 request takes the modern path, a 2025-11-25 one is served statelessly by the same factory, `GET` and `DELETE` answer `405`, and a session id is ignored; stdio serves both through `serveStdio`, where the opening message fixes the connection's revision. `HttpServer` runs origin check, authentication, rate limiter and the `401`/`403` step before the handler, and calls its `createServer` option per request with `{ transport, era, client, principal, getAccessToken }`; `sessionId` stays on that request as a deprecated `never`, to be removed before 1.0.0. A 2025-11-25 request over HTTP carries no client capabilities, since only its `initialize`, served by a server of its own, declared them. `server/discover` lists 2026-07-28 only, the revision a client may name in its next envelope; on 2026-07-28 the lists and discover carry the `cache` option of `createServer`, five minutes and `private` by default; an app's view is read `public` for the same lifetime, since it is the same bundle for every caller, and `private` in a server built for a caller's `grantedScopes`, since whether a caller may read it then depends on its token. The conformance suite runs each revision against one server with its own baseline, each admitted failure naming its reason.

### A read stops when its call is cancelled or its client disconnects, and a call that has started writing runs to completion.

The SDK aborts a request's signal when a 2026-07-28 client aborts the call's stream, when a client over stdio sends `notifications/cancelled`, and when the HTTP connection carrying the call closes. The seam hands that signal to tools and app handlers, `ToolRegistry` hands it to the data layer factory as `DataLayerFactoryContext.signal`, and the default adapter passes it to the deployer's API client as `RequestOptions.signal` on reads only: `get`, and a search sent as `POST` through `dispatchRead`. Once a call has dispatched a write through its data layer, its later reads take the signal no more, since aborting a write the backend received, or a read between two writes, could leave the operation half done with the client unable to tell whether it landed. A signal the caller passes in a read's options is combined with the request's, so either aborts the read.

### A client's trace context gives the tool's span its trace id and parent, marked sampled, and the client's sampled flag is not obeyed.

A well-formed `traceparent` in a request's `_meta` (W3C Trace Context: lowercase hex, neither id all zeros) gives the tool's span the client's trace id and parent and marks it sampled; one that is not well formed is ignored, and the span starts a trace of its own. Under the default sampler every call is recorded either way; under a parent-based ratio sampler (`parentbased_traceidratio`) a call carrying the header is recorded whatever the ratio; under a plain trace-id ratio sampler (`traceidratio`) the trace id the client names decides. A sampler is set only through `OTEL_TRACES_SAMPLER`, since `initTracing` takes none.

### State that outlives a request lives at process scope, by principal and handle.

A selection, collected form data, or state a tool-flow extension keeps is stored once per process under the principal that created it and reached through a handle the server mints (128 random bits) and the client passes back as a tool argument; never by session id, never on a server instance. The selection store, held by the `AppRegistry`, and the form-data store, held by the Center-of-Control extension, sit behind interfaces whose in-memory default a multi-process deployment replaces; an entry lapses 30 minutes after its last write, a principal holds 100 at most, a selection 10,000 ids, and another principal's handle is answered as an unknown one. The principal comes from the request scope the HTTP server binds, never from what a server factory forwards; token mode and stdio keep one partition. `createServer` validates a set of registries and applies its tool-flow extensions once per process, and `start()` builds one server before listening, so a refused configuration never listens.

### A tool asks for input with an input-required result, whose state the seam seals.

`BaseTool.requireInput(requests, state)` returns the result, and on the retry `inputResponse(key, schema)` reads a validated answer and `requestState()` the state; only tools ask, and sampling and roots are not offered. The seam seals every state with the SDK's `createRequestStateCodec`: HMAC-SHA256 over the state, ten minutes of life, and a binding to the principal, the tool and a SHA-256 digest of the canonical arguments; the state is signed, not encrypted, so a tool puts no secret in it. A state that fails any check is refused before the tool runs with `-32602` and the SDK's fixed message; within its ten minutes it replays on the same call by the same principal, so a tool that must consume it once records that itself. The key is `requestState: { key }` on `HttpServer` and `StdioServer`, 32 bytes at least, the same on every process; without it each process draws its own and `HttpServer` warns, and rotating it fails the input requests in flight once. `BaseTool.canAsk(mode)` reports what the caller's capabilities allow: a 2026-07-28 client over either transport and a 2025-11-25 client over stdio, through the SDK's legacy shim, can be asked; a 2025-11-25 client over HTTP cannot, and a tool that asks it answers an error result naming the `elicitation` capability.

### Which bundled tool asks

Only `create_model` asks: when the data layer refuses a create with `MissingRequiredFieldsError` and `canAsk('form')` holds, it asks for every missing field in one form from `ModelLayer.formFor`, and its `completeArgs` merges the answers before the first interceptor, so every hook and check sees them as arguments. It asks only when one flat form holds them all: no association, JSON, binary, free array or deployer kind, no attribute declared `secret`, at most 64 fields; otherwise it answers an error result naming every missing field. The form-strategy tools and the model-form app stay the path for guided and complex models, since a form carries no sections, associations, nested values or progress.

### App tools run outside the interceptor pipeline.

Tools registered through `ToolRegistry` run logging, the deployer's interceptors and error handling (`src/mcp/tools/interceptors.ts`, `tool-pipeline.ts`); app tools run a fixed logging and error wrapper.

### Logging is declared on 2026-07-28 servers because tools emit log messages.

A tool sends a log message through `ToolHandlerExtra.sendNotification`, so a server built for 2026-07-28 declares `logging`, and a message reaches the client only when its request names a level in `_meta`; a 2025-11-25 server declares none, and the framework offers no `logging/setLevel`. `./tools` exports `LoggingLevel` and `LoggingMessageNotification`; elicitation forms are not deprecated.

## Rejected

- SDK types re-exported under framework names: the declaration still names the SDK package.
- One output schema per model, through a tool per model and verb, or required attributes in a record schema: `tools/list` would multiply by the model count, and `fields` selects a subset.
- Sending list-change notifications: a server is built for one request or one stdio connection with its tools, prompts and resources fixed, so nothing changes for a notification to announce, and the seam advertises `listChanged: false` for the tools and resources it registers.
- Resources beyond the apps' views: the framework models none; a deployer who needs them builds its own SDK `McpServer`, registers the registries on it, and returns it from the `createServer` option.
- Obeying the client's sampled flag: a client sending it off would stop the server recording its calls.
- A span link to the client's trace in place of a parent: the tracing backend would not show the tool's work inside the client's trace.
- Serving 2026-07-28 only: most hosts speak only 2025-11-25.
- Keeping a tool's request state behind a handle instead of sealing it: every process would need the shared store a shared key avoids.
- Eliciting every missing field, or replacing the form-strategy walk with forms: a flat form cannot carry them, and a partial one leaves the create refused after the user answered.
- Dropping an undeclared argument silently: the tool would run a call other than the one asked for.
- A wrap or observe hook on `ToolFlowExtensionContext`: a second interception vocabulary beside the pipeline.

## Left open

- Logging, deprecated in 2026-07-28: kept until its earliest removal, in the first revision on or after 2027-07-28; when a revision removes it, the declaration and the message path go together and tools log to stderr or tracing.
- Skills, Server Cards and Events, as extensions at Beta: Skills reopens at Stable, since it would let the framework serve domain knowledge and prompt guides as skills.
- Tasks, for long-running `analysis_ingest`: reopens when a revision moves Tasks into the core specification, or when an ingest outlasts a host's tool-call timeout; it needs a durable task store by principal shared across processes.
- Dropping 2025-11-25: reopens once VS Code, Cursor and ChatGPT negotiate 2026-07-28 by default.
- A sessionful 2025-11-25 leg over HTTP, for asking those clients for input: reopens when a deployer needs it, routing `isLegacyRequest` traffic to a session transport per principal.
- Encrypting the request state: reopens when a tool needs state the user must not read, with AES-256-GCM in the seam.
- A key ring for the request-state key: reopens when a deployer must rotate without failing requests in flight; the seam tries each key and seals with the first.
- Cancellation from a 2025-11-25 client over HTTP, which sends `notifications/cancelled` as a request of its own that a stateless endpoint cannot tie to the call, so its read stops only when the call's connection closes: reopens with the sessionful 2025-11-25 leg.
- The resource-not-found code for a 2025-11-25 client, which the SDK answers `-32602` where that revision names `-32002`, and which the seam could remap only by recognising the SDK's message: reopens when the SDK answers by revision, or a client depends on `-32002`.
- An `interceptors` option on `AppRegistry` running app tools through `wrapToolHandler`: reopens when a consumer needs to intercept app tool calls.

## References

`src/mcp/protocol/`, `src/mcp/http-server.ts`, `src/mcp/stdio-server.ts`, `src/mcp/server-factory.ts`, `src/mcp/request-state.ts`, `src/mcp/tools/base-tool.ts`, `src/mcp/apps/shared/apps-client.js`; `__tests__/lint/protocol-seam.spec.ts`, `__tests__/lint/public-types.spec.ts`, `__tests__/lib/mcp/input-required.spec.ts`, `__tests__/lib/mcp/tool-surface.spec.ts`, `__tests__/lib/mcp/cancellation.spec.ts`, `__tests__/lib/mcp/resource-not-found.spec.ts`, `__tests__/conformance/`.
