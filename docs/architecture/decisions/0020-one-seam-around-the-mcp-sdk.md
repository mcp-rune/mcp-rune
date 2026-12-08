# 0020. Reach the MCP SDK through one seam, and declare the public protocol types in the framework

- Status: Accepted
- Date: 2026-12-08
- Related: #427, epic #406, #407, [ADR-0005](0005-runtime-integration-facades.md), [ADR-0019](0019-resource-server-authorization.md)

## Context

The framework speaks MCP through the TypeScript SDK (`@modelcontextprotocol/sdk`) and the MCP Apps package (`@modelcontextprotocol/ext-apps`). Ten server modules imported the SDK and the Apps server helpers directly, eight view modules imported the Apps client, and the prompt and completion handlers were registered on the SDK's low-level server through untyped casts, behind a dynamic import of their request schemas. The public API exposed SDK types: `ToolResult` was the SDK's `CallToolResult`, `ToolAnnotations` the SDK's, `createServer` returned the SDK's `McpServer` class, which `HttpServer`, `StdioServer` and both registries took, `ToolHandlerExtra.sendNotification` took the SDK's `ServerNotification`, and `HttpServer.sessions` held the SDK's Streamable HTTP transport class.

The SDK's 2.x line is a different set of packages (`server`, `core`, `node` and adapters), not a new version of `@modelcontextprotocol/sdk`, and the Apps package moves to a 2.x line too (#407). In that state, moving packages changes the public API at every import site and in every deployer's code that names one of those types.

## Decision

**One Node module imports the SDK and the Apps server helpers: `src/mcp/protocol/index.ts`.** Everything else under `src` imports it. It offers a typed function for each thing the framework does with the protocol: build a server, register a tool, an app tool and an app resource, declare the prompt capabilities, answer `prompts/list`, `prompts/get` and `completion/complete`, observe the client's initialization, and run a tool's input schema through the SDK's `tools/list` serialization. Each handler is written in the framework's terms; the request schema it pairs with lives in the seam, so the registration is checked by the SDK's own typed overloads instead of a cast. The seam also re-exports the Streamable HTTP and stdio transport classes, which only the HTTP and stdio servers construct.

**What passes through the seam.** Functions whose signatures use only framework types, the transport classes, and the Apps resource MIME type. The seam re-exports no SDK type. A function that needs something new from the SDK is added to the seam; no other file imports the package to get it.

**The public protocol types are declared by the framework, in `src/mcp/protocol/protocol-definitions.ts`, which imports no SDK package.** `ToolResult`, `ToolContent` and its blocks (text, image, audio, resource link, embedded resource), `ToolAnnotations`, `ToolNotification` (progress and log message), `McpServerHandle`, `ProtocolTransport` and `HttpSessionTransport`. Each is structurally what revision 2025-11-25 puts on the wire, so a deployer's literal typed against the SDK type-checks against it unchanged. Public modules import these from the definitions file, never from the seam. The seam maps each onto the SDK type it stands for, and compile-time checks at its foot prove the fit in both directions where both directions matter (a result the framework returns is a valid SDK result; an SDK result a deployer already builds is a valid framework result; an SDK server and transport fit the handle and the session transport).

**The server handle is a structural interface over the SDK server.** `McpServerHandle` has `connect(transport)` and `close()`, the two calls a deployer makes on a server built by `createServer`. At runtime the handle is the SDK's server object; the seam reads it back as one. Since any object with those two methods type-checks as a handle, the seam's `assertServerHandle` refuses, at the start of `ToolRegistry.registerTools`, `AppRegistry.registerTools` and `AppRegistry.registerResources`, a handle that is neither one `createServer` built nor an SDK `McpServer`, with a message naming those two. This keeps every existing test and every deployer passing its own SDK server to `registerTools` working, and keeps the SDK's wider surface out of the contract.

**The view bundles have their own, second seam: `src/mcp/apps/shared/apps-client.js`.** The views run in the host's iframe and are built by Vite, which inlines their imports into each single-file bundle; a Node module that imports the SDK's server side cannot be their import point. The browser seam re-exports the Apps client names the views use, and nothing else imports `@modelcontextprotocol/ext-apps` in `src`.

**Enforcement.** A `no-restricted-imports` rule in `eslint.config.js` refuses any package of the `@modelcontextprotocol/` scope outside the two seams, listed again in every scope that sets the rule; naming the whole scope covers the 2.x packages before they are installed. The test `only the protocol seam imports the MCP SDK packages` reads every script under `src` with TypeScript's import scanner, so it also catches dynamic and type-position imports the lint rule cannot see, and fails if a seam is renamed or emptied without the test following. The test `no public subpath exports a type declared by the MCP SDK` walks the built declarations from every `types` entry of `package.json`'s `exports` and fails on any reachable declaration that references the scope. It also reads the seam's own built declaration, reached or not, and fails on any SDK package it names beyond the exports listed above. A seam export whose type is left to inference can have the SDK's shape inlined into a public declaration with no specifier left to find, so `@typescript-eslint/explicit-module-boundary-types` is required on every file of `src/mcp/protocol/`.

**How the migration uses it.** Moving to the SDK's 2.x packages changes the seam's imports and the body of its functions; moving the Apps package changes the Apps imports of both seams. Their exported signatures stay, so the rest of `src` compiles unchanged. Where a 2.x type no longer fits a framework type, the compile-time checks in the seam fail, and the decision of whether the framework type changes (a public, versioned change) or the seam converts is taken there. The protocol handshake tests and the conformance baseline are what the migration is verified against, and they reach the SDK only through their own client fixture.

## Options considered

- **Re-export the SDK's types under framework names** (`export type { CallToolResult as ToolResult }`): rejected; the declaration still names the SDK package, so a 2.x move changes the public API through the alias.
- **Wrap the SDK server in a framework class** holding the SDK object privately: rejected for now; every method the registries call would need a forwarding method, the existing tests that read the SDK server's handlers through mocks would change, and the structural handle gives the same contract. It becomes the right shape if the 2.x server has no single object with `connect` and `close`.
- **One seam file for both the server and the views**: impossible, see above; the views import a browser package through a module Vite inlines.

## Consequences

- `createServer` returns an `McpServerHandle`, and code that used SDK methods on it (`registerTool`, `server.setRequestHandler`) no longer type-checks; registering through `ToolRegistry` and `AppRegistry` is the supported path. The CHANGELOG states what a consumer changes.
- `ToolHandlerExtra.sendNotification` takes a progress or a log-message notification, the two a tool sends during its call.
- `PromptRegistry.getPrompt` builds messages the framework does not model; the seam passes them to the SDK as built, the one conversion it does not check.
- Revisit when #407 is planned: if the 2.x line splits the server across objects, the handle becomes a framework class owned by the seam.
