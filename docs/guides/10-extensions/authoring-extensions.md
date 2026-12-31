# Authoring Extensions Guide

This guide walks through writing an extension from scratch. mcp-rune has two extension types, so pick the one whose lifetime matches your feature:

| Type | Lives in | Best for | Reference |
| --- | --- | --- | --- |
| **`HttpExtension`** | `@mcp-rune/mcp-rune/extensions` | HTTP routes and route-scoped middleware on top of `/oauth/*`, `/health` and `/mcp` | [HTTP extensions](./extensions-http.md), worked example [`cimd`](../../../src/extensions/cimd.ts) |
| **`ApiExtension`** | `@mcp-rune/mcp-rune/api-extensions` | MCP tools, `ModelService` mixins and per-model config that matter only when the extension is registered | [API extensions](./api-extensions.md), worked examples [`custom-actions`](../../../src/mcp/data-layer/api-extensions/custom-actions/custom-actions.ts) and [`search`](../../../src/mcp/data-layer/api-extensions/search/) |

Both follow the same authoring contract: a `requires?` capability declaration, a `register(ctx)` entrypoint, a narrowed context, explicit opt-in and no auto-registration. "What is running" is answerable by reading one call site, your `new HttpServer({...})` or `new ToolRegistry({...})`. A third type, `ToolFlowExtension`, has its own [guide](./tool-flow-extension.md). Its stability and the `peerDependencies` range to publish against are in [Stability and peer dependencies](./extensibility.md#stability-and-peer-dependencies).

This guide builds an `ApiExtension`, which has more moving parts (config slot, helper, reader, factory, mixin, tool). The `HttpExtension` version is a strict subset.

## The five pieces an `ApiExtension` ships

The built-in `custom-actions` and `search` extensions share one shape:

<!-- illustration: authoring-extensions#shape -->

```
your-extension/
├── types.ts         (1) Config type the extension consumes
├── capabilities.ts  (2) Typed helper + (3) typed reader
├── factory.ts       (4) Service factory (only if you contribute a service)
├── extension.ts     (5) MCP tools + the searchExtension()-style factory
└── index.ts             Public re-exports — one stable import path
```

| # | Piece | What it does | Example from `custom-actions` |
| --- | --- | --- | --- |
| 1 | **Config type** | The shape your per-model config takes | `interface CustomActionsConfig { actions: Record<string, ActionDefinition> }` |
| 2 | **Typed helper** (`xxxConfig`) | What model authors write in `extensions['xxx']`, for autocomplete and validation although the bag is `Record<string, unknown>` | `customActionsConfig({ actions: {...} })` |
| 3 | **Typed reader** (`getXxxConfig`) | What everyone else uses to read the slice; structural, tolerates absence | `getActionsConfig(modelConfig)` returns `CustomActionsConfig \| undefined` |
| 4 | **Service factory** (optional) | Centralizes construction of a long-lived service other code builds | `createSearchService(dataLayer, options?)`, called by `withSearchEnabledDataLayer` |
| 5 | **Extension factory** (`xxxExtension`) | Returns the `ApiExtension` object, which registers tools and mixins through the narrowed context | `customActionsExtension()` |

Pieces 1 to 3 are pure types and functions callable from anywhere, piece 4 is a construction helper, and piece 5 is what you register on `ToolRegistry`. The model-side slot is `BaseModel.extensions['xxx']`, read by piece 3 and written through piece 2.

## Extend `DataLayer` or compose privately

> **Projection-layer rule.** An extension's tools and apps are handed the bound `DataLayer` and no raw API client, and the framework holds its own projection code to the same rule with [the lint guard](../04-tools/the-three-layers.md#the-lint-guard).

- **Extend `DataLayer`** when projection-layer callers (several apps or tools) would share one method shape. Add the method to the interface, give base adapters a default (delegate or throw), and ship a decorator with the real implementation. The `search` extension is the example: it added `searchNormalized`, `lookupNormalized` and `groupSearchNormalized` to the interface and ships `SearchEnabledDataLayer` to implement them, so apps and tools never see `SearchService`.
- **Compose privately** when the capability is single-consumer or transport-level. `custom-actions` is this shape: it adds a `ModelService` mixin (`action()`) that its own tool calls on the `DataLayer` returned by `requireDataLayer()`, and adds nothing to the interface. The caller is your own extension code, so the projection-layer rule still holds.

## Step by step: a `bulk-actions` extension

The extension adds a `bulk_update_records` MCP tool that takes record IDs and an attributes patch and dispatches one PATCH to a bulk-update collection endpoint. Its per-model config is `{ endpoint: string }`, and it contributes a `ModelService` mixin `bulkUpdate(model, ids, attributes)`.

### 1. Create the directory

Use the layout above: `src/api-extensions/bulk-actions/` with `types.ts`, `capabilities.ts`, `extension.ts` and `index.ts`, no service factory. A smaller extension can live in one file, as `custom-actions.ts` does.

### 2. Define the config type: `types.ts`

```ts file=src/api-extensions/bulk-actions/types.ts
export interface BulkActionsConfig {
  /** Collection endpoint that accepts a PATCH with `{ ids, attributes }`. */
  endpoint: string
}
```

```js file=src/api-extensions/bulk-actions/types.js
/**
 * Per-model configuration for the bulk-actions extension.
 *
 * @typedef {Object} BulkActionsConfig
 * @property {string} endpoint Collection endpoint that accepts a PATCH with `{ ids, attributes }`.
 */
```

### 3. Typed helper and reader: `capabilities.ts`

```ts file=src/api-extensions/bulk-actions/capabilities.ts
import type { BulkActionsConfig } from './types.js'

/**
 * The minimal structural shape — accepting this instead of `ModelConfig`
 * means apps (which use `AppModelClass`) can call the same reader.
 */
export interface ModelWithExtensions {
  extensions?: Record<string, unknown>
}

export function bulkActionsConfig(config: BulkActionsConfig): BulkActionsConfig {
  return config
}

export function getBulkActionsConfig(model: ModelWithExtensions): BulkActionsConfig | undefined {
  return model.extensions?.['bulk-actions'] as BulkActionsConfig | undefined
}

export function getBulkUpdatableModelNames(models: Record<string, ModelWithExtensions>): string[] {
  return Object.entries(models)
    .filter(([, m]) => !!getBulkActionsConfig(m))
    .map(([name]) => name)
}
```

```js file=src/api-extensions/bulk-actions/capabilities.js
/**
 * In JavaScript the `xxxConfig()` helper is still useful as a JSDoc anchor.
 * Drop a `@type` import if your project uses checkJs, otherwise the runtime
 * shape is identical to the TS variant — config in, config out.
 */
export function bulkActionsConfig(config) {
  return config
}

export function getBulkActionsConfig(model) {
  return model.extensions?.['bulk-actions']
}

export function getBulkUpdatableModelNames(models) {
  return Object.entries(models)
    .filter(([, m]) => !!getBulkActionsConfig(m))
    .map(([name]) => name)
}
```

The `xxxConfig()` helper looks pointless because it is `(config) => config`, but it is a typed hook: `bulkActionsConfig({ endoint: '...' })` fails to compile on the typo, where a raw object slotted into an `unknown` would survive it.

### 4. The MCP tool and extension factory: `extension.ts`

The code below imports `zod`, which a scaffolded project does not install. Add it to your own dependencies, at the range mcp-rune uses:

```bash
npm install "zod@^4.4.2"
```

```ts file=src/api-extensions/bulk-actions/extension.ts
import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import type { ApiExtension, ModelServiceMixin } from '@mcp-rune/mcp-rune/api-extensions'
import type { ToolAnnotations, ToolResult } from '@mcp-rune/mcp-rune/tools'
import { BaseTool } from '@mcp-rune/mcp-rune/tools'

import { getBulkActionsConfig, getBulkUpdatableModelNames } from './capabilities.js'

/**
 * MCP tool — `bulk_update_records`.
 *
 * Reads the model's `extensions['bulk-actions']` slice for the endpoint
 * and delegates to the `bulkUpdate` mixin contributed by this extension.
 */
export class BulkUpdateRecordsTool extends BaseTool {
  override get name(): string {
    return 'bulk_update_records'
  }

  override get annotations(): ToolAnnotations {
    return {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true
    }
  }

  override get baseDescription(): string {
    return (
      `Patch many records at once via a single bulk-update endpoint. ` +
      `Models must declare a bulk-update endpoint via bulkActionsConfig.`
    )
  }

  override get inputSchema(): Record<string, ZodTypeAny> {
    return {
      model: this.zodEnum(getBulkUpdatableModelNames(this.models)).describe('Model name'),
      ids: z.array(z.string()).describe('Record IDs to update'),
      attributes: z.record(z.string(), z.unknown()).describe('Patch to apply to every record')
    }
  }

  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    try {
      const service = this.requireDataLayer() as unknown as BulkActionServiceMethods
      const { model, ids, attributes } = args as {
        model: string
        ids: string[]
        attributes: Record<string, unknown>
      }
      this.validateModel(model)
      const data = await service.bulkUpdate(model, ids, attributes)
      return this.formatResponse({ status: 'success', model, updated: ids.length, data })
    } catch (error) {
      return this.formatError(error as Error)
    }
  }
}

/** The mixin contract added to `ModelService` when this extension is registered. */
export interface BulkActionServiceMethods {
  bulkUpdate(
    model: string,
    ids: string[],
    attributes: Record<string, unknown>
  ): Promise<Record<string, unknown>>
}

const bulkActionsMixin: ModelServiceMixin = (service) => {
  return {
    bulkUpdate: (async (model: string, ids: string[], attributes: Record<string, unknown>) => {
      const modelConfig = service.models[model]
      if (!modelConfig) throw new Error(`Unknown model: ${model}`)
      const cfg = getBulkActionsConfig(modelConfig)
      if (!cfg) throw new Error(`Model '${model}' has no bulk-actions config`)

      const payload = service.buildPayload(model, modelConfig, { ids, attributes })
      return service.dispatch('PATCH', cfg.endpoint, payload)
    }) as unknown as (...args: unknown[]) => unknown
  }
}

/** The opt-in `bulk-actions` API extension. */
export function bulkActionsExtension(): ApiExtension {
  return {
    register(ctx) {
      ctx.registerTool('bulk_update_records', BulkUpdateRecordsTool)
      ctx.registerModelServiceMixin(bulkActionsMixin)
    }
  }
}
```

```js file=src/api-extensions/bulk-actions/extension.js
import { z } from 'zod'
import { BaseTool } from '@mcp-rune/mcp-rune/tools'
import { getBulkActionsConfig, getBulkUpdatableModelNames } from './capabilities.js'
/**
 * MCP tool — `bulk_update_records`.
 *
 * Reads the model's `extensions['bulk-actions']` slice for the endpoint
 * and delegates to the `bulkUpdate` mixin contributed by this extension.
 */
export class BulkUpdateRecordsTool extends BaseTool {
  get name() {
    return 'bulk_update_records'
  }
  get annotations() {
    return {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true
    }
  }
  get baseDescription() {
    return (
      `Patch many records at once via a single bulk-update endpoint. ` +
      `Models must declare a bulk-update endpoint via bulkActionsConfig.`
    )
  }
  get inputSchema() {
    return {
      model: this.zodEnum(getBulkUpdatableModelNames(this.models)).describe('Model name'),
      ids: z.array(z.string()).describe('Record IDs to update'),
      attributes: z.record(z.string(), z.unknown()).describe('Patch to apply to every record')
    }
  }
  async execute(args) {
    try {
      const service = this.requireDataLayer()
      const { model, ids, attributes } = args
      this.validateModel(model)
      const data = await service.bulkUpdate(model, ids, attributes)
      return this.formatResponse({ status: 'success', model, updated: ids.length, data })
    } catch (error) {
      return this.formatError(error)
    }
  }
}
const bulkActionsMixin = (service) => {
  return {
    bulkUpdate: async (model, ids, attributes) => {
      const modelConfig = service.models[model]
      if (!modelConfig) throw new Error(`Unknown model: ${model}`)
      const cfg = getBulkActionsConfig(modelConfig)
      if (!cfg) throw new Error(`Model '${model}' has no bulk-actions config`)
      const payload = service.buildPayload(model, modelConfig, { ids, attributes })
      return service.dispatch('PATCH', cfg.endpoint, payload)
    }
  }
}
/** The opt-in `bulk-actions` API extension. */
export function bulkActionsExtension() {
  return {
    register(ctx) {
      ctx.registerTool('bulk_update_records', BulkUpdateRecordsTool)
      ctx.registerModelServiceMixin(bulkActionsMixin)
    }
  }
}
```

The mixin composes the `ModelService` contract (`service.models`, `service.buildPayload`, `service.dispatch`) and nothing prefixed with `_`, which is not part of it. The package's `index.ts` re-exports the config type, the helper and reader, and the extension factory, so the extension has one import path:

```ts file=src/api-extensions/bulk-actions/index.ts
export type { BulkActionsConfig } from './types.js'
export {
  bulkActionsConfig,
  getBulkActionsConfig,
  getBulkUpdatableModelNames
} from './capabilities.js'
export { bulkActionsExtension } from './extension.js'
```

```js file=src/api-extensions/bulk-actions/index.js
export {
  bulkActionsConfig,
  getBulkActionsConfig,
  getBulkUpdatableModelNames
} from './capabilities.js'
export { bulkActionsExtension } from './extension.js'
```

### 5. Register on a model

```ts file=src/models/book.ts
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { bulkActionsConfig } from '../api-extensions/bulk-actions/index.js'

export class Book extends BaseModel {
  static api = { endpoint: 'books' }
  static extensions = {
    'bulk-actions': bulkActionsConfig({ endpoint: 'books/bulk-update' })
  }
}
```

```js file=src/models/book.js
import { BaseModel } from '@mcp-rune/mcp-rune/models'
import { bulkActionsConfig } from '../api-extensions/bulk-actions/index.js'

export class Book extends BaseModel {
  static api = { endpoint: 'books' }
  static extensions = {
    'bulk-actions': bulkActionsConfig({ endpoint: 'books/bulk-update' })
  }
}
```

### 6. Register on `ToolRegistry`

```ts file=src/registry.ts check=skip reason=scaffold
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { bulkActionsExtension } from './api-extensions/bulk-actions/index.js'
import { Book } from './models/book.js'

new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book },
  createApiClient,
  apiExtensions: {
    'bulk-actions': bulkActionsExtension()
  }
})
```

```js file=src/registry.js
import { ToolRegistry, DATA_TOOL_CLASSES } from '@mcp-rune/mcp-rune/tools'
import { bulkActionsExtension } from './api-extensions/bulk-actions/index.js'
import { Book } from './models/book.js'

new ToolRegistry({
  toolClasses: DATA_TOOL_CLASSES,
  models: { book: Book },
  createApiClient,
  apiExtensions: {
    'bulk-actions': bulkActionsExtension()
  }
})
```

Use the same key in three places: the extension's directory name, the model's `extensions` key and the `apiExtensions` key. The framework does not enforce it, but every built-in extension follows it, and breaking it costs grep-ability.

Registering `bulkActionsExtension()` is all it takes: the tool joins the catalogue (a server that omits the extension has no `bulk_update_records`), the mixin is available as `bulkUpdate(...)` on the `DataLayer` a tool gets from `requireDataLayer()`, the tool runs inside the framework's tool pipeline, and a tool-name collision with another extension or a core tool throws at boot with both extension keys in the message.

## Test the extension

The built-in `custom-actions` specs are the patterns to mirror, under `__tests__/lib/mcp/data-layer/api-extensions/custom-actions/`:

- `model-action-tool.spec.ts` constructs the tool directly with mocked dependencies.
- `action-service.spec.ts` constructs a real `ModelService`, applies the captured mixin with `Object.assign`, and exercises the new methods through the convention pipeline.
- `extension.spec.ts` constructs a `ToolRegistry` with and without the extension and asserts the contributed tool surfaces, or does not.

The helper that captures the mixin through the real extension factory is worth copying:

```ts file=src/capture-mixin.ts
import { vi } from 'vitest'
import type { ApiExtension, ModelServiceMixin } from '@mcp-rune/mcp-rune/api-extensions'

function captureMixin(extensionFactory: () => ApiExtension): ModelServiceMixin {
  let captured: ModelServiceMixin | undefined
  extensionFactory().register({
    name: 'test',
    models: {},
    serverContext: {},
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    registerTool: () => {},
    registerSummaryStrategy: () => {},
    registerModelServiceMixin: (m) => {
      captured = m
    }
  })
  return captured!
}
```

```js file=src/capture-mixin.js
import { vi } from 'vitest'
function captureMixin(extensionFactory) {
  let captured
  extensionFactory().register({
    name: 'test',
    models: {},
    serverContext: {},
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    registerTool: () => {},
    registerSummaryStrategy: () => {},
    registerModelServiceMixin: (m) => {
      captured = m
    }
  })
  return captured
}
```

## The `HttpExtension` version

`HttpExtension` has no per-model config and no mixins, only routes. A deployer's configuration goes into the factory's parameters (`cimdExtension({ redirectUris, clientName, scope })`), the registration is `new HttpServer({ extensions: { cimd: cimdExtension() } })`, and the contract is in [HTTP extensions](./extensions-http.md). If you want per-model config or `ModelService` integration in an HTTP extension, you want an `ApiExtension`.

## Co-locating a multi-surface extension

A non-trivial integration rarely fits one extension type. A book-import integration might need an `ApiExtension` (an `importBooks` mixin), an `HttpExtension` (a `/webhooks/book-import` receiver) and a `ToolFlowExtension` (an `import_review_app` tool with `'collect'` submit mode). Co-locate the pieces in one file and export them as siblings, so the deployer imports from one place and wires three config maps.

- **Filename:** `<feature>-integration.ts`, such as `audit-integration.ts`.
- **Export names:** `<feature><Surface>Extension`, such as `auditApiExtension`, `auditHttpExtension`, `auditToolFlowExtension`, so a reader matches an export to the config map it goes in.
- **Shared types** (a config object, a typed `ContextKey<T>`, a mixin type) live in the same file as the integration's internal API.

An audit-log integration ships a tool (`AuditRecentTool`, a `BaseTool` subclass as in the [custom-tool recipe](./extension-recipes.md#add-a-custom-mcp-tool-unrelated-to-a-model)), an HTTP webhook receiver, and a `ToolFlowExtension` that threads a `Map`-backed log into every app handler:

```ts file=src/integrations/audit-integration.ts check=skip reason=scaffold
import type { ApiExtension } from '@mcp-rune/mcp-rune/api-extensions'
import {
  defineContextKey,
  type HttpExtension,
  type ToolFlowExtension
} from '@mcp-rune/mcp-rune/extensions'

import { AuditRecentTool } from './audit-recent-tool.js'

/** Shared store typed key — consumers import this to read the audit log. */
export const AUDIT_LOG_KEY = defineContextKey<Map<string, unknown>>('auditLog')

export const auditApiExtension: ApiExtension = {
  register(ctx) {
    ctx.registerTool('audit_recent', AuditRecentTool)
  }
}

export function auditHttpExtension(secret: string): HttpExtension {
  return {
    register(ctx) {
      ctx.router.post('/webhooks/audit', (req, res) => {
        /* verify req.headers['x-signature'] against `secret`, persist event */
        res.status(200).end()
      })
    }
  }
}

export const auditToolFlowExtension: ToolFlowExtension = {
  register(ctx) {
    ctx.provideContext(AUDIT_LOG_KEY, new Map<string, unknown>())
  }
}
```

```js file=src/integrations/audit-integration.js
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'
import { AuditRecentTool } from './audit-recent-tool.js'

export const AUDIT_LOG_KEY = defineContextKey('auditLog')

export const auditApiExtension = {
  register(ctx) {
    ctx.registerTool('audit_recent', AuditRecentTool)
  }
}

export function auditHttpExtension(secret) {
  return {
    register(ctx) {
      ctx.router.post('/webhooks/audit', (req, res) => {
        /* verify req.headers['x-signature'] against `secret`, persist event */
        res.status(200).end()
      })
    }
  }
}

export const auditToolFlowExtension = {
  register(ctx) {
    ctx.provideContext(AUDIT_LOG_KEY, new Map())
  }
}
```

The three exports go to three config maps at the deployer's call sites: `apiExtensions: { audit: auditApiExtension }` on `ToolRegistry`, `toolFlowExtensions: { audit: auditToolFlowExtension }` on `createServer`, and `extensions: { audit: auditHttpExtension(secret) }` on `HttpServer`.

When one surface shares state with another (the tool reads the `Map` the `ToolFlowExtension` provides, the HTTP handler persists into it), the typed `ContextKey<T>` at the top of the file is the contract: producers call `ctx.provideContext(KEY, value)` and consumers read `context[KEY.name]`. Per-model config that one surface consumes follows the `bulk-actions` steps above unchanged.

There is no `defineExtension({...})` wrapper that registers all three surfaces at once. Such a wrapper would have to track three typed contexts, would hide which layer broke, and would encourage cross-cutting extensions that should be split. Three lines of wiring keep "one call site answers what is running" true. The deployer-facing version of this section is the [book-import recipe](./extension-recipes.md#add-a-feature-that-touches-more-than-one-surface-a-book-import-integration).

## See also

- [API extensions](./api-extensions.md): the conceptual reference (narrowed-context principle, naming convention, the namespaced bag).
- [HTTP extensions](./extensions-http.md): the `HttpExtension` contract and the worked CIMD example.
- [Model service](../06-the-three-layers-up-close/model-service.md): what `dispatch`, `buildPayload`, `endpointResolver`, `apiClient` and `models` do, the mixin contract.
- [API Configuration Guide](../06-the-three-layers-up-close/api-configuration.md): how `BaseModel.api` and `static extensions` interact.
- Built-in sources: [`custom-actions.ts`](../../../src/mcp/data-layer/api-extensions/custom-actions/custom-actions.ts) (single file), [`search/`](../../../src/mcp/data-layer/api-extensions/search/) (directory with a factory), [`cimd.ts`](../../../src/extensions/cimd.ts) (minimal `HttpExtension`).
