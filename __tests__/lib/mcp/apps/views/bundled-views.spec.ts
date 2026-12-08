/**
 * The bundled views, run against a real server through a scripted host.
 *
 * Each test opens an app tool the way a host does (see `view-harness.ts`):
 * the view is the built bundle the server serves, its tool calls reach a
 * `createServer` instance over an in-memory MCP transport, and records live in
 * an in-memory data layer the test can read back. The tool-visibility guard
 * reads the views' sources instead, so a tool called on a path no test clicks
 * is still checked.
 *
 * A test marked `it.fails` states a rule the views break today, reproduced
 * with nothing faked; the fix turns it green, and `it.fails` then fails until
 * the marker is removed.
 */

import fs from 'node:fs'
import path from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { fireEvent, waitFor, within } from '@testing-library/dom'

import type { ApiClient } from '#src/core/api-client.js'
import { centerOfControlExtension } from '#src/extensions/center-of-control.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import { createWorkflowPanelApp } from '#src/mcp/apps/workflow-panel-app/index.js'
import type { ModelRequestOptions, PaginationParams } from '#src/mcp/data-layer/data-layer.js'
import type { StubFixtures } from '#src/mcp/data-layer/stub.js'
import { InMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { InMemoryDomainAdapter } from '#src/mcp/domain/adapters/index.js'
import { DomainRegistry } from '#src/mcp/domain/registry.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { createServer } from '#src/mcp/server-factory.js'
import { DATA_TOOL_CLASSES } from '#src/mcp/tools/data/index.js'
import { DOMAIN_TOOL_CLASSES } from '#src/mcp/tools/domain/index.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { configureLogging } from '#src/runtime/logger.js'

import { type MountedView, openApp } from './view-harness.js'

class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override extensions = { search: { lookup: { fields: ['title'] } } }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    author: { type: 'string', label: 'Author' }
  }
}

const MODELS = { book: Book }

const BOOKS: StubFixtures = {
  book: {
    '1': { id: '1', title: 'Dune', author: 'Frank Herbert' },
    '2': { id: '2', title: 'Hyperion', author: 'Dan Simmons' }
  }
}

configureLogging({ level: 'error' })

const unusedApiClient = () => ({}) as ApiClient

/**
 * The in-memory data layer, plus the two reads a REST backend serves and the
 * stub does not: a record by URL (`GET books/1`, how the edit app loads its
 * record) and a filter by a list of ids (how the selection app loads its rows).
 */
class Backend extends InMemoryDataLayer {
  override async dispatch(
    method: string,
    url: string,
    payload?: Record<string, unknown>,
    params?: Record<string, unknown>
  ): Promise<Record<string, unknown>> {
    const [, endpoint, id] = url.match(/^([^/]+)\/([^/]+)$/) ?? []
    const model = Object.entries(MODELS).find(([, m]) => m.api.endpoint === endpoint)?.[0]
    if (method.toUpperCase() === 'GET' && model) return { data: await this.find(model, id) }
    return super.dispatch(method, url, payload, params)
  }

  override async list(
    model: string,
    filters?: Record<string, unknown>,
    pagination?: PaginationParams,
    options?: ModelRequestOptions
  ): Promise<Record<string, unknown>> {
    const ids = filters?.id
    if (!Array.isArray(ids)) return super.list(model, filters, pagination, options)
    const records = await Promise.all(ids.map((id) => this.find(model, String(id))))
    return { records, pagination: { page: 1, per_page: records.length, total: records.length } }
  }
}

interface Server {
  client: Client
  store: Backend
}

/**
 * `appDataAccess: 'wired'` hands the app registry the data layer together with
 * the API client options its data access needs today; `'minimal'` is the
 * documented minimal configuration, where only the tool registry gets one.
 */
async function startServer({
  fixtures = BOOKS,
  appDataAccess = 'wired'
}: { fixtures?: StubFixtures; appDataAccess?: 'wired' | 'minimal' } = {}): Promise<Server> {
  const store = new Backend({ models: MODELS, fixtures: structuredClone(fixtures) })
  const dataLayer = () => store
  const toolRegistry = new ToolRegistry({
    toolClasses: DATA_TOOL_CLASSES,
    models: MODELS,
    serverContext: { name: 'Bookshelf' },
    dataLayer,
    createApiClient: unusedApiClient
  })
  const appRegistry = createDefaultAppRegistry({
    modelClasses: MODELS,
    namespace: 'bookshelf',
    ...(appDataAccess === 'wired' && {
      dataLayer,
      apiUrl: 'https://backend.test',
      createApiClient: unusedApiClient
    })
  })
  const server = createServer({
    name: 'bookshelf',
    version: '1.0.0',
    sessionId: 'view-harness',
    transport: 'in-memory',
    toolRegistry,
    appRegistry,
    getAccessToken: async () => 'token'
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'view-harness', version: '1.0.0' })
  await client.connect(clientTransport)
  return { client, store }
}

const views: MountedView[] = []

async function open(server: Server, toolName: string, args: Record<string, unknown>) {
  const view = await openApp(server.client, toolName, args)
  views.push(view)
  return { view, screen: within(view.document.body) }
}

afterEach(async () => {
  await Promise.all(views.splice(0).map((view) => view.close()))
})

async function visibilityOf(client: Client): Promise<Map<string, string[]>> {
  const { tools } = await client.listTools()
  return new Map(
    tools.map((tool) => [
      tool.name,
      (tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility ?? ['model', 'app']
    ])
  )
}

describe('the harness', () => {
  it('a view that receives a tool result renders its records', async () => {
    const server = await startServer()
    const { screen } = await open(server, 'find_model_app', { model: 'book' })

    expect(await screen.findByRole('cell', { name: 'Dune' })).toBeTruthy()
    expect(screen.getByRole('cell', { name: 'Hyperion' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Books' })).toBeTruthy()
  })
})

describe('saving an edit', () => {
  async function editTitle(server: Server, recordId: string, title: string) {
    const { view, screen } = await open(server, 'edit_model_app', {
      model: 'book',
      record_id: recordId
    })
    const input = await screen.findByLabelText(/Title/)
    await waitFor(() => expect((input as HTMLInputElement).value).not.toBe(''), {
      container: view.document.body
    })
    fireEvent.input(input, { target: { value: title } })
    fireEvent.click(screen.getByRole('button', { name: /Done/ }))
    await view.waitForToolCall('update_model')
    return { view, screen }
  }

  it.fails('submitting the edit form updates the record it was opened for', async () => {
    const server = await startServer()
    const { view } = await editTitle(server, '1', 'Dune Messiah')

    await waitFor(
      async () =>
        expect(await server.store.find('book', '1')).toMatchObject({ title: 'Dune Messiah' }),
      { container: view.document.body }
    )
  })

  it.fails('a record edited in the form shows its new values in the list', async () => {
    const server = await startServer()
    await editTitle(server, '1', 'Dune Messiah')
    const { screen } = await open(server, 'find_model_app', { model: 'book' })

    expect(await screen.findByRole('cell', { name: 'Dune Messiah' })).toBeTruthy()
  })
})

describe('data access for the default apps', () => {
  it.fails(
    'a server configured with models and a data layer shows records in the list view',
    async () => {
      const server = await startServer({ appDataAccess: 'minimal' })
      const { screen } = await open(server, 'find_model_app', { model: 'book' })

      expect(await screen.findByRole('cell', { name: 'Dune' })).toBeTruthy()
    }
  )
})

describe('tool visibility', () => {
  const APPS_DIR = path.resolve(import.meta.dirname, '../../../../../src/mcp/apps')
  const QUOTED_LITERAL = /'([^'\n]*)'|"([^"\n]*)"/g

  /** Every quoted string in the views' sources: each app's `ui/` folder and the shared code they bundle. */
  function viewSourceLiterals(): Set<string> {
    const roots = fs
      .readdirSync(APPS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(APPS_DIR, entry.name, entry.name === 'shared' ? '' : 'ui'))
      .filter((root) => fs.existsSync(root))
    const literals = new Set<string>()
    for (const root of roots) {
      for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
        if (!entry.isFile() || !/\.(js|ts|html)$/.test(entry.name)) continue
        const source = fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8')
        for (const [, single, double] of source.matchAll(QUOTED_LITERAL)) {
          literals.add(single ?? double)
        }
      }
    }
    return literals
  }

  /**
   * A server registering every tool a bundled view can call: the data and
   * domain tools, the default apps, the workflow panel and the form-data
   * tools of the center-of-control extension.
   */
  async function startServerWithEveryTool(): Promise<Client> {
    const store = new Backend({ models: MODELS, fixtures: structuredClone(BOOKS) })
    const dataLayer = () => store
    const toolRegistry = new ToolRegistry({
      toolClasses: { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES },
      models: MODELS,
      serverContext: { name: 'Bookshelf' },
      dataLayer,
      createApiClient: unusedApiClient,
      domainRegistry: new DomainRegistry({ adapter: new InMemoryDomainAdapter({}), models: MODELS })
    })
    const appRegistry = createDefaultAppRegistry({
      modelClasses: MODELS,
      namespace: 'bookshelf',
      dataLayer
    })
    for (const app of createWorkflowPanelApp({ workflows: [], namespace: 'bookshelf' })) {
      appRegistry.registerApp(app)
    }
    const server = createServer({
      name: 'bookshelf',
      version: '1.0.0',
      sessionId: 'view-harness',
      transport: 'in-memory',
      toolRegistry,
      appRegistry,
      toolFlowExtensions: { centerOfControl: centerOfControlExtension },
      getAccessToken: async () => 'token'
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'view-harness', version: '1.0.0' })
    await client.connect(clientTransport)
    return client
  }

  it.fails('every tool a bundled view calls is visible to views', async () => {
    const visibility = await visibilityOf(await startServerWithEveryTool())
    const literals = viewSourceLiterals()
    const called = [...visibility.keys()].filter((name) => literals.has(name)).sort()

    expect(called).not.toEqual([])
    const hiddenFromViews = called.filter((name) => !visibility.get(name)!.includes('app'))
    expect(hiddenFromViews).toEqual([])
  })
})

describe('refresh', () => {
  it.fails('refreshing a list shows a record created since it was opened', async () => {
    const server = await startServer()
    await server.client.callTool({
      name: 'add_to_selection',
      arguments: { model: 'book', ids: ['1'] }
    })
    const { view, screen } = await open(server, 'view_selection_app', {})
    const openBook = await screen.findByRole('button', { name: 'Open' })

    await server.client.callTool({
      name: 'create_model',
      arguments: { model: 'book', attributes: { id: '3', title: 'Dune Messiah' } }
    })
    await server.client.callTool({
      name: 'add_to_selection',
      arguments: { model: 'book', ids: ['3'] }
    })
    fireEvent.click(openBook)
    await view.waitForToolCall('view_selection_app')

    expect(await screen.findByRole('cell', { name: 'Dune Messiah' })).toBeTruthy()
  })
})

describe('error and empty states', () => {
  it.fails('a tool error replaces the loading state with the error’s message', async () => {
    const server = await startServer()
    const args = { model: 'magazine' }
    const failed = await server.client.callTool({ name: 'find_model_app', arguments: args })
    const message = (failed.content as Array<{ text: string }>)[0].text
    expect(failed.isError).toBe(true)
    const { screen } = await open(server, 'find_model_app', args)

    expect(await screen.findByText(message)).toBeTruthy()
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  it.fails('an empty result shows the empty state', async () => {
    const server = await startServer({ fixtures: { book: {} } })
    const emptyStates: Array<[string, Record<string, unknown>, string]> = [
      ['find_model_app', { model: 'book' }, 'No records match the current filters'],
      ['multi_pick_model_app', { model: 'book' }, 'No records available'],
      ['pick_model_app', { model: 'book', query: 'dune' }, 'No results found']
    ]

    for (const [toolName, args, emptyState] of emptyStates) {
      const { screen } = await open(server, toolName, args)
      expect(await screen.findByText(emptyState)).toBeTruthy()
    }
  })
})
