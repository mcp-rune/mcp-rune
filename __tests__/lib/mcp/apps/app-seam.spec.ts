/**
 * The app seam's guards: what the stores hold at most, what a registry
 * accepts, how an app tool answers what it cannot serve, which tools a
 * client is listed and which it may call, and what each tool's hints promise.
 *
 * - The selection and form-data stores bound what one entry stores (a
 *   selection's filters and text query, a form's fields) and how many
 *   principals they hold. A write past a bound is refused with an error
 *   result that names it, never cut short.
 * - A resource URI outside `ui://` is refused when the app is registered,
 *   not when a host first fails to load it.
 * - An unknown model, and a store the server was built without, are answered
 *   as error results.
 * - A call to an app-only tool, or to an app a host without views is not
 *   listed, is served whatever capabilities the request declares: on
 *   2026-07-28 a host declares them per request, and one that renders views
 *   may leave the Apps extension off the calls its view makes. Only
 *   `tools/list` is filtered, and the scopes a caller is granted still decide
 *   what it may call. With an unknown host every tool stays listed.
 * - Every app tool carries a title and says whether it writes. A tool that
 *   stores, selects, collects or changes anything is marked as writing, so no
 *   host approves it as a read.
 *
 * The client-visible tests run over the four client classes: revisions
 * 2026-07-28 and 2025-11-25, over Streamable HTTP and stdio. A 2025-11-25
 * request over HTTP declares no capabilities after `initialize`, so its host
 * is never known not to render views there.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { Client, InMemoryTransport } from '@modelcontextprotocol/client'

import {
  FIELDS_PER_FORM,
  FORM_DATA_BYTES,
  InMemoryAppFormDataStore
} from '#src/mcp/apps/lib/app-form-data-store.js'
import { createAppFormDataTools } from '#src/mcp/apps/lib/app-form-data-tools.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import {
  jsonBytes,
  PrincipalEntries,
  StoreBoundError
} from '#src/mcp/apps/lib/principal-entries.js'
import { type AppDefinition, AppRegistry } from '#src/mcp/apps/lib/registry.js'
import {
  FILTER_BYTES_PER_SELECTION,
  FILTERS_PER_SELECTION,
  InMemorySelectionStore
} from '#src/mcp/apps/lib/selection-store.js'
import { createSelectionTools } from '#src/mcp/apps/lib/selection-tools.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { configureLogging } from '#src/runtime/logger.js'

import {
  APP_RESULTS_SERVER_NAME,
  createAppResultsServer,
  registries
} from '../../../__fixtures__/app-results-server.js'
import { Book, bookshelfApps } from '../../../__fixtures__/bookshelf-apps.js'
import { MODERN_REVISION } from '../../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  type ConnectOptions,
  connectOverHttp,
  connectOverStdio
} from '../../../__fixtures__/protocol-client.js'

configureLogging({ level: 'error' })

const LEGACY_REVISION = '2025-11-25'
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../../__fixtures__/app-results-stdio.ts')

interface ToolResultShape {
  content: Array<{ type: string; text?: string }>
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

interface ListedTool {
  name: string
  title?: string
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
}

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

interface ClientClass {
  name: string
  connect: (options: ConnectOptions) => Promise<Connection>
  options: ConnectOptions
  /** Whether a request declaring no Apps extension says its host renders no views on this class. */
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

/** Every tool the app registry of the served bookshelf holds. */
const APP_TOOLS = registries.appRegistry.getToolNames()

/** The tools only a view calls, and the apps a host without views is not listed. */
const NOT_LISTED_WITHOUT_VIEWS = [
  'select_find_records',
  'select_autocomplete_records',
  'select_multi_records',
  'select_view_records',
  'collect_form_data',
  'workflow_panel_app_data',
  'pick_model_app',
  'multi_pick_model_app',
  'new_model_app',
  'edit_model_app',
  'workflow_panel_app',
  'get_form_data'
]

/** Every tool that stores, selects, collects or changes anything. */
const WRITING_TOOLS = [
  'select_find_records',
  'select_autocomplete_records',
  'select_multi_records',
  'select_view_records',
  'collect_form_data',
  'add_to_selection',
  'remove_from_selection',
  'clear_selection',
  'materialize_selection'
]

/** Each app tool that takes a model, called with one no app serves. */
const UNKNOWN_MODEL_CALLS: Array<[string, Record<string, unknown>]> = [
  ['find_model_app', { model: 'starship' }],
  ['show_model_app', { model: 'starship', ids: ['1'] }],
  ['pick_model_app', { model: 'starship', query: 'Dune' }],
  ['multi_pick_model_app', { model: 'starship' }],
  ['new_model_app', { model: 'starship', mode: 'form' }],
  ['edit_model_app', { model: 'starship', record_id: '1' }],
  ['select_find_records', { model: 'starship', mode: 'ids', ids: ['1'] }],
  ['collect_form_data', { model: 'starship', fields: { title: 'Dune' } }]
]

function textOf(result: ToolResultShape): string {
  return result.content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('\n')
}

describe.each(CLASSES)('a client on $name', ({ connect, options, knowsAHostWithoutViews }) => {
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

  async function listed(connection: Connection): Promise<ListedTool[]> {
    return (await connection.client.listTools()).tools as ListedTool[]
  }

  it('an unknown model is answered as an error result', async () => {
    for (const [tool, args] of UNKNOWN_MODEL_CALLS) {
      const result = await call(renders, tool, args)
      expect({ tool, isError: result.isError ?? false }).toEqual({ tool, isError: true })
    }
  })

  it('an app-only tool is served when the request declares no Apps capability', async () => {
    const names = (await listed(withoutViews)).map((tool) => tool.name)
    if (knowsAHostWithoutViews) {
      expect(names.filter((name) => NOT_LISTED_WITHOUT_VIEWS.includes(name))).toEqual([])
    }

    // What a view calls, proxied by a host that left the Apps extension off.
    const selected = await call(withoutViews, 'select_find_records', {
      model: 'book',
      mode: 'ids',
      ids: ['1']
    })
    expect(selected.isError ?? false).toBe(false)
    expect(JSON.parse(textOf(selected)).selection).toMatchObject({ model: 'book', ids: ['1'] })

    const collected = await call(withoutViews, 'collect_form_data', {
      model: 'book',
      fields: { title: 'Dune' }
    })
    expect(collected.isError ?? false).toBe(false)
    expect(JSON.parse(textOf(collected)).entry).toMatchObject({ fields: { title: 'Dune' } })

    const searched = await call(withoutViews, 'pick_model_app', { model: 'book', query: 'Dune' })
    expect(searched.isError ?? false).toBe(false)
    if (knowsAHostWithoutViews) {
      // Read as text, as a host without views reads it; a view falls back to its JSON.
      expect(searched.structuredContent).toBeUndefined()
      expect(JSON.parse(searched.content[0]!.text!)).toMatchObject({ model: 'book' })
    }

    const edit = await call(withoutViews, 'edit_model_app', { model: 'book', record_id: '1' })
    expect(edit.isError ?? false).toBe(false)
  })

  it('with an unknown host, app-only tools stay listed', async () => {
    if (knowsAHostWithoutViews) {
      // This class always knows; the unknown host is its client that declares nothing at all.
      return
    }
    const names = (await listed(withoutViews)).map((tool) => tool.name)
    expect(NOT_LISTED_WITHOUT_VIEWS.filter((name) => !names.includes(name))).toEqual([])
  })

  it('every app tool declares a title and a read-only or destructive hint', async () => {
    const tools = (await listed(renders)).filter((tool) => APP_TOOLS.includes(tool.name))
    expect(tools.map((tool) => tool.name).sort()).toEqual([...APP_TOOLS].sort())
    const missing = tools.filter(
      ({ title, annotations }) =>
        !title ||
        typeof annotations?.readOnlyHint !== 'boolean' ||
        (annotations.readOnlyHint === false && typeof annotations.destructiveHint !== 'boolean')
    )
    expect(missing.map((tool) => tool.name)).toEqual([])
  })

  it('the select and collect tools are marked as writing', async () => {
    const tools = new Map((await listed(renders)).map((tool) => [tool.name, tool]))
    const notWriting = WRITING_TOOLS.filter(
      (name) => tools.get(name)?.annotations?.readOnlyHint !== false
    )
    expect(notWriting).toEqual([])
  })
})

describe('with an unknown host, app-only tools stay listed', () => {
  it('with an unknown host, app-only tools stay listed', async () => {
    // A server whose factory forwards no client knows nothing of the host.
    const server = createServer({
      name: 'bookshelf',
      version: '1.0.0',
      transport: 'in-memory',
      toolRegistry: registries.toolRegistry,
      appRegistry: registries.appRegistry,
      ...(registries.toolFlowExtensions && { toolFlowExtensions: registries.toolFlowExtensions }),
      getAccessToken: async () => 'token'
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'unknown', version: '1.0.0' })
    await client.connect(clientTransport)
    const names = (await client.listTools()).tools.map((tool) => tool.name)
    await client.close()
    expect(NOT_LISTED_WITHOUT_VIEWS.filter((name) => !names.includes(name))).toEqual([])
  })
})

describe('an app-only tool is served when the request declares no Apps capability', () => {
  it('an app-only tool is served when the request declares no Apps capability, and only to a caller its scopes grant', async () => {
    const { toolRegistry } = bookshelfApps()
    const appRegistry = createDefaultAppRegistry({
      modelClasses: { book: Book },
      namespace: 'bookshelf',
      requiredScopes: { 'find-model-app': ['books:read'] }
    })
    async function connectAs(grantedScopes: string[]): Promise<Client> {
      const server = createServer({
        name: 'bookshelf',
        version: '1.0.0',
        transport: 'in-memory',
        client: { name: 'proxying-host', rendersViews: false },
        toolRegistry,
        appRegistry,
        getAccessToken: async () => 'token',
        grantedScopes
      })
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await server.connect(serverTransport)
      const client = new Client({ name: 'proxying-host', version: '1.0.0' })
      await client.connect(clientTransport)
      return client
    }
    const select = { name: 'select_find_records', arguments: { model: 'book', mode: 'ids' } }

    const granted = await connectAs(['books:read'])
    expect((await granted.callTool(select)).isError ?? false).toBe(false)
    await granted.close()

    const notGranted = await connectAs([])
    const refused = await notGranted.callTool(select).then(
      (result) => textOf(result as ToolResultShape),
      (error: Error) => error.message
    )
    expect(refused).toMatch(/select_find_records not found/)
    await notGranted.close()
  })
})

describe('an unknown model is answered as an error result', () => {
  it('an unknown model is answered as an error result, as is a store the server was built without', async () => {
    const [selectTool, ...shared] = createSelectionTools(
      'select_find_records',
      'ui://bookshelf/find-model-app',
      ['book'],
      { getHtml: () => '' }
    )
    const [collectTool, getFormDataTool] = createAppFormDataTools(
      'ui://bookshelf/new-model-app',
      ['book'],
      { getHtml: () => '' }
    )
    const withoutStore = [selectTool!, ...shared, collectTool!, getFormDataTool!]
    for (const tool of withoutStore) {
      const result = await tool.handleToolCall({ model: 'book', selectionId: 'x', ids: [] }, {})
      expect({ tool: tool.toolName, isError: result.isError ?? false }).toEqual({
        tool: tool.toolName,
        isError: true
      })
    }
  })
})

describe('a selection or form store refuses fields and filters beyond its bound', () => {
  const tooManyFilters = Object.fromEntries(
    Array.from({ length: FILTERS_PER_SELECTION + 1 }, (_, i) => [`field_${i}`, 'x'])
  )
  const tooManyFields = Object.fromEntries(
    Array.from({ length: FIELDS_PER_FORM + 1 }, (_, i) => [`field_${i}`, 'x'])
  )

  it('a selection or form store refuses fields and filters beyond its bound', async () => {
    const selections = new InMemorySelectionStore()
    await expect(
      selections.set(undefined, { model: 'book', mode: 'filter', filters: tooManyFilters })
    ).rejects.toThrow(StoreBoundError)
    await expect(
      selections.set(undefined, { model: 'book', mode: 'filter', filters: tooManyFilters })
    ).rejects.toThrow(new RegExp(`FILTERS_PER_SELECTION.*${FILTERS_PER_SELECTION}`))
    await expect(
      selections.set(undefined, {
        model: 'book',
        mode: 'filter',
        query: 'x'.repeat(FILTER_BYTES_PER_SELECTION)
      })
    ).rejects.toThrow(/FILTER_BYTES_PER_SELECTION/)
    // Nothing was stored, not even a part.
    expect(await selections.list(undefined)).toEqual([])

    const forms = new InMemoryAppFormDataStore()
    await expect(forms.set(undefined, { model: 'book', fields: tooManyFields })).rejects.toThrow(
      new RegExp(`FIELDS_PER_FORM.*${FIELDS_PER_FORM}`)
    )
    await expect(
      forms.set(undefined, { model: 'book', fields: { notes: 'x'.repeat(FORM_DATA_BYTES) } })
    ).rejects.toThrow(/FORM_DATA_BYTES/)
    expect(await forms.list(undefined)).toEqual([])

    // Within the bounds, both store as before.
    const atBound = Object.fromEntries(Object.entries(tooManyFilters).slice(1))
    await expect(
      selections.set(undefined, { model: 'book', mode: 'filter', filters: atBound })
    ).resolves.toMatchObject({ filters: atBound })
  })

  it('a selection or form store takes fields and filters up to its bound exactly', async () => {
    const selections = new InMemorySelectionStore()
    const atFieldBound = Object.fromEntries(Object.entries(tooManyFilters).slice(1))
    await expect(
      selections.set(undefined, { model: 'book', mode: 'filter', filters: atFieldBound })
    ).resolves.toMatchObject({ filters: atFieldBound })
    // Filters and query of exactly FILTER_BYTES_PER_SELECTION bytes as JSON.
    const overhead = jsonBytes({ filters: {}, query: '' })
    const query = 'x'.repeat(FILTER_BYTES_PER_SELECTION - overhead)
    expect(jsonBytes({ filters: {}, query })).toBe(FILTER_BYTES_PER_SELECTION)
    await expect(
      selections.set(undefined, { model: 'book', mode: 'filter', query })
    ).resolves.toMatchObject({ query })

    const forms = new InMemoryAppFormDataStore()
    const atFormBound = Object.fromEntries(Object.entries(tooManyFields).slice(1))
    expect(Object.keys(atFormBound)).toHaveLength(FIELDS_PER_FORM)
    await expect(
      forms.set(undefined, { model: 'book', fields: atFormBound })
    ).resolves.toMatchObject({ fields: atFormBound })
    // Fields of exactly FORM_DATA_BYTES bytes as JSON.
    const notes = 'x'.repeat(FORM_DATA_BYTES - jsonBytes({ notes: '' }))
    expect(jsonBytes({ notes })).toBe(FORM_DATA_BYTES)
    await expect(forms.set(undefined, { model: 'book', fields: { notes } })).resolves.toMatchObject(
      {
        fields: { notes }
      }
    )
  })

  it('a select or collect call past a bound is answered as an error result that names it', async () => {
    const [selectTool] = createSelectionTools(
      'select_find_records',
      'ui://bookshelf/find-model-app',
      ['book'],
      { getHtml: () => '' }
    )
    const selectionStore = new InMemorySelectionStore()
    const selected = await selectTool!.handleToolCall(
      { model: 'book', mode: 'filter', filters: tooManyFilters },
      { selectionStore }
    )
    expect(selected.isError).toBe(true)
    expect(JSON.parse(textOf(selected))).toMatchObject({
      code: 'store_bound',
      bound: 'FILTERS_PER_SELECTION',
      limit: FILTERS_PER_SELECTION
    })

    const [collectTool] = createAppFormDataTools('ui://bookshelf/new-model-app', ['book'], {
      getHtml: () => ''
    })
    const collected = await collectTool!.handleToolCall(
      { model: 'book', fields: tooManyFields },
      { formDataStore: new InMemoryAppFormDataStore() }
    )
    expect(collected.isError).toBe(true)
    expect(JSON.parse(textOf(collected))).toMatchObject({
      code: 'store_bound',
      bound: 'FIELDS_PER_FORM',
      limit: FIELDS_PER_FORM
    })
  })

  it('beyond its principal bound, a store evicts the principal it wrote to least recently', () => {
    const entries = new PrincipalEntries<string>(60_000, 10, 2)
    entries.put('ada', 'h1', 'ada-1')
    entries.put('grace', 'h1', 'grace-1')
    entries.put('ada', 'h2', 'ada-2') // ada is now the one written to last
    entries.put('linus', 'h1', 'linus-1')

    expect(entries.get('grace', 'h1')).toBeUndefined()
    expect(entries.list('ada')).toEqual(['ada-1', 'ada-2'])
    expect(entries.get('linus', 'h1')).toBe('linus-1')
    // An evicted principal's handle is not found, never another principal's entry.
    expect(entries.list('grace')).toEqual([])
  })
})

describe('an app whose resource URI does not start with ui:// is refused at registration', () => {
  const app = (resourceUri: string): AppDefinition => ({
    name: 'Shelf',
    description: 'Shows a shelf',
    toolName: 'show_shelf_app',
    resourceUri,
    handleToolCall: async () => ({ content: [{ type: 'text', text: 'ok' }] }),
    getHtml: () => '<html><head></head></html>'
  })

  it('an app whose resource URI does not start with ui:// is refused at registration', () => {
    expect(() => new AppRegistry([app('https://bookshelf.example/shelf')])).toThrow(
      /show_shelf_app.*https:\/\/bookshelf\.example\/shelf.*ui:\/\//
    )
    expect(() => new AppRegistry().registerApp(app('bookshelf/shelf'))).toThrow(/ui:\/\//)
    // The scheme alone is not enough: a ui: URI without its // names no resource a host loads.
    expect(() => new AppRegistry([app('ui:bookshelf/shelf')])).toThrow(/ui:bookshelf\/shelf/)
    expect(() => new AppRegistry([app('ui://bookshelf/shelf')])).not.toThrow()
  })
})

describe('an app that declares no hints is listed as writing, and destructive', () => {
  it('an app that declares no hints is listed as writing, and destructive', async () => {
    const shelf: AppDefinition = {
      name: 'Shelf',
      description: 'Shows a shelf',
      toolName: 'show_shelf_app',
      handleToolCall: async () => ({ content: [{ type: 'text', text: 'ok' }] })
    }
    const server = createServer({
      name: 'bookshelf',
      version: '1.0.0',
      transport: 'in-memory',
      client: { name: 'host', rendersViews: true },
      toolRegistry: registries.toolRegistry,
      appRegistry: new AppRegistry([
        shelf,
        { ...shelf, toolName: 'add_shelf_app', annotations: { readOnlyHint: false } }
      ]),
      getAccessToken: async () => 'token'
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'host', version: '1.0.0' })
    await client.connect(clientTransport)
    const tools = new Map(
      ((await client.listTools()).tools as ListedTool[]).map((tool) => [tool.name, tool])
    )
    await client.close()
    expect(tools.get('show_shelf_app')).toMatchObject({
      title: 'Shelf',
      annotations: { readOnlyHint: false, destructiveHint: true }
    })
    // One that says it writes, and not whether it destroys, is listed destructive.
    expect(tools.get('add_shelf_app')!.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true
    })
  })
})

describe('a tool a repeat leaves unchanged says it is idempotent', () => {
  it('a tool a repeat leaves unchanged says it is idempotent, one that starts a selection on each call says it is not, and one that reads only the server says it reaches nothing outside', async () => {
    const server = createServer({
      name: 'bookshelf',
      version: '1.0.0',
      transport: 'in-memory',
      client: { name: 'host', rendersViews: true },
      toolRegistry: registries.toolRegistry,
      appRegistry: registries.appRegistry,
      ...(registries.toolFlowExtensions && { toolFlowExtensions: registries.toolFlowExtensions }),
      getAccessToken: async () => 'token'
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'host', version: '1.0.0' })
    await client.connect(clientTransport)
    const hints = new Map(
      (await client.listTools()).tools.map((tool) => [tool.name, tool.annotations ?? {}])
    )
    // Called without a selectionId, add_to_selection starts a selection each time.
    const added = async () => {
      const result = (await client.callTool({
        name: 'add_to_selection',
        arguments: { model: 'book', ids: ['1'] }
      })) as ToolResultShape
      expect(result.isError ?? false).toBe(false)
      return (JSON.parse(textOf(result)) as { selection: { selectionId: string } }).selection
        .selectionId
    }
    const first = await added()
    const second = await added()
    await client.close()
    expect(second).not.toBe(first)
    expect({
      add_to_selection: hints.get('add_to_selection')?.idempotentHint,
      materialize_selection: hints.get('materialize_selection')?.idempotentHint,
      workflow_panel_app_data: hints.get('workflow_panel_app_data')?.openWorldHint
    }).toEqual({
      add_to_selection: false,
      materialize_selection: true,
      workflow_panel_app_data: false
    })
  })
})
