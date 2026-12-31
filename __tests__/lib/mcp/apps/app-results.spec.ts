/**
 * What an app tool's result carries, for each client class the server holds
 *
 * The dated MCP Apps revision (2026-01-26) puts text for the model and for a
 * text-only host in `content`, and the data a view renders in
 * `structuredContent`, which a host need not show the model. Each app tool
 * whose result a view renders answers so:
 *
 * - a host that renders views, or whose support is unknown, gets the view's
 *   data in `structuredContent`, under the `outputSchema` the tool declares,
 *   and the summary of `format-summary.ts` first in `content`: the count
 *   and the ids, never the records' fields;
 * - a host known not to render views is listed the tool without an output
 *   schema and gets today's text result, the records in `content`.
 *
 * The payloads are small whatever the channel, since not every host keeps
 * `structuredContent` from the model: the find tool sends the columns asked
 * for and the schema once, the view-selection tool a page of records, not
 * the selection's id list.
 *
 * A declared output schema makes the SDK refuse a complete result without
 * valid structured content, so every error path of every app tool is marked
 * `isError`, and a view reads `structuredContent` first and the JSON in
 * `content` when there is none, as a host's cached view or a server on the
 * old shape sends it. The workflow panel's workflows ride in its own result;
 * its data tool stays, for a view a host has cached. A view's first paint is
 * a skeleton.
 *
 * Every test runs over the four client classes: revisions 2026-07-28 and
 * 2025-11-25, over Streamable HTTP and stdio. Whether a host renders views
 * is read per request: a 2026-07-28 request and a stdio `initialize` declare
 * their capabilities, so their host is known; a 2025-11-25 request over
 * HTTP declares none after `initialize`, so its host is always unknown there,
 * and the known-not-to-render case cannot arise on that class.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { Ajv2020 } from 'ajv/dist/2020.js'
import { Window } from 'happy-dom'

import { readToolResult } from '#src/mcp/apps/shared/app-init.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { configureLogging } from '#src/runtime/logger.js'

import {
  APP_RESULTS_SERVER_NAME,
  createAppResultsServer,
  registries,
  WORKFLOWS
} from '../../../__fixtures__/app-results-server.js'
import { MODERN_REVISION } from '../../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  type ConnectOptions,
  connectOverHttp,
  connectOverStdio
} from '../../../__fixtures__/protocol-client.js'
import { openApp } from './views/view-harness.js'

configureLogging({ level: 'error' })

const LEGACY_REVISION = '2025-11-25'
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../../__fixtures__/app-results-stdio.ts')
const ajv = new Ajv2020({ strict: false, allErrors: true })

interface ToolResultShape {
  content: Array<{ type: string; text?: string }>
  structuredContent?: Record<string, unknown>
  isError?: boolean
  _meta?: Record<string, unknown>
}

/** Every app tool whose result a view renders, with arguments that open it on the bookshelf. */
const VIEW_TOOLS: Array<[string, Record<string, unknown>]> = [
  ['find_model_app', { model: 'book' }],
  ['show_model_app', { model: 'book', ids: ['1', '2'] }],
  ['view_selection_app', {}],
  ['pick_model_app', { model: 'book', query: 'Dune' }],
  ['multi_pick_model_app', { model: 'book' }],
  ['new_model_app', { model: 'book', mode: 'form' }],
  ['edit_model_app', { model: 'book', record_id: '1' }],
  ['workflow_panel_app', {}]
]

/** The tools a host known not to render views is listed, whose results carry records. */
const RECORD_TOOLS: Array<[string, Record<string, unknown>]> = [
  ['find_model_app', { model: 'book' }],
  ['show_model_app', { model: 'book', ids: ['1', '2'] }]
]

let listener: http.Server | null = null

async function serveOverHttp(): Promise<string> {
  listener ??= await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  if (listener.listenerCount('request') === 0) {
    const server = new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'bookshelf-token',
      mcp: { name: APP_RESULTS_SERVER_NAME, createServer: createAppResultsServer }
    })
    listener.on('request', server.app)
  }
  return `${baseUrl}/mcp`
}

afterAll(async () => {
  listener?.closeAllConnections()
  await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
})

type Connect = (options: ConnectOptions) => Promise<Connection>

interface ClientClass {
  name: string
  connect: Connect
  options: ConnectOptions
  /** Whether a host declaring no Apps extension is known not to render views on this class. */
  knowsAHostWithoutViews: boolean
}

const CLASSES: ClientClass[] = [
  {
    name: `${MODERN_REVISION} over HTTP`,
    connect: async (o) => connectOverHttp(await serveOverHttp(), o),
    options: { revision: MODERN_REVISION },
    knowsAHostWithoutViews: true
  },
  {
    name: `${MODERN_REVISION} over stdio`,
    connect: (o) => connectOverStdio(STDIO_SERVER, o),
    options: { revision: MODERN_REVISION },
    knowsAHostWithoutViews: true
  },
  {
    name: `${LEGACY_REVISION} over HTTP`,
    connect: async (o) => connectOverHttp(await serveOverHttp(), o),
    options: {},
    knowsAHostWithoutViews: false
  },
  {
    name: `${LEGACY_REVISION} over stdio`,
    connect: (o) => connectOverStdio(STDIO_SERVER, o),
    options: {},
    knowsAHostWithoutViews: true
  }
]

function textOf(result: ToolResultShape): string {
  return result.content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('\n')
}

/** Whether `text` is a JSON object, as a view payload sent as text is. */
function isJsonObject(text: string | undefined): boolean {
  try {
    const parsed: unknown = JSON.parse(text ?? '')
    return typeof parsed === 'object' && parsed !== null
  } catch {
    return false
  }
}

/** The data a view reads from `result`: its structured content, or the JSON its first text carries. */
function payloadOf(result: ToolResultShape): Record<string, unknown> {
  return (
    result.structuredContent ??
    (JSON.parse(result.content.find((block) => block.type === 'text')!.text!) as Record<
      string,
      unknown
    >)
  )
}

/** A status bar the shared `readToolResult` reads and clears, outside any view. */
function statusBar(): HTMLElement {
  return new Window().document.createElement('div') as unknown as HTMLElement
}

describe.each(CLASSES)('a client on $name', (clientClass) => {
  const { connect, options, knowsAHostWithoutViews } = clientClass
  let renders: Connection
  let withoutViews: Connection

  beforeAll(async () => {
    ;[renders, withoutViews] = await Promise.all([
      connect({ ...options, rendersViews: true }),
      connect({ ...options, rendersViews: false })
    ])
  }, 30000)

  afterAll(async () => {
    await Promise.all([renders?.close(), withoutViews?.close()])
  })

  async function call(
    connection: Connection,
    name: string,
    args: Record<string, unknown>
  ): Promise<ToolResultShape> {
    return (await connection.client.callTool({ name, arguments: args })) as ToolResultShape
  }

  async function outputSchemas(connection: Connection): Promise<Map<string, unknown>> {
    const { tools } = await connection.client.listTools()
    return new Map(tools.map((tool) => [tool.name, tool.outputSchema]))
  }

  async function selectionOf(connection: Connection, ids: string[]): Promise<string> {
    const added = await call(connection, 'add_to_selection', { model: 'book', ids })
    return (JSON.parse(textOf(added)) as { selection: { selectionId: string } }).selection
      .selectionId
  }

  it('a host that renders views gets the view payload in structuredContent and the summary first in content', async () => {
    const declared = await outputSchemas(renders)

    for (const [tool, args] of VIEW_TOOLS) {
      const result = await call(renders, tool, args)
      const schema = declared.get(tool)

      expect({ tool, isError: result.isError ?? false }).toEqual({ tool, isError: false })
      expect({ tool, structured: typeof result.structuredContent }).toEqual({
        tool,
        structured: 'object'
      })
      expect({ tool, declaresSchema: typeof schema }).toEqual({ tool, declaresSchema: 'object' })
      const validates = ajv.validate(schema as object, result.structuredContent)
      expect({ tool, validates, errors: ajv.errors ?? null }).toEqual({
        tool,
        validates: true,
        errors: null
      })
      const [first] = result.content
      expect({ tool, firstIsText: first?.type === 'text' }).toEqual({ tool, firstIsText: true })
      expect({ tool, firstIsPayload: isJsonObject(first?.text) }).toEqual({
        tool,
        firstIsPayload: false
      })
      expect({ tool, payloadInContent: result.content.some((b) => isJsonObject(b.text)) }).toEqual({
        tool,
        payloadInContent: false
      })
    }

    const found = await call(renders, 'find_model_app', { model: 'book' })
    expect(found.content[0]!.text).toMatch(/2 records/)
    expect(found.content[0]!.text).toContain('ids: [1, 2]')
    expect(textOf(found)).not.toContain('Frank Herbert')
    expect(found.structuredContent).toMatchObject({
      records: expect.arrayContaining([expect.objectContaining({ title: 'Dune' })])
    })
    if (knowsAHostWithoutViews) expect(textOf(found)).toMatch(/user can see these records/)
  })

  it.runIf(!knowsAHostWithoutViews)(
    'a host that declares no Apps extension is unknown on this class, and is told the records may not have been shown',
    async () => {
      // A 2025-11-25 request over HTTP carries no capabilities after initialize.
      const found = await call(withoutViews, 'find_model_app', { model: 'book' })
      expect(textOf(found)).toMatch(/may not have been shown/)
      expect(typeof found.structuredContent).toBe('object')
    }
  )

  it.runIf(knowsAHostWithoutViews)(
    'a host known not to render views gets the records as text and no output schema',
    async () => {
      const declared = await outputSchemas(withoutViews)

      for (const [tool, args] of RECORD_TOOLS) {
        expect({ tool, listed: declared.has(tool), outputSchema: declared.get(tool) }).toEqual({
          tool,
          listed: true,
          outputSchema: undefined
        })
        const result = await call(withoutViews, tool, args)

        expect({ tool, structured: result.structuredContent }).toEqual({
          tool,
          structured: undefined
        })
        const text = textOf(result)
        expect({
          tool,
          dune: text.includes('Dune'),
          herbert: text.includes('Frank Herbert')
        }).toEqual({ tool, dune: true, herbert: true })
        expect(text).toMatch(/present these records to the user/i)
      }
      expect(declared.get('view_selection_app')).toBeUndefined()
    }
  )

  it.runIf(knowsAHostWithoutViews)(
    'a host that declares its capabilities is known, and never told the records may not have been shown',
    async () => {
      for (const connection of [renders, withoutViews]) {
        const found = await call(connection, 'find_model_app', { model: 'book' })
        expect(textOf(found)).not.toMatch(/may not have been shown/)
      }
    }
  )

  // Only a 2025-11-25 request over HTTP leaves the host unknown; on the
  // other classes a host declares its capabilities and is known.
  it.runIf(!knowsAHostWithoutViews)(
    "an unknown host's text names the count and the ids",
    async () => {
      const unknown = renders
      const selectionId = await selectionOf(unknown, ['1', '2'])
      const results = {
        find_model_app: await call(unknown, 'find_model_app', { model: 'book' }),
        show_model_app: await call(unknown, 'show_model_app', { model: 'book', ids: ['1', '2'] }),
        view_selection_app: await call(unknown, 'view_selection_app', { selectionId })
      }

      for (const [tool, result] of Object.entries(results)) {
        const text = textOf(result)
        expect({ tool, text }).toEqual({
          tool,
          text: expect.stringMatching(
            /\b2 records\b[\s\S]*ids: \[1, 2\][\s\S]*may not have been shown/
          )
        })
        expect({ tool, fields: text.includes('Frank Herbert') }).toEqual({ tool, fields: false })
        expect({ tool, structured: typeof result.structuredContent }).toEqual({
          tool,
          structured: 'object'
        })
      }
    }
  )

  it('a result that fails its declared schema is returned as an error result', async () => {
    const misdeclared = await call(renders, 'show_shelf_app', {})
    expect(misdeclared.isError).toBe(true)
    expect(textOf(misdeclared)).toMatch(/structured content/i)

    // An app's own failure is its error result, never one its schema refused.
    const failures: Array<[string, Record<string, unknown>]> = [
      ['show_model_app', { model: 'book' }],
      ['show_model_app', { model: 'book', selectionId: 'gone' }],
      ['new_model_app', { model: 'book' }],
      ['edit_model_app', { model: 'book', record_id: 'missing' }],
      ['find_model_app', { model: 'book', filters: { shelf: 'fiction' } }]
    ]
    for (const [tool, args] of failures) {
      const result = await call(renders, tool, args)
      expect({ tool, args, isError: result.isError }).toEqual({ tool, args, isError: true })
      expect({
        tool,
        args,
        refusedBySchema: /output validation|structured content/i.test(textOf(result))
      }).toEqual({ tool, args, refusedBySchema: false })
    }
  })

  it("every app tool's error path is marked as an error", async () => {
    const failures: Array<[string, Record<string, unknown>, RegExp]> = [
      ['show_model_app', { model: 'book' }, /No IDs provided for book/],
      [
        'show_model_app',
        { model: 'book', selectionId: 'gone' },
        /Selection gone holds no book IDs/
      ],
      ['new_model_app', { model: 'book' }, /without mode: "form"/],
      [
        'new_model_app',
        { model: 'review', mode: 'form' },
        /Resolve required associations[\s\S]*associations_needed[\s\S]*Select a book/
      ],
      ['edit_model_app', { model: 'book', record_id: 'missing' }, /edit_model_app failed/],
      ['find_model_app', { model: 'book', filters: { shelf: 'fiction' } }, /shelf/],
      ['get_selection', { selectionId: 'gone' }, /Selection gone was not found/],
      ['remove_from_selection', { selectionId: 'gone', ids: ['1'] }, /was not found/],
      ['clear_selection', { selectionId: 'gone' }, /was not found/],
      ['materialize_selection', { selectionId: 'gone' }, /was not found/],
      ['get_form_data', { formDataId: 'gone' }, /gone/]
    ]
    for (const connection of knowsAHostWithoutViews ? [renders, withoutViews] : [renders]) {
      const { tools } = await connection.client.listTools()
      for (const [tool, args, reason] of failures) {
        if (!tools.some((listed) => listed.name === tool)) continue
        const result = await call(connection, tool, args)
        expect({
          tool,
          args,
          isError: result.isError,
          reason: reason.test(textOf(result))
        }).toEqual({ tool, args, isError: true, reason: true })
      }
    }

    // Paths no client reaches, since the input schema refuses their arguments
    // first, or the registry always hands the store: the handler is called.
    const { appRegistry } = registries
    const unreachable: Array<[string, Record<string, unknown>]> = [
      ['find_model_app', { model: 'shelf' }],
      ['show_model_app', { model: 'shelf', ids: ['1'] }],
      ['pick_model_app', { model: 'shelf', query: 'Dune' }],
      ['multi_pick_model_app', { model: 'shelf' }],
      ['new_model_app', { model: 'shelf', mode: 'form' }],
      ['edit_model_app', { model: 'shelf', record_id: '1' }],
      ['view_selection_app', { selectionId: 'gone' }],
      ['get_selection', {}],
      ['select_find_records', { model: 'book', ids: ['1'] }],
      ['collect_form_data', { model: 'book', fields: {} }],
      ['get_form_data', {}]
    ]
    for (const [tool, args] of unreachable) {
      const result = await appRegistry.getApp(tool)!.handleToolCall!(args, {})
      expect({ tool, isError: result.isError }).toEqual({ tool, isError: true })
    }
  })

  it("every app tool's structuredContent carries the summary its content opens with", async () => {
    const declared = await outputSchemas(renders)
    for (const [tool, args] of VIEW_TOOLS) {
      const result = await call(renders, tool, args)
      expect({ tool, summary: result.structuredContent?.summary }).toEqual({
        tool,
        summary: result.content[0]!.text
      })
      const properties = (declared.get(tool) as { properties?: Record<string, unknown> }).properties
      expect({ tool, declared: properties?.summary }).toEqual({
        tool,
        declared: expect.objectContaining({ type: 'string' })
      })
    }
  })

  it('each summary names the next step, and the count or the ids', async () => {
    const summaryOf = async (tool: string, args: Record<string, unknown>) =>
      (await call(renders, tool, args)).content[0]!.text!

    const picked = await summaryOf('pick_model_app', { model: 'book', query: 'Dune' })
    const offered = await summaryOf('multi_pick_model_app', { model: 'book' })
    for (const summary of [picked, offered]) {
      expect(summary).toMatch(/\b2 records\b/)
      expect(summary).toContain('ids: [1, 2]')
      expect(summary).toContain('get_selection')
    }
    expect(picked).toContain('Search for "Dune" in book')

    const created = await summaryOf('new_model_app', { model: 'book', mode: 'form' })
    const edited = await summaryOf('edit_model_app', { model: 'book', record_id: '1' })
    expect(created).toMatch(/creating a book/)
    expect(edited).toMatch(/editing book 1/)
    if (knowsAHostWithoutViews) {
      // This server collects a form's values for the model (center of control).
      expect(created).toMatch(
        /do NOT list its fields[\s\S]*read the values they submitted with get_form_data/
      )
      expect(edited).toMatch(
        /do NOT list its fields[\s\S]*read the values they submitted with get_form_data/
      )
    } else {
      expect(created).toMatch(/ask for the values and call create_model yourself/)
      expect(edited).toMatch(/ask for the values and call update_model yourself/)
    }
  })

  it('a view renders from structuredContent, and from the JSON in content when structuredContent is absent', async () => {
    for (const [tool, args] of VIEW_TOOLS) {
      const result = await call(renders, tool, args)
      const read = readToolResult(result, statusBar())
      expect({ tool, error: read.error, data: read.data }).toEqual({
        tool,
        error: undefined,
        data: result.structuredContent
      })

      // A server on the old shape: the payload as JSON in the first text block.
      const { structuredContent, ...rest } = result
      const old = {
        ...rest,
        content: [{ type: 'text', text: JSON.stringify(structuredContent) }, ...result.content]
      }
      expect({ tool, data: readToolResult(old, statusBar()).data }).toEqual({
        tool,
        data: structuredContent
      })
    }

    const view = await openApp(renders.client, 'find_model_app', { model: 'book' })
    try {
      await vi.waitFor(() => {
        expect(view.document.querySelectorAll('tbody tr')).toHaveLength(2)
      })
    } finally {
      await view.close()
    }
  })

  it('the find tool sends only the columns asked for, and the schema once per result', async () => {
    for (const connection of knowsAHostWithoutViews ? [renders, withoutViews] : [renders]) {
      const result = await call(connection, 'find_model_app', { model: 'book', columns: ['title'] })
      const payload = payloadOf(result) as {
        schema: { columns: Array<{ name: string }> }
        records: Array<Record<string, unknown>>
      }

      expect(payload.schema.columns.map((column) => column.name)).toEqual(['title'])
      expect(payload.records).toEqual([
        { id: '1', title: 'Dune' },
        { id: '2', title: 'Hyperion' }
      ])
      // `searchFields` is a key of the list schema alone.
      expect(JSON.stringify(result).split('searchFields').length - 1).toBe(1)
    }
  })

  it('the view-selection tool sends a page of records, not the full id list', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => String(i + 1))
    for (const connection of knowsAHostWithoutViews ? [renders, withoutViews] : [renders]) {
      const selectionId = await selectionOf(connection, ids)
      const result = await call(connection, 'view_selection_app', { selectionId })
      const payload = payloadOf(result) as Record<string, unknown> & {
        records: Array<{ id: string }>
      }

      expect(payload.records).toHaveLength(50)
      expect(payload.records.map((record) => record.id)).toEqual(ids.slice(0, 50))
      expect(payload).toMatchObject({ view: 'ids', total: 120 })
      expect(payload).not.toHaveProperty('ids')
      expect(JSON.stringify(result)).not.toContain('"120"')
    }
  })

  it('the workflow panel renders from its tool result without a second call', async () => {
    const result = await call(renders, 'workflow_panel_app', {})
    expect(result.structuredContent).toEqual({
      workflows: WORKFLOWS,
      summary: result.content[0]!.text
    })

    const view = await openApp(renders.client, 'workflow_panel_app', {})
    try {
      await vi.waitFor(() => {
        expect(view.document.querySelectorAll('.mr-wf-card')).toHaveLength(WORKFLOWS.length)
      })
      expect(view.toolCalls.map((toolCall) => toolCall.name)).not.toContain(
        'workflow_panel_app_data'
      )
    } finally {
      await view.close()
    }
  })

  it("the workflow panel's data tool still answers a view a host has cached", async () => {
    const result = await call(renders, 'workflow_panel_app_data', {})

    expect(result.isError ?? false).toBe(false)
    expect(readToolResult(result, statusBar()).data).toEqual({ workflows: WORKFLOWS })
  })

  it("a view's first paint is a skeleton", async () => {
    const { resources } = await renders.client.listResources()
    const views = resources.filter((resource) => resource.uri.startsWith('ui://bookshelf/'))
    expect(views.length).toBeGreaterThanOrEqual(8)

    for (const { uri } of views) {
      if (uri.endsWith('/show-shelf-app')) continue
      const { contents } = await renders.client.readResource({ uri })
      const html = (contents[0] as { text: string }).text
      const page = new Window()
      page.document.write(html.replace(/<script[\s\S]*?<\/script>/g, ''))
      const body = page.document.body
      // "Loading" is said only inside the skeleton it leaves with: to a screen
      // reader in a form, and shown as well in a list or picker.
      for (const hidden of body.querySelectorAll(
        '.mr-skeleton-block .mr-visually-hidden, .mr-skeleton-block .mr-skeleton-label'
      )) {
        hidden.remove()
      }
      expect({ uri, loadingText: /Loading/.test(body.textContent ?? '') }).toEqual({
        uri,
        loadingText: false
      })
      expect({
        uri,
        skeleton: body.querySelectorAll('[role="status"][aria-busy="true"] .mr-skeleton').length > 0
      }).toEqual({ uri, skeleton: true })
      await page.happyDOM.close()
    }
  })
})
