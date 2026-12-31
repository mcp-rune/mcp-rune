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
import { setHostFormat } from './host-format.js'

/** What a status bar says a message is; its class and its live-region role follow. */
export type StatusType = 'info' | 'success' | 'error'

/**
 * Apply what the host context says to the document: the theme, the host's
 * style variables and fonts, its safe-area insets, its container's
 * dimensions, and the locale and time zone dates are shown in. `ctx` is the whole context the App holds, which it merges from
 * every change the host sent, so a change that names one field leaves the
 * others as they were.
 *
 * Safe-area insets are added to the view's own gutter (`--mr-safe-*`, read
 * by `body` in `base.css`), so a host that sends zeros keeps it. A fixed or
 * maximum container height bounds the document, which then scrolls inside
 * it; a fixed or maximum width bounds it the same way.
 */
export function applyHostContext(ctx: McpUiHostContext | undefined, rootEl?: HTMLElement): void {
  if (ctx?.theme) applyDocumentTheme(ctx.theme)
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables)
  if (ctx?.styles?.css?.fonts) applyHostFonts(ctx.styles.css.fonts)
  if (ctx?.safeAreaInsets && rootEl) {
    for (const side of ['top', 'right', 'bottom', 'left'] as const) {
      const inset = Number(ctx.safeAreaInsets[side])
      rootEl.style.setProperty(`--mr-safe-${side}`, `${inset > 0 ? inset : 0}px`)
    }
  }
  if (ctx?.containerDimensions) applyContainerDimensions(ctx.containerDimensions)
  setHostFormat({ locale: ctx?.locale, timeZone: ctx?.timeZone })
}

/** The dimensions a host gives the frame it shows the view in. */
type ContainerDimensions = NonNullable<McpUiHostContext['containerDimensions']>

function applyContainerDimensions(dimensions: ContainerDimensions): void {
  const root = document.documentElement.style
  const px = (value: unknown) => (Number(value) > 0 ? `${Number(value)}px` : '')
  const bounds = dimensions as Partial<
    Record<'height' | 'maxHeight' | 'width' | 'maxWidth', number>
  >
  root.height = px(bounds.height)
  root.maxHeight = px(bounds.maxHeight)
  root.width = px(bounds.width)
  root.maxWidth = px(bounds.maxWidth)
  root.overflowY = root.height || root.maxHeight ? 'auto' : ''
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
  // Called through the console, not handed it: a console whose methods need
  // their receiver (happy-dom's) throws on an unbound call.
  app.onerror = (error) => console.error(error)
  app.onteardown = async () => {
    await onTeardown?.()
    stopSending(app)
    return {}
  }
  app.addEventListener('toolcancelled', (params) => {
    const reason = typeof params?.reason === 'string' && params.reason ? `: ${params.reason}` : ''
    endLoading(`The call was cancelled${reason}`, 'status')
  })
  app.addEventListener('hostcontextchanged', () => applyHostContext(app.getHostContext(), rootEl))
  showHeaderIcon()
  // A live region is announced only when it is in the page before its text
  // changes: the status bar is one from the start, empty and taking no room.
  document.getElementById('status-bar')?.setAttribute('role', 'status')
}

// ─── Loaded, or a load error stands ─────────────────────────────────────────
//
// A view is in one of two states. Its content is loaded, or a load error
// stands: an error result for its own tool (`showLoadError`), a cancelled
// call or a failed connect (`endLoading`). A load error disables every
// control the view shows and is the status bar's alert. Only a successful
// draw of the view's content ends it (`drawContent`), whoever fetched the
// data: the host's delivered result, or the view's own fetch of a page, a
// filter, a search or a refresh. A helper tool's answer (a select, a remove,
// a workflow's launch) never ends it: its answer, a failure or a success, is
// said at once as a line under the alert, a success is said again once the
// content is drawn, and clearing the status bar leaves the alert, so a view
// whose controls a load error disabled always says why.

/** The message of the load error that stands, or null when the view's content is loaded. */
let loadError: string | null = null

/** The latest status raised while a load error stands, which the next draw shows once. */
let deferred: { message: string; type: StatusType } | null = null

/** Whether a load error stands: the view's controls are disabled until its content is drawn. */
export function loadErrorStands(): boolean {
  return loadError !== null
}

/**
 * Draw the view's content with `draw`, from the host's result or from the
 * view's own fetch; never for a helper tool's answer. A load error that
 * stands ends first: the controls it disabled are enabled and its alert
 * leaves the status bar, and only then does `draw` run, so every state the
 * draw sets (a last page's Next disabled, a gate's Done) is the one left.
 * If `draw` throws, the load error stands again and the error is rethrown.
 * Once drawn, a status raised while the load error stood is shown.
 */
export function drawContent(statusBar: HTMLElement, draw: () => void): void {
  const stood = loadError
  if (stood !== null) {
    loadError = null
    enableActions(statusBar.ownerDocument)
    clearStatus(statusBar)
  }
  try {
    draw()
  } catch (err) {
    if (stood !== null) standLoadError(statusBar, stood)
    throw err
  }
  if (stood !== null && deferred) {
    const { message, type } = deferred
    deferred = null
    showStatus(statusBar, message, type)
  }
}

/** Make `message` the load error that stands: the controls disabled, the message the alert. */
function standLoadError(statusBar: HTMLElement, message: string): void {
  disableActions()
  loadError = null
  showStatus(statusBar, message, 'error')
  loadError = message
}

/**
 * Connect to the host, then apply the host context it answered `ui/initialize`
 * with. A host that refuses the handshake, or that cannot be reached, is said
 * so in place of the loading skeleton; answers whether the view connected.
 */
export async function connectApp(
  app: App,
  { rootEl = document.body }: { rootEl?: HTMLElement } = {}
): Promise<boolean> {
  try {
    await app.connect()
  } catch (err) {
    endLoading(`This view could not connect to the host: ${(err as Error).message}`, 'alert')
    return false
  }
  applyHostContext(app.getHostContext(), rootEl)
  return true
}

/**
 * End a view's loading state that no result will end: the skeleton's live
 * region, already announced as loading, says `message` in its place, as a
 * status or, for a failure, an alert. A view that has rendered its result
 * has no skeleton left, and nothing changes.
 */
function endLoading(message: string, role: 'status' | 'alert'): void {
  const blocks = document.querySelectorAll<HTMLElement>('.mr-skeleton-block')
  for (const block of blocks) {
    block.removeAttribute('aria-busy')
    block.setAttribute('role', role)
    block.className = 'mr-empty'
    block.textContent = message
  }
  // No result will come for the controls to act on.
  if (blocks.length > 0) {
    disableActions()
    loadError = message
  }
}

/**
 * Show the header icon a deployer set (`--header-icon`, from the registry's
 * `headerIcon` or its theme overrides): the title draws it only when it
 * carries `data-with-icon`, since a stylesheet cannot test whether a
 * variable is set.
 */
function showHeaderIcon(): void {
  const icon = getComputedStyle(document.documentElement).getPropertyValue('--header-icon').trim()
  if (!icon || icon === 'none') return
  for (const title of document.querySelectorAll('.mr-title'))
    title.setAttribute('data-with-icon', '')
}

/**
 * Show a message in the status bar, the live region `initApp` made of it. An
 * error is announced as an alert; any other message as a polite status.
 * While a load error stands, every message is a second line under it, the
 * alert unchanged and the controls still disabled, a later line replacing an
 * earlier one; the latest message that is not an error is shown again, as
 * itself, once the content is drawn (`drawContent`).
 */
export function showStatus(
  statusBar: HTMLElement,
  message: string,
  type: StatusType = 'info'
): void {
  if (loadError !== null) {
    // The load error stays the alert and its first line; the message is said
    // at once as the second. Other news than a failure is kept for the draw,
    // the latest replacing the one before; a failure replaces what was kept.
    deferred = type === 'error' ? null : { message, type }
    const line = (text: string) => {
      const div = document.createElement('div')
      div.textContent = text
      return div
    }
    statusBar.setAttribute('role', 'alert')
    statusBar.className = 'mr-statusbar error'
    statusBar.replaceChildren(line(loadError), line(message))
    return
  }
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

/**
 * Empty the status bar, which stays a polite live region for the next
 * message. While a load error stands it stays: only `drawContent` ends it.
 */
export function clearStatus(statusBar: HTMLElement): void {
  if (loadError !== null) return
  statusBar.setAttribute('role', 'status')
  statusBar.className = 'mr-statusbar'
  statusBar.textContent = ''
}

/**
 * Replace a view's loading state, or the result it showed, with the error
 * that stopped it from loading: the heading falls back to the document
 * title, the content is removed, the message is announced in the status
 * bar, and every control the view still shows is disabled, since what it
 * would act on is gone.
 */
export function showLoadError(
  statusBar: HTMLElement,
  message: string,
  { title, container }: { title?: HTMLElement; container: HTMLElement }
): void {
  if (title) title.textContent = document.title
  container.replaceChildren()
  standLoadError(statusBar, message)
}

/** Marks a control `disableActions` disabled, which `enableActions` gives back. */
const DISABLED_BY_LOAD = 'data-mr-load-disabled'

function disableActions(): void {
  for (const control of document.querySelectorAll<
    HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >('button, input, select, textarea')) {
    if (control.disabled) continue
    control.disabled = true
    control.setAttribute(DISABLED_BY_LOAD, '')
  }
  for (const link of document.querySelectorAll<HTMLElement>('a[href]')) {
    if (link.getAttribute('aria-disabled') === 'true') continue
    link.setAttribute('aria-disabled', 'true')
    link.tabIndex = -1
    link.setAttribute(DISABLED_BY_LOAD, '')
  }
}

/**
 * Keep `control` disabled while a load error stands, as if the error had
 * disabled it: for a control a call in flight disabled when the error came,
 * which `drawContent` then enables with the rest.
 */
export function keepDisabledUntilLoaded(control: HTMLButtonElement): void {
  control.disabled = true
  control.setAttribute(DISABLED_BY_LOAD, '')
}

/** Enable again what `disableActions` disabled: the view's content is drawn. */
function enableActions(doc: Document): void {
  for (const element of doc.querySelectorAll<HTMLElement>(`[${DISABLED_BY_LOAD}]`)) {
    element.removeAttribute(DISABLED_BY_LOAD)
    if (element.tagName === 'A') {
      element.removeAttribute('aria-disabled')
      element.removeAttribute('tabindex')
    } else {
      ;(element as HTMLButtonElement).disabled = false
    }
  }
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
 * one, but not a load error's alert, which only `drawContent` ends.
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
