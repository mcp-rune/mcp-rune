/**
 * The host page: the browser side of the test host, bundled in memory by
 * `host-site.ts` and served on the host origin.
 *
 * It is a host as the MCP Apps specification describes one, built from the
 * real parts: the MCP SDK's `Client` over Streamable HTTP, pinned to revision
 * 2026-07-28 and declaring the Apps extension, reaches the framework's HTTP
 * server through `/mcp`; the Apps package's own `AppBridge` speaks to the view
 * over its `PostMessageTransport`. To open an app it reads the tool's
 * `ui://` resource, hands the HTML and its declared `_meta.ui` to the site,
 * which serves the view on the sandbox origin under the policy it declares,
 * mounts that in a sandboxed iframe, completes `ui/initialize`, then sends
 * the tool input and the tool's result. Every tool call the view makes is
 * forwarded to the server and recorded, as are its context updates, its
 * messages and its size changes, which also set the iframe's height.
 * Opened with `proxyWithoutApps`, it forwards the view's calls through a
 * second client that declares no Apps extension, as a host may whose
 * proxied calls carry no capabilities of their own.
 *
 * Tests drive it through `window.mcpHost`. Opened with `?tool=<name>` and,
 * optionally, `&args=<json>` and `&theme=dark`, it opens that app itself, for
 * a person or an agent's browser; with no tool it lists the app tools.
 */

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import {
  AppBridge,
  buildAllowAttribute,
  type McpUiAppCapabilities,
  type McpUiHostContext,
  type McpUiResourceMeta,
  PostMessageTransport
} from '@modelcontextprotocol/ext-apps/app-bridge'

const REVISION = '2026-07-28'
const HOST_INFO = { name: 'mcp-rune-test-host', version: '1.0.0' }

export interface ToolCallRecord {
  name: string
  arguments: Record<string, unknown>
}

/** How a tool result the host handed the view carried its data. */
export interface ToolResultRecord {
  name: string
  /** Whether it carried `structuredContent`. */
  structured: boolean
  /** Whether a text block of its `content` was a JSON object, as a payload sent as text is. */
  payloadInContent: boolean
}

/** What the host saw of the view it has open. */
export interface HostRecord {
  toolCalls: ToolCallRecord[]
  /** Every tool result the host handed the view: the one it opened with, then each call's. */
  toolResults: ToolResultRecord[]
  /** The text of every context update the view handed the model. */
  modelContext: string[]
  /** The text of every message the view sent the conversation. */
  messages: string[]
  /** Every `ui/notifications/size-changed` the view sent. */
  sizes: Array<{ width?: number; height?: number }>
  /** Every link the view asked the host to open. */
  links: string[]
  /** The capabilities the view declared at `ui/initialize`, once it initialized. */
  appCapabilities?: McpUiAppCapabilities
}

export interface OpenOptions {
  hostContext?: McpUiHostContext
  /** Cancel the call, with this reason, in place of sending its result, as a host does when the person stops it. */
  cancel?: string
  /** Answer the view's `ui/initialize` with an error, as a host that cannot serve it does, and send nothing more. */
  refuseInitialize?: boolean
  /**
   * Forward the view's own tool calls through a client that declares no
   * Apps extension, as a host may whose proxied calls declare nothing; the
   * model's call that opens the app still declares it.
   */
  proxyWithoutApps?: boolean
}

export interface McpHost {
  /** Open an app tool, as a host does when the model calls it; resolves once its result is sent. */
  open(tool: string, args: Record<string, unknown>, options?: OpenOptions): Promise<void>
  /** Send the open view a new host context, as a host whose theme changes does. */
  setHostContext(hostContext: McpUiHostContext): void
  /** Ask the open view to tear down, as a host does before unmounting it; resolves with its answer. */
  teardown(): Promise<unknown>
  /** Remove the open view's iframe. */
  unmount(): void
  /**
   * Hold every call the view makes to `tool` before it reaches the server,
   * as a slow backend does, until the returned `release` is called; a call
   * is recorded when it arrives.
   */
  hold(tool: string): () => void
  record: HostRecord
}

declare global {
  interface Window {
    mcpHost: McpHost
  }
}

const APPS_EXTENSION = {
  'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] }
}

let connected: Promise<Client> | undefined
let connectedWithoutApps: Promise<Client> | undefined

async function connectClient(declaresApps: boolean): Promise<Client> {
  const mcp = new Client(HOST_INFO, {
    versionNegotiation: { mode: { pin: REVISION } },
    capabilities: declaresApps ? { extensions: APPS_EXTENSION } : {}
  })
  await mcp.connect(new StreamableHTTPClientTransport(new URL('/mcp', location.href)))
  return mcp
}

function client(): Promise<Client> {
  connected ??= connectClient(true)
  return connected
}

/** A client of the same host that declares no Apps extension on its requests. */
function clientWithoutApps(): Promise<Client> {
  connectedWithoutApps ??= connectClient(false)
  return connectedWithoutApps
}

const held = new Map<string, Promise<void>>()

function hold(tool: string): () => void {
  let release!: () => void
  held.set(
    tool,
    new Promise<void>((resolve) => {
      release = resolve
    })
  )
  return () => {
    release()
    held.delete(tool)
  }
}

const record: HostRecord = {
  toolCalls: [],
  toolResults: [],
  modelContext: [],
  messages: [],
  sizes: [],
  links: []
}
let bridge: AppBridge | undefined
let frame: HTMLIFrameElement | undefined

function texts(content: Array<{ type: string; text?: string }> | undefined): string[] {
  return (content ?? []).flatMap((block) => (block.type === 'text' ? [block.text ?? ''] : []))
}

function isJsonObject(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null
  } catch {
    return false
  }
}

/** Record how `result` of `name` carries its data, and hand it on. */
function recordResult<T extends { content?: unknown; structuredContent?: unknown }>(
  name: string,
  result: T
): T {
  record.toolResults.push({
    name,
    structured: result.structuredContent !== undefined,
    payloadInContent: texts(result.content as Array<{ type: string; text?: string }>).some(
      isJsonObject
    )
  })
  return result
}

async function serveView(uri: string, html: string, ui: McpUiResourceMeta): Promise<string> {
  const reply = await fetch('/views', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uri, html, ui })
  })
  const { url } = (await reply.json()) as { url: string }
  return url
}

async function open(
  tool: string,
  args: Record<string, unknown>,
  { hostContext, cancel, refuseInitialize = false, proxyWithoutApps = false }: OpenOptions = {}
): Promise<void> {
  unmount()
  record.toolCalls = []
  record.toolResults = []
  record.modelContext = []
  record.messages = []
  record.sizes = []
  record.links = []
  delete record.appCapabilities

  const mcp = await client()
  const proxy = proxyWithoutApps ? await clientWithoutApps() : mcp
  const { tools } = await mcp.listTools()
  const listed = tools.find((candidate) => candidate.name === tool)
  const resourceUri = (listed?._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri
  if (!listed || !resourceUri) throw new Error(`${tool} is not an app tool on this server`)
  const { contents } = await mcp.readResource({ uri: resourceUri })
  const item = contents[0] as { text: string; _meta?: { ui?: McpUiResourceMeta } }
  const ui = item._meta?.ui ?? {}
  const url = await serveView(resourceUri, item.text, ui)

  const iframe = document.createElement('iframe')
  iframe.title = listed.title ?? listed.name
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms')
  const allow = buildAllowAttribute(ui.permissions)
  if (allow) iframe.setAttribute('allow', allow)
  document.getElementById('host')!.replaceChildren(iframe)
  frame = iframe

  if (refuseInitialize) {
    refuse(iframe, url)
    return
  }

  const appBridge = new AppBridge(
    null,
    HOST_INFO,
    {
      serverTools: {},
      updateModelContext: { text: {} },
      message: { text: {} },
      openLinks: {},
      logging: {}
    },
    { hostContext: hostContext ?? { theme: 'light', displayMode: 'inline' } }
  )
  appBridge.oncalltool = async (params) => {
    record.toolCalls.push({ name: params.name, arguments: params.arguments ?? {} })
    await held.get(params.name)
    return recordResult(params.name, await proxy.callTool(params)) as Awaited<
      ReturnType<NonNullable<AppBridge['oncalltool']>>
    >
  }
  appBridge.onupdatemodelcontext = async ({ content }) => {
    record.modelContext.push(...texts(content as Array<{ type: string; text?: string }>))
    return {}
  }
  appBridge.onmessage = async ({ content }) => {
    record.messages.push(...texts(content as Array<{ type: string; text?: string }>))
    return {}
  }
  appBridge.onopenlink = async ({ url: link }) => {
    record.links.push(link)
    return {}
  }
  appBridge.onsizechange = ({ width, height }) => {
    record.sizes.push({ width, height })
    if (height !== undefined) iframe.style.height = `${height}px`
  }
  const initialized = new Promise<void>((resolve) => {
    appBridge.oninitialized = () => {
      record.appCapabilities = appBridge.getAppCapabilities()
      resolve()
    }
  })
  await appBridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!))
  bridge = appBridge
  iframe.src = url
  await initialized

  await appBridge.sendToolInput({ arguments: args })
  if (cancel !== undefined) {
    await appBridge.sendToolCancelled({ reason: cancel })
    return
  }
  await appBridge.sendToolResult(
    recordResult(tool, await mcp.callTool({ name: tool, arguments: args })) as Parameters<
      AppBridge['sendToolResult']
    >[0]
  )
}

/** Answer the view's `ui/initialize` in `iframe` with an error, then load the view at `url`. */
function refuse(iframe: HTMLIFrameElement, url: string): void {
  window.addEventListener('message', function answer(event: MessageEvent) {
    const message = event.data as { id?: number | string; method?: string } | undefined
    if (event.source !== iframe.contentWindow || message?.method !== 'ui/initialize') return
    window.removeEventListener('message', answer)
    iframe.contentWindow!.postMessage(
      {
        jsonrpc: '2.0',
        id: message.id,
        error: { code: -32603, message: 'This host cannot show the view' }
      },
      '*'
    )
  })
  iframe.src = url
}

function setHostContext(hostContext: McpUiHostContext): void {
  if (!bridge) throw new Error('No app is open')
  bridge.setHostContext(hostContext)
}

async function teardown(): Promise<unknown> {
  if (!bridge) throw new Error('No app is open')
  return bridge.teardownResource({})
}

function unmount(): void {
  void bridge?.close()
  bridge = undefined
  frame?.remove()
  frame = undefined
}

window.mcpHost = { open, setHostContext, teardown, unmount, hold, record }

/** The page a person opens: the app the address names, or a list of the app tools. */
async function openFromAddress(): Promise<void> {
  const params = new URLSearchParams(location.search)
  const tool = params.get('tool')
  if (tool) {
    const theme = params.get('theme') === 'dark' ? 'dark' : 'light'
    await open(tool, JSON.parse(params.get('args') ?? '{}'), { hostContext: { theme } })
    return
  }
  if (!params.has('list')) return
  const { tools } = await (await client()).listTools()
  const list = document.createElement('ul')
  const opened = tools.filter((tool) => {
    const ui = tool._meta?.ui as { resourceUri?: string; visibility?: string[] } | undefined
    return ui?.resourceUri && (ui.visibility ?? ['model', 'app']).includes('model')
  })
  for (const listed of opened) {
    const item = document.createElement('li')
    const link = document.createElement('a')
    link.href = `?tool=${encodeURIComponent(listed.name)}`
    link.textContent = listed.title ?? listed.name
    item.append(link)
    list.append(item)
  }
  document.getElementById('host')!.replaceChildren(list)
}

void openFromAddress()
