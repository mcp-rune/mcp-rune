/**
 * The browser suite's one harness: every spec under `__tests__/browser`
 * imports `test` and `expect` from here, and no second harness is written.
 *
 * Division of labour. The happy-dom suite (`__tests__/lib/mcp/apps/views/`)
 * keeps behaviour and state: what a view shows for a result, what it sends,
 * what it stores. This suite proves only what a browser can: the single-file
 * bundle executing as a module in a real engine, the declared policy
 * enforced rather than matched, real layout and the `size-changed` it
 * reports, real Tab order and activation, colour and contrast as rendered,
 * the host's theme followed, and teardown.
 *
 * How it runs. `openApp(tool, args)` opens an app the way a host does. The
 * host page (`host-page.ts`, bundled in memory) is served on one origin and
 * runs the real MCP client and the real `AppBridge`; the view is served on
 * another origin, in a sandboxed iframe, under a `Content-Security-Policy`
 * header built from its declared `_meta.ui`; `/mcp` is forwarded to the
 * framework's real HTTP server, in OAuth mode on an ephemeral port, with the
 * bookshelf apps of `__tests__/__fixtures__/bookshelf-apps.ts` over the
 * in-memory data layer. Every request goes through `page.route`
 * (`host-site.ts`), so there is no fixed port and parallel worktrees never
 * collide; and the client pins revision 2026-07-28, whose lifecycle the
 * in-memory transport of the happy-dom suite cannot exercise.
 *
 * The rule. A page error, a console error or a policy violation in the host
 * page or the view fails the test that caused it. A test that provokes one on
 * purpose takes it with `harness.expectPolicyViolation`, or reads and clears
 * them with `harness.failures` and `harness.forgive`.
 *
 * Configure a test's server with `test.use({ apps: { … } })`, which takes the
 * options of `bookshelfApps`. Find elements by role and text through
 * `view.frame`, and poll for first paint with web-first assertions; never sleep.
 */

import type { McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge'
import {
  expect as expectOf,
  type Frame,
  type FrameLocator,
  type Locator,
  type Page,
  test as base
} from '@playwright/test'

import { configureLogging } from '#src/runtime/logger.js'

import {
  type BookshelfAppsOptions,
  LIGHT_HOST,
  serveBookshelfApps,
  type ServedBookshelfApps
} from '../../__fixtures__/bookshelf-apps.js'
import { connectOverHttp } from '../../__fixtures__/protocol-client.js'
import { assertEveryBundleBuilt } from '../../lib/mcp/apps/views/view-harness.js'
import { KNOWN_FINDINGS, type KnownFinding } from './findings.js'
import type { HostRecord, ToolCallRecord } from './host-page.js'
import { type Asset, createHostSite, type HostSite } from './host-site.js'

export { expect } from '@playwright/test'

export const HOST_ORIGIN = 'https://host.mcp-rune.test'
export const SANDBOX_ORIGIN = 'https://sandbox.mcp-rune.test'

export type { McpUiHostContext, ToolCallRecord }

/**
 * Expect every result of `tool` the host handed the open view, the one it
 * opened with and each it called for, to have carried the view's data in
 * `structuredContent` and none as JSON text in `content`: the view rendered
 * from the structured content, as the dated Apps revision has a view do.
 */
export async function expectRenderedFromStructuredContent(
  view: AppView,
  tool: string
): Promise<void> {
  const results = (await view.record()).toolResults.filter((result) => result.name === tool)
  expectOf(results.length).toBeGreaterThan(0)
  expectOf(results).toEqual(
    results.map(() => ({ name: tool, structured: true, payloadInContent: false }))
  )
}

/** One thing the rule fails a test for. */
export interface HarnessFailure {
  kind: 'page error' | 'console error' | 'policy violation'
  /** The URL of the frame it happened in, when the browser says. */
  frame: string
  message: string
  /** The bundle of the view it happened in, when it happened in one the site served. */
  view?: string
  /**
   * For a policy violation, the code at the place the browser reports it was
   * raised, read from the document the site served (40 characters).
   */
  code?: string
}

export interface Harness {
  /** What the rule has caught so far in this test. */
  failures(): HarnessFailure[]
  /** What it caught that is a known finding (`findings.ts`), which fails no test. */
  known(): Array<{ finding: KnownFinding; failure: HarnessFailure }>
  /** Throw, naming each failure, when any was caught; the test's teardown calls it. */
  assertClean(): void
  /** Forget the failures caught so far, for a test that provoked them on purpose. */
  forgive(): void
  /**
   * Wait for a policy violation whose blocked URL matches `blocked`, and take
   * it, and the console error the browser logs for it, off the failures.
   */
  expectPolicyViolation(blocked: RegExp): Promise<HarnessFailure>
}

export interface AppView {
  /** The view's document, for queries by role and text. */
  frame: FrameLocator
  /** The view's frame, for evaluating in it. */
  contentFrame(): Promise<Frame>
  /** What the host saw: tool calls, context updates, messages, size changes. */
  record(): Promise<HostRecord>
  /** Resolves with the view's next call to `name`: its first, then, on each later wait, the one after. */
  waitForToolCall(name: string): Promise<ToolCallRecord>
  setHostContext(hostContext: McpUiHostContext): Promise<void>
  /**
   * Hold the view's calls to `tool` at the host until the returned function
   * is called, so a test can tear the view down while one is in flight.
   */
  holdToolCall(tool: string): Promise<() => Promise<void>>
  /** Send `ui/resource-teardown` and resolve with the view's answer. */
  teardown(): Promise<unknown>
  /**
   * Press Tab, or Shift+Tab when `backward`, at least once and until `target`
   * has focus, as a person on the keyboard does; fails when it is not reached
   * in `maxPresses`. The first call on a view clears focus first, so the
   * journey starts at the top of the host page, not where the view put it.
   */
  tabTo(target: Locator, options?: { backward?: boolean; maxPresses?: number }): Promise<void>
}

export type OpenApp = (
  tool: string,
  args: Record<string, unknown>,
  options?: {
    hostContext?: McpUiHostContext
    /** Forward the view's calls through a client that declares no Apps extension. */
    proxyWithoutApps?: boolean
  }
) => Promise<AppView>

interface Fixtures {
  /** The options of the test's bookshelf apps server. */
  apps: BookshelfAppsOptions
  /** Files a fixture view loads from origins other than the host's and the sandbox's. */
  assets: Record<string, Asset>
  server: ServedBookshelfApps
  site: HostSite
  harness: Harness
  openApp: OpenApp
}

declare global {
  interface Window {
    __mcpRuneReportViolation?: (violation: ViolationReport) => void
  }
}

/** What a `securitypolicyviolation` event reports. */
interface ViolationReport {
  blocked: string
  directive: string
  sourceFile: string
  line: number
  column: number
}

configureLogging({ level: 'error' })

/** How long a test waits for a view's tool call, as long as an assertion waits by default. */
const TOOL_CALL_TIMEOUT_MS = 5000

let bundlesChecked = false

/**
 * Call a tool on the test's server as the model does, outside any view, with
 * the same token as the host page, so it acts for the same principal; resolves
 * with the JSON its single text block carries.
 */
export async function callTool(
  server: ServedBookshelfApps,
  name: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const connection = await connectOverHttp(`${server.baseUrl}/mcp`, {
    headers: { authorization: `Bearer ${server.token}` },
    rendersViews: true
  })
  try {
    const result = await connection.client.callTool({ name, arguments: args })
    const [block] = result.content as Array<{ type: string; text?: string }>
    if (result.isError || block?.type !== 'text') {
      throw new Error(`${name} failed: ${JSON.stringify(result.content)}`)
    }
    return JSON.parse(block.text!) as Record<string, unknown>
  } finally {
    await connection.close()
  }
}

function frameUrl(frame: Frame | null | undefined): string {
  return frame?.url() || 'about:blank'
}

/** The 40 characters of `html` at a 1-based line and column, as the browser reports them. */
function codeAt(html: string, line: number, column: number): string {
  return (html.split('\n')[line - 1] ?? '').slice(column - 1, column - 1 + 40)
}

/** Install the rule on `page`; resolves with the harness the test reads it through. */
async function watch(page: Page, site: HostSite): Promise<Harness> {
  const viewOf = (url: string) => site.views.find((view) => view.url === url)
  const bundleOf = (url: string) => viewOf(url)?.uri.split('/').pop()
  let caught: HarnessFailure[] = []
  const known: Array<{ finding: KnownFinding; failure: HarnessFailure }> = []
  const waiters: Array<() => void> = []
  const expectedBlocks: RegExp[] = []
  /** The console error a browser logs for a violation the test expects. */
  const isExpectedBlock = (failure: HarnessFailure) =>
    failure.kind === 'console error' &&
    /Content Security Policy/.test(failure.message) &&
    expectedBlocks.some((blocked) => blocked.test(failure.message))
  const catchFailure = (failure: HarnessFailure) => {
    if (isExpectedBlock(failure)) return
    const view = bundleOf(failure.frame)
    if (view) failure.view = view
    const finding = KNOWN_FINDINGS.find((candidate) => candidate.matches(failure))
    if (finding) known.push({ finding, failure })
    else caught.push(failure)
    waiters.splice(0).forEach((wake) => wake())
  }

  page.on('pageerror', (error) => {
    // The browser does not say which frame threw.
    catchFailure({ kind: 'page error', frame: 'a frame of the page', message: String(error) })
  })
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    catchFailure({
      kind: 'console error',
      frame: message.location().url || 'a frame of the page',
      message: message.text()
    })
  })
  await page.exposeBinding('__mcpRuneReportViolation', ({ frame }, violation) => {
    const { blocked, directive, sourceFile, line, column } = violation as ViolationReport
    const served = viewOf(sourceFile)
    catchFailure({
      kind: 'policy violation',
      frame: frameUrl(frame),
      message: `${directive} blocked ${blocked}`,
      ...(served && line > 0 && { code: codeAt(served.html, line, column) })
    })
  })
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      window.__mcpRuneReportViolation?.({
        blocked: event.blockedURI,
        directive: event.effectiveDirective,
        sourceFile: event.sourceFile,
        line: event.lineNumber,
        column: event.columnNumber
      })
    })
  })

  const harness: Harness = {
    failures: () => [...caught],
    known: () => [...known],
    assertClean() {
      if (caught.length === 0) return
      throw new Error(
        `The harness caught ${caught.length} failure(s):\n` +
          caught.map((f) => `- ${f.kind} in ${f.frame}: ${f.message}`).join('\n')
      )
    },
    forgive() {
      caught = []
    },
    async expectPolicyViolation(blocked) {
      const deadline = Date.now() + 5000
      for (;;) {
        const violation = caught.find(
          (f) => f.kind === 'policy violation' && blocked.test(f.message)
        )
        if (violation) {
          expectedBlocks.push(blocked)
          caught = caught.filter((f) => f !== violation && !isExpectedBlock(f))
          return violation
        }
        if (Date.now() > deadline) {
          throw new Error(`No policy violation blocked a URL matching ${blocked}`)
        }
        await new Promise<void>((resolve) => {
          waiters.push(resolve)
          setTimeout(resolve, 100)
        })
      }
    }
  }
  return harness
}

export const test = base.extend<Fixtures>({
  apps: [{}, { option: true }],
  assets: [{}, { option: true }],

  server: async ({ apps }, use) => {
    if (!bundlesChecked) {
      assertEveryBundleBuilt()
      bundlesChecked = true
    }
    const server = await serveBookshelfApps(apps)
    await use(server)
    await server.close()
  },

  site: async ({ server, assets }, use) => {
    await use(
      createHostSite({
        mcpUrl: `${server.baseUrl}/mcp`,
        token: server.token,
        hostOrigin: HOST_ORIGIN,
        sandboxOrigin: SANDBOX_ORIGIN,
        assets
      })
    )
  },

  harness: async ({ page, site }, use) => {
    const harness = await watch(page, site)
    await use(harness)
    harness.assertClean()
  },

  openApp: async ({ page, site, harness: _harness }, use) => {
    await page.context().route('**/*', async (route) => {
      const request = route.request()
      const response = await site.handle({
        method: request.method(),
        url: request.url(),
        headers: request.headers(),
        body: request.postDataBuffer()
      })
      await route.fulfill(response)
    })
    await page.goto(site.hostUrl)

    await use(async (tool, args, { hostContext = LIGHT_HOST, proxyWithoutApps = false } = {}) => {
      await page.evaluate(
        ([name, input, context, withoutApps]) =>
          window.mcpHost.open(name, input, {
            hostContext: context,
            proxyWithoutApps: withoutApps
          }),
        [tool, args, hostContext, proxyWithoutApps] as const
      )
      const frame = page.frameLocator('#host iframe')
      const record = () => page.evaluate(() => structuredClone(window.mcpHost.record))
      const taken = new Map<string, number>()
      let startedKeyboard = false
      return {
        frame,
        async contentFrame() {
          const handle = await page.locator('#host iframe').elementHandle()
          const content = await handle?.contentFrame()
          if (!content) throw new Error('The view has no frame')
          return content
        },
        record,
        async waitForToolCall(name) {
          const nth = taken.get(name) ?? 0
          taken.set(name, nth + 1)
          const handle = await page.waitForFunction(
            ([tool, index]) =>
              window.mcpHost.record.toolCalls.filter((call) => call.name === tool)[index],
            [name, nth] as const,
            { timeout: TOOL_CALL_TIMEOUT_MS }
          )
          return (await handle.jsonValue()) as ToolCallRecord
        },
        async setHostContext(next) {
          await page.evaluate((context) => window.mcpHost.setHostContext(context), next)
        },
        async holdToolCall(tool) {
          await page.evaluate((name) => {
            ;(window as unknown as { __release?: () => void }).__release = window.mcpHost.hold(name)
          }, tool)
          return () =>
            page.evaluate(() => (window as unknown as { __release: () => void }).__release())
        },
        teardown: () => page.evaluate(() => window.mcpHost.teardown()),
        async tabTo(target, { backward = false, maxPresses = 40 } = {}) {
          await target.waitFor()
          if (!startedKeyboard) {
            // A journey starts at the top of the host page, whatever the view
            // focused on its own, so every control is reached by Tab.
            startedKeyboard = true
            const content = await this.contentFrame()
            await content.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
            await page.evaluate(() => {
              ;(document.activeElement as HTMLElement | null)?.blur()
              window.focus()
            })
          }
          for (let pressed = 1; pressed <= maxPresses; pressed++) {
            await page.keyboard.press(backward ? 'Shift+Tab' : 'Tab')
            const focused = await target.evaluate(
              (element) =>
                element === element.ownerDocument.activeElement && element.ownerDocument.hasFocus()
            )
            if (focused) return
          }
          throw new Error(`${maxPresses} presses of Tab never reached ${target}`)
        }
      }
    })
  }
})
