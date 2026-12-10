# Subpath Imports

mcp-rune ships as a single npm package but exposes its capabilities through **subpath imports** so you only pull what you need into a given file. Each entry below maps to a single concern — the imports are intentionally siloed so it's obvious where a symbol lives without a directory tour.

## Reference

```ts file=examples/subpath-imports-01.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import type { AttributeDefinition, AssociationConfig } from '@mcp-rune/mcp-rune/models'

import type { ApiClient, RequestOptions } from '@mcp-rune/mcp-rune/core'
import { loadConfig } from '@mcp-rune/mcp-rune/core'

import { StdioServer, HttpServer, createServer } from '@mcp-rune/mcp-rune/server'

import {
  BaseTool,
  ToolRegistry,
  DATA_TOOL_CLASSES,
  FORM_STRATEGY_TOOL_CLASSES
} from '@mcp-rune/mcp-rune/tools'
import { wrapToolHandler, loggingInterceptor, errorInterceptor } from '@mcp-rune/mcp-rune/tools'
import type { ToolInterceptor, ToolContext, ToolRegistryConfig } from '@mcp-rune/mcp-rune/tools'

import { createInMemoryDataLayer } from '@mcp-rune/mcp-rune/data-layer'
import type { DataLayer } from '@mcp-rune/mcp-rune/data-layer'
import { ModelService, EndpointResolver } from '@mcp-rune/mcp-rune/model-service'
import { jsonApiConvention, defaultConvention } from '@mcp-rune/mcp-rune/api-conventions'

import { BasePrompt, PromptContentBuilder, derivePromptSchema } from '@mcp-rune/mcp-rune/prompts'

import {
  AppRegistry,
  createDefaultAppRegistry,
  createFindModelApp,
  createShowModelApp,
  createPickModelApp
} from '@mcp-rune/mcp-rune/apps'

import { SearchService, SearchRequestShaper } from '@mcp-rune/mcp-rune/api-extensions/search'
import { customActionsExtension } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

import { DomainRegistry, WorkflowDefinition } from '@mcp-rune/mcp-rune/domain'

import { OAuthService } from '@mcp-rune/mcp-rune/oauth2'

import { cimdExtension } from '@mcp-rune/mcp-rune/extensions/cimd'
import { centerOfControlExtension } from '@mcp-rune/mcp-rune/extensions/center-of-control'

import { logger, tracing, errorTracking, vectorStorage } from '@mcp-rune/mcp-rune/runtime'
import { createPgvectorAdapter } from '@mcp-rune/mcp-rune/runtime/integrations/pgvector'

import { setPool, query } from '@mcp-rune/mcp-rune/db'
import { migrations } from '@mcp-rune/mcp-rune/db/migrations'
```

```js file=examples/subpath-imports-01.js
export {}
```

## Map by concern

| Subpath | Tier | What lives there |
| --- | --- | --- |
| `@mcp-rune/mcp-rune` | stable | The three base classes, `BaseModel`, `BasePrompt` and `BaseTool`, and the search config types `SearchConfig`, `QueryConfig`, `LookupConfig`. |
| `@mcp-rune/mcp-rune/core` | stable | Framework primitives — `ApiClient` + `ApiClientHttpError` (types), `Config`, `loadConfig`, `frameworkConfigSchema` (logging/runtime fragment to spread into your schema), env helpers, response helpers, startup tracker. **Does NOT contain `BaseModel`** — that moved to `/models`. |
| `@mcp-rune/mcp-rune/models` | stable | `BaseModel`; the kinds vocabulary — `getKind`, `kindOptsFrom`, `resolveInputType`, `registerKind`, `UnknownKindError`, `KnownKind`; `AttributeDefinition`, `AssociationConfig`; the boot validators (`validateRegistries`, `SchemaValidationError`); the 17 built-in kind descriptors. |
| `@mcp-rune/mcp-rune/server` | stable | `StdioServer`, `HttpServer`, `createServer` factory. |
| `@mcp-rune/mcp-rune/tools` | stable | `BaseTool`, `SaveModelBaseTool`, `ToolRegistry`, all five `*_TOOL_CLASSES` maps (`DATA_`, `FORM_STRATEGY_`, `ANALYSIS_`, `OPERATIONS_`, `DOMAIN_`) and their tool + family-base classes, interceptors, `wrapToolHandler`, types. |
| `@mcp-rune/mcp-rune/data-layer` | stable | `DataLayer` interface (type) + in-memory stub (`createInMemoryDataLayer`, `InMemoryDataLayer`); re-exports `ModelService` / `EndpointResolver` and the api-conventions; the typed error taxonomy `DataLayerError`, `RecordNotFoundError`, `ApiRequestError`, `translateApiError`. |
| `@mcp-rune/mcp-rune/model-service` | stable | `ModelService`, `EndpointResolver` — the default `DataLayer` adapter. |
| `@mcp-rune/mcp-rune/api-conventions` | stable | `BaseConvention`, `jsonApiConvention`, `defaultConvention`, `ErrorResponse` — the wire-format layer. |
| `@mcp-rune/mcp-rune/prompts` | stable | `BasePrompt`, `BasePromptRegistry`, `PromptContentBuilder`, `derivePromptSchema`, `validatePromptClass`. |
| `@mcp-rune/mcp-rune/apps` | stable | `AppRegistry`, `createDefaultAppRegistry`, generic app factories (`createFindModelApp`, `createShowModelApp`, `createPickModelApp`, `createMultiPickModelApp`, `createViewSelectionApp`, `createModelFormApp`, `createWorkflowPanelApp`). |
| `@mcp-rune/mcp-rune/apps/kind-renderers` | stable | DOM kind renderers (`getKindRenderer`, `registerKindRenderer`, `renderCellValue`, `helpers`) for custom-app authors. |
| `@mcp-rune/mcp-rune/api-extensions` | stable | `ApiExtension` contract; the summary-strategy authoring types `SummaryStrategy`, `SummaryInput`, `SummaryOutput`. |
| `@mcp-rune/mcp-rune/api-extensions/custom-actions` | stable | Built-in: per-model non-CRUD verbs (`customActionsExtension`, `customActionsConfig`, `ModelActionTool`). |
| `@mcp-rune/mcp-rune/api-extensions/search` | stable | Built-in: `SearchService`, `SearchRequestShaper`, `RailsSearchRequestShaper`, `SearchEnabledDataLayer`, `withSearchEnabledDataLayer`, the `search_records` + `get_filters_guide` tools; types `SearchGroup`, `SearchServiceOptions`. |
| `@mcp-rune/mcp-rune/domain` | stable | `DomainRegistry`, `InMemoryDomainAdapter`, `WorkflowDefinition`, `WorkflowRegistry`, `SemanticSearch`, business-rule types. |
| `@mcp-rune/mcp-rune/oauth2` | stable | `OAuthService` — issuance, introspection, revocation, refresh. |
| `@mcp-rune/mcp-rune/extensions` | stable | The `HttpExtension` and `ToolFlowExtension` contracts, `defineContextKey`; mount-order rules. |
| `@mcp-rune/mcp-rune/extensions/cimd` | stable | Built-in: Client ID Metadata Document. |
| `@mcp-rune/mcp-rune/extensions/center-of-control` | stable | Built-in: OAuth control-plane extension. |
| `@mcp-rune/mcp-rune/runtime` | stable | `logger`, `tracing`, `errorTracking`, `embeddings`, `vectorStorage`, `requestContext`, `toolOutputAdapters` facades (record-semantic and path queries live inside the `vectorStorage` facade). `tracing` needs `@langfuse/otel` 6, `@langfuse/tracing` 6 and `@opentelemetry/sdk-node` below 0.300, and `errorTracking` needs `@sentry/node`, installed by you and loaded only when their `init` call is given keys. |
| `@mcp-rune/mcp-rune/runtime/integrations/pgvector` | stable | `createPgvectorAdapter` — `VectorStorageAdapter` backed by Postgres + pgvector. |
| `@mcp-rune/mcp-rune/db` | stable | `getPool`, `setPool`, `query` — minimal PG client over a `pg.Pool` you construct (install `pg` yourself). |
| `@mcp-rune/mcp-rune/db/migrations` | stable | Versioned SQL migrations as a JS array plus the drift guards `getPendingMigrations`, `assertMigrationsCurrent`, `PendingMigrationsError` — feed to your migration runner. |

## Stability tiers

Every symbol the package exports sits in one of three tiers. The **Tier** column above gives each subpath's; the table below names the experimental symbols inside stable subpaths.

- **Stable.** Removing it, renaming it, or narrowing what it accepts or widening what it returns is a breaking change, made only in a major release and listed under **BREAKING** in [`CHANGELOG.md`](../../../CHANGELOG.md). A minor release only adds to it.
- **Experimental.** Tagged `@experimental` in its JSDoc, which editors show on hover. It may change or go in a minor release, never in a patch, and the change is listed under **BREAKING** in the changelog with what to do. A symbol is experimental only for a concrete reason to expect a break: it follows an upstream contract that is a draft or was just introduced, or it has no consumer yet and an open design question. Its reason is stated below.
- **Internal.** Everything `exports` does not reach, and, inside what it reaches, a member whose name starts with `_` or that is tagged `@internal`. It changes in any release without a note. No subpath is internal.

A stable symbol may name an experimental type: `ToolCallResult` is stable, and the `InputRequiredResult` it may hold is experimental.

| Experimental surface | Subpath | Symbols | Why |
| --- | --- | --- | --- |
| Asking the user for input | `@mcp-rune/mcp-rune/tools` | `InputRequiredResult`, `InputRequest`, `InputRequests`, `isInputRequiredResult`, `BaseTool.requireInput`, `BaseTool.elicit`, `BaseTool.inputResponse`, `BaseTool.requestState`, `ToolHandlerExtra.inputResponses`, `ToolHandlerExtra.requestState` | Follows the input-required results MCP revision 2026-07-28 introduced, which, of the hosts [ADR 0021](../../architecture/decisions/0021-transport.md) checked, only Claude Code speaks by default. A 2025-11-25 client over HTTP cannot be asked, and serving it through a sessionful leg is a fork that ADR leaves open. The elicitation field, schema, request and response types they carry are stable: they follow the form and URL elicitation of revision 2025-11-25. |
| Request-state sealing | `@mcp-rune/mcp-rune/server` | `RequestStateOptions` | The key of the `requestState` option of `HttpServer` and `StdioServer`, which seals the state a tool hands the client. It seals the state of the input-required results above, and the option holds one key: a key ring that rotates without failing the requests in flight is a fork ADR 0021 leaves open. |
| Cache hints | `@mcp-rune/mcp-rune/server` | `CacheHint`, `CacheScope` | The `cache` option of `createServer` follows `ttlMs` and `cacheScope`, which revision 2026-07-28 introduced, the revision only Claude Code speaks by default of the hosts ADR 0021 checked. |

### Moving between tiers

- A new export is stable unless it meets the experimental rule, and then it is tagged `@experimental` and added to the table above, with its reason, in the same change.
- An experimental symbol becomes stable in a minor release, when the contract it follows is final and has shipped in a host, or its design question is settled and it has a consumer: the tag and its row go, and the changelog says so.
- A stable symbol becomes experimental only in a major release, as a breaking change.
- A test reads both tables: it fails when a subpath of `exports` has no tier, when a symbol is tagged `@experimental` without a row here, and when a row names a symbol that is not tagged or that its subpath does not export.

## Why subpath imports

Importing from `@mcp-rune/mcp-rune` would pull every dependency (winston, openid-client, pg, transformers) into tree-shaking territory. Subpaths keep cold-start cost honest: a `StdioServer` with no analysis tools never loads `@huggingface/transformers`. Each subpath corresponds to a stable seam in the framework, so renaming or moving an internal file does not break consumers.

The full exports map is the authoritative source — see the `"exports"` field in `package.json`.
