/**
 * A scripted MCP Apps host for the bundled views.
 *
 * Covers: a built view bundle (`src/mcp/apps/dist/<app>.html`, the file the
 * server serves as the app's `ui://` resource) loaded in a happy-dom iframe,
 * with the host side of the MCP Apps protocol played by the Apps package's own
 * `AppBridge`: the `ui/initialize` handshake, tool input, tool result, and the
 * `tools/call` requests the view makes back, the `ui/update-model-context`
 * requests through which a view hands the model what a tool answered it, the
 * `ui/message` requests it sends the conversation, and the host context (theme
 * and style variables) sent at `ui/initialize` and, when a test changes it, as
 * `ui/notifications/host-context-changed`.
 *
 * Contract: the harness is a host that renders views, so its client declares
 * the MCP Apps extension (`renderingHostClient`). `openApp` behaves like a host rendering an app tool — it finds the
 * tool's `_meta.ui.resourceUri` in `tools/list`, reads that resource from the
 * server, mounts it, sends the tool input, calls the tool and sends its result.
 * Every tool the view calls is recorded in `toolCalls` and forwarded to the
 * server unchanged; the host does not enforce tool visibility, so a test can
 * assert on what the view asked for. Rendered output is read from the view's
 * document by role, label and text.
 *
 * Without it, the views had no test: the specs mocked the Apps package, so a
 * view that never rendered — a bundle that fails to parse, a handler that
 * ignores its result — passed every check.
 *
 * The bundle's inline module is evaluated as a classic script wrapped in an
 * async function, because happy-dom's module compiler cannot parse the
 * minified bundle. `import.meta` is the only module-only syntax the bundle
 * uses, and it is bound to an object carrying the document URL.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {
  type CallToolResult,
  type Client,
  type JSONRPCMessage,
  type Transport
} from '@modelcontextprotocol/client'
import { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge'
import { waitFor } from '@testing-library/dom'
import { type Event as HappyDOMEvent, Window } from 'happy-dom'

export { renderingHostClient } from '../../../../__fixtures__/bookshelf-apps.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')
const APPS_DIR = path.join(REPO_ROOT, 'src/mcp/apps')
const BUNDLE_DIR = path.join(APPS_DIR, 'dist')
const MODULE_SCRIPT = /<script type="module"[^>]*>([\s\S]*?)<\/script>/
const INITIALIZE_TIMEOUT_MS = 3000

export interface ToolCall {
  name: string
  arguments: Record<string, unknown>
}

export type CallTool = (call: ToolCall) => Promise<CallToolResult>

/** What a host tells a view of itself: its theme and its style variables, such as `--color-background-primary`. */
export type HostContext = NonNullable<ConstructorParameters<typeof AppBridge>[3]>['hostContext']

/** What a host says it can do at `ui/initialize`. */
export type HostCapabilities = ConstructorParameters<typeof AppBridge>[2]

export interface MountOptions {
  /** Sent at `ui/initialize`; none, as a host that passes neither theme nor styles. */
  hostContext?: HostContext
  /** Declared at `ui/initialize`; a host that takes context updates and nothing else by default. */
  hostCapabilities?: HostCapabilities
  /** The colour scheme the user's system prefers, which `prefers-color-scheme` reads; light by default. */
  prefersColorScheme?: 'light' | 'dark'
  /**
   * How the host answers a message the view sends, once its text is recorded:
   * taken by default. A test passes one that refuses, throws or never answers.
   */
  answerMessage?: () => Promise<{ isError?: boolean }>
}

export interface MountedView {
  /** The view's document; query it by role, label and text. */
  document: Document
  /** Every `tools/call` the view made, in order. */
  toolCalls: ToolCall[]
  /** The text of every context update the view handed the model, in order. */
  modelContext: string[]
  /** The text of every message the view sent the conversation, in order. */
  messages: string[]
  sendToolInput(args: Record<string, unknown>): Promise<void>
  sendToolResult(result: CallToolResult): Promise<void>
  /** Change what the host tells the view of itself, as a host whose theme changes does. */
  setHostContext(hostContext: NonNullable<HostContext>): void
  /** Resolves with the view's next call to `name`, or rejects after the `waitFor` timeout. */
  waitForToolCall(name: string): Promise<ToolCall>
  /** What the view wrote to its console, for diagnosing a view that did not render. */
  consoleOutput(): string
  close(): Promise<void>
}

/** A tool result whose single text block is `data` as JSON, the shape every app tool returns. */
export function jsonResult(data: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(data) }] }
}

/** The bundle name a `ui://<namespace>/<app>` resource serves. */
function appNameOf(resourceUri: string): string {
  return resourceUri.split('/').pop()!
}

/**
 * The files a bundle was built from, each with the SHA-256 of its content at
 * build time, as the Vite build records them in `<app>.inputs.json` beside it.
 */
export function bundleInputs(
  bundleDir: string,
  appName: string
): Record<string, string> | undefined {
  const manifest = path.join(bundleDir, `${appName}.inputs.json`)
  if (!fs.existsSync(manifest)) return undefined
  const inputs: unknown = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  return inputs && typeof inputs === 'object' && !Array.isArray(inputs)
    ? (inputs as Record<string, string>)
    : undefined
}

function sha256(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** Where `assertBundleBuilt` looks; the repository's own by default. */
export interface BundleLocation {
  /** The folder holding `<app>.html` and `<app>.inputs.json`. */
  bundleDir?: string
  /** The folder the manifest's paths are relative to. */
  root?: string
}

/**
 * Fail with the command to run when a view's bundle is missing, or when any
 * source it was built from is gone or no longer has the content it was built
 * from, so a test never runs against a stale view. Content, not timestamps:
 * a checkout, a merge or a copy sets a file's time whatever its content.
 */
export function assertBundleBuilt(
  appName: string,
  { bundleDir = BUNDLE_DIR, root = REPO_ROOT }: BundleLocation = {}
): void {
  const bundle = path.join(bundleDir, `${appName}.html`)
  const relativeBundle = path.relative(root, bundle)
  const rebuild = 'Run `npm run build:all-apps` (or `npm run build:full`) before the view tests.'
  if (!fs.existsSync(bundle)) {
    throw new Error(`View bundle not built: ${relativeBundle}. ${rebuild}`)
  }
  const inputs = bundleInputs(bundleDir, appName)
  if (!inputs) {
    throw new Error(`View bundle has no hashed inputs manifest: ${relativeBundle}. ${rebuild}`)
  }
  const changed = Object.entries(inputs).find(([input, hash]) => {
    const source = path.join(root, input)
    return !fs.existsSync(source) || sha256(source) !== hash
  })
  if (changed) {
    throw new Error(
      `View bundle is stale: ${relativeBundle} (${changed[0]} changed since it was built). ${rebuild}`
    )
  }
}

/** Every app under `src/mcp/apps` that ships a view, by the bundle name it builds to. */
export function appsWithViews(): string[] {
  return fs
    .readdirSync(APPS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(APPS_DIR, name, 'ui', 'index.html')))
}

/** A built view's HTML, for mounting it against a scripted `callTool` instead of a server. */
export function bundleHtml(appName: string): string {
  assertBundleBuilt(appName)
  return fs.readFileSync(path.join(BUNDLE_DIR, `${appName}.html`), 'utf8')
}

/** `assertBundleBuilt` for every view, for a suite to run before any of its tests. */
export function assertEveryBundleBuilt(): void {
  for (const appName of appsWithViews()) assertBundleBuilt(appName)
}

/**
 * Host-side transport over the host window. The view posts to `window.parent`
 * (the host window) and listens for messages whose source is its parent, which
 * happy-dom sets on every message posted to the iframe window. happy-dom sets
 * the source of a message posted to the top window to that window itself, so
 * the Apps package's `PostMessageTransport` source check cannot be used here;
 * the only sender to the host window is the view.
 */
function hostTransport(host: Window, view: Window): Transport {
  const listener = (event: HappyDOMEvent) =>
    transport.onmessage?.((event as unknown as { data: JSONRPCMessage }).data)
  const transport: Transport = {
    async start() {
      host.addEventListener('message', listener)
    },
    async send(message: JSONRPCMessage) {
      view.postMessage(message, '*')
    },
    async close() {
      host.removeEventListener('message', listener)
      transport.onclose?.()
    }
  }
  return transport
}

/** Mount a view's HTML in an iframe and complete the Apps handshake with it. */
export async function mountView(
  html: string,
  callTool: CallTool,
  {
    hostContext,
    hostCapabilities = { updateModelContext: { text: {} } },
    prefersColorScheme = 'light',
    answerMessage = async () => ({})
  }: MountOptions = {}
): Promise<MountedView> {
  const moduleScript = html.match(MODULE_SCRIPT)
  if (!moduleScript) throw new Error('View HTML carries no inline module script')

  const host = new Window({
    url: 'https://host.test/',
    settings: {
      enableJavaScriptEvaluation: true,
      suppressInsecureJavaScriptEnvironmentWarning: true,
      handleDisabledFileLoadingAsSuccess: true,
      enableIframePageLoading: true,
      device: { prefersColorScheme }
    }
  })
  const iframe = host.document.createElement('iframe')
  iframe.srcdoc = html.replace(moduleScript[0], '')
  host.document.body.appendChild(iframe)
  await host.happyDOM.waitUntilComplete()
  const view = iframe.contentWindow as unknown as Window

  const toolCalls: ToolCall[] = []
  const modelContext: string[] = []
  const messages: string[] = []
  const bridge = new AppBridge(null, { name: 'view-harness', version: '1.0.0' }, hostCapabilities, {
    hostContext
  })
  bridge.oncalltool = async (params) => {
    const call = { name: params.name, arguments: params.arguments ?? {} }
    toolCalls.push(call)
    return callTool(call)
  }
  bridge.onupdatemodelcontext = async ({ content }) => {
    for (const block of content ?? []) {
      if (block.type === 'text') modelContext.push(block.text)
    }
    return {}
  }
  bridge.onmessage = async ({ content }) => {
    for (const block of content) {
      if (block.type === 'text') messages.push(block.text)
    }
    return answerMessage()
  }
  const initialized = new Promise<void>((resolve) => {
    bridge.oninitialized = () => resolve()
  })
  const transport = hostTransport(host, view)
  await bridge.connect(transport)

  const script = view.document.createElement('script')
  script.textContent =
    `var __harnessImportMeta = { url: document.baseURI };\n` +
    `(async () => {\n${moduleScript[1].replaceAll('import.meta', '__harnessImportMeta')}\n})()` +
    `.catch((error) => console.error(error));`
  view.document.head.appendChild(script)

  const consoleOutput = () => host.happyDOM.virtualConsolePrinter.readAsString()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `The view did not complete the ui/initialize handshake within ` +
              `${INITIALIZE_TIMEOUT_MS} ms. Its console:\n${consoleOutput()}`
          )
        ),
      INITIALIZE_TIMEOUT_MS
    )
  })
  try {
    await Promise.race([initialized, timedOut])
  } catch (error) {
    await host.happyDOM.close()
    throw error
  } finally {
    clearTimeout(timer)
  }

  return {
    document: view.document as unknown as Document,
    toolCalls,
    modelContext,
    messages,
    async sendToolInput(args) {
      await bridge.sendToolInput({ arguments: args })
    },
    async sendToolResult(result) {
      await bridge.sendToolResult(result)
    },
    setHostContext(next) {
      bridge.setHostContext(next)
    },
    async waitForToolCall(name) {
      const seen = toolCalls.length
      return waitFor(
        () => {
          const call = toolCalls.slice(seen).find((c) => c.name === name)
          if (!call) throw new Error(`The view did not call ${name}`)
          return call
        },
        { container: view.document.body as unknown as HTMLElement }
      )
    },
    consoleOutput,
    async close() {
      await transport.close()
      await host.happyDOM.close()
    }
  }
}

/**
 * Render an app tool the way a host does: read the tool's UI resource from
 * the server, mount it, send the tool input, call the tool and send its
 * result. The view's own tool calls go to the same server.
 */
export async function openApp(
  client: Client,
  toolName: string,
  args: Record<string, unknown>,
  options: MountOptions = {}
): Promise<MountedView> {
  const { tools } = await client.listTools()
  const tool = tools.find((t) => t.name === toolName)
  const resourceUri = (tool?._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri
  if (!resourceUri) throw new Error(`${toolName} is not an app tool on this server`)
  assertBundleBuilt(appNameOf(resourceUri))

  const { contents } = await client.readResource({ uri: resourceUri })
  const html = (contents[0] as { text: string }).text
  const view = await mountView(
    html,
    (call) => client.callTool(call) as Promise<CallToolResult>,
    options
  )
  await view.sendToolInput(args)
  await view.sendToolResult(
    (await client.callTool({ name: toolName, arguments: args })) as CallToolResult
  )
  return view
}
