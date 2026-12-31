# Extensions

Parts I to III happened inside the framework's seams. This part is about adding capability across those seams without forking. mcp-rune ships sensible defaults for everything (a JSON:API convention, an axios-based HTTP client, seven bundled MCP apps, three prompt strategies) and exposes a typed seam at each boundary so deployers can swap, extend or compose.

An extension is the right answer when the existing seams can host the new capability. Bypassing the seams to reach internal helpers is not an extension, it is a fork, and [the lint guard](../04-tools/the-three-layers.md#the-lint-guard) refuses it in the framework's own projection folders.

**Read in this order:**

1. This overview: the tiers, when to extend, how extensions compose and the conventions every seam follows.
2. [Extension recipes](./extension-recipes.md): the inverse map, "I want to do X, which seam does that?", with copy-pasteable starting points.
3. [Authoring extensions](./authoring-extensions.md): an end-to-end walkthrough of writing an extension from scratch.
4. [API extensions](./api-extensions.md): contribute MCP tools and `DataLayer` methods beyond pure CRUD.
5. [Tool-flow extensions](./tool-flow-extension.md): modify the MCP tool surface and the runtime context threaded into app tool handlers.
6. [HTTP extensions](./extensions-http.md): add routes and middleware beside the framework's OAuth, status and MCP transport endpoints.
7. [Writing a custom MCP app](./custom-app.md): build an additional MCP app, with the kind taxonomy, the renderer registry, the selection store and theming.

Reference material, the package's subpath imports and the PostgreSQL schema for the analysis layer, is in [chapter 11](../11-reference/).

## When should I extend?

Three checks before reaching for a seam:

1. **Is it a model-level concern?** Add it to the model: attributes, associations, validation, `api.endpoint`. Do not extend the framework to declare data.
2. **Is there a built-in already?** The framework ships `ModelService`, `jsonApiConvention`, an axios client, `customActionsExtension`, seven bundled apps, three prompt strategies, the kind registry and the OAuth2 service.
3. **Does the seam already exist?** The [recipes](./extension-recipes.md#which-seam) map intent to seam. If your concern is not there, the framework does not expose that surface: open an issue, since mcp-rune adds a seam when there is a real consumer and avoids speculative abstractions.

The surface has three tiers. Pick the tier that matches the layer your concern lives at:

<!-- illustration: extensibility-overview#tiers -->

```
   ┌────────────────────────────────────────────────────────────┐
   │  Tier 3 — HTTP & Transport                                 │
   │  HttpExtension · OAuthService                              │
   │  (express routes, middleware, RFC discovery)               │
   ├────────────────────────────────────────────────────────────┤
   │  Tier 2 — Tool & App Extensions                            │
   │  ApiExtension · ToolFlowExtension · AppDefinition          │
   │  BasePrompt · custom BaseTool                              │
   │  (extend the MCP surface itself: tools, apps, prompts)     │
   ├────────────────────────────────────────────────────────────┤
   │  Tier 1 — Core Adapters                                    │
   │  DataLayer · ApiClient · BaseConvention · SearchRequestShaper    │
   │  Kinds (KindDescriptor + KindRenderHint)                   │
   │  (data path: HTTP → normalize → CRUD → projection)         │
   └────────────────────────────────────────────────────────────┘
                              │
                              ▼  composition (bottom-up)
       Tier 1 powers Tier 2; Tier 2 powers Tier 3.
       A Tier 3 extension may rely on Tier 2 surfaces;
       a Tier 2 extension consumes Tier 1 through DataLayer.
```

Tier 1 is where wire-format and HTTP plumbing lives: swap it when the backend's shape does not match the defaults. Tier 2 shapes the MCP surface: add tools, apps, prompts or summary strategies. Tier 3 holds HTTP-level concerns: webhooks, custom OAuth endpoints, health probes.

## The three tiers

### Core adapters

The data path: HTTP transport, response normalization, model-aware CRUD, projection layer. Each step is a swappable seam.

| Surface | What it owns | Guide |
| --- | --- | --- |
| **`ApiClient`** | HTTP verbs (`get/post/put/patch/delete`) against URLs. Auth header injection, transport choice (axios, fetch, gRPC bridge). | [Custom API Client](../06-the-three-layers-up-close/api-client.md) |
| **`BaseConvention`** | Wire-format specifics: request payload wrapping, association resolution, list normalization, error parsing. The HAL/JSON:API/your-flavor logic. | [Custom API Convention](../06-the-three-layers-up-close/api-convention.md) |
| **`DataLayer`** | Model-aware CRUD over the API client + convention combo. The seam every tool, prompt, and app talks to. | [DataLayer](../06-the-three-layers-up-close/data-layer.md) |
| **`SearchRequestShaper`** | Filter shaping: turn `filters: { author_id: 7 }` into Ransack `q[author_id_eq]=7` or Elasticsearch `term: { author_id: 7 }`. | [Custom Search Adapter](../06-the-three-layers-up-close/search-request-shaper.md) |
| **Kinds (`KindDescriptor` + `KindRenderHint`)** | Attribute taxonomy: parse/serialize/toInput/fromInput/describe/validate. Drives forms, prompts, summaries, and display. Extend via `AppRegistry({ kinds })`. | [Attribute Kinds](../02-the-model/attributes-and-kinds.md) |

The composition is `DataLayer ← ModelService ← (ApiClient, BaseConvention)`. For text search and typeahead, the `search` extension ships a `SearchEnabledDataLayer` decorator that composes a `SearchService` and implements `searchNormalized`, `lookupNormalized` and `groupSearchNormalized` on the `DataLayer` interface; `ToolRegistry` wraps the factory output automatically, and the apps use that data layer. Kinds are orthogonal: they describe attribute values, not transport.

> **Projection-layer rule.** An extension's tools are handed the bound `DataLayer`, and its apps `context.dataLayer`, with no raw API client; the framework holds its own projection code to the same rule with [the lint guard](../04-tools/the-three-layers.md#the-lint-guard).

### Tool and app extensions

Where the framework's tool surface and runtime context get extended.

| Surface | What it owns | Guide |
| --- | --- | --- |
| **`ApiExtension`** | New MCP tools tied to the model layer (custom verbs like publish/archive, bulk ops, RPC). Optionally contribute `ModelService` mixins and `SummaryStrategy`s for `analysis_ingest`. | [API Extensions](./api-extensions.md) · [Summary Strategies](../09-retrieval-and-graphrag/summary-strategies.md) · [Authoring Extensions](./authoring-extensions.md) |
| **`ToolFlowExtension`** | The tool/app pipeline: register additional app tools, flip form submit mode (`direct` ↔ `collect`), thread state into handlers via `provideContext`. | [Tool Flow Extension](./tool-flow-extension.md) |
| **MCP Apps (`AppDefinition`)** | New iframe widgets beyond the seven bundled apps (calendars, dashboards, bulk-edit grids, printable artifacts). | [Custom MCP App](./custom-app.md) · [MCP Apps guide](../05-apps/mcp-apps-arch.md) |
| **Prompts (`BasePrompt`, strategies)** | Domain-specific prompts: which model, which sections, which validation, which strategy (stateless / hybrid / stateful). | [Prompt Creation](../03-the-prompt/prompt-creation.md) · [Stateful Strategies](../03-the-prompt/stateful.md) · [Prompt Derivation Framework](../03-the-prompt/prompt-derivation.md) |
| **Custom tools (`ToolClass`)** | Tools beyond CRUD/search/prompt: domain workflows, batch operations, anything model-agnostic. | [Tool Creation](../04-tools/tool-creation.md) |

`ApiExtension` extends the model layer (new tools, new `ModelService` methods) and `ToolFlowExtension` extends the tool runtime (intercepting submission, threading context): different lifetime, different shape.

### HTTP and transport

Routes, middleware and auth, below the MCP protocol.

| Surface | What it owns | Guide |
| --- | --- | --- |
| **`HttpExtension`** | Express routes and route-scoped middleware beside `/oauth/*`, `/health` and `/mcp`, never in front of them. Built-in example: CIMD client metadata. | [Extensions](./extensions-http.md) · [Authoring Extensions](./authoring-extensions.md) |
| **`OAuthService`** | Authorization server discovery, token introspection, token exchange, audience validation per RFC 8707. | [OAuth 2.0 Discovery Flow](../07-auth-and-transport/oauth2-discovery.md) |

`HttpExtension` is the only place to add an HTTP route inside the same process as your MCP server, so the boundary stays auditable.

For "I want to do X, which seam?", start at the [extension recipes](./extension-recipes.md#which-seam), which owns that map. When your scenario is not there, change the **model**, not the framework: the model layer is where most customization lives.

## Composing extensions

Multiple extensions coexist in one server:

- **`HttpExtension`s** are keyed by user-chosen names in the `extensions` map. Every extension's router is mounted under the one `pathPrefix` the `HttpServer` was given. Two extensions that register the same path conflict, and the first registered answers; where the extensions sit among the built-in routes is in [Mount ordering and isolation guarantees](./extensions-http.md#mount-ordering-and-isolation-guarantees). See [Authoring Extensions](./authoring-extensions.md) for the assembly contract.
- **`ApiExtension`s** are keyed in `apiExtensions` on `ToolRegistry`. They contribute MCP tools and `ModelService` mixins; tool names must be unique, mixins are merged in registration order.
- **`ToolFlowExtension`s** are keyed in `toolFlowExtensions` on the server factory. They register app tools and can call `setFormSubmitMode` and `provideContext`. If two extensions set the submit mode, last-write-wins — typically you compose Center-of-Control with auxiliary extensions, not with each other. See [Tool Flow Extension](./tool-flow-extension.md).
- **`provideContext`** is additive. Two extensions can each contribute a context key as long as the keys differ. The context bag is passed to every app tool's `handleToolCall`.

Boot-time checks are loud and early on purpose: an `HttpExtension` that declares `requires: ['oauth']` on a host without an `OAuthService` refuses to start, and `createServer` throws when `toolFlowExtensions` are given without an `appRegistry`.

## Conventions

Every seam follows the same shape:

1. **Typed interface or base class.** The contract is in the codebase (`DataLayer`, `BaseConvention`, `ToolFlowExtension`, `ApiClient`, `KindDescriptor`).
2. **Single registration point.** No discovery, auto-loading or plugin scanning: you pass your extension to the relevant registry.
3. **Opt-in capabilities.** An `HttpExtension` declares what it needs (`requires: ['oauth']`) and the host validates it at boot. An `ApiExtension` has no capability to require, so a non-empty `requires` makes the `ToolRegistry` throw at boot. A `ToolFlowExtension` carries the field, and `createServer` does not read it.
4. **Composable, not subsumed.** Composition adds methods to context bags, prepends to lists or layers decorators, never inheritance chains. The Center-of-Control extension does not subclass `ToolRegistry`; it threads an `AppFormDataStore` into the context.

If a seam's shape feels wrong, open an issue with a concrete code sample: it is probably misnamed, missing a method, or scoped wrongly.

## Stability and peer dependencies

The extension seams are stable: `HttpExtension`, `ApiExtension`, `ToolFlowExtension` and their context types, the `ModelService` mixin contract (`dispatch`, `buildPayload`, `endpointResolver`, `apiClient`, `models`), `AppDefinition`, and the built-in `cimdExtension`, `customActionsExtension` and `centerOfControlExtension`. A change that breaks a stable seam ships only in a major release and is listed under `### BREAKING` in the [CHANGELOG](../../../CHANGELOG.md). A surface that follows a draft or just-introduced upstream contract is tagged `@experimental` and may change in a minor release. A new context member or `requires` capability is added in a minor release. The [stability tiers](../11-reference/subpath-imports.md#stability-tiers) name each subpath's tier, and the policy takes effect at the 1.0.0 release.

If you publish an extension as a separate package, declare a `peerDependencies` range on the version you built against:

```json
{
  "peerDependencies": {
    "@mcp-rune/mcp-rune": "^0.108.0"
  }
}
```
