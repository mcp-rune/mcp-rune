# Extension Recipes

mcp-rune ships three extension surfaces (`HttpExtension`, `ApiExtension`, `ToolFlowExtension`) and several seams that are plain configuration (`DataLayer`, `BaseConvention`, `SearchRequestShaper`, attribute kinds). This page is the inverse map: "I want to do **X**, which seam does that?" Find the row, then follow it to a recipe below or to the guide that owns the topic.

## Which seam

| What you want | Pick |
| --- | --- |
| Add an ISBN attribute kind | [Attribute Kinds](../02-the-model/attributes-and-kinds.md): declare `'string:isbn'` in `AppRegistry({ kinds })`. |
| Render `boolean` as a toggle instead of a checkbox | [Attribute Kinds](../02-the-model/attributes-and-kinds.md): a DOM-only `registerKindRenderer` override. |
| My API is not JSON:API | [Custom API Convention](../06-the-three-layers-up-close/api-convention.md), [recipe](#swap-the-response-parsing-convention-for-one-model). |
| My API takes filters as Rails Ransack `q[field_eq]` | [Custom Search Adapter](../06-the-three-layers-up-close/search-request-shaper.md). |
| Sign requests, use mTLS, or route per tenant on every call | [Custom API Client](../06-the-three-layers-up-close/api-client.md). |
| Stub the API for integration tests | [DataLayer: in-memory stub](../06-the-three-layers-up-close/data-layer.md#in-memory-stub-for-tests). |
| Add a `publish` or `archive` non-CRUD action to a model | [recipe](#add-a-non-crud-verb-to-a-model-publish-archive), [API Extensions](./api-extensions.md). |
| Add a custom MCP tool unrelated to a model | [recipe](#add-a-custom-mcp-tool-unrelated-to-a-model), [Tool Creation](../04-tools/tool-creation.md). |
| Change what `analysis_ingest` writes as the page summary | [recipe](#add-a-new-way-to-summarize-a-page-of-records-for-analysis_ingest), [Summary Strategies](../09-retrieval-and-graphrag/summary-strategies.md). |
| Approve every write through Slack before it hits the API | [recipe](#stage-a-write-for-human-review-before-submitting-to-the-api), [Tool Flow Extension](./tool-flow-extension.md). |
| Add a `/health/detailed` HTTP endpoint | [recipe](#add-an-http-route-inside-the-same-process), [HTTP extensions](./extensions-http.md). |
| Ship an integration that touches several surfaces | [recipe](#add-a-feature-that-touches-more-than-one-surface-a-book-import-integration). |
| Show a shelf of books by reading status | [Custom MCP App](./custom-app.md). |
| Customize the layout of the generic create form | [Model Form Customization](../05-apps/model-form.md): no extension, just `static fieldsets`. |
| Add a multi-section guided prompt for a complex model | [Stateful Strategies](../03-the-prompt/stateful.md). |
| Wire OAuth2 for remote MCP clients | [OAuth 2.0 Discovery Flow](../07-auth-and-transport/oauth2-discovery.md). |
| Generate prompt docs from model attributes | [Prompt Derivation Framework](../03-the-prompt/prompt-derivation.md). |

When nothing here fits, change the **model**, not the framework: the model layer is where most customization lives.

---

## Add a non-CRUD verb to a model (publish, archive)

Use the built-in `customActionsExtension`. Declare per-model verbs in the model's `extensions` bag; the framework exposes them as a single `model_action` MCP tool, and a `ModelService` mixin adds one `action(model, name, options?)` method that the tool calls.

```ts file=src/models/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune'
import type { AttributeDefinition } from '@mcp-rune/mcp-rune/models'
import { customActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

export class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override attributes: Record<string, AttributeDefinition> = {
    title: { type: 'string', required: true },
    notes: { type: 'text' }
  }
  static override extensions = {
    'custom-actions': customActionsConfig({
      actions: {
        publish: { path: ':id/publish' },
        archive: { path: ':id/archive' }
      }
    })
  }
}
```

```js file=src/models/book.js
import { BaseModel } from '@mcp-rune/mcp-rune'
import { customActionsConfig } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

export class Book extends BaseModel {
  static api = { endpoint: 'books' }
  static attributes = {
    title: { type: 'string', required: true },
    notes: { type: 'text' }
  }
  static extensions = {
    'custom-actions': customActionsConfig({
      actions: {
        publish: { path: ':id/publish' },
        archive: { path: ':id/archive' }
      }
    })
  }
}
```

Register the extension on `ToolRegistry`:

```ts file=src/registry-custom-actions.ts check=skip reason=scaffold
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'
import { customActionsExtension } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

const registry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient,
  apiExtensions: {
    'custom-actions': customActionsExtension()
  }
})
```

```js file=src/registry-custom-actions.js
import { DATA_TOOL_CLASSES, ToolRegistry } from '@mcp-rune/mcp-rune/tools'
import { customActionsExtension } from '@mcp-rune/mcp-rune/api-extensions/custom-actions'

const registry = new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: MODEL_CLASSES,
  createApiClient,
  apiExtensions: {
    'custom-actions': customActionsExtension()
  }
})
```

Custom verbs reach into `ModelService` to share HTTP dispatch, payload building and endpoint resolution, and the `ApiExtension` boundary gives them typed access to those primitives without exposing the rest of the registry. Full reference: [API Extensions](./api-extensions.md#the-custom-actions-extension). Source: [`custom-actions.ts`](../../../src/mcp/data-layer/api-extensions/custom-actions/custom-actions.ts).

---

## Add a custom MCP tool unrelated to a model

When a tool isn't a CRUD operation on one of your models — a workflow helper, a one-off report generator, a domain calculation — write a `BaseTool` subclass and contribute it via `ApiExtension.registerTool`.

The code below imports `zod`, which a scaffolded project does not install. Add it to your own dependencies, at the range mcp-rune uses:

```bash
npm install "zod@^4.4.2"
```

```ts file=src/tools/audit-tool.ts
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'
import { BaseTool, type ToolResult } from '@mcp-rune/mcp-rune/tools'
import { z } from 'zod'

class AuditRecentTool extends BaseTool {
  override get name() {
    return 'audit_recent'
  }
  override get baseDescription() {
    return 'Return the last N audit log entries.'
  }
  override get inputSchema() {
    return { limit: z.number().int().min(1).max(100).default(20) }
  }
  override async execute(args: { limit: number }): Promise<ToolResult> {
    const entries = await this.dataLayer!.dispatch('GET', `audit?limit=${args.limit}`)
    return { content: [{ type: 'text', text: JSON.stringify(entries) }] }
  }
}

export const auditExtension: ApiExtension = {
  register(ctx) {
    ctx.registerTool('audit_recent', AuditRecentTool)
  }
}
```

```js file=src/tools/audit-tool.js
import { BaseTool } from '@mcp-rune/mcp-rune/tools'
import { z } from 'zod'

class AuditRecentTool extends BaseTool {
  get name() {
    return 'audit_recent'
  }
  get baseDescription() {
    return 'Return the last N audit log entries.'
  }
  get inputSchema() {
    return { limit: z.number().int().min(1).max(100).default(20) }
  }
  async execute(args) {
    const entries = await this.dataLayer.dispatch('GET', `audit?limit=${args.limit}`)
    return { content: [{ type: 'text', text: JSON.stringify(entries) }] }
  }
}

export const auditExtension = {
  register(ctx) {
    ctx.registerTool('audit_recent', AuditRecentTool)
  }
}
```

Custom tools go through the same auth pipeline, interceptor chain and tracing wrapper as core tools. Registering through an extension keeps them opt-in and gives the contribution an owner key for collision diagnostics. Full references: [Tool Creation](../04-tools/tool-creation.md) for the `BaseTool` contract, [API Extensions](./api-extensions.md) for the registration shape.

---

## Add an HTTP route inside the same process

When you need to expose a route alongside `/oauth/*`, `/health`, and `/mcp` — a webhook receiver, a debug endpoint, a richer health probe — write an `HttpExtension`. The framework hands you a pre-mounted Express `Router` and a narrowed context object.

```ts file=src/extensions/whoami-extension.ts
import type { HttpExtension } from '@mcp-rune/mcp-rune/extensions'

export function whoamiExtension(): HttpExtension {
  return {
    register(ctx) {
      ctx.router.get('/whoami', (_req, res) => {
        res.json({
          server: ctx.mcpName,
          baseUrl: ctx.baseUrl,
          oauthMode: ctx.oauth !== null
        })
      })
    }
  }
}
```

```js file=src/extensions/whoami-extension.js
export function whoamiExtension() {
  return {
    register(ctx) {
      ctx.router.get('/whoami', (_req, res) => {
        res.json({
          server: ctx.mcpName,
          baseUrl: ctx.baseUrl,
          oauthMode: ctx.oauth !== null
        })
      })
    }
  }
}
```

Wire it on the `HttpServer` of `src/servers/remote.ts`, imported after `.env` is loaded as the file's other imports are:

```ts file=src/servers/remote.ts check=scaffold
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')
const { whoamiExtension } = await import('../extensions/whoami-extension.js')

const port = config.transport.remote.port
const baseUrl = config.transport.remote.baseUrl ?? `http://localhost:${port}`
const isProduction = config.runtime.environment === 'production'

const server = new HttpServer({
  port,
  baseUrl,
  pathPrefix: config.transport.remote.pathPrefix,
  oauth: createOAuthService({ redirectUri: `${baseUrl}/oauth/callback` }),
  mcp: mcpConfig,
  isProduction,
  corsOrigins: config.http.corsOrigins,
  extensions: {
    whoami: whoamiExtension()
  }
})

server.start().catch((err: Error) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

```js file=src/servers/remote.js
#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import dotenv from 'dotenv'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

dotenv.config({ path: path.join(__dirname, '../..', '.env'), quiet: true })

const { HttpServer } = await import('@mcp-rune/mcp-rune/server')
const { config, createOAuthService, mcpConfig } = await import('../config.js')
const { whoamiExtension } = await import('../extensions/whoami-extension.js')

const port = config.transport.remote.port
const baseUrl = config.transport.remote.baseUrl ?? `http://localhost:${port}`
const isProduction = config.runtime.environment === 'production'

const server = new HttpServer({
  port,
  baseUrl,
  pathPrefix: config.transport.remote.pathPrefix,
  oauth: createOAuthService({ redirectUri: `${baseUrl}/oauth/callback` }),
  mcp: mcpConfig,
  isProduction,
  corsOrigins: config.http.corsOrigins,
  extensions: {
    whoami: whoamiExtension()
  }
})

server.start().catch((err) => {
  console.error('Server startup failed:', err.stack ?? err.message)
  process.exit(1)
})
```

The extension owns its `Router` but cannot mutate global middleware, error handlers or the MCP transport, and a route it registers on `/mcp` is never reached, so it can break its own routes and not the host. Full reference: [HTTP extensions](./extensions-http.md#mount-ordering-and-isolation-guarantees). Worked example with capabilities: the built-in [CIMD extension](../../../src/extensions/cimd.ts).

---

## Stage a write for human review before submitting to the API

For human-in-the-loop flows ("collect → review → confirm → submit"), opt into the built-in `centerOfControlExtension`. It flips the form `submitMode` to `'collect'`, registers `collect_form_data` / `get_form_data` tools, and threads its `AppFormDataStore` into the app-tool context. Call `centerOfControlExtension()` once, at the composition root: the store lives as long as the extension, so the form data collected in one request is found by the request that submits it, by the `formDataId` `collect_form_data` answered, and only for the principal that collected it. In `src/config.ts`, build it beside the registries and add the `toolFlowExtensions` line to the `createServerFactory` call in the `mcpConfig` declaration:

```ts file=src/config.ts check=scaffold
import { centerOfControlExtension } from '@mcp-rune/mcp-rune/extensions/center-of-control'

// Built once, at the composition root, outside the per-request callback.
const centerOfControl = centerOfControlExtension()

export const mcpConfig = {
  name: SERVER_NAME,
  promptRegistry,
  closeDatabase,

  createServer(request: McpServerRequest) {
    return createServerFactory({
      name: SERVER_NAME,
      version: SERVER_VERSION,
      ...request,
      toolRegistry,
      promptRegistry,
      appRegistry,
      toolFlowExtensions: { centerOfControl }
    })
  }
}
```

```js file=src/config.js
import { centerOfControlExtension } from '@mcp-rune/mcp-rune/extensions/center-of-control'

// Built once, at the composition root, outside the per-request callback.
const centerOfControl = centerOfControlExtension()

export const mcpConfig = {
  name: SERVER_NAME,
  promptRegistry,
  closeDatabase,

  createServer(request) {
    return createServerFactory({
      name: SERVER_NAME,
      version: SERVER_VERSION,
      ...request,
      toolRegistry,
      promptRegistry,
      appRegistry,
      toolFlowExtensions: { centerOfControl }
    })
  }
}
```

The flow becomes: user fills the form → clicks Done → iframe calls `collect_form_data` → store stages the payload → LLM calls `get_form_data` to display a summary → LLM calls `create_model` / `update_model` on user confirmation.

To write a similar approval flow against a different review surface (Slack, an internal queue, an email loop), follow the same shape: a `ToolFlowExtension` that calls `setFormSubmitMode('collect')`, registers a `request_approval`-style tool, and uses `defineContextKey` to share its store with handlers.

The flow mutates the tool surface (new app tools) and the runtime context (the store passed to every app handler) in one unit, which is why it is a `ToolFlowExtension`: the store does not belong on `ModelService`, and the flow is transport-agnostic. Full reference: [Tool Flow Extension](./tool-flow-extension.md). Worked example: [`center-of-control.ts`](../../../src/extensions/center-of-control.ts).

---

## Add a new way to summarize a page of records for `analysis_ingest`

`analysis_ingest` writes one memory per page using a `SummaryStrategy`. Nine strategies ship built-in (`distribution`, `coverage`, `anomaly`, `temporal`, `entity-extraction`, `relationship-coverage`, `concept-touch`, `rule-violation`, `semantic-cluster`). Contribute a new one through `ApiExtension.registerSummaryStrategy` — strategies are deterministic pure functions over the records array.

```ts file=src/extensions/reading-narrative-strategy.ts
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'
import type { SummaryStrategy } from '@mcp-rune/mcp-rune/api-extensions'

const readingNarrativeStrategy: SummaryStrategy = {
  name: 'reading-narrative',
  description: 'Prose summary tuned for book records: reading status, rating, page count.',
  appliesTo: (input) => input.model === 'book',
  generate: (input) => ({
    finding: `Page ${input.page}: ${input.records.length} books tracked.`,
    metadata: { page: input.page, model: input.model }
  })
}

export const readingNarrativeExtension: ApiExtension = {
  register(ctx) {
    ctx.registerSummaryStrategy(readingNarrativeStrategy)
  }
}
```

```js file=src/extensions/reading-narrative-strategy.js
const readingNarrativeStrategy = {
  name: 'reading-narrative',
  description: 'Prose summary tuned for book records: reading status, rating, page count.',
  appliesTo: (input) => input.model === 'book',
  generate: (input) => ({
    finding: `Page ${input.page}: ${input.records.length} books tracked.`,
    metadata: { page: input.page, model: input.model }
  })
}

export const readingNarrativeExtension = {
  register(ctx) {
    ctx.registerSummaryStrategy(readingNarrativeStrategy)
  }
}
```

Callers then select the strategy with `analysis_ingest(summary_strategy: 'reading-narrative')` or in `summary_strategies: ['reading-narrative', 'distribution']`. Strategy names are globally unique across built-ins and extensions, and a collision throws at boot with both contributor keys in the error. Full reference: [Summary Strategies](../09-retrieval-and-graphrag/summary-strategies.md). The built-ins live under [`src/mcp/analysis-layer/summary-strategies/`](../../../src/mcp/analysis-layer/summary-strategies/).

---

## Swap the response-parsing convention for one model

If your API doesn't follow JSON:API — different envelope shape, different association resolution, different error format — implement `BaseConvention` and attach it per model. No extension is needed; this is a plain model-config field. The example reads records from an `_embedded` envelope.

```ts file=src/conventions/hypermedia-convention.ts
import type { ErrorResponse, NormalizedListResponse } from '@mcp-rune/mcp-rune/api-conventions'
import { BaseConvention } from '@mcp-rune/mcp-rune/api-conventions'

export class HypermediaConvention extends BaseConvention {
  override normalizeListResponse(
    response: Record<string, unknown> | unknown[],
    options: { page: number; perPage: number }
  ): NormalizedListResponse {
    const embedded = (response as { _embedded?: Record<string, unknown[]> })._embedded ?? {}
    const records = (Object.values(embedded)[0] ?? []) as Record<string, unknown>[]
    return {
      records,
      pagination: { page: options.page, per_page: options.perPage, total: records.length }
    }
  }

  override parseErrorResponse(response: ErrorResponse): string[] {
    const data = response.data as { message?: string } | undefined
    return data?.message ? [data.message] : super.parseErrorResponse(response)
  }
  // ...full surface in api-convention.md
}
```

```js file=src/conventions/hypermedia-convention.js
import { BaseConvention } from '@mcp-rune/mcp-rune/api-conventions'

export class HypermediaConvention extends BaseConvention {
  normalizeListResponse(response, options) {
    const embedded = response._embedded ?? {}
    const records = Object.values(embedded)[0] ?? []
    return {
      records,
      pagination: { page: options.page, per_page: options.perPage, total: records.length }
    }
  }

  parseErrorResponse(response) {
    return response.data?.message ? [response.data.message] : super.parseErrorResponse(response)
  }
  // ...full surface in api-convention.md
}
```

```ts file=src/models/author.ts
import { BaseModel } from '@mcp-rune/mcp-rune'
import type { AttributeDefinition } from '@mcp-rune/mcp-rune/models'
import { HypermediaConvention } from '../conventions/hypermedia-convention.js'

export class Author extends BaseModel {
  static override api = {
    endpoint: 'authors',
    convention: new HypermediaConvention()
  }
  static override attributes: Record<string, AttributeDefinition> = {
    name: { type: 'string', required: true }
  }
}
```

```js file=src/models/author.js
import { BaseModel } from '@mcp-rune/mcp-rune'
import { HypermediaConvention } from '../conventions/hypermedia-convention.js'

export class Author extends BaseModel {
  static api = {
    endpoint: 'authors',
    convention: new HypermediaConvention()
  }
  static attributes = { name: { type: 'string', required: true } }
}
```

Conventions are model-level configuration, not registry-wide behavior: two models with different upstream APIs each pick their own, and the framework dispatches on the model being acted on. Full reference: [Custom API Convention](../06-the-three-layers-up-close/api-convention.md).

---

## Add a feature that touches more than one surface (a book-import integration)

A book-import integration might need a `ModelService` mixin (an `ApiExtension`), a `/webhooks/book-import` route (an `HttpExtension`) and a review app tool in `'collect'` submit mode (a `ToolFlowExtension`). Co-locate the three in one `<feature>-integration.ts` file, export them as `<feature><Surface>Extension` siblings, and wire each into its own config map: `apiExtensions` on `ToolRegistry`, `toolFlowExtensions` on `createServer`, `extensions` on `HttpServer`. Three lines of wiring keep "what is registered on this server" answerable from the call sites. Full convention and a worked example: [Authoring Extensions](./authoring-extensions.md#co-locating-a-multi-surface-extension).

---

**See also:**

- [Extensibility Overview](./extensibility.md): the tiers and the conventions every extension follows.
- [Authoring Extensions](./authoring-extensions.md): the assembly contract shared by `HttpExtension` and `ApiExtension`.
- [HTTP extensions](./extensions-http.md), [API Extensions](./api-extensions.md), [Tool Flow Extension](./tool-flow-extension.md): the three typed extension surfaces.
