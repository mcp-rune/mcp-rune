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
 * rest of `src`.
 *
 * Moving the Apps package to another line changes this file. A name the new
 * line drops or renames is re-exported here under the name the views use, so
 * the views and their tests change only where the protocol itself changes.
 *
 * See docs/adr/protocol.md.
 */

import { App } from '@modelcontextprotocol/ext-apps'

export {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'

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
export function createApp(info) {
  return new App(
    info,
    { availableDisplayModes: ['inline'] },
    { autoResize: true, strict: true, webMcpBridge: false }
  )
}
