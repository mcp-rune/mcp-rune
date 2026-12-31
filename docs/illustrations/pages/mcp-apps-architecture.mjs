// pages/mcp-apps-architecture.mjs
//
// Authoring source for the apps architecture guide's illustrations:
//   - layered:   the host, server and backend boxes of an app, joined by
//                the MCP protocol and by HTTP with the caller's token.
//   - selection: the view, the selection store and tools, and the model.

import { colors, text, rect, line, band, panel, svg, verticalConnector } from '../illus.mjs'

// Build the three-box diagram: the host with its sandboxed view, the
// server with its registry, and the backend API.
function buildLayeredFigure() {
  const width = 880
  const height = 640

  const altText =
    'An MCP app in three boxes. The MCP host holds a sandboxed iframe with ' +
    'the view, a single-file HTML bundle. The host sends the view ' +
    'ontoolinput, the model arguments, ontoolresult, the data to draw, and ' +
    'onhostcontextchanged, theme, fonts and locale. The view calls ' +
    "callServerTool('create_model') and callServerTool('find_model_app'). " +
    'Over the MCP protocol, the MCP server holds the AppRegistry, which ' +
    'registers tools such as new_model_app and find_model_app and resources ' +
    'such as ui://bookshelf/new-model-app, and the schema generators, pure ' +
    "functions with no API calls. Over HTTP with the caller's token, the " +
    'backend API serves association options, records and search.'

  let body = ''

  // ----- Box 1: MCP host with the sandboxed iframe -------------------
  body += band(24, 56, 832, 256, 'MCP HOST', { dot: colors.teal, labelFill: colors.teal })
  body += panel(48, 100, 784, 196, 'Sandboxed iframe', { fill: colors.panel })
  body += text(68, 152, 'The view (single-file HTML bundle)', { size: 11.5, fill: colors.inkMuted })
  const inbound = [
    ['← ontoolinput', "the model's arguments"],
    ['← ontoolresult', 'the data to draw'],
    ['← onhostcontextchanged', 'theme, fonts, locale']
  ]
  let rowY = 180
  for (const [name, meaning] of inbound) {
    body += text(68, rowY, name, { size: 11.5, fill: colors.accentSoft })
    body += text(320, rowY, meaning, { size: 11, fill: colors.inkDim })
    rowY += 20
  }
  const outbound = [
    "→ callServerTool('create_model', { … })",
    "→ callServerTool('find_model_app', { … })"
  ]
  rowY += 8
  for (const call of outbound) {
    body += text(68, rowY, call, { size: 11.5, fill: colors.teal })
    rowY += 20
  }

  body += verticalConnector(440, 312, 356, 'MCP protocol')

  // ----- Box 2: MCP server -------------------------------------------
  body += band(24, 356, 832, 134, 'MCP SERVER', { dot: colors.accent, labelFill: '#c9b8ff' })
  body += text(48, 412, 'AppRegistry', { size: 12, fill: colors.ink })
  body += text(68, 432, 'tools:', { size: 11.5, fill: colors.amber })
  body += text(148, 432, 'new_model_app, find_model_app, …', { size: 11.5, fill: colors.inkSoft })
  body += text(68, 450, 'resources:', { size: 11.5, fill: colors.amber })
  body += text(148, 450, 'ui://bookshelf/new-model-app, …', { size: 11.5, fill: colors.inkSoft })
  body += text(48, 474, 'Schema generators (pure functions, no API calls)', {
    size: 11.5,
    fill: colors.inkMuted
  })

  body += verticalConnector(440, 490, 534, "HTTP (the caller's token)")

  // ----- Box 3: backend API ------------------------------------------
  body += band(24, 534, 832, 80, 'BACKEND API', { dot: colors.amber, labelFill: colors.amber })
  body += text(48, 590, 'Association options, records, search', {
    size: 11.5,
    fill: colors.inkSoft
  })

  const rendered = svg(width, height, 'MCP APP · HOST, SERVER, BACKEND', body, { alt: altText })
  return { svg: rendered, alt: altText }
}

// Build the selection figure: the view stores a selection through its
// app-only tool, the server keeps it per principal behind a handle, and
// the model reads it back through the shared tools.
function buildSelectionFigure() {
  const width = 880
  const height = 660

  const altText =
    'Where a selection lives, in three boxes. The view stores what the user ' +
    "checked through its app-only tool, callServerTool('select_find_records') " +
    'with model, mode, ids, total and strategy. Over the MCP protocol, the ' +
    'server holds a SelectionStore, one per process, partitioned by principal ' +
    'and keyed by selectionId. The per-app tools select_find_records, ' +
    'select_view_records, select_autocomplete_records and select_multi_records ' +
    'are visible to the app only. get_selection and add_to_selection are ' +
    'visible to the model. remove_from_selection, clear_selection and ' +
    'materialize_selection are visible to the model and the app. The model ' +
    'reads the selection with get_selection and a selectionId, or lists the ' +
    'live selections without one.'

  let body = ''

  // ----- Box 1: the view ---------------------------------------------
  body += band(24, 56, 832, 118, 'VIEW', { dot: colors.teal, labelFill: colors.teal })
  body += text(48, 100, 'The user checks records, then sends them:', {
    size: 11.5,
    fill: colors.inkSoft
  })
  body += rect(48, 112, 784, 42, { radius: 8, fill: colors.frame, stroke: colors.line })
  body += text(64, 130, "callServerTool('select_find_records', {", {
    size: 11,
    fill: colors.accentSoft
  })
  body += text(64, 146, "  selectionId?, model, mode: 'ids', ids, total, strategy })", {
    size: 11,
    fill: colors.inkMuted
  })

  body += verticalConnector(440, 174, 218, 'MCP protocol')

  // ----- Box 2: the server -------------------------------------------
  body += band(24, 218, 832, 252, 'MCP SERVER', { dot: colors.accent, labelFill: '#c9b8ff' })
  body += text(48, 262, 'SelectionStore', { size: 12, fill: colors.ink })
  body += text(170, 262, 'one per process · partitioned by principal · keyed by selectionId', {
    size: 10.5,
    fill: colors.inkDim
  })
  body += line(44, 280, 836, 280, { stroke: colors.line, dash: '2 4' })

  body += text(48, 304, 'Per-app tools', { size: 11.5, fill: colors.amber })
  body += text(160, 304, "visibility: ['app']", { size: 10.5, fill: colors.inkDim })
  body += text(
    64,
    322,
    'select_find_records · select_view_records · select_autocomplete_records · select_multi_records',
    { size: 10.5, fill: colors.inkMuted }
  )

  body += text(48, 352, 'Shared tools', { size: 11.5, fill: colors.teal })
  body += text(64, 372, 'get_selection · add_to_selection', { size: 10.5, fill: colors.inkMuted })
  body += text(560, 372, "visibility: ['model']", { size: 10.5, fill: colors.inkDim })
  body += text(64, 392, 'remove_from_selection · clear_selection · materialize_selection', {
    size: 10.5,
    fill: colors.inkMuted
  })
  body += text(560, 392, "visibility: ['model', 'app']", { size: 10.5, fill: colors.inkDim })

  body += verticalConnector(440, 470, 514, 'reads')

  // ----- Box 3: the model --------------------------------------------
  body += band(24, 514, 832, 112, 'MODEL', { dot: colors.amber, labelFill: colors.amber })
  body += text(48, 566, 'get_selection({ selectionId })  →  the selection', {
    size: 11.5,
    fill: colors.inkSoft
  })
  body += text(48, 590, 'get_selection()  →  the live selections', {
    size: 11.5,
    fill: colors.inkMuted
  })

  const rendered = svg(width, height, 'SELECTION · VIEW, STORE, MODEL', body, { alt: altText })
  return { svg: rendered, alt: altText }
}

export const layered = buildLayeredFigure()
export const selection = buildSelectionFigure()
