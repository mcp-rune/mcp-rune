/**
 * The browser-side protocol seam: the one view module that imports the MCP
 * Apps client (`@modelcontextprotocol/ext-apps`).
 *
 * The view bundles run in the host's iframe and are built by Vite, which
 * inlines this module and the package into each bundle, so they cannot share
 * the Node seam (`src/mcp/protocol/index.ts`) that the server imports. Every
 * view file imports the Apps client from here; the lint rule in
 * `eslint.config.js` and the guard test
 * `only the protocol seam imports the MCP SDK packages` keep it out of the
 * rest of `src`. The types the views name, such as `App` and `ToolResult`,
 * are exported from here too, so no view names the package for a type.
 *
 * Moving the Apps package to another line changes this file. A name the new
 * line drops or renames is re-exported here under the name the views use, so
 * the views and their tests change only where the protocol itself changes.
 *
 * See docs/adr/protocol.md.
 */

// This import stays first, and the two below stay after it. Zod decides once
// whether it may compile validators by calling `Function('')`, which a view's
// policy blocks (it has no `'unsafe-eval'`), and the Apps client builds its
// schemas, which makes that decision, as its module evaluates. The client sets
// `jitless` in the `App` constructor, after the probe has run, so the setting
// has to be made here, before the client's module evaluates.
import './zod-jitless.js'

import { App } from '@modelcontextprotocol/ext-apps'

export type { App, McpUiHostContext } from '@modelcontextprotocol/ext-apps'
export {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'

/** A tool result: what the host delivers to a view, and what a tool the view calls answers. */
export type ToolResult = Awaited<ReturnType<App['callServerTool']>>

/** What a view tells the host of itself: its name and its version. */
export type AppInfo = ConstructorParameters<typeof App>[0]

/**
 * Create a view's App with the options every view shares, so no view sets
 * them and none can differ:
 *
 * - `availableDisplayModes: ['inline']` declares how a view renders, as the
 *   2026-01-26 revision of the Apps specification asks of a view. From 2.2.0
 *   the package prefers the same list on the UI resource and reads this field
 *   as the fallback; hosts that follow the revision read this one.
 * - `autoResize: true` is passed explicitly: any options object replaces the
 *   package's defaults, and without it a view's height would freeze at its
 *   first paint.
 * - `strict: true` makes a listener registered after `connect()` throw, where
 *   it only logged a warning, because the host may have sent the notification
 *   it listens for before the listener existed.
 * - `webMcpBridge: false` keeps the package from mirroring tools into
 *   `document.modelContext`. The bridge is on by default from 2.1.0 and targets
 *   a WebMCP draft that has since changed shape; no view registers a tool.
 */
export function createApp(info: AppInfo): App {
  const app = new App(
    info,
    { availableDisplayModes: ['inline'] },
    { autoResize: true, strict: true, webMcpBridge: false }
  )
  silenceAfterTeardown(app)
  return app
}

/** The Apps whose host has torn them down, which send it nothing more. */
const tornDown = new WeakSet<App>()

/**
 * What an App sends the host, and what it answers a call with after teardown:
 * a request the view awaits never settles, so a chain of calls the view was
 * in the middle of stops at its next step; a notification nobody awaits for
 * its result settles at once.
 */
const OUTGOING_REQUESTS = [
  'callServerTool',
  'readServerResource',
  'listServerResources',
  'createSamplingMessage',
  'sendMessage',
  'updateModelContext',
  'setViewState',
  'openLink',
  'sendOpenLink',
  'downloadFile',
  'requestDisplayMode'
] as const satisfies readonly (keyof App)[]
const OUTGOING_NOTIFICATIONS = [
  'sendLog',
  'sendSizeChanged',
  'requestTeardown',
  'sendToolListChanged'
] as const satisfies readonly (keyof App)[]

type Outgoing = (typeof OUTGOING_REQUESTS)[number] | (typeof OUTGOING_NOTIFICATIONS)[number]
type Send = (...args: unknown[]) => Promise<unknown>

/** Replace `app[name]` with a send that answers `afterTeardown()` once the App is torn down. */
function silence<K extends Outgoing>(app: App, name: K, afterTeardown: () => Promise<unknown>) {
  const send = app[name] as Send
  const silenced: Send = (...args) => (tornDown.has(app) ? afterTeardown() : send.apply(app, args))
  app[name] = silenced as App[K]
}

function silenceAfterTeardown(app: App): void {
  for (const name of OUTGOING_REQUESTS) silence(app, name, () => new Promise(() => {}))
  for (const name of OUTGOING_NOTIFICATIONS) silence(app, name, () => Promise.resolve())
}

/**
 * Stop `app` sending the host anything: tool calls, messages, model-context
 * updates, logs, links and the rest. `initApp` calls it once the host's
 * teardown request is answered, because the host unmounts the view and a view
 * that goes on writing to it, with a result that arrives late or an input
 * typed after, acts on a conversation it is no longer part of.
 */
export function stopSending(app: App): void {
  tornDown.add(app)
}
