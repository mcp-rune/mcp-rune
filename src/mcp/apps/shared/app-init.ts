/**
 * Shared MCP App initialization helpers.
 * Handles host context (theme, styles, fonts) setup, status bar utilities and
 * the reading of tool results.
 * Imported by each view's `app.ts` and inlined by Vite at build time.
 */

import type { App, McpUiHostContext, ToolResult } from './apps-client.js'
import {
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  stopSending
} from './apps-client.js'

/** What a status bar says a message is; its class and its live-region role follow. */
export type StatusType = 'info' | 'success' | 'error'

export function applyHostContext(ctx: McpUiHostContext | undefined, rootEl?: HTMLElement): void {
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
export function initApp(
  app: App,
  {
    rootEl = document.body,
    onTeardown
  }: { rootEl?: HTMLElement; onTeardown?: () => void | Promise<void> } = {}
): void {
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
export async function connectApp(
  app: App,
  { rootEl = document.body }: { rootEl?: HTMLElement } = {}
): Promise<void> {
  await app.connect()
  applyHostContext(app.getHostContext(), rootEl)
}

/**
 * Show a message in the status bar. An error is announced as an alert; any
 * other message as a polite status.
 */
export function showStatus(
  statusBar: HTMLElement,
  message: string,
  type: StatusType = 'info'
): void {
  statusBar.setAttribute('role', type === 'error' ? 'alert' : 'status')
  statusBar.textContent = message
  statusBar.className = 'mr-statusbar ' + type
}

/**
 * Say what a list now shows through the view's live region, the visually
 * hidden `#announcer` its markup carries, so a screen reader announces a new
 * page, a refresh or a filter that replaced the rows.
 */
export function announce(message: string): void {
  const region = document.getElementById('announcer')
  if (region) region.textContent = message
}

export function clearStatus(statusBar: HTMLElement): void {
  statusBar.removeAttribute('role')
  statusBar.className = 'mr-statusbar'
  statusBar.textContent = ''
}

/**
 * Replace a view's loading state with the error that stopped it from loading:
 * the heading falls back to the document title, the placeholder is removed,
 * and the message is announced in the status bar.
 */
export function showLoadError(
  statusBar: HTMLElement,
  message: string,
  { title, container }: { title?: HTMLElement; container: HTMLElement }
): void {
  if (title) title.textContent = document.title
  container.replaceChildren()
  showStatus(statusBar, message, 'error')
}

/**
 * What `readToolResult` answers: the data of a result that carried some, or
 * the message to show for one that did not.
 */
export type ToolRead<T> =
  | { data: T; error?: undefined; code?: undefined; failed?: undefined }
  | { data?: undefined; error: string; code?: string; failed?: true }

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
 *
 * `T` is the payload the view expects of the tool it renders, from
 * `app-payloads.ts`. It is the view's claim, not a check: a result may come
 * from an older server, so a view tests for the fields it cannot render
 * without.
 */
export function readToolResult<T extends object = Record<string, unknown>>(
  result: ToolResult | undefined,
  statusBar: HTMLElement
): ToolRead<T> {
  const { data, error, code, failed } = parseToolResult(result)
  if (!error && statusBar.getAttribute('role') === 'alert') clearStatus(statusBar)
  return { data, error, ...(code && { code }), ...(failed && { failed }) } as ToolRead<T>
}

interface ParsedResult {
  data?: Record<string, unknown>
  error?: string | null
  code?: string | undefined
  failed?: true
}

function textOf(result: ToolResult | undefined): string | undefined {
  return result?.content?.find((c) => c.type === 'text')?.text
}

function parseToolResult(result: ToolResult | undefined): ParsedResult {
  const text = textOf(result)
  if (result?.isError) {
    const payload = errorPayloadOf(text)
    return {
      error: errorMessageOf(text, payload) || 'The tool call failed',
      code: typeof payload?.code === 'string' ? payload.code : undefined,
      failed: true
    }
  }
  const structured = result?.structuredContent
  if (isRecord(structured) && !Array.isArray(structured)) {
    if (structured.error) return { error: errorMessageOf(JSON.stringify(structured)) }
    return { data: structured }
  }
  if (!text) return { error: 'The tool returned no data' }
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  if (!isRecord(data)) {
    return { error: 'The tool returned a result this view cannot read' }
  }
  if (data.error) return { error: errorMessageOf(JSON.stringify(data)) }
  return { data }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

// ─── The error a result carries ─────────────────────────────────────────────
//
// A failed result's text is read here and nowhere else, in the two ways the
// views have always read it. A status bar (`readToolResult`) shows the
// payload's `error` when that is text, otherwise the `message` of its `error`
// or of the payload, otherwise the text. A form that sends its own record
// (`parseToolError`) reads the fields the payload names, and for its message
// a top-level `message` before `error`. The two agree on plain text and on a
// payload with one of `error` and `message`; they differ on one with both.

/**
 * The JSON an error's text carries, read loosely: each field is whatever the
 * tool put there, and a payload that is not an object has none of them.
 */
type ErrorPayload =
  { error?: unknown; message?: unknown; code?: unknown; errors?: unknown } | null | undefined

/** Undefined for plain text and for no text. */
function errorPayloadOf(text: string | undefined): ErrorPayload {
  try {
    return JSON.parse(text ?? '')
  } catch {
    return undefined
  }
}

/** The message a payload states: its `error` when that is text, or the `message` of its `error` or of the payload itself. */
function statedMessageOf(payload: ErrorPayload): string | undefined {
  const error = payload?.error ?? payload
  if (typeof error === 'string') return error
  const message = (error as ErrorPayload)?.message
  return typeof message === 'string' ? message : undefined
}

/** The message of an error's text: the one its payload states, or the text itself. */
function errorMessageOf(text: string | undefined, payload = errorPayloadOf(text)): string | null {
  return text ? (statedMessageOf(payload) ?? text) : null
}

/** What a failed tool call says: the message to show, and the message of each field it names. */
export interface ToolError {
  fieldErrors: Record<string, string>
  /** Absent or undefined when the result says nothing to show: the caller has its own wording for that. */
  message?: string | undefined
}

/**
 * A value as a form may print it for a message. A list of strings is a
 * message, its items joined by commas; an object, or a list of anything
 * else, is not, since it would read as `[object Object]` or as values run
 * together.
 */
function printable(value: unknown): unknown {
  if (!isRecord(value)) return value
  const strings = Array.isArray(value) && value.every((item) => typeof item === 'string')
  return strings ? value.join() : undefined
}

/**
 * Read a failed tool call for a form: the per-field messages its payload
 * carries under `errors`, or under the `errors` of its `error`, and the
 * message to show with them, which is the first of these the payload has:
 * its `message`, the `message` of its `error`, its `error`. With fields, an
 * `error` is the message only when it is text. Without them, the text of
 * the result is the message when the payload states none that can be
 * printed, and a text that is one JSON string is that string. A payload
 * that names fields and states no message answers none, and so does a
 * result with no text. Returns null for a result that did not fail.
 */
export function parseToolError(result: ToolResult | undefined): ToolError | null {
  if (!result?.isError) return null
  const text = textOf(result)
  const payload: unknown = errorPayloadOf(text)
  if (!isRecord(payload)) {
    return { fieldErrors: {}, message: (typeof payload === 'string' && payload) || text }
  }
  const { error } = payload
  const nested = isRecord(error) ? error : undefined
  const message = printable(payload.message) || printable(nested?.message)
  const errors = payload.errors || nested?.errors
  const fieldErrors: Record<string, string> = {}
  if (!isRecord(errors)) {
    return { fieldErrors, message: String(message || printable(error) || text) }
  }
  for (const [name, value] of Object.entries(errors)) {
    fieldErrors[name] = Array.isArray(value) ? value.join('; ') : String(value)
  }
  const stated = message || (typeof error === 'string' && error)
  return { fieldErrors, message: stated ? String(stated) : undefined }
}

/**
 * Put a tool result into the model's context, when the host accepts context
 * updates: how a view hands the model a handle an app-only tool answered,
 * such as a `selectionId` or a `formDataId`. Without it, the model lists
 * the live entries with the model-visible tool that reads them.
 */
export async function handResultToModel(app: App, result: ToolResult): Promise<void> {
  if (!app.getHostCapabilities()?.updateModelContext) return
  try {
    await app.updateModelContext({ content: result.content })
  } catch {
    // The entry is stored; the model can still list it.
  }
}
