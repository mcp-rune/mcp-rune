/**
 * The scripted host of `view-harness.ts`, running a view from its sources.
 *
 * Covers: the same mount as `view-harness.ts` (the HTML the server serves in
 * a happy-dom iframe, the host side played by the Apps package's `AppBridge`),
 * with one difference: the view's script is not the bundle's inline module
 * but the module it was built from, `src/mcp/apps/<app>/ui/app.ts`, imported
 * through the test runner. The markup and the styles are still the served
 * bundle's, so everything a journey reads from the document is unchanged.
 *
 * Contract: `mountView` and `openApp` take and answer what the ones of
 * `view-harness.ts` do, so a spec written against that harness runs against
 * this one. While a view is mounted, the globals a browser gives a script
 * (`window`, `document`, …) are the iframe's, because a module the runner
 * imports runs in the runner's own realm; `close` puts the runner's back.
 * Every mount imports the view's modules anew, as every iframe does. One
 * view is mounted at a time: a second mount before the first is closed
 * points the first view's code at the second document.
 *
 * Without it, no test ran the views' sources: the bundle is evaluated as
 * text inside the iframe, where the coverage of `src/mcp/apps/*\/ui` and
 * `src/mcp/apps/shared` cannot be measured, so a branch no journey reaches
 * was invisible.
 */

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
import { vi } from 'vitest'

// Types only: `view-sources.spec.ts` mocks `view-harness.js` with a factory
// that imports this module, so a value imported from it would never resolve.
import type {
  CallTool,
  HostCapabilities,
  MountedView,
  MountOptions,
  ToolCall
} from './view-harness.js'

/** As `DEFAULT_HOST_CAPABILITIES` of `view-harness.ts`: context updates, and no messages. */
const DEFAULT_HOST_CAPABILITIES: HostCapabilities = { updateModelContext: { text: {} } }

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../..')
const APPS_DIR = path.join(REPO_ROOT, 'src/mcp/apps')
const MODULE_SCRIPT = /<script type="module"[^>]*>([\s\S]*?)<\/script>/
const TITLE = /<title>([^<]*)<\/title>/
const INITIALIZE_TIMEOUT_MS = 3000

/**
 * What a browser gives a script as globals, and the views, the Apps client
 * and the testing library's `waitFor` read: taken from the iframe's window
 * while a view is mounted.
 */
const BROWSER_GLOBALS = [
  'window',
  'self',
  'document',
  'navigator',
  'location',
  'console',
  'getComputedStyle',
  'matchMedia',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'ResizeObserver',
  'MutationObserver',
  'Node',
  'Element',
  'HTMLElement',
  'Event',
  'CustomEvent',
  'MessageEvent'
] as const

/** The app each view's `<title>` names, read from the views' own `index.html`. */
function appsByTitle(): Map<string, string> {
  const apps = new Map<string, string>()
  for (const entry of fs.readdirSync(APPS_DIR, { withFileTypes: true })) {
    const index = path.join(APPS_DIR, entry.name, 'ui', 'index.html')
    if (!entry.isDirectory() || !fs.existsSync(index)) continue
    const title = fs.readFileSync(index, 'utf8').match(TITLE)?.[1]
    if (!title || apps.has(title)) {
      throw new Error(`${entry.name}: a view needs a <title> no other view has, to be told apart`)
    }
    apps.set(title, entry.name)
  }
  return apps
}

const APPS_BY_TITLE = appsByTitle()

/** The source a served view was built from: `src/mcp/apps/<app>/ui/app.ts`. */
function sourceOf(html: string): string {
  const title = html.match(TITLE)?.[1] ?? ''
  const app = APPS_BY_TITLE.get(title)
  if (!app) throw new Error(`No view under src/mcp/apps has the title "${title}"`)
  return path.join(APPS_DIR, app, 'ui', 'app.ts')
}

/** Point the runner's browser globals at `view`; answers the function that puts them back. */
function borrowGlobals(view: Window): () => void {
  const scope = globalThis as Record<string, unknown>
  const source = view as unknown as Record<string, unknown>
  const before = BROWSER_GLOBALS.map(
    (name) => [name, Object.getOwnPropertyDescriptor(scope, name)] as const
  )
  for (const name of BROWSER_GLOBALS) {
    const value = source[name]
    Object.defineProperty(scope, name, {
      value: typeof value === 'function' && !/^[A-Z]/.test(name) ? value.bind(view) : value,
      configurable: true,
      writable: true
    })
  }
  return () => {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(scope, name, descriptor)
      else delete scope[name]
    }
  }
}

/** See `hostTransport` in `view-harness.ts`: the only sender to the host window is the view. */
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

/** Mount a view's HTML in an iframe, run its source in it, and complete the Apps handshake. */
export async function mountView(
  html: string,
  callTool: CallTool,
  {
    hostContext,
    hostCapabilities = DEFAULT_HOST_CAPABILITIES,
    prefersColorScheme = 'light'
  }: MountOptions = {}
): Promise<MountedView> {
  const moduleScript = html.match(MODULE_SCRIPT)
  if (!moduleScript) throw new Error('View HTML carries no inline module script')
  const source = sourceOf(html)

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
  const bridge = new AppBridge(
    null,
    { name: 'view-source-harness', version: '1.0.0' },
    hostCapabilities,
    { hostContext }
  )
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
    return {}
  }
  const initialized = new Promise<void>((resolve) => {
    bridge.oninitialized = () => resolve()
  })
  const transport = hostTransport(host, view)
  await bridge.connect(transport)

  const returnGlobals = borrowGlobals(view)
  vi.resetModules()
  const failed = import(source).then(
    () => new Promise<never>(() => {}),
    (error: unknown) => {
      throw new Error(`The view's source failed to load: ${source}`, { cause: error })
    }
  )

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
    await Promise.race([initialized, timedOut, failed])
  } catch (error) {
    returnGlobals()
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
      returnGlobals()
      await host.happyDOM.close()
    }
  }
}

/** `openApp` of `view-harness.ts`, mounting the view from its source. */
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
