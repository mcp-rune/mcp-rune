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
 * See docs/architecture/decisions/0020-one-seam-around-the-mcp-sdk.md.
 */

export {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables
} from '@modelcontextprotocol/ext-apps'
