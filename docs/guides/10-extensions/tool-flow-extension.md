# Tool Flow Extension Guide

A **`ToolFlowExtension`** is a sibling to [`HttpExtension`](./extensions-http.md). HTTP extensions add routes and middleware; tool-flow extensions modify the MCP **tool surface** and the **runtime context** threaded into app tool handlers. Use one to:

- Register additional MCP App tools tied to an integration (review queues, approval flows, async notifiers).
- Flip the `new_model_app` and `edit_model_app` `submitMode` from `'direct'` (write straight to the API) to `'collect'` (stage for review, then submit on confirmation).
- Thread shared state into every app tool handler without coupling each handler to the extension.

The framework ships one, [`centerOfControlExtension`](../../../src/extensions/center-of-control.ts), and exposes the seam so deployers can author their own. The minimal "collect, review, submit" recipe that just enables it is in the [recipes](./extension-recipes.md#stage-a-write-for-human-review-before-submitting-to-the-api).

The lifecycle is two phases, once at boot and then per tool call:

<!-- illustration: tool-flow-extension#flow -->

```
   Boot                                Per tool call
   ─────                                ─────────────

   createServer({                       LLM invokes
     toolFlowExtensions: {             new_model_app(...)
       myExt                                  │
     }                                        ▼
   })                                  ┌───────────────┐
       │                               │ collect form  │
       ▼                               │ data (because │
   register(ctx)                       │ submitMode =  │
     ctx.registerTool(...)             │ 'collect')    │
     ctx.setFormSubmitMode('collect')  └──────┬────────┘
     ctx.provideContext(KEY, store)          │
       │                                      ▼
       ▼                                  Extension's own tool
   tool registry sealed                 (e.g. review_approval)
                                                │
                                                ▼
                                        Handler reads KEY from
                                        context, decides to
                                        submit or reject
                                                │
                                                ▼
                                        Resume CRUD via
                                        DataLayer
```

`setFormSubmitMode('collect')` flips `new_model_app` / `edit_model_app` from "write directly" to "stage the payload". `provideContext(KEY, value)` threads a typed store into every later tool handler so the extension's own tools can read what was staged — without each handler having to import the extension.

## The interface

```ts file=src/extensions/tool-flow-extension.ts check=skip reason=shape
// import type { ContextKey, ToolFlowExtension, ToolFlowExtensionContext } from '@mcp-rune/mcp-rune/extensions'

interface ToolFlowExtension {
  requires?: 'apps'[]
  register(ctx: ToolFlowExtensionContext): void
}

interface ToolFlowExtensionContext {
  name: string // user-chosen key (for logs)
  mcpName: string // MCP server name
  registerTool(app: AppDefinition): void
  getApp(toolName: string): AppDefinition | undefined
  setFormSubmitMode(mode: 'direct' | 'collect'): void
  provideContext<T>(key: ContextKey<T>, value: T): void
  logger: typeof logger
}

interface ContextKey<T> {
  readonly name: string
  // phantom T, never assigned at runtime; carried for type-checking
}
```

```js file=src/extensions/tool-flow-extension.js
/**
 * Extends the MCP tool surface and the per-app runtime context.
 * `register(ctx)` is synchronous.
 *
 * @typedef {Object} ToolFlowExtension
 * @property {Array<'apps'>} [requires]
 * @property {(ctx: ToolFlowExtensionContext) => void} register
 */

/**
 * The context object `register` receives. Narrowed by design: extensions
 * register tools and thread context, but cannot reach the underlying
 * McpServer, the AppRegistry, or other extensions' state.
 *
 * @typedef {Object} ToolFlowExtensionContext
 * @property {string} name              user-chosen key (for logs)
 * @property {string} mcpName           MCP server name
 * @property {(app: AppDefinition) => void} registerTool
 * @property {(toolName: string) => AppDefinition | undefined} getApp
 * @property {(mode: 'direct' | 'collect') => void} setFormSubmitMode
 * @property {(key: { name: string }, value: unknown) => void} provideContext
 * @property {typeof logger} logger
 */
```

`register` runs before app tools are registered on the underlying `McpServer`, and **must be synchronous**: `createServer` throws if `register()` returns a Promise, since a tool added past an `await` would reach the `McpServer` too late. Do async setup before `createServer` and pass the results in through the extension's own options. Once per process, `createServer` applies the extensions for a given set of registries; every later build of the same registries with extensions of the same names reuses what they provided, whatever map object or extension instances it is handed, so `register` runs once.

The user-facing config is a map keyed by an extension name, passed as `toolFlowExtensions` to `createServer`. It requires an `appRegistry`, and `createServer` throws without one:

```ts file=src/server.ts check=skip reason=elision
import { createServer } from '@mcp-rune/mcp-rune/server'

import { approvalExtension } from './extensions/approval-extension.js'
import { ApprovalStore } from './extensions/approval-store.js'

// Built once, at the composition root; every server build shares them. The
// reviewer's side holds the same store and decides on what it staged.
export const approvalStore = new ApprovalStore()

const toolFlowExtensions = {
  approval: approvalExtension({ store: approvalStore })
}

createServer({
  // …
  toolFlowExtensions
})
```

```js file=src/server.js
import { createServer } from '@mcp-rune/mcp-rune/server'
import { approvalExtension } from './extensions/approval-extension.js'
import { ApprovalStore } from './extensions/approval-store.js'
// Built once, at the composition root; every server build shares them. The
// reviewer's side holds the same store and decides on what it staged.
export const approvalStore = new ApprovalStore()
const toolFlowExtensions = {
  approval: approvalExtension({ store: approvalStore })
}
createServer({
  // …
  toolFlowExtensions
})
```

The key is your choice: log lines reference it. Built-in extensions document their conventional key (`centerOfControl`).

## Capability requirements

`requires` lists capabilities the host must have configured. The only one is `'apps'`: the host must have an `AppRegistry`. `createServer` does not read the field. What fails at boot is the `appRegistry` check itself: any non-empty `toolFlowExtensions` without an `appRegistry` throws before the server accepts connections, whatever `requires` says. Declare `requires: ['apps']` whenever you call `registerTool`, `getApp` or `setFormSubmitMode`, since all three act on the `AppRegistry`; it states the dependency and changes nothing at runtime.

## The context methods

### `registerTool(app)`

Register a new app tool. `registerTool` calls `AppRegistry.registerApp`, so the shape is a full [`AppDefinition`](./custom-app.md#the-appdefinition) and it needs a `toolName`:

```ts file=examples/tool-flow-extension-guide-02.ts check=skip reason=scaffold
ctx.registerTool({
  name: 'review_pending_form',
  description: 'Show the user the form again, to confirm or edit.',
  toolName: 'review_pending_form',
  toolDescription: 'Returns the form HTML for review.',
  toolInputSchema: formApp.toolInputSchema,
  needsAuth: formApp.needsAuth,
  requiredScopes: formApp.requiredScopes,
  resourceUri: formApp.resourceUri,
  getHtml: formApp.getHtml,
  async handleToolCall(input, context) {
    // The view draws a form from the payload `new_model_app` answers, so this
    // handler answers the same one. context includes whatever provideContext() injected.
    return formApp.handleToolCall!(input, context)
  }
})
```

```js file=examples/tool-flow-extension-guide-02.js
ctx.registerTool({
  name: 'review_pending_form',
  description: 'Show the user the form again, to confirm or edit.',
  toolName: 'review_pending_form',
  toolDescription: 'Returns the form HTML for review.',
  toolInputSchema: formApp.toolInputSchema,
  needsAuth: formApp.needsAuth,
  requiredScopes: formApp.requiredScopes,
  resourceUri: formApp.resourceUri,
  getHtml: formApp.getHtml,
  async handleToolCall(input, context) {
    // The view draws a form from the payload `new_model_app` answers, so this
    // handler answers the same one. context includes whatever provideContext() injected.
    return formApp.handleToolCall(input, context)
  }
})
```

A view draws a form only from a result that carries the form's schema, as `new_model_app` answers it. A result of plain text is read as an error, and the view shows it in place of the form, so a handler that reuses a form view answers a payload of that shape. A tool that reuses an app's handler keeps that app's `requiredScopes`, as the example copies them, so a caller needs the same scopes for both.

### `getApp(toolName)`

Look up an already-registered app, for example to reuse the create form's `resourceUri` and `getHtml` the way Center-of-Control does. It returns `undefined` when no app has that tool name:

```ts file=src/apps/form-app.ts check=skip reason=scaffold
const formApp = ctx.getApp('new_model_app')
if (!formApp?.resourceUri) {
  throw new Error('myExtension: new_model_app must be registered first')
}
```

```js file=src/apps/form-app.js
const formApp = ctx.getApp('new_model_app')
if (!formApp?.resourceUri) {
  throw new Error('myExtension: new_model_app must be registered first')
}
```

### `setFormSubmitMode('collect' | 'direct')`

Sets the submit mode advertised in every `new_model_app` and `edit_model_app` response. `'collect'` makes the form call your collect tool on Done instead of `create_model` or `update_model`, which inserts a human-in-the-loop review step. `'direct'` is the default. If two extensions set the mode, the last one wins, and the framework does not reject the conflict, so do not mix Center-of-Control with another extension that flips it.

### `provideContext(key, value)`

Inject a typed value into the context passed to **every app tool handler** on this server. The `key` is a `ContextKey<T>` from `defineContextKey<T>(name)`, and the value's type must match. Use it to thread extension-owned state (stores, clients, queues) into handlers without coupling them to the extension:

```ts file=src/extensions/context-example.ts
import type { AppDefinition } from '@mcp-rune/mcp-rune/apps'
import type { ToolFlowExtension } from '@mcp-rune/mcp-rune/extensions'

// The key is defined and exported at the producer site, with the store, as the
// worked example below shows, so consumers can import it.
import { APPROVAL_STORE_KEY, ApprovalStore } from './approval-store.js'

// The store is built at the composition root and handed in; `register` only provides it.
export function producer(store: ApprovalStore): ToolFlowExtension {
  return {
    register(ctx) {
      ctx.provideContext(APPROVAL_STORE_KEY, store)
    }
  }
}

// Any app tool on the server reads it from the context its handler receives.
export const consumer: Pick<AppDefinition, 'handleToolCall'> = {
  async handleToolCall(input, context) {
    const store = context[APPROVAL_STORE_KEY.name] as ApprovalStore
    const id = store.stage(context.principal, String(input.model), {})
    return { content: [{ type: 'text', text: `Staged: ${id}` }] }
  }
}
```

```js file=src/extensions/context-example.js
// The key is defined and exported at the producer site, with the store, as the
// worked example below shows, so consumers can import it.
import { APPROVAL_STORE_KEY, ApprovalStore } from './approval-store.js'
// The store is built at the composition root and handed in; `register` only provides it.
export function producer(store) {
  return {
    register(ctx) {
      ctx.provideContext(APPROVAL_STORE_KEY, store)
    }
  }
}
// Any app tool on the server reads it from the context its handler receives.
export const consumer = {
  async handleToolCall(input, context) {
    const store = context[APPROVAL_STORE_KEY.name]
    const id = store.stage(context.principal, String(input.model), {})
    return { content: [{ type: 'text', text: `Staged: ${id}` }] }
  }
}
```

`centerOfControlExtension` exposes its `AppFormDataStore` to the `get_form_data` tool this way: see `FORM_DATA_STORE_KEY` in `src/extensions/center-of-control.ts`.

Context key names must be **globally unique** across the registered extensions. Two extensions providing the same `name` make registration throw at boot, with both contributor names and the key in the error. This mirrors the collision rules for tool names and `ModelService` mixin methods. `provideContext` is additive otherwise: extensions contribute different keys without conflict.

State that must outlive one request is built with the extension, once at the composition root, and only provided from `register`. Every caller reaches it, so key each entry by `context.principal` and address it by a handle the store mints and the tools take as an argument. Center-of-Control's `AppFormDataStore` does both: `collect_form_data` answers a `formDataId`, and `get_form_data` finds it only for the principal that collected it.

### `logger`

A shared logger. Use `ctx.logger.info(...)` with structured metadata so log lines tagged by extension name are searchable.

## Worked example 1: Center-of-Control

`centerOfControlExtension` in [`src/extensions/center-of-control.ts`](../../../src/extensions/center-of-control.ts) is the template. Its `register`:

1. Calls `ctx.getApp('new_model_app')` and throws unless it has a `resourceUri` and `getHtml`.
2. Derives the accepted model names from that app's `z.enum` input schema and throws if there are none.
3. Calls `ctx.setFormSubmitMode('collect')`.
4. Calls `ctx.provideContext(FORM_DATA_STORE_KEY, formDataStore)`, the process-wide store.
5. Registers the `collect_form_data` and `get_form_data` tools from `createAppFormDataTools`, sharing the form app's `resourceUri` and `getHtml`, and giving them every scope the `new_model_app` and `edit_model_app` forms require.

It takes `{ formDataStore }`, an `AppFormDataStore` that defaults to an `InMemoryAppFormDataStore`; pass one over shared storage when several nodes serve the same clients. The flow: the user fills the form and clicks Done, the iframe calls `collect_form_data`, the store stages the payload, the LLM calls `get_form_data` to show a summary, and then calls `create_model` or `update_model` on confirmation. Two new tools (`collect_form_data`, `get_form_data`), one mode flip, no projection-layer changes.

## Worked example 2: Approval queue

The code below imports `zod`, which a scaffolded project does not install. Add it to your own dependencies, at the range mcp-rune uses:

```bash
npm install "zod@^4.4.2"
```

The `provideContext` example above is the short form of this extension's `register`: it provides the same store under the same key, so a server registers one of the two. A custom extension that stages what a form collects when the user clicks Done and holds it until a reviewer decides. It builds on nothing but the package. The store keeps what was staged, each entry under the principal that staged it, and mints the id the model polls with:

```ts file=src/extensions/approval-store.ts
import { randomUUID } from 'node:crypto'

import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'

export type ApprovalStatus = 'pending' | 'approved' | 'rejected'

export interface StagedWrite {
  principal: string | undefined
  model: string
  mode: string
  fields: Record<string, unknown>
  status: ApprovalStatus
}

export class ApprovalStore {
  private readonly staged = new Map<string, StagedWrite>()

  stage(
    principal: string | undefined,
    model: string,
    fields: Record<string, unknown>,
    mode = 'create'
  ): string {
    const id = randomUUID()
    this.staged.set(id, { principal, model, mode, fields, status: 'pending' })
    return id
  }

  // Answers only for a write the caller staged.
  find(principal: string | undefined, id: string): StagedWrite | undefined {
    const write = this.staged.get(id)
    return write?.principal === principal ? write : undefined
  }

  // The reviewer's side calls this, with an id the reviewer was shown.
  decide(id: string, status: 'approved' | 'rejected'): boolean {
    const write = this.staged.get(id)
    if (!write) return false
    write.status = status
    return true
  }
}

export const APPROVAL_STORE_KEY = defineContextKey<ApprovalStore>('approvalStore')
```

```js file=src/extensions/approval-store.js
import { randomUUID } from 'node:crypto'
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'
export class ApprovalStore {
  staged = new Map()
  stage(principal, model, fields, mode = 'create') {
    const id = randomUUID()
    this.staged.set(id, { principal, model, mode, fields, status: 'pending' })
    return id
  }
  // Answers only for a write the caller staged.
  find(principal, id) {
    const write = this.staged.get(id)
    return write?.principal === principal ? write : undefined
  }
  // The reviewer's side calls this, with an id the reviewer was shown.
  decide(id, status) {
    const write = this.staged.get(id)
    if (!write) return false
    write.status = status
    return true
  }
}
export const APPROVAL_STORE_KEY = defineContextKey('approvalStore')
```

The extension flips the forms to `'collect'`, so on Done the form calls `collect_form_data` with `{ model, fields, mode }`, and nothing else: an edit form sends no record id. The extension registers that tool itself, app-only, to stage the write, and a `check_approval` tool the model polls. The form reads the answer of `collect_form_data` as JSON and shows plain text as an error, then hands the text to the model, so the answer is a JSON object that carries the approval id and what to do next. Both tools reach the store through the context key:

```ts file=src/extensions/approval-extension.ts
import { z } from 'zod'
import type { AppDefinition } from '@mcp-rune/mcp-rune/apps'
import type { ToolFlowExtension } from '@mcp-rune/mcp-rune/extensions'

import { APPROVAL_STORE_KEY, ApprovalStore } from './approval-store.js'

interface ApprovalConfig {
  store?: ApprovalStore
}

export function approvalExtension(config: ApprovalConfig = {}): ToolFlowExtension {
  const store = config.store ?? new ApprovalStore()

  return {
    requires: ['apps'],
    register(ctx) {
      if (!ctx.getApp('new_model_app')) throw new Error('approval: new_model_app app required')

      ctx.setFormSubmitMode('collect')
      ctx.provideContext(APPROVAL_STORE_KEY, store)

      const collectTool: AppDefinition = {
        name: 'collect_form_data',
        description: 'Stage the form payload for approval.',
        toolName: 'collect_form_data',
        toolDescription: 'Stages the fields of a form and returns an approval ID.',
        toolInputSchema: {
          model: z.string(),
          fields: z.record(z.string(), z.unknown()),
          mode: z.string().optional()
        },
        visibility: ['app'],
        async handleToolCall(input, context) {
          const approvals = context[APPROVAL_STORE_KEY.name] as ApprovalStore
          const id = approvals.stage(
            context.principal,
            String(input.model),
            input.fields as Record<string, unknown>,
            String(input.mode ?? 'create')
          )
          // The form reads this as JSON and hands the text to the model.
          const answer = {
            ok: true,
            approvalId: id,
            message: `Staged for approval as ${id}. Call check_approval with it until it answers approved, then write the fields it returns.`
          }
          return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
        }
      }

      const checkTool: AppDefinition = {
        name: 'check_approval',
        description: 'Poll for the approval status of a staged write.',
        toolName: 'check_approval',
        toolDescription:
          'Returns the status, "pending", "approved" or "rejected", and once approved the model, mode and fields to write.',
        toolInputSchema: { id: z.string() },
        annotations: { readOnlyHint: true },
        async handleToolCall(input, context) {
          const approvals = context[APPROVAL_STORE_KEY.name] as ApprovalStore
          const write = approvals.find(context.principal, String(input.id))
          if (!write) {
            const error = `No staged write ${input.id}`
            return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }) }] }
          }
          const answer =
            write.status === 'approved'
              ? { status: write.status, model: write.model, mode: write.mode, fields: write.fields }
              : { status: write.status }
          return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
        }
      }

      ctx.registerTool(collectTool)
      ctx.registerTool(checkTool)

      ctx.logger.info(`[${ctx.name}] active`, { service: ctx.mcpName })
    }
  }
}
```

```js file=src/extensions/approval-extension.js
import { z } from 'zod'
import { APPROVAL_STORE_KEY, ApprovalStore } from './approval-store.js'
export function approvalExtension(config = {}) {
  const store = config.store ?? new ApprovalStore()
  return {
    requires: ['apps'],
    register(ctx) {
      if (!ctx.getApp('new_model_app')) throw new Error('approval: new_model_app app required')
      ctx.setFormSubmitMode('collect')
      ctx.provideContext(APPROVAL_STORE_KEY, store)
      const collectTool = {
        name: 'collect_form_data',
        description: 'Stage the form payload for approval.',
        toolName: 'collect_form_data',
        toolDescription: 'Stages the fields of a form and returns an approval ID.',
        toolInputSchema: {
          model: z.string(),
          fields: z.record(z.string(), z.unknown()),
          mode: z.string().optional()
        },
        visibility: ['app'],
        async handleToolCall(input, context) {
          const approvals = context[APPROVAL_STORE_KEY.name]
          const id = approvals.stage(
            context.principal,
            String(input.model),
            input.fields,
            String(input.mode ?? 'create')
          )
          // The form reads this as JSON and hands the text to the model.
          const answer = {
            ok: true,
            approvalId: id,
            message: `Staged for approval as ${id}. Call check_approval with it until it answers approved, then write the fields it returns.`
          }
          return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
        }
      }
      const checkTool = {
        name: 'check_approval',
        description: 'Poll for the approval status of a staged write.',
        toolName: 'check_approval',
        toolDescription:
          'Returns the status, "pending", "approved" or "rejected", and once approved the model, mode and fields to write.',
        toolInputSchema: { id: z.string() },
        annotations: { readOnlyHint: true },
        async handleToolCall(input, context) {
          const approvals = context[APPROVAL_STORE_KEY.name]
          const write = approvals.find(context.principal, String(input.id))
          if (!write) {
            const error = `No staged write ${input.id}`
            return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }) }] }
          }
          const answer =
            write.status === 'approved'
              ? { status: write.status, model: write.model, mode: write.mode, fields: write.fields }
              : { status: write.status }
          return { content: [{ type: 'text', text: JSON.stringify(answer) }] }
        }
      }
      ctx.registerTool(collectTool)
      ctx.registerTool(checkTool)
      ctx.logger.info(`[${ctx.name}] active`, { service: ctx.mcpName })
    }
  }
}
```

The reviewer's side is the deployer's: whatever shows a staged write to a person calls `store.decide(id, 'approved')` on the store the composition root built, a route of an [`HttpExtension`](./extensions-http.md) for one. Nothing here approves a write.

The LLM workflow: the form's Done stages the write, and the model is handed the approval id. It polls `check_approval` with that id until the answer is `approved`, which carries the model, the mode and the fields to write, and then calls `create_model` with them. For an edit, the staged mode is `update` and the record's id is not among the fields: the model passes the id of the record it opened the form for to `update_model`. The same shape serves a pull request review, a signed write request and an asynchronous email confirmation: intercept the submit, stage it in extension state, expose tools the LLM uses to drive the human step, and let the LLM call the real write tool on confirmation.

## Ordering and composition

Tool-flow extensions run before app tools register on the underlying `McpServer`, in the order of the keys in `toolFlowExtensions`.

## Testing

Extensions are functions. Test them by constructing a stub context and asserting the side effects:

```ts file=tests/approval-extension.test.ts
import { describe, expect, it, vi } from 'vitest'
import type { AppDefinition } from '@mcp-rune/mcp-rune/apps'

import { approvalExtension } from '../src/extensions/approval-extension.js'
import { ApprovalStore } from '../src/extensions/approval-store.js'

describe('approvalExtension', () => {
  it('registers two tools, flips submit mode and answers only the principal that staged', async () => {
    const tools: AppDefinition[] = []
    const context: Record<string, unknown> = {}
    const ctx = {
      name: 'approval',
      mcpName: 'test',
      registerTool: (t: AppDefinition) => tools.push(t),
      getApp: () => ({
        resourceUri: 'ui://tasks/x',
        getHtml: () => '<html></html>',
        toolInputSchema: {}
      }),
      setFormSubmitMode: vi.fn(),
      provideContext: (k: { name: string }, v: unknown) => {
        context[k.name] = v
      },
      logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() }
    }

    const store = new ApprovalStore()
    approvalExtension({ store }).register(ctx as never)

    expect(ctx.setFormSubmitMode).toHaveBeenCalledWith('collect')
    expect(tools.map((t) => t.toolName)).toEqual(['collect_form_data', 'check_approval'])
    expect(context.approvalStore).toBe(store)

    const [collect, check] = tools.map((t) => t.handleToolCall!)
    const ana = { ...context, principal: 'ana' }

    const collected = await collect({ model: 'task', fields: { title: 'Shelve the returns' } }, ana)
    const { approvalId } = JSON.parse((collected.content[0] as { text: string }).text)
    const answer = async (id: string, as = ana) =>
      JSON.parse(((await check({ id }, as)).content[0] as { text: string }).text)

    expect(await answer(approvalId)).toEqual({ status: 'pending' })

    store.decide(approvalId, 'approved')
    expect(await answer(approvalId)).toEqual({
      status: 'approved',
      model: 'task',
      mode: 'create',
      fields: { title: 'Shelve the returns' }
    })

    const theirs = await check({ id: approvalId }, { ...context, principal: 'bo' })
    expect(theirs.isError).toBe(true)
  })
})
```

```js file=tests/approval-extension.test.js
import { describe, expect, it, vi } from 'vitest'
import { approvalExtension } from '../src/extensions/approval-extension.js'
import { ApprovalStore } from '../src/extensions/approval-store.js'
describe('approvalExtension', () => {
  it('registers two tools, flips submit mode and answers only the principal that staged', async () => {
    const tools = []
    const context = {}
    const ctx = {
      name: 'approval',
      mcpName: 'test',
      registerTool: (t) => tools.push(t),
      getApp: () => ({
        resourceUri: 'ui://tasks/x',
        getHtml: () => '<html></html>',
        toolInputSchema: {}
      }),
      setFormSubmitMode: vi.fn(),
      provideContext: (k, v) => {
        context[k.name] = v
      },
      logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() }
    }
    const store = new ApprovalStore()
    approvalExtension({ store }).register(ctx)
    expect(ctx.setFormSubmitMode).toHaveBeenCalledWith('collect')
    expect(tools.map((t) => t.toolName)).toEqual(['collect_form_data', 'check_approval'])
    expect(context.approvalStore).toBe(store)
    const [collect, check] = tools.map((t) => t.handleToolCall)
    const ana = { ...context, principal: 'ana' }
    const collected = await collect({ model: 'task', fields: { title: 'Shelve the returns' } }, ana)
    const { approvalId } = JSON.parse(collected.content[0].text)
    const answer = async (id, as = ana) => JSON.parse((await check({ id }, as)).content[0].text)
    expect(await answer(approvalId)).toEqual({ status: 'pending' })
    store.decide(approvalId, 'approved')
    expect(await answer(approvalId)).toEqual({
      status: 'approved',
      model: 'task',
      mode: 'create',
      fields: { title: 'Shelve the returns' }
    })
    const theirs = await check({ id: approvalId }, { ...context, principal: 'bo' })
    expect(theirs.isError).toBe(true)
  })
})
```

Integration-test through `createServer` with the extension registered, asserting that the MCP server exposes the new tools and that `new_model_app` advertises `submitMode: 'collect'`.

---

**Related guides:**

- [Authoring Extensions](./authoring-extensions.md): `HttpExtension` and `ApiExtension`, the siblings of `ToolFlowExtension`.
- [HTTP extensions](./extensions-http.md) and [API Extensions](./api-extensions.md): the other two references.
- [Custom MCP App](./custom-app.md#the-appdefinition): the `AppDefinition` shape `registerTool` accepts.
