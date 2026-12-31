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
import { centerOfControlExtension } from '@mcp-rune/mcp-rune/extensions/center-of-control'

import { slackApprovalExtension } from './extensions/slack-approval-extension.js'

// Built once, at the composition root; every server build shares them.
const toolFlowExtensions = {
  centerOfControl: centerOfControlExtension(),
  slackApproval: slackApprovalExtension({
    channel: '#approvals',
    slackToken: process.env.SLACK_BOT_TOKEN!
  })
}

createServer({
  // …
  toolFlowExtensions
})
```

```js file=src/server.js
import { createServer } from '@mcp-rune/mcp-rune/server'
import { centerOfControlExtension } from '@mcp-rune/mcp-rune/extensions/center-of-control'

import { slackApprovalExtension } from './extensions/slack-approval-extension.js'

// Built once, at the composition root; every server build shares them.
const toolFlowExtensions = {
  centerOfControl: centerOfControlExtension(),
  slackApproval: slackApprovalExtension({
    channel: '#approvals',
    slackToken: process.env.SLACK_BOT_TOKEN
  })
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
  description: 'Show the user the staged form payload and let them confirm or edit.',
  toolName: 'review_pending_form',
  toolDescription: 'Returns the form HTML for review.',
  toolInputSchema: {},
  resourceUri: formApp.resourceUri,
  getHtml: formApp.getHtml,
  async handleToolCall(input, context) {
    // context includes whatever provideContext() injected
  }
})
```

```js file=examples/tool-flow-extension-guide-02.js
ctx.registerTool({
  name: 'review_pending_form',
  description: 'Show the user the staged form payload and let them confirm or edit.',
  toolName: 'review_pending_form',
  toolDescription: 'Returns the form HTML for review.',
  toolInputSchema: {},
  resourceUri: formApp.resourceUri,
  getHtml: formApp.getHtml,
  async handleToolCall(input, context) {
    // context includes whatever provideContext() injected
  }
})
```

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

```ts file=src/store.ts check=skip reason=member
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'

// Define and export the key at the producer site so consumers can import it.
export const APPROVAL_STORE_KEY = defineContextKey<MyApprovalStore>('approvalStore')

// Inside the extension's register(ctx):
const store = new MyApprovalStore()
ctx.provideContext(APPROVAL_STORE_KEY, store)

// Later, inside any app tool's handleToolCall:
async handleToolCall(input, context) {
  const store = context[APPROVAL_STORE_KEY.name] as MyApprovalStore
  await store.enqueue(input)
}
```

```js file=src/store.js
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'

// Define and export the key at the producer site so consumers can import it.
export const APPROVAL_STORE_KEY = defineContextKey('approvalStore')

// Inside the extension's register(ctx):
const store = new MyApprovalStore()
ctx.provideContext(APPROVAL_STORE_KEY, store)

// Later, inside any app tool's handleToolCall:
async handleToolCall(input, context) {
  const store = context[APPROVAL_STORE_KEY.name]
  await store.enqueue(input)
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

## Worked example 2: Slack approval

The code below imports `zod`, which a scaffolded project does not install. Add it to your own dependencies, at the range mcp-rune uses:

```bash
npm install "zod@^4.4.2"
```

A custom extension that posts every create or update to a Slack channel and waits for an emoji reaction before allowing submission:

```ts file=src/extensions/slack-approval-extension.ts check=skip reason=scaffold
// your-server/extensions/slack-approval.ts
import { z } from 'zod'
import { defineContextKey, type ToolFlowExtension } from '@mcp-rune/mcp-rune/extensions'
import type { AppDefinition } from '@mcp-rune/mcp-rune/apps'
import { SlackClient } from './slack-client.js'
import { ApprovalStore } from './approval-store.js'

interface SlackApprovalConfig {
  channel: string
  slackToken: string
  approveEmoji?: string
}

export const APPROVAL_STORE_KEY = defineContextKey<ApprovalStore>('approvalStore')

export function slackApprovalExtension(config: SlackApprovalConfig): ToolFlowExtension {
  return {
    requires: ['apps'],
    register(ctx) {
      const formApp = ctx.getApp('new_model_app')
      if (!formApp) throw new Error('slackApproval: new_model_app app required')

      ctx.setFormSubmitMode('collect')

      const slack = new SlackClient(config.slackToken)
      const store = new ApprovalStore({
        slack,
        channel: config.channel,
        approveEmoji: config.approveEmoji ?? '✅'
      })
      ctx.provideContext(APPROVAL_STORE_KEY, store)

      const submitTool: AppDefinition = {
        name: 'request_approval',
        description: 'Stage a model write and post it to Slack for approval.',
        toolName: 'request_approval',
        toolDescription: 'Posts the form payload to Slack and returns an approval ID.',
        toolInputSchema: {
          model: z.string(),
          parent_path: z.string().optional(),
          attributes: z.record(z.string(), z.unknown())
        },
        async handleToolCall(input, context) {
          const approval = context.approvalStore as ApprovalStore
          const id = await approval.post(
            input as { model: string; attributes: Record<string, unknown> }
          )
          return { content: [{ type: 'text', text: `Approval requested: ${id}` }] }
        }
      }

      const checkTool: AppDefinition = {
        name: 'check_approval',
        description: 'Poll for the approval status of a staged write.',
        toolName: 'check_approval',
        toolDescription: 'Returns "pending" | "approved" | "rejected".',
        toolInputSchema: { id: z.string() },
        async handleToolCall(input, context) {
          const approval = context.approvalStore as ApprovalStore
          const status = approval.status((input as { id: string }).id)
          return { content: [{ type: 'text', text: status }] }
        }
      }

      ctx.registerTool(submitTool)
      ctx.registerTool(checkTool)

      ctx.logger.info(`[${ctx.name}] active`, {
        service: ctx.mcpName,
        channel: config.channel
      })
    }
  }
}
```

```js file=src/extensions/slack-approval-extension.js
// your-server/extensions/slack-approval.ts
import { z } from 'zod'
import { defineContextKey } from '@mcp-rune/mcp-rune/extensions'
import { SlackClient } from './slack-client.js'
import { ApprovalStore } from './approval-store.js'
export const APPROVAL_STORE_KEY = defineContextKey('approvalStore')
export function slackApprovalExtension(config) {
  return {
    requires: ['apps'],
    register(ctx) {
      const formApp = ctx.getApp('new_model_app')
      if (!formApp) throw new Error('slackApproval: new_model_app app required')
      ctx.setFormSubmitMode('collect')
      const slack = new SlackClient(config.slackToken)
      const store = new ApprovalStore({
        slack,
        channel: config.channel,
        approveEmoji: config.approveEmoji ?? '✅'
      })
      ctx.provideContext(APPROVAL_STORE_KEY, store)
      const submitTool = {
        name: 'request_approval',
        description: 'Stage a model write and post it to Slack for approval.',
        toolName: 'request_approval',
        toolDescription: 'Posts the form payload to Slack and returns an approval ID.',
        toolInputSchema: {
          model: z.string(),
          parent_path: z.string().optional(),
          attributes: z.record(z.string(), z.unknown())
        },
        async handleToolCall(input, context) {
          const approval = context.approvalStore
          const id = await approval.post(input)
          return { content: [{ type: 'text', text: `Approval requested: ${id}` }] }
        }
      }
      const checkTool = {
        name: 'check_approval',
        description: 'Poll for the approval status of a staged write.',
        toolName: 'check_approval',
        toolDescription: 'Returns "pending" | "approved" | "rejected".',
        toolInputSchema: { id: z.string() },
        async handleToolCall(input, context) {
          const approval = context.approvalStore
          const status = approval.status(input.id)
          return { content: [{ type: 'text', text: status }] }
        }
      }
      ctx.registerTool(submitTool)
      ctx.registerTool(checkTool)
      ctx.logger.info(`[${ctx.name}] active`, {
        service: ctx.mcpName,
        channel: config.channel
      })
    }
  }
}
```

The LLM workflow: form Done, then `request_approval`, which tells the user "posted to #approvals, ID abc123", then polling `check_approval` until approved, then `create_model`. The same shape serves GitHub PR approvals, signed write requests and asynchronous email confirmations: intercept the submit, stage it in extension state, expose tools the LLM uses to drive the human step, and let the LLM call the real write tool on confirmation.

## Ordering and composition

Tool-flow extensions run before app tools register on the underlying `McpServer`, in the order of the keys in `toolFlowExtensions`.

## Testing

Extensions are functions. Test them by constructing a stub context and asserting the side effects:

```ts file=tests/slack-approval-extension.test.ts check=skip reason=scaffold
import { describe, expect, it, vi } from 'vitest'
import { slackApprovalExtension } from '../src/extensions/slack-approval-extension.js'

describe('slackApprovalExtension', () => {
  it('registers two tools and flips submit mode', () => {
    const tools: unknown[] = []
    const context: Record<string, unknown> = {}
    const ctx = {
      name: 'slackApproval',
      mcpName: 'test',
      registerTool: (t: unknown) => tools.push(t),
      getApp: () => ({
        resourceUri: 'ui://bookshelf/x',
        getHtml: () => '<html></html>',
        toolInputSchema: {}
      }),
      setFormSubmitMode: vi.fn(),
      provideContext: (k: { name: string }, v: unknown) => {
        context[k.name] = v
      },
      logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() }
    }

    const ext = slackApprovalExtension({ channel: '#x', slackToken: 'xoxb-test' })
    ext.register(ctx as never)

    expect(ctx.setFormSubmitMode).toHaveBeenCalledWith('collect')
    expect(tools).toHaveLength(2)
    expect(context.approvalStore).toBeDefined()
  })
})
```

```js file=tests/slack-approval-extension.test.js
import { describe, expect, it, vi } from 'vitest'
import { slackApprovalExtension } from '../src/extensions/slack-approval-extension.js'
describe('slackApprovalExtension', () => {
  it('registers two tools and flips submit mode', () => {
    const tools = []
    const context = {}
    const ctx = {
      name: 'slackApproval',
      mcpName: 'test',
      registerTool: (t) => tools.push(t),
      getApp: () => ({
        resourceUri: 'ui://bookshelf/x',
        getHtml: () => '<html></html>',
        toolInputSchema: {}
      }),
      setFormSubmitMode: vi.fn(),
      provideContext: (k, v) => {
        context[k.name] = v
      },
      logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() }
    }
    const ext = slackApprovalExtension({ channel: '#x', slackToken: 'xoxb-test' })
    ext.register(ctx)
    expect(ctx.setFormSubmitMode).toHaveBeenCalledWith('collect')
    expect(tools).toHaveLength(2)
    expect(context.approvalStore).toBeDefined()
  })
})
```

Integration-test through `createServer` with the extension registered, asserting that the MCP server exposes the new tools and that `new_model_app` advertises `submitMode: 'collect'`.

---

**Related guides:**

- [Authoring Extensions](./authoring-extensions.md): `HttpExtension` and `ApiExtension`, the siblings of `ToolFlowExtension`.
- [HTTP extensions](./extensions-http.md) and [API Extensions](./api-extensions.md): the other two references.
- [Custom MCP App](./custom-app.md#the-appdefinition): the `AppDefinition` shape `registerTool` accepts.
