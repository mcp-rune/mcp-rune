/**
 * Shared MCP App initialization helpers.
 * Handles host context (theme, styles, fonts) setup and status bar utilities.
 * Imported by app.js files and inlined by Vite at build time.
 */

import {
  applyDocumentTheme,
  applyHostStyleVariables,
  applyHostFonts,
  stopSending
} from './apps-client.js'

export function applyHostContext(ctx, rootEl) {
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx?.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
  if (ctx?.safeAreaInsets && rootEl) {
    const { top = 0, right = 0, bottom = 0, left = 0 } = ctx.safeAreaInsets
    rootEl.style.paddingTop = `${top}px`
    rootEl.style.paddingRight = `${right}px`
    rootEl.style.paddingBottom = `${bottom}px`
    rootEl.style.paddingLeft = `${left}px`
  }
}

/**
 * Register the listeners every view shares: errors, teardown, a cancelled tool
 * call and a changed host context. Call it before `connectApp`, with every
 * listener the view registers itself: the App is created `strict`, so a
 * listener added after `connect()` throws.
 *
 * `onTeardown` is where a view stops the work it has pending, such as a timer
 * it armed; the host unmounts the view once the teardown is answered. Once it
 * is, the App sends the host nothing more (`stopSending`).
 */
export function initApp(app, { rootEl = document.body, onTeardown } = {}) {
  app.onerror = console.error
  app.onteardown = async () => {
    await onTeardown?.()
    stopSending(app)
    return {}
  }
  app.addEventListener('toolcancelled', (params) =>
    console.info('Tool call cancelled:', params?.reason)
  )
  app.addEventListener('hostcontextchanged', (params) => applyHostContext(params, rootEl))
}

/** Connect to the host, then apply the host context it answered `ui/initialize` with. */
export async function connectApp(app, { rootEl = document.body } = {}) {
  await app.connect()
  applyHostContext(app.getHostContext(), rootEl)
}

/**
 * Show a message in the status bar. An error is announced as an alert; any
 * other message as a polite status.
 */
export function showStatus(statusBar, message, type = 'info') {
  statusBar.setAttribute('role', type === 'error' ? 'alert' : 'status')
  statusBar.textContent = message
  statusBar.className = 'mr-statusbar ' + type
}

/**
 * Say what a list now shows through the view's live region, the visually
 * hidden `#announcer` its markup carries, so a screen reader announces a new
 * page, a refresh or a filter that replaced the rows.
 */
export function announce(message) {
  const region = document.getElementById('announcer')
  if (region) region.textContent = message
}

export function clearStatus(statusBar) {
  statusBar.removeAttribute('role')
  statusBar.className = 'mr-statusbar'
  statusBar.textContent = ''
}

/**
 * Replace a view's loading state with the error that stopped it from loading:
 * the heading falls back to the document title, the placeholder is removed,
 * and the message is announced in the status bar.
 */
export function showLoadError(statusBar, message, { title, container }) {
  if (title) title.textContent = document.title
  container.replaceChildren()
  showStatus(statusBar, message, 'error')
}

/**
 * Read the data of a tool result: its `structuredContent`, where an app tool
 * puts what its view renders, or, when it carries none, the JSON of its first
 * text block, as a host's cached view of an older server, or a tool that
 * answers JSON text, sends it. Returns `{ data }`, or `{ error }` with the
 * message to show when the call failed (`isError`), carried no data, did not
 * parse into an object, or answered with an `error` field. A failed call
 * whose payload names a `code` beside its `error` also returns that `code`,
 * for a view that answers one failure differently from the others, and
 * `failed: true`, which a result that only carries nothing readable lacks. A
 * readable result clears an error the status bar still shows from an earlier
 * one.
 */
export function readToolResult(result, statusBar) {
  const { data, error, code, failed } = parseToolResult(result)
  if (!error && statusBar.getAttribute('role') === 'alert') clearStatus(statusBar)
  return { data, error, ...(code && { code }), ...(failed && { failed }) }
}

function parseToolResult(result) {
  const text = result?.content?.find((c) => c.type === 'text')?.text
  if (result?.isError) {
    return {
      error: errorMessageOf(text) || 'The tool call failed',
      code: errorCodeOf(text),
      failed: true
    }
  }
  const structured = result?.structuredContent
  if (typeof structured === 'object' && structured !== null && !Array.isArray(structured)) {
    if (structured.error) return { error: errorMessageOf(JSON.stringify(structured)) }
    return { data: structured }
  }
  if (!text) return { error: 'The tool returned no data' }
  let data
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  if (typeof data !== 'object' || data === null) {
    return { error: 'The tool returned a result this view cannot read' }
  }
  if (data.error) return { error: errorMessageOf(JSON.stringify(data)) }
  return { data }
}

function errorCodeOf(text) {
  try {
    const code = JSON.parse(text)?.code
    return typeof code === 'string' ? code : undefined
  } catch {
    return undefined
  }
}

function errorMessageOf(text) {
  if (!text) return null
  try {
    const parsed = JSON.parse(text)
    const error = parsed?.error ?? parsed
    if (typeof error === 'string') return error
    if (typeof error?.message === 'string') return error.message
  } catch {
    /* plain-text error */
  }
  return text
}

/**
 * Put a tool result into the model's context, when the host accepts context
 * updates: how a view hands the model a handle an app-only tool answered,
 * such as a `selectionId` or a `formDataId`. Without it, the model lists
 * the live entries with the model-visible tool that reads them.
 */
export async function handResultToModel(app, result) {
  if (!app.getHostCapabilities()?.updateModelContext) return
  try {
    await app.updateModelContext({ content: result.content })
  } catch {
    // The entry is stored; the model can still list it.
  }
}
