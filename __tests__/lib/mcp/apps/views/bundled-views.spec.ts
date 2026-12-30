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
 * Every server here is the documented minimal configuration: the shipped
 * in-memory data layer, from `createInMemoryDataLayer`, is configured on the
 * tool registry only, and the default apps reach it through `createServer`.
 * Each is built for a host that declared it renders views, as the harness's
 * client does.
 *
 * The policy guard reads every view the server serves, with the content
 * security policy its resource declares, and fails on an origin the policy
 * does not cover: a host enforces the declared policy and blocks the rest,
 * so the view would break there. It sees what can be read without running
 * the view:
 *
 * - in the served HTML, deployer injections included: the `href` or `src` of
 *   a `link`, `script`, `img` or `iframe`, and `url()` and `@import` in a
 *   `<style>` block or a `style` attribute;
 * - in the sources the bundle was built from (its inputs manifest): the
 *   address given to `fetch`, `new WebSocket`, `new EventSource`,
 *   `navigator.sendBeacon` and an XMLHttpRequest's `.open(method, address)`,
 *   any `.src =` assignment, such as `new Image().src`, and an absolute
 *   address written in a string's `url(…)` or `src="…"`. Such a call or
 *   assignment whose address is not a string literal is reported, since no
 *   policy can be checked against it.
 *
 * It does not see an address assembled at run time anywhere else (a
 * `setAttribute('src', …)`, a style property built from a variable, a
 * dynamic `import()`, a worker), nor what the Apps runtime under
 * `node_modules` loads. A view that loads from another origin declares it in
 * `ui.csp` whether or not this guard sees the load.
 */

import fs from 'node:fs'
import path from 'node:path'

import { type CallToolResult, type Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { fireEvent, waitFor, within } from '@testing-library/dom'

import type { ApiClient } from '#src/core/api-client.js'
import { centerOfControlExtension } from '#src/extensions/center-of-control.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import type { ThemeOverrides } from '#src/mcp/apps/lib/registry.js'
import {
  createWorkflowPanelApp,
  type WorkflowPanelEntry
} from '#src/mcp/apps/workflow-panel-app/index.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type { StubFixtures } from '#src/mcp/data-layer/stub.js'
import { createInMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { InMemoryDomainAdapter } from '#src/mcp/domain/adapters/index.js'
import { DomainRegistry } from '#src/mcp/domain/registry.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { createServer } from '#src/mcp/server-factory.js'
import { DATA_TOOL_CLASSES } from '#src/mcp/tools/data/index.js'
import { DOMAIN_TOOL_CLASSES } from '#src/mcp/tools/domain/index.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { configureLogging } from '#src/runtime/logger.js'

import {
  assertEveryBundleBuilt,
  bundleHtml,
  type HostContext,
  type MountedView,
  type MountOptions,
  mountView,
  openApp,
  renderingHostClient
} from './view-harness.js'

class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override extensions = {
    search: {
      lookup: { endpoint: 'books', fields: ['title'] },
      filters: {
        status: { type: 'enum', label: 'Status', enumValues: ['unread', 'reading', 'completed'] },
        rating: { type: 'integer_range', label: 'Rating' },
        author: { type: 'text', label: 'Author' }
      }
    }
  }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    author: { type: 'string', label: 'Author' },
    status: {
      type: 'enum',
      label: 'Status',
      enumValues: ['unread', 'reading', 'completed'],
      default: 'unread'
    },
    rating: { type: 'integer', label: 'Rating' },
    notes: { type: 'text', label: 'Notes' },
    available: { type: 'boolean', label: 'Available' }
  }
}

const MODELS = { book: Book }

const BOOKS: StubFixtures = {
  book: {
    '1': {
      id: '1',
      title: 'Dune',
      author: 'Frank Herbert',
      status: 'reading',
      rating: 4,
      notes: 'Spice',
      available: true
    },
    '2': { id: '2', title: 'Hyperion', author: 'Dan Simmons', available: false }
  }
}

configureLogging({ level: 'error' })

beforeAll(assertEveryBundleBuilt)

const unusedApiClient = () => ({}) as ApiClient

interface Server {
  client: Client
  store: DataLayer
}

async function startServer({
  fixtures = BOOKS,
  workflowPanel = false,
  workflows = [],
  models = MODELS,
  themeOverrides,
  wrapDataLayer
}: {
  fixtures?: StubFixtures
  workflowPanel?: boolean
  workflows?: WorkflowPanelEntry[]
  themeOverrides?: ThemeOverrides
  models?: Record<string, typeof BaseModel>
  wrapDataLayer?: (dataLayer: DataLayer) => DataLayer
} = {}): Promise<Server> {
  const dataLayer = createInMemoryDataLayer({ fixtures: structuredClone(fixtures) })
  const inMemory = dataLayer({ models })
  const store = wrapDataLayer ? wrapDataLayer(inMemory) : inMemory
  const toolRegistry = new ToolRegistry({
    toolClasses: DATA_TOOL_CLASSES,
    models,
    serverContext: { name: 'Bookshelf' },
    dataLayer: wrapDataLayer ? () => store : dataLayer,
    createApiClient: unusedApiClient
  })
  const appRegistry = createDefaultAppRegistry({
    modelClasses: models,
    namespace: 'bookshelf',
    themeOverrides
  })
  if (workflowPanel) {
    for (const app of createWorkflowPanelApp({ workflows, namespace: 'bookshelf' })) {
      appRegistry.registerApp(app)
    }
  }
  const server = createServer({
    name: 'bookshelf',
    version: '1.0.0',
    transport: 'in-memory',
    client: { name: 'view-harness', version: '1.0.0', rendersViews: true },
    toolRegistry,
    appRegistry,
    getAccessToken: async () => 'token'
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = renderingHostClient()
  await client.connect(clientTransport)
  return { client, store }
}

const views: MountedView[] = []

async function open(
  server: Server,
  toolName: string,
  args: Record<string, unknown>,
  options: MountOptions = {}
) {
  const view = await openApp(server.client, toolName, args, options)
  views.push(view)
  return { view, screen: within(view.document.body) }
}

afterEach(async () => {
  await Promise.all(views.splice(0).map((view) => view.close()))
})

/** Stores a selection of books the way a model does, answering its handle. */
async function selectBooks(server: Server, ids: string[]): Promise<string> {
  const result = (await server.client.callTool({
    name: 'add_to_selection',
    arguments: { model: 'book', ids }
  })) as CallToolResult
  return JSON.parse((result.content[0] as { text: string }).text).selection.selectionId
}

async function getSelection(server: Server, selectionId: string) {
  const result = (await server.client.callTool({
    name: 'get_selection',
    arguments: { selectionId }
  })) as CallToolResult
  return JSON.parse((result.content[0] as { text: string }).text).selection
}

/** The selectionId in the last context update the view handed the model. */
function handedSelectionId(view: MountedView): string {
  const last = view.modelContext.at(-1)
  if (!last) throw new Error('The view handed the model nothing')
  return JSON.parse(last).selection.selectionId
}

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

describe('opening an edit', () => {
  it("the edit form shows the record's stored value in every field it renders", async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'edit_model_app', { model: 'book', record_id: '1' })
    expect(await screen.findByRole('heading', { name: 'Edit Book' })).toBeTruthy()
    const title = screen.getByRole('textbox', { name: /Title/ }) as HTMLInputElement
    await waitFor(() => expect(title.value).toBe('Dune'), { container: view.document.body })

    expect((screen.getByRole('textbox', { name: 'Author' }) as HTMLInputElement).value).toBe(
      'Frank Herbert'
    )
    expect((screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement).value).toBe(
      'reading'
    )
    expect((screen.getByRole('spinbutton', { name: 'Rating' }) as HTMLInputElement).value).toBe('4')
    expect((screen.getByRole('textbox', { name: 'Notes' }) as HTMLTextAreaElement).value).toBe(
      'Spice'
    )
    expect((screen.getByRole('checkbox', { name: /Available/ }) as HTMLInputElement).checked).toBe(
      true
    )
  })
})

describe('saving an edit', () => {
  async function editTitle(server: Server, recordId: string, title: string) {
    const { view, screen } = await open(server, 'edit_model_app', {
      model: 'book',
      record_id: recordId
    })
    expect(await screen.findByRole('heading', { name: 'Edit Book' })).toBeTruthy()
    const input = screen.getByLabelText(/Title/)
    await waitFor(() => expect((input as HTMLInputElement).value).not.toBe(''), {
      container: view.document.body
    })
    fireEvent.input(input, { target: { value: title } })
    fireEvent.click(screen.getByRole('button', { name: /Done/ }))
    await view.waitForToolCall('update_model')
    return { view, screen }
  }

  it('submitting the edit form updates the record it was opened for', async () => {
    const server = await startServer()
    const { view } = await editTitle(server, '1', 'Dune Messiah')

    await waitFor(
      async () =>
        expect(await server.store.find('book', '1')).toMatchObject({ title: 'Dune Messiah' }),
      { container: view.document.body }
    )
  })

  async function openEdit(server: Server, recordId: string) {
    const opened = await open(server, 'edit_model_app', { model: 'book', record_id: recordId })
    expect(await opened.screen.findByRole('heading', { name: 'Edit Book' })).toBeTruthy()
    const title = opened.screen.getByRole('textbox', { name: /Title/ }) as HTMLInputElement
    await waitFor(() => expect(title.value).not.toBe(''), { container: opened.view.document.body })
    return opened
  }

  async function save({ view, screen }: { view: MountedView; screen: ReturnType<typeof within> }) {
    fireEvent.click(screen.getByRole('button', { name: /Done/ }))
    await view.waitForToolCall('update_model')
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Book updated'), {
      container: view.document.body
    })
  }

  it('saving an edit stores every field the form changed, a cleared field as empty', async () => {
    const server = await startServer()
    const { view, screen } = await openEdit(server, '1')

    fireEvent.input(screen.getByRole('textbox', { name: /Title/ }), {
      target: { value: 'Dune Messiah' }
    })
    fireEvent.input(screen.getByRole('textbox', { name: 'Author' }), { target: { value: '' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), {
      target: { value: 'completed' }
    })
    fireEvent.input(screen.getByRole('spinbutton', { name: 'Rating' }), { target: { value: '5' } })
    fireEvent.input(screen.getByRole('textbox', { name: 'Notes' }), {
      target: { value: 'Arrakis' }
    })
    fireEvent.click(screen.getByRole('checkbox', { name: /Available/ }))
    await save({ view, screen })

    const stored = await server.store.find('book', '1')
    expect(stored.title).toBe('Dune Messiah')
    expect(stored.author).toBeNull()
    expect(stored.status).toBe('completed')
    expect(stored.rating).toBe(5)
    expect(stored.notes).toBe('Arrakis')
    expect(stored.available).toBe(false)
  })

  it('checking a box the record stored unchecked stores true', async () => {
    const server = await startServer()
    const { view, screen } = await openEdit(server, '2')

    fireEvent.click(screen.getByRole('checkbox', { name: /Available/ }))
    await save({ view, screen })

    expect((await server.store.find('book', '2')).available).toBe(true)
  })

  it('a second save stores a value changed back to what the form opened with', async () => {
    const server = await startServer()
    const opened = await openEdit(server, '1')
    const title = opened.screen.getByRole('textbox', { name: /Title/ })
    const available = opened.screen.getByRole('checkbox', { name: /Available/ })

    fireEvent.input(title, { target: { value: 'Dune Messiah' } })
    fireEvent.click(available)
    await save(opened)
    fireEvent.input(title, { target: { value: 'Dune' } })
    fireEvent.click(available)
    await save(opened)

    expect(await server.store.find('book', '1')).toMatchObject({ title: 'Dune', available: true })
  })

  it("an edit shows a field stored empty as empty, not as the model's default", async () => {
    const server = await startServer({
      fixtures: { book: { '3': { id: '3', title: 'Edge', status: null } } }
    })
    const opened = await openEdit(server, '3')
    const status = opened.screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement

    expect(status.value).toBe('')
    fireEvent.change(status, { target: { value: 'unread' } })
    await save(opened)
    expect((await server.store.find('book', '3')).status).toBe('unread')
  })

  it('editing a field after a save clears the save message', async () => {
    const server = await startServer()
    const opened = await openEdit(server, '1')
    const title = opened.screen.getByRole('textbox', { name: /Title/ })

    fireEvent.input(title, { target: { value: 'Dune Messiah' } })
    await save(opened)
    fireEvent.input(title, { target: { value: '' } })

    expect((await server.store.find('book', '1')).title).toBe('Dune Messiah')
    expect(opened.screen.queryByText('Book updated')).toBeNull()
  })

  it('a record edited in the form shows its new values in the list', async () => {
    const server = await startServer()
    await editTitle(server, '1', 'Dune Messiah')
    const { screen } = await open(server, 'find_model_app', { model: 'book' })
    expect(await screen.findByRole('heading', { name: 'Books' })).toBeTruthy()

    expect(await screen.findByRole('cell', { name: 'Dune Messiah' })).toBeTruthy()
  })
})

describe('saving a new record', () => {
  it("a create stores the fields the user filled and the model's defaults it showed", async () => {
    const server = await startServer({ fixtures: { book: {} } })
    const { view, screen } = await open(server, 'new_model_app', { model: 'book', mode: 'form' })
    expect(await screen.findByRole('heading', { name: 'Create Books' })).toBeTruthy()
    expect((screen.getByRole('combobox', { name: 'Status' }) as HTMLSelectElement).value).toBe(
      'unread'
    )

    fireEvent.input(screen.getByRole('textbox', { name: /Title/ }), {
      target: { value: 'Neuromancer' }
    })
    fireEvent.click(screen.getByRole('button', { name: /Done/ }))
    await view.waitForToolCall('create_model')

    await waitFor(
      async () => {
        const { records } = (await server.store.list('book')) as { records: unknown[] }
        expect(records).toEqual([{ id: expect.anything(), title: 'Neuromancer', status: 'unread' }])
      },
      { container: view.document.body }
    )
  })
})

describe('submitting a form once', () => {
  async function openNewBook(server: Server) {
    const opened = await open(server, 'new_model_app', { model: 'book', mode: 'form' })
    expect(await opened.screen.findByRole('heading', { name: 'Create Books' })).toBeTruthy()
    fireEvent.input(opened.screen.getByRole('textbox', { name: /Title/ }), {
      target: { value: 'Neuromancer' }
    })
    return opened
  }

  async function created(view: MountedView, screen: ReturnType<typeof within>) {
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Book created'), {
      container: view.document.body
    })
    // Long enough for a second call, had one been sent, to reach the server.
    await new Promise((resolve) => setTimeout(resolve, 50))
  }

  it('a second click on Done does not create the record twice', async () => {
    const server = await startServer({ fixtures: { book: {} } })
    const { view, screen } = await openNewBook(server)
    const done = screen.getByRole('button', { name: /Done/ })

    fireEvent.click(done)
    fireEvent.click(done)
    await created(view, screen)

    expect(view.toolCalls.filter((call) => call.name === 'create_model')).toHaveLength(1)
    const { records } = (await server.store.list('book')) as { records: unknown[] }
    expect(records).toHaveLength(1)
  })

  it('Done stays disabled after a successful create', async () => {
    const server = await startServer({ fixtures: { book: {} } })
    const { view, screen } = await openNewBook(server)
    const done = screen.getByRole('button', { name: /Done/ }) as HTMLButtonElement

    fireEvent.click(done)
    await created(view, screen)
    expect(done.disabled).toBe(true)

    fireEvent.input(screen.getByRole('textbox', { name: /Title/ }), {
      target: { value: 'Count Zero' }
    })
    expect(done.disabled).toBe(true)
    fireEvent.click(done)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(view.toolCalls.filter((call) => call.name === 'create_model')).toHaveLength(1)
  })

  it('an edit can be saved again once its save returns', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'edit_model_app', { model: 'book', record_id: '1' })
    const title = (await screen.findByRole('textbox', { name: /Title/ })) as HTMLInputElement
    await waitFor(() => expect(title.value).toBe('Dune'), { container: view.document.body })
    const done = screen.getByRole('button', { name: /Done/ }) as HTMLButtonElement

    fireEvent.input(title, { target: { value: 'Dune Messiah' } })
    fireEvent.click(done)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Book updated'), {
      container: view.document.body
    })

    expect(done.disabled).toBe(false)
  })
})

describe('data access for the default apps', () => {
  it('a server configured with models and a data layer shows records in the list view', async () => {
    const server = await startServer()
    const { screen } = await open(server, 'find_model_app', { model: 'book' })
    expect(await screen.findByRole('heading', { name: 'Books' })).toBeTruthy()

    expect(await screen.findByRole('cell', { name: 'Dune' })).toBeTruthy()
  })

  type Screen = ReturnType<typeof within>

  type Args = Record<string, unknown> | ((selectionId: string) => Record<string, unknown>)

  /** Every default app that reads records, opened on a stored book, with where it shows that book. */
  const READING_APPS: Array<[string, Args, (screen: Screen) => Promise<unknown>]> = [
    ['find_model_app', { model: 'book' }, (screen) => screen.findByRole('cell', { name: 'Dune' })],
    [
      'show_model_app',
      { model: 'book', ids: ['1'] },
      (screen) => screen.findByText('Frank Herbert')
    ],
    ['pick_model_app', { model: 'book', query: 'dune' }, (screen) => screen.findByText('Dune')],
    ['multi_pick_model_app', { model: 'book' }, (screen) => screen.findByText('Dune')],
    [
      'edit_model_app',
      { model: 'book', record_id: '1' },
      (screen) => screen.findByDisplayValue('Dune')
    ],
    [
      'view_selection_app',
      (selectionId) => ({ selectionId }),
      (screen) => screen.findByRole('cell', { name: 'Dune' })
    ]
  ]

  it.each(READING_APPS)(
    'under the minimal configuration, %s shows the stored records',
    async (toolName, args, findDune) => {
      const server = await startServer()
      const selectionId = await selectBooks(server, ['1'])
      const { screen } = await open(
        server,
        toolName,
        typeof args === 'function' ? args(selectionId) : args
      )

      expect(await findDune(screen)).toBeTruthy()
    }
  )
})

describe('showing a record with an association', () => {
  class Author extends BaseModel {
    static override api = { endpoint: 'authors' }
    static override attributes = { name: { type: 'string', label: 'Name', required: true } }
  }
  class AuthoredBook extends BaseModel {
    static override api = { endpoint: 'books' }
    static override associations = { belongsTo: { author: { target_model: 'author' } } }
    static override attributes = {
      title: { type: 'string', label: 'Title', required: true },
      author_id: { type: 'string', label: 'Author' }
    }
  }
  const AUTHORED: StubFixtures = {
    book: { '1': { id: '1', title: 'Dune', author_id: '7' } },
    author: { '7': { id: '7', name: 'Frank Herbert' } }
  }

  /** A data layer that hands every caller the same live object for a record, as a cache may. */
  function sharingRecords(inner: DataLayer): DataLayer {
    const live = new Map<string, Promise<Record<string, unknown>>>()
    const shared = (url: string) => {
      if (!live.has(url))
        live.set(
          url,
          inner.dispatch('GET', url).then((r) => r.data as never)
        )
      return live.get(url)!
    }
    return Object.assign(Object.create(inner) as DataLayer, {
      find: (model: string, id: string) => shared(`${model}s/${id}`),
      dispatch: async (method: string, url: string) => ({ data: await shared(url) })
    })
  }

  it('a form whose options cannot be read says why on the field, and stays open', async () => {
    const server = await startServer({
      fixtures: AUTHORED,
      models: { book: AuthoredBook, author: Author },
      wrapDataLayer: (inner) =>
        Object.assign(Object.create(inner) as DataLayer, {
          dispatch: async () => {
            throw new Error('insufficient_scope (403)')
          }
        })
    })
    const { screen } = await open(server, 'new_model_app', { model: 'book', mode: 'form' })

    expect(
      await screen.findByText('The options could not be read: insufficient_scope (403)')
    ).toBeTruthy()
    expect(screen.getByRole('textbox', { name: /Title/ })).toBeTruthy()
  })

  it('a form offering only the first of many associated records says so', async () => {
    const authors = Object.fromEntries(
      Array.from({ length: 201 }, (_, i) => [String(i), { id: String(i), name: `Author ${i}` }])
    )
    const server = await startServer({
      fixtures: { author: authors },
      models: { book: AuthoredBook, author: Author }
    })
    const { screen } = await open(server, 'new_model_app', { model: 'book', mode: 'form' })

    expect(await screen.findByText('Showing 200 of 201')).toBeTruthy()
  })

  it("show displays the associated record's label and leaves the stored key alone", async () => {
    const server = await startServer({
      fixtures: AUTHORED,
      models: { book: AuthoredBook, author: Author },
      wrapDataLayer: sharingRecords
    })
    const { screen } = await open(server, 'show_model_app', { model: 'book', ids: ['1'] })

    expect(await screen.findByText('Frank Herbert')).toBeTruthy()
    const found = await server.client.callTool({
      name: 'find_records',
      arguments: { model: 'book', record_id: '1' }
    })
    expect((found as CallToolResult).structuredContent).toMatchObject({
      model: 'book',
      record: { author_id: '7' }
    })
  })
})

/**
 * A server registering every tool a bundled view can call: the data and
 * domain tools, the default apps, the workflow panel and the form-data
 * tools of the center-of-control extension.
 */
async function startServerWithEveryTool(): Promise<Client> {
  const toolRegistry = new ToolRegistry({
    toolClasses: { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES },
    models: MODELS,
    serverContext: { name: 'Bookshelf' },
    dataLayer: createInMemoryDataLayer({ fixtures: structuredClone(BOOKS) }),
    createApiClient: unusedApiClient,
    domainRegistry: new DomainRegistry({ adapter: new InMemoryDomainAdapter({}), models: MODELS })
  })
  const appRegistry = createDefaultAppRegistry({ modelClasses: MODELS, namespace: 'bookshelf' })
  for (const app of createWorkflowPanelApp({ workflows: [], namespace: 'bookshelf' })) {
    appRegistry.registerApp(app)
  }
  const server = createServer({
    name: 'bookshelf',
    version: '1.0.0',
    transport: 'in-memory',
    client: { name: 'view-harness', version: '1.0.0', rendersViews: true },
    toolRegistry,
    appRegistry,
    toolFlowExtensions: { centerOfControl: centerOfControlExtension() },
    getAccessToken: async () => 'token'
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = renderingHostClient()
  await client.connect(clientTransport)
  return client
}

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

  it('every tool a bundled view calls is visible to views', async () => {
    const visibility = await visibilityOf(await startServerWithEveryTool())
    const literals = viewSourceLiterals()
    const called = [...visibility.keys()].filter((name) => literals.has(name)).sort()

    expect(called).not.toEqual([])
    const hiddenFromViews = called.filter((name) => !visibility.get(name)!.includes('app'))
    expect(hiddenFromViews).toEqual([])
  })
})

/**
 * A view that reads a result's `content` or `isError` itself skips what
 * `readToolResult` does for every view: a failure, an empty result and an
 * unreadable one are shown, and a success clears an earlier error. The two
 * functions allowed to read a result directly need what the helper does not
 * return: the form's per-field validation errors, and the workflow
 * instructions the panel forwards to the model context.
 */
describe('reading tool results', () => {
  const APPS_DIR = path.resolve(import.meta.dirname, '../../../../../src/mcp/apps')
  const HELPER = path.join(APPS_DIR, 'shared', 'app-init.js')
  const ALLOWED_READERS = new Set(['parseToolError', 'launchWorkflow'])
  const DIRECT_READ = /\.(?:content|isError)\b/g
  const DESTRUCTURED_READ = /\{[^{}]*\b(?:content|isError)\b[^{}]*\}\s*(?:=(?![=>])|\)\s*=>)/g
  const ALLOWED_START = new RegExp(
    `\\bfunction\\s+(?:${[...ALLOWED_READERS].join('|')})\\s*\\(`,
    'g'
  )

  /** The character ranges of the allowed readers' bodies, from their opening brace to its match. */
  function allowedBodies(source: string): Array<[number, number]> {
    return [...source.matchAll(ALLOWED_START)].map((match) => {
      const open = source.indexOf('{', match.index)
      let depth = 0
      for (let i = open; i < source.length; i++) {
        if (source[i] === '{') depth++
        if (source[i] === '}' && --depth === 0) return [open, i] as [number, number]
      }
      return [open, source.length] as [number, number]
    })
  }

  function viewSources(): string[] {
    return fs
      .readdirSync(APPS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name !== 'dist')
      .map((entry) => path.join(APPS_DIR, entry.name, entry.name === 'shared' ? '' : 'ui'))
      .filter((root) => fs.existsSync(root))
      .flatMap((root) =>
        fs
          .readdirSync(root, { withFileTypes: true, recursive: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
          .map((entry) => path.join(entry.parentPath, entry.name))
      )
      .filter((file) => file !== HELPER)
  }

  it('every tool result a bundled view receives is read through readToolResult', () => {
    const sources = viewSources()
    const directReads: string[] = []
    for (const file of sources) {
      const source = fs.readFileSync(file, 'utf8')
      const allowed = allowedBodies(source)
      const reads = [...source.matchAll(DIRECT_READ), ...source.matchAll(DESTRUCTURED_READ)]
      for (const { index } of reads) {
        if (allowed.some(([start, end]) => index > start && index < end)) continue
        const line = source.slice(0, index).split('\n').length
        directReads.push(
          `${path.relative(APPS_DIR, file)}:${line}: ${source.split('\n')[line - 1].trim()}`
        )
      }
    }

    expect(sources.length).toBeGreaterThan(0)
    expect(directReads).toEqual([])
  })
})

describe('opening a record from the list', () => {
  it('a row click whose edit call fails shows the failure', async () => {
    const server = await startServer()
    const view = await mountView(bundleHtml('find-model-app'), async (call) =>
      call.name === 'edit_model_app'
        ? { isError: true, content: [{ type: 'text', text: 'Record 1 is locked' }] }
        : (server.client.callTool(call) as Promise<CallToolResult>)
    )
    views.push(view)
    const screen = within(view.document.body)
    const args = { model: 'book' }
    await view.sendToolInput(args)
    await view.sendToolResult(
      (await server.client.callTool({ name: 'find_model_app', arguments: args })) as CallToolResult
    )

    fireEvent.click(await screen.findByRole('cell', { name: 'Dune' }))
    await view.waitForToolCall('edit_model_app')

    expect((await screen.findByRole('alert')).textContent).toContain('Record 1 is locked')
  })
})

describe('handing a selection to the model', () => {
  async function send(view: MountedView, screen: Screen, picks: string[], selectTool: string) {
    for (const title of picks) {
      fireEvent.click(await screen.findByRole('checkbox', { name: `Select ${title}` }))
    }
    const handed = view.modelContext.length
    fireEvent.click(screen.getByRole('button', { name: /Send selection/ }))
    await view.waitForToolCall(selectTool)
    await waitFor(() => expect(view.modelContext.length).toBeGreaterThan(handed), {
      container: view.document.body
    })
    return handedSelectionId(view)
  }

  type Screen = ReturnType<typeof within>

  it('a pick hands the model the handle of the selection it stored', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'pick_model_app', { model: 'book', query: 'dune' })

    const selectionId = await send(view, screen, ['Dune'], 'select_autocomplete_records')

    expect(await getSelection(server, selectionId)).toMatchObject({ model: 'book', ids: ['1'] })
  })

  it('a multi-pick hands the model the handle of the selection it stored', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'multi_pick_model_app', { model: 'book' })

    const selectionId = await send(view, screen, ['Dune', 'Hyperion'], 'select_multi_records')

    expect(await getSelection(server, selectionId)).toMatchObject({
      model: 'book',
      ids: ['1', '2']
    })
  })

  it("a view's second send replaces the selection its first send stored", async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'multi_pick_model_app', { model: 'book' })
    const first = await send(view, screen, ['Dune'], 'select_multi_records')

    const second = await send(view, screen, ['Dune', 'Hyperion'], 'select_multi_records')

    expect(second).toBe(first)
    expect((await getSelection(server, first)).ids).toEqual(['2'])
  })

  it('an Add refused for a filter-mode selection shows the refusal and stores no other selection', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'find_model_app', { model: 'book', per_page: 1 })
    const [header, row] = await screen.findAllByRole('row')
    fireEvent.click(within(header).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('link', { name: /Select all 2 results/ }))
    fireEvent.click(screen.getByRole('button', { name: /Replace/ }))
    await view.waitForToolCall('select_find_records')
    await waitFor(() => expect(view.modelContext).toHaveLength(1), {
      container: view.document.body
    })

    fireEvent.click(within(row).getByRole('checkbox'))
    fireEvent.click(within(row).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    await view.waitForToolCall('select_find_records')

    expect((await screen.findByRole('alert')).textContent).toMatch(/filter-mode/)
    const listed = (await server.client.callTool({
      name: 'get_selection',
      arguments: {}
    })) as CallToolResult
    const { selections } = JSON.parse((listed.content[0] as { text: string }).text)
    expect(selections).toEqual([expect.objectContaining({ mode: 'filter', total: 2 })])
  })

  it('a second click on Send in a picker stores one selection', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'multi_pick_model_app', { model: 'book' })
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Select Dune' }))
    const sendButton = screen.getByRole('button', { name: /Send selection/ })

    fireEvent.click(sendButton)
    fireEvent.click(sendButton)
    await waitFor(() => expect(view.modelContext.length).toBeGreaterThan(0), {
      container: view.document.body
    })
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(view.toolCalls.filter((call) => call.name === 'select_multi_records')).toHaveLength(1)
    const listed = (await server.client.callTool({
      name: 'get_selection',
      arguments: {}
    })) as CallToolResult
    expect(JSON.parse((listed.content[0] as { text: string }).text).selections).toHaveLength(1)
  })

  it("the selection view lists the caller's live selections and opens one by its handle", async () => {
    const server = await startServer()
    await selectBooks(server, ['1'])
    await selectBooks(server, ['2'])
    const { view, screen } = await open(server, 'view_selection_app', {})

    const opens = await screen.findAllByRole('button', { name: 'Open' })
    expect(opens).toHaveLength(2)
    fireEvent.click(opens[1])
    await view.waitForToolCall('view_selection_app')

    expect(await screen.findByRole('cell', { name: 'Hyperion' })).toBeTruthy()
    expect(screen.queryByRole('cell', { name: 'Dune' })).toBeNull()
  })
})

describe('selecting every result', () => {
  const DUNES: StubFixtures = {
    book: {
      '1': { id: '1', title: 'Dune' },
      '2': { id: '2', title: 'Hyperion' },
      '3': { id: '3', title: 'Dune Messiah' }
    }
  }

  /** A book whose text search posts `{ q }` to `books/search`. */
  class SearchableBook extends Book {
    static override extensions = {
      search: { ...Book.extensions.search, query: { endpoint: 'books/search' } }
    }
  }

  /** A backend whose search endpoint answers the books whose title holds `q`. */
  function searchingTitles(inner: DataLayer): DataLayer {
    return Object.assign(Object.create(inner) as DataLayer, {
      async dispatch(
        method: string,
        url: string,
        body?: Record<string, unknown>,
        params?: Record<string, unknown>
      ) {
        if (method !== 'POST' || url !== 'books/search') {
          return inner.dispatch(method, url, body, params)
        }
        const {
          q = '',
          page = 1,
          per_page: perPage = 20
        } = body as {
          q?: string
          page?: number
          per_page?: number
        }
        const { records } = await inner.listNormalized('book', undefined, {
          page: 1,
          perPage: 1000
        })
        const matched = records.filter((r) =>
          String(r.title).toLowerCase().includes(q.toLowerCase())
        )
        return {
          data: matched.slice((page - 1) * perPage, page * perPage),
          meta: { page, per_page: perPage, total: matched.length }
        }
      }
    })
  }

  it('Select all after a text search selects only the records the search matched', async () => {
    const server = await startServer({
      fixtures: DUNES,
      models: { book: SearchableBook },
      wrapDataLayer: searchingTitles
    })
    const { view, screen } = await open(server, 'find_model_app', {
      model: 'book',
      query: 'dune',
      per_page: 1
    })
    const [header] = await screen.findAllByRole('row')
    fireEvent.click(within(header).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('link', { name: /Select all 2 results/ }))
    fireEvent.click(screen.getByRole('button', { name: /Replace/ }))
    await view.waitForToolCall('select_find_records')
    await waitFor(() => expect(view.modelContext).toHaveLength(1), {
      container: view.document.body
    })
    const selectionId = handedSelectionId(view)

    expect(await getSelection(server, selectionId)).toMatchObject({
      mode: 'filter',
      query: 'dune',
      total: 2
    })
    const materialized = (await server.client.callTool({
      name: 'materialize_selection',
      arguments: { selectionId }
    })) as CallToolResult
    expect(materialized.isError).toBeFalsy()
    expect((await getSelection(server, selectionId)).ids.sort()).toEqual(['1', '3'])
  })
  it('the selection view names the text query a filter selection was made under', async () => {
    const server = await startServer({
      fixtures: DUNES,
      models: { book: SearchableBook },
      wrapDataLayer: searchingTitles
    })
    const found = await open(server, 'find_model_app', {
      model: 'book',
      query: 'dune',
      per_page: 1
    })
    const [header] = await found.screen.findAllByRole('row')
    fireEvent.click(within(header).getByRole('checkbox'))
    fireEvent.click(found.screen.getByRole('link', { name: /Select all 2 results/ }))
    fireEvent.click(found.screen.getByRole('button', { name: /Replace/ }))
    await waitFor(() => expect(found.view.modelContext).toHaveLength(1), {
      container: found.view.document.body
    })

    const { screen } = await open(server, 'view_selection_app', {
      selectionId: handedSelectionId(found.view)
    })

    expect(await screen.findByText('dune')).toBeTruthy()
    expect(screen.getByText('Search')).toBeTruthy()
  })
})

describe('a failed read', () => {
  it('a filter whose read failed is not what Select all stores', async () => {
    const server = await startServer({
      fixtures: {
        book: {
          '1': { id: '1', title: 'Dune', status: 'reading' },
          '2': { id: '2', title: 'Hyperion', status: 'unread' },
          '3': { id: '3', title: 'Dune Messiah', status: 'reading' }
        }
      }
    })
    let readsFail = false
    const view = await mountView(bundleHtml('find-model-app'), async (call) =>
      readsFail && call.name === 'find_model_app'
        ? { isError: true, content: [{ type: 'text', text: 'Backend down' }] }
        : (server.client.callTool(call) as Promise<CallToolResult>)
    )
    views.push(view)
    const screen = within(view.document.body)
    const args = { model: 'book', filters: { status: 'reading' }, per_page: 1 }
    await view.sendToolInput(args)
    await view.sendToolResult(
      (await server.client.callTool({ name: 'find_model_app', arguments: args })) as CallToolResult
    )
    const [header] = await screen.findAllByRole('row')
    fireEvent.click(within(header).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('link', { name: /Select all 2 results/ }))
    expect(screen.getByText('All 2 selected')).toBeTruthy()

    readsFail = true
    const filters = screen.getByRole('button', { name: /Filters/ })
    fireEvent.click(filters)
    const popover = within(controlledBy(filters))
    fireEvent.change(popover.getByRole('combobox', { name: 'Status' }), {
      target: { value: 'unread' }
    })
    fireEvent.click(popover.getByRole('button', { name: 'Apply' }))
    await view.waitForToolCall('find_model_app')
    expect((await screen.findByRole('alert')).textContent).toContain('Backend down')

    fireEvent.click(screen.getByRole('button', { name: /Replace/ }))
    await view.waitForToolCall('select_find_records')
    await waitFor(() => expect(view.modelContext).toHaveLength(1), {
      container: view.document.body
    })

    expect(await getSelection(server, handedSelectionId(view))).toMatchObject({
      mode: 'filter',
      filters: { status: 'reading' },
      total: 2
    })
  })
})

describe('the pager', () => {
  it('pager values from the backend are shown as numbers, never as markup', async () => {
    const server = await startServer()
    const view = await mountView(
      bundleHtml('find-model-app'),
      (call) => server.client.callTool(call) as Promise<CallToolResult>
    )
    views.push(view)
    const screen = within(view.document.body)
    await view.sendToolInput({ model: 'book' })
    const result = (await server.client.callTool({
      name: 'find_model_app',
      arguments: { model: 'book' }
    })) as CallToolResult
    const [first, ...rest] = result.content as Array<{ type: 'text'; text: string }>
    const payload = JSON.parse(first.text)
    payload.pagination = {
      page: '2<img id="page-markup">',
      per_page: '<img id="per-page-markup">',
      total: '45<img id="total-markup">'
    }
    await view.sendToolResult({
      ...result,
      content: [{ type: 'text', text: JSON.stringify(payload) }, ...rest]
    })

    expect(await screen.findByRole('cell', { name: 'Dune' })).toBeTruthy()
    expect(view.document.querySelector('#pagination img')).toBeNull()
    expect(view.document.getElementById('page-info')!.textContent).toMatch(
      /^Page \d+( of \d+ · \d+ records)?$/
    )
  })
})

describe('the multi-pick view', () => {
  it('the multi-pick view says how many of the total it shows', async () => {
    const books = Object.fromEntries(
      Array.from({ length: 450 }, (_, i) => [String(i), { id: String(i), title: `Book ${i}` }])
    )
    const server = await startServer({ fixtures: { book: books } })
    const { screen } = await open(server, 'multi_pick_model_app', { model: 'book' })

    expect(await screen.findByText('Showing 200 of 450')).toBeTruthy()
  })

  it('a multi-pick holding every record says how many there are', async () => {
    const server = await startServer()
    const { screen } = await open(server, 'multi_pick_model_app', { model: 'book' })

    expect(await screen.findByText('2 records available')).toBeTruthy()
  })
})

describe('refresh', () => {
  it('refreshing a list shows a record created since it was opened', async () => {
    const server = await startServer()
    const selectionId = await selectBooks(server, ['1'])
    const { view, screen } = await open(server, 'view_selection_app', {})
    expect(await screen.findByRole('heading', { name: 'Current selections' })).toBeTruthy()
    const openBook = await screen.findByRole('button', { name: 'Open' })

    await server.client.callTool({
      name: 'create_model',
      arguments: { model: 'book', attributes: { id: '3', title: 'Dune Messiah' } }
    })
    await server.client.callTool({
      name: 'add_to_selection',
      arguments: { selectionId, model: 'book', ids: ['3'] }
    })
    fireEvent.click(openBook)
    await view.waitForToolCall('view_selection_app')

    expect(await screen.findByRole('cell', { name: 'Dune Messiah' })).toBeTruthy()
  })

  it('a selected record that cannot be read says why, and can still be removed', async () => {
    const server = await startServer()
    const selectionId = await selectBooks(server, ['1', '99'])
    const { screen } = await open(server, 'view_selection_app', { selectionId })

    const row = await screen.findByRole('row', { name: /99 could not be read: No book found/ })
    expect(within(row).getByRole('button', { name: 'Remove from selection' })).toBeTruthy()
  })

  it('removing a record from the selection drops its row', async () => {
    const server = await startServer()
    const selectionId = await selectBooks(server, ['1', '2'])
    const { view, screen } = await open(server, 'view_selection_app', { selectionId })
    const dune = await screen.findByRole('row', { name: /Dune/ })

    fireEvent.click(within(dune).getByRole('button', { name: 'Remove from selection' }))

    await waitFor(() => expect(screen.queryByRole('cell', { name: 'Dune' })).toBeNull(), {
      container: view.document.body
    })
    expect(screen.getByRole('cell', { name: 'Hyperion' })).toBeTruthy()
  })
})

describe('error and empty states', () => {
  async function failedCall(server: Server, toolName: string, args: Record<string, unknown>) {
    const failed = await server.client.callTool({ name: toolName, arguments: args })
    expect(failed.isError).toBe(true)
    return (failed.content as Array<{ text: string }>)[0].text
  }

  it("a tool error replaces the loading state with the error's message", async () => {
    const server = await startServer()
    const args = { model: 'magazine' }
    const message = await failedCall(server, 'find_model_app', args)
    const { screen } = await open(server, 'find_model_app', args)

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.getByRole('heading', { level: 1, name: 'Find Records' })).toBeTruthy()
    expect(screen.queryByText('Loading…')).toBeNull()
  })

  const FAILING_OPENS: Array<[string, Record<string, unknown>]> = [
    ['pick_model_app', { model: 'magazine' }],
    ['multi_pick_model_app', { model: 'magazine' }],
    ['show_model_app', { model: 'magazine', record_id: '1' }],
    ['view_selection_app', { selectionId: 7 }],
    ['edit_model_app', { model: 'magazine', record_id: '1' }]
  ]

  it.each(FAILING_OPENS)(
    "a tool error opening %s shows the error's message instead of the loading state",
    async (toolName, args) => {
      const server = await startServer()
      const message = await failedCall(server, toolName, args)
      const { screen } = await open(server, toolName, args)

      expect((await screen.findByRole('alert')).textContent).toBe(message)
      expect(screen.queryByText('Loading…')).toBeNull()
    }
  )

  it("a workflow panel whose data call fails shows the error's message", async () => {
    const message = 'Workflows are unavailable'
    const view = await mountView(bundleHtml('workflow-panel-app'), async () => ({
      content: [{ type: 'text', text: message }],
      isError: true
    }))
    views.push(view)
    const screen = within(view.document.body)

    expect((await screen.findByRole('alert')).textContent).toBe(message)
    expect(screen.queryByText('Loading workflows…')).toBeNull()
  })

  it('an empty result shows the empty state', async () => {
    const server = await startServer({ fixtures: { book: {} } })
    const emptyStates: Array<[string, Record<string, unknown>, string, string]> = [
      ['find_model_app', { model: 'book' }, 'Books', 'No records match the current filters'],
      ['multi_pick_model_app', { model: 'book' }, 'Select Books', 'No records available'],
      ['pick_model_app', { model: 'book', query: 'dune' }, 'Search Books', 'No results found'],
      ['view_selection_app', {}, 'Current selections', 'No active selections.']
    ]
    for (const [toolName, args, heading, emptyState] of emptyStates) {
      const { screen } = await open(server, toolName, args)
      expect(await screen.findByRole('heading', { name: heading })).toBeTruthy()
      expect(await screen.findByText(emptyState)).toBeTruthy()
    }
  })

  /** Every view that renders the result of the tool that opened it, with what it shows once loaded. */
  const RESULT_VIEWS: Array<[string, string, Record<string, unknown>, string]> = [
    ['find-model-app', 'find_model_app', { model: 'book' }, 'Books'],
    ['pick-model-app', 'pick_model_app', { model: 'book' }, 'Search Books'],
    ['multi-pick-model-app', 'multi_pick_model_app', { model: 'book' }, 'Select Books'],
    ['show-model-app', 'show_model_app', { model: 'book', ids: ['1'] }, 'Book Detail'],
    ['view-selection-app', 'view_selection_app', {}, 'Current selections'],
    ['edit-model-app', 'edit_model_app', { model: 'book', record_id: '1' }, 'Edit Book'],
    ['new-model-app', 'new_model_app', { model: 'book', mode: 'form' }, 'Create Books']
  ]

  async function mountWithInput(server: Server, appName: string, args: Record<string, unknown>) {
    const view = await mountView(
      bundleHtml(appName),
      (call) => server.client.callTool(call) as Promise<CallToolResult>
    )
    views.push(view)
    await view.sendToolInput(args)
    return { view, screen: within(view.document.body) }
  }

  it('a successful result clears the error an earlier result showed', async () => {
    const server = await startServer()
    for (const [appName, toolName, args, heading] of RESULT_VIEWS) {
      const { view, screen } = await mountWithInput(server, appName, args)
      await view.sendToolResult({
        isError: true,
        content: [{ type: 'text', text: 'Backend down' }]
      })
      expect((await screen.findByRole('alert')).textContent).toBe('Backend down')

      await view.sendToolResult(
        (await server.client.callTool({ name: toolName, arguments: args })) as CallToolResult
      )

      expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeTruthy()
      expect(screen.queryByRole('alert'), appName).toBeNull()
    }
  })

  it('a result that parses but is not an object shows the error state', async () => {
    const server = await startServer()
    for (const [appName, , args] of RESULT_VIEWS) {
      const { view, screen } = await mountWithInput(server, appName, args)
      await view.sendToolResult({ content: [{ type: 'text', text: 'null' }] })

      expect((await screen.findByRole('alert')).textContent, appName).toBe(
        'The tool returned a result this view cannot read'
      )
      expect(screen.queryByText('Loading…'), appName).toBeNull()
    }
  })

  it('a workflow panel with no workflows shows the empty state', async () => {
    const server = await startServer({ workflowPanel: true })
    const { screen } = await open(server, 'workflow_panel_app', {})

    expect(await screen.findByText('No workflows available')).toBeTruthy()
    expect(screen.queryByText('Loading workflows…')).toBeNull()
  })
})

describe('the policy each view declares', () => {
  const APPS_DIR = path.resolve(import.meta.dirname, '../../../../../src/mcp/apps')
  const REPO_ROOT = path.resolve(APPS_DIR, '../../..')
  const SCRIPT_BODY = /(<script\b[^>]*>)[\s\S]*?<\/script>/gi
  const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
  const LOADING_TAG = /<(link|script|img|iframe)\b([^>]*)>/gi
  const URL_ATTRIBUTE = /\b(?:href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
  const STYLE_ATTRIBUTE = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
  const CSS_URL = /url\(\s*(['"]?)([^'")]*)\1\s*\)/gi
  const CSS_IMPORT = /@import\s+(?:url\(\s*)?(['"])([^'"]+)\1/gi
  const SCRIPT_LOADS: Array<{ pattern: RegExp; directive: 'connectDomains' | 'resourceDomains' }> =
    [
      {
        pattern:
          /\b(?<call>fetch|new\s+WebSocket|new\s+EventSource|navigator\.sendBeacon)\s*\(\s*(?<address>[^,;)\n]*)/g,
        directive: 'connectDomains'
      },
      {
        pattern: /(?<call>\.open)\s*\(\s*(['"`])[A-Za-z]+\2\s*,\s*(?<address>[^,;)\n]*)/g,
        directive: 'connectDomains'
      },
      {
        pattern: /(?<call>\.src)\s*=(?!=)\s*(?<address>[^,;)\n]*)/g,
        directive: 'resourceDomains'
      },
      {
        pattern: /(?<call>url\(|src=)\s*\\?['"]?(?<address>(?:https?:|wss?:)?\/\/[^'"\\)\s]+)/g,
        directive: 'resourceDomains'
      }
    ]

  interface ResourceCsp {
    connectDomains?: string[]
    resourceDomains?: string[]
    frameDomains?: string[]
  }

  interface Load {
    origin: string
    directive: keyof ResourceCsp
    by: string
  }

  /** The origin a reference loads from; none for a relative, `data:` or `blob:` one, or a fragment. */
  function originOf(reference: string): string | undefined {
    const ref = reference.trim()
    if (ref === '' || ref.startsWith('#') || /^(data|blob|about|javascript):/i.test(ref)) {
      return undefined
    }
    if (ref.startsWith('//')) return `//${new URL(`https:${ref}`).host}`
    if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) return new URL(ref).origin
    return undefined
  }

  /** Whether a CSP source expression, such as `https://*.example.com`, admits `origin`. */
  function admits(source: string, origin: string): boolean {
    const pattern = /^(?:([a-z][a-z0-9+.-]*):\/\/)?(\*\.)?([^/:]+)(?::(\d+|\*))?\/?$/i.exec(source)
    if (!pattern) return false
    const [, scheme, wildcard, host, port] = pattern
    const schemeless = origin.startsWith('//')
    const url = new URL(schemeless ? `https:${origin}` : origin)
    if (scheme && !schemeless && url.protocol !== `${scheme.toLowerCase()}:`) return false
    const hostname = url.hostname.toLowerCase()
    const allowed = host!.toLowerCase()
    const hostMatches = wildcard ? hostname.endsWith(`.${allowed}`) : hostname === allowed
    const portMatches = port === undefined || port === '*' || url.port === port
    return hostMatches && portMatches
  }

  function cssLoads(css: string, by: string): Load[] {
    return [...css.matchAll(CSS_URL), ...css.matchAll(CSS_IMPORT)].flatMap(([, , reference]) => {
      const origin = originOf(reference!)
      return origin ? [{ origin, directive: 'resourceDomains' as const, by }] : []
    })
  }

  /** Every origin the served view's markup and styles load from. */
  function markupLoads(html: string): Load[] {
    const markup = html.replace(SCRIPT_BODY, '$1</script>')
    const loads: Load[] = []
    for (const [, tag, attributes] of markup.matchAll(LOADING_TAG)) {
      for (const [, double, single, bare] of attributes!.matchAll(URL_ATTRIBUTE)) {
        const origin = originOf(double ?? single ?? bare!)
        if (!origin) continue
        const name = tag!.toLowerCase()
        const directive = name === 'iframe' ? 'frameDomains' : 'resourceDomains'
        loads.push({ origin, directive, by: `<${name}>` })
      }
    }
    for (const [, css] of markup.matchAll(STYLE_BLOCK)) loads.push(...cssLoads(css!, '<style>'))
    for (const [, double, single] of markup.matchAll(STYLE_ATTRIBUTE)) {
      loads.push(...cssLoads(double ?? single!, 'a style attribute'))
    }
    return loads
  }

  /** The origin a script load's address names, or a report that it is not a literal. */
  function addressOrigin(address: string): string | undefined {
    const trimmed = address.trim()
    if (/^(?:https?:|wss?:)?\/\//.test(trimmed)) return originOf(trimmed)
    const literal = /^(['"`])([^'"`$]*)\1$/.exec(trimmed)
    return literal ? originOf(literal[2]!) : 'an address that is not a literal'
  }

  /** Every origin the view's own sources load from, by the forms this file's header lists. */
  function scriptLoads(appName: string): Load[] {
    const manifest = path.join(APPS_DIR, 'dist', `${appName}.inputs.json`)
    const inputs = JSON.parse(fs.readFileSync(manifest, 'utf8')) as string[]
    return inputs
      .filter((input) => /\.(js|ts|mjs)$/.test(input))
      .flatMap((input) => {
        const source = fs.readFileSync(path.join(REPO_ROOT, input), 'utf8')
        return SCRIPT_LOADS.flatMap(({ pattern, directive }) =>
          [...source.matchAll(pattern)].flatMap(({ groups }) => {
            const origin = addressOrigin(groups!.address!)
            const by = `${groups!.call!.replace(/\s+/g, ' ')} in ${input}`
            return origin ? [{ origin, directive, by }] : []
          })
        )
      })
  }

  function viewNames(): string[] {
    return fs
      .readdirSync(APPS_DIR, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => fs.existsSync(path.join(APPS_DIR, name, 'ui', 'index.html')))
      .sort()
  }

  it('every bundled view declares a policy that covers every origin it loads from', async () => {
    const client = await startServerWithEveryTool()
    const { resources } = await client.listResources()
    const read: string[] = []
    const undeclared: string[] = []
    const uncovered: string[] = []

    for (const { uri } of resources.filter((resource) => resource.uri.startsWith('ui://'))) {
      const appName = uri.split('/').pop()!
      read.push(appName)
      const { contents } = await client.readResource({ uri })
      const item = contents[0] as { text: string; _meta?: { ui?: { csp?: ResourceCsp } } }
      if (!item._meta?.ui) undeclared.push(appName)
      const csp = item._meta?.ui?.csp ?? {}
      for (const load of [...markupLoads(item.text), ...scriptLoads(appName)]) {
        if ((csp[load.directive] ?? []).some((source) => admits(source, load.origin))) continue
        uncovered.push(`${appName}: ${load.origin} (${load.by}) is not in its ${load.directive}`)
      }
    }

    expect(read.sort()).toEqual(viewNames())
    expect(undeclared).toEqual([])
    expect(uncovered).toEqual([])
  })
})

/**
 * A view takes its colours from the host's style variables, falls back to
 * the framework's palette for the host's theme where the host passes none,
 * or for the system's preferred scheme where the host passes no theme, and
 * lets a deployer's `themeOverrides` win over all of them (the apps record). Each test
 * reads the colour a user sees: the computed background and text colour of
 * the view's body, and the text and rule colour of its first row.
 */
describe('the host theme', () => {
  type StyleVariables = NonNullable<NonNullable<HostContext>['styles']>['variables']

  const DARK_HOST: NonNullable<HostContext> = {
    theme: 'dark',
    styles: {
      variables: {
        '--color-background-primary': '#262624',
        '--color-text-primary': '#faf9f5',
        '--color-text-secondary': '#c2c0b6',
        '--color-border-tertiary': '#3e3e38'
      } as StyleVariables
    }
  }
  const LIGHT_HOST: NonNullable<HostContext> = {
    theme: 'light',
    styles: {
      variables: {
        '--color-background-primary': '#faf9f5',
        '--color-text-primary': '#141413',
        '--color-text-secondary': '#3d3d3a',
        '--color-border-tertiary': '#e8e6dc'
      } as StyleVariables
    }
  }

  /** A colour as six-digit hex, since the bundle's minifier shortens `#ffffff` to `#fff`. */
  function hex(colour: string): string {
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(colour)
    return short ? `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}` : colour
  }

  function bodyColours(view: MountedView) {
    const style = view.document.defaultView!.getComputedStyle(view.document.body)
    return { background: hex(style.backgroundColor), text: hex(style.color) }
  }

  /** The colours of the find view's body and of its first record's cell, once it shows. */
  async function coloursOf(view: MountedView) {
    const cell = await within(view.document.body).findByRole('cell', { name: 'Dune' })
    const row = view.document.defaultView!.getComputedStyle(cell)
    return {
      body: bodyColours(view),
      row: { text: hex(row.color), rule: hex(row.borderBottomColor) }
    }
  }

  function openFind(
    server: Server,
    hostContext: HostContext,
    prefersColorScheme: MountOptions['prefersColorScheme'] = 'light'
  ) {
    return open(server, 'find_model_app', { model: 'book' }, { hostContext, prefersColorScheme })
  }

  it("a view rendered in a dark host uses the host's colours", async () => {
    const server = await startServer()
    const { view } = await openFind(server, DARK_HOST)

    expect(await coloursOf(view)).toEqual({
      body: { background: '#262624', text: '#faf9f5' },
      row: { text: '#c2c0b6', rule: '#3e3e38' }
    })
  })

  it("a view in a host that passes no style variables uses the framework's palette for the host's theme", async () => {
    const server = await startServer()
    const dark = await openFind(server, { theme: 'dark' })
    const light = await openFind(server, { theme: 'light' })

    expect((await coloursOf(dark.view)).body).toEqual({ background: '#0e0e14', text: '#f4f4f7' })
    expect((await coloursOf(light.view)).body).toEqual({ background: '#ffffff', text: '#16161c' })
  })

  it('a host that changes its theme re-colours an open view', async () => {
    const server = await startServer()
    const { view } = await openFind(server, LIGHT_HOST)
    expect((await coloursOf(view)).body).toEqual({ background: '#faf9f5', text: '#141413' })

    view.setHostContext(DARK_HOST)

    await waitFor(
      () => expect(bodyColours(view)).toEqual({ background: '#262624', text: '#faf9f5' }),
      { container: view.document.body }
    )
  })

  it("a deployer's theme overrides win over the host's variables", async () => {
    const server = await startServer({
      themeOverrides: { cssVariables: { '--app-bg': '#fdf6e3' } }
    })
    const { view } = await openFind(server, DARK_HOST)

    expect((await coloursOf(view)).body).toEqual({ background: '#fdf6e3', text: '#faf9f5' })
  })

  it("a deployer's theme overrides win over the dark palette of a system that prefers dark", async () => {
    const server = await startServer({
      themeOverrides: { cssVariables: { '--app-bg': '#fdf6e3' } }
    })
    const { view } = await openFind(server, {}, 'dark')

    expect((await coloursOf(view)).body).toEqual({ background: '#fdf6e3', text: '#f4f4f7' })
  })

  it("a host's light theme shows the light palette on a system that prefers dark", async () => {
    const server = await startServer()
    const { view } = await openFind(server, { theme: 'light' }, 'dark')

    expect((await coloursOf(view)).body).toEqual({ background: '#ffffff', text: '#16161c' })
  })
})

/**
 * Press Enter on a control the way a keyboard user does: it must take focus,
 * and Enter then activates it. happy-dom implements no activation behaviour,
 * so the click a browser dispatches for Enter on a focused native button is
 * dispatched here, and only for a native button.
 */
function pressEnter(control: HTMLElement) {
  control.focus()
  expect(control.ownerDocument.activeElement).toBe(control)
  fireEvent.keyDown(control, { key: 'Enter' })
  if (control.tagName === 'BUTTON') fireEvent.click(control)
  fireEvent.keyUp(control, { key: 'Enter' })
}

const READING_REVIEW: WorkflowPanelEntry = {
  name: 'reading_review',
  title: 'Reading review',
  description: 'Review the books read this month',
  tags: ['analysis']
}

/** The element a control names in `aria-controls`. */
function controlledBy(control: HTMLElement): HTMLElement {
  const id = control.getAttribute('aria-controls')
  const controlled = id ? control.ownerDocument.getElementById(id) : null
  if (!controlled) throw new Error('The control names no element it controls')
  return controlled
}

describe('keyboard', () => {
  it('a list row opens its record from the keyboard', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'find_model_app', { model: 'book' })

    pressEnter(await screen.findByRole('button', { name: 'Open Hyperion' }))

    expect((await view.waitForToolCall('edit_model_app')).arguments).toEqual({
      model: 'book',
      record_id: '2'
    })
  })

  it('a workflow card launches its workflow from the keyboard', async () => {
    const server = await startServer({ workflowPanel: true, workflows: [READING_REVIEW] })
    const { view, screen } = await open(server, 'workflow_panel_app', {})

    pressEnter(await screen.findByRole('button', { name: 'Run Reading review' }))

    await waitFor(
      () => expect(view.messages.join('\n')).toMatch(/"Reading review" workflow.*reading_review/),
      { container: view.document.body }
    )
  })
})

describe('accessible names', () => {
  const NAMED_ROLES = [
    'button',
    'checkbox',
    'textbox',
    'combobox',
    'spinbutton',
    'searchbox',
    'link',
    'radio'
  ] as const

  type Screen = ReturnType<typeof within>
  type Args = Record<string, unknown> | ((selectionId: string) => Record<string, unknown>)

  /** Every bundled view, opened with records, and what to do once it shows them. */
  const OPENED_VIEWS: Array<[string, Args, (screen: Screen) => Promise<unknown>]> = [
    [
      'find_model_app',
      { model: 'book' },
      async (screen) => {
        await screen.findByRole('cell', { name: 'Dune' })
        fireEvent.click(screen.getByRole('button', { name: /Filters/ }))
        fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
        fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
        return screen.findByRole('spinbutton', { name: 'Rating from' })
      }
    ],
    [
      'show_model_app',
      { model: 'book', ids: ['1'] },
      (screen) => screen.findByText('Frank Herbert')
    ],
    ['pick_model_app', { model: 'book', query: 'dune' }, (screen) => screen.findByText('Dune')],
    ['multi_pick_model_app', { model: 'book' }, (screen) => screen.findByText('Hyperion')],
    [
      'new_model_app',
      { model: 'book', mode: 'form' },
      (screen) => screen.findByRole('heading', { name: 'Create Books' })
    ],
    [
      'edit_model_app',
      { model: 'book', record_id: '1' },
      (screen) => screen.findByDisplayValue('Dune')
    ],
    [
      'view_selection_app',
      (selectionId) => ({ selectionId }),
      (screen) => screen.findByRole('cell', { name: 'Dune' })
    ],
    [
      'view_selection_app',
      () => ({}),
      (screen) => screen.findAllByRole('button', { name: 'Open' })
    ],
    [
      'workflow_panel_app',
      {},
      (screen) => screen.findByRole('button', { name: 'Run Reading review' })
    ]
  ]

  const hasNoWord = (name: string) => !/[\p{L}\p{N}]/u.test(name)

  it('every control in a bundled view has an accessible name in words, not a bare glyph', async () => {
    const server = await startServer({ workflowPanel: true, workflows: [READING_REVIEW] })
    const selectionId = await selectBooks(server, ['1', '2'])
    const unnamed: string[] = []

    for (const [toolName, args, ready] of OPENED_VIEWS) {
      const { screen } = await open(
        server,
        toolName,
        typeof args === 'function' ? args(selectionId) : args
      )
      await ready(screen)
      for (const role of NAMED_ROLES) {
        for (const control of screen.queryAllByRole(role, { name: hasNoWord })) {
          unnamed.push(`${toolName}: ${role} ${control.outerHTML.slice(0, 120)}`)
        }
      }
    }

    expect(unnamed).toEqual([])
  })

  it('every column header of a list table names its column', async () => {
    const server = await startServer()
    const selectionId = await selectBooks(server, ['1'])
    const unnamed: string[] = []

    for (const [toolName, args] of [
      ['find_model_app', { model: 'book' }],
      ['view_selection_app', { selectionId }]
    ] as const) {
      const { screen } = await open(server, toolName, args)
      await screen.findByRole('cell', { name: 'Dune' })
      const headers = screen.getAllByRole('columnheader')
      for (const header of screen.queryAllByRole('columnheader', { name: hasNoWord })) {
        unnamed.push(`${toolName}: column ${headers.indexOf(header) + 1} of ${headers.length}`)
      }
    }

    expect(unnamed).toEqual([])
  })

  it("each filter row's remove button is named for the filter it removes", async () => {
    const server = await startServer()
    const { screen } = await open(server, 'find_model_app', { model: 'book' })
    await screen.findByRole('cell', { name: 'Dune' })
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }))
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))
    fireEvent.click(screen.getByRole('button', { name: '+ Add filter' }))

    const rows = screen.getAllByRole('combobox', { name: 'Filter field' })
    expect(
      ['Status', 'Rating', 'Author'].map((field, index) =>
        rows[index].parentElement!.contains(
          screen.getByRole('button', { name: `Remove filter ${field}` })
        )
      )
    ).toEqual([true, true, true])
  })
})

describe('announcements', () => {
  it('paging a list announces the records it now shows', async () => {
    const server = await startServer()
    const { view, screen } = await open(server, 'find_model_app', { model: 'book', per_page: 1 })
    await screen.findByRole('cell', { name: 'Dune' })

    fireEvent.click(screen.getByRole('button', { name: /Next/ }))

    await waitFor(
      () =>
        expect(screen.getAllByRole('status').map((region) => region.textContent)).toContain(
          'Showing 1 of 2 books, page 2'
        ),
      { container: view.document.body }
    )
  })

  it('the filters button reports whether its popover is open', async () => {
    const server = await startServer()
    const { screen } = await open(server, 'find_model_app', { model: 'book' })
    await screen.findByRole('cell', { name: 'Dune' })
    const filters = screen.getByRole('button', { name: /Filters/, expanded: false })

    fireEvent.click(filters)
    expect(screen.getByRole('button', { name: /Filters/, expanded: true })).toBe(filters)
    const apply = within(controlledBy(filters)).getByRole('button', { name: 'Apply' })

    fireEvent.click(apply)
    expect(screen.getByRole('button', { name: /Filters/, expanded: false })).toBe(filters)
  })
})

/**
 * The find view's filter popover by keyboard: closing it, by Apply, Clear all
 * or Escape, hands focus back to the Filters button that opened it, and
 * removing a filter row hands focus to the next row or to "+ Add filter".
 * Without it, focus is left on a hidden or removed control, and the next Tab
 * starts again from the top of the view.
 */
describe('the filter popover', () => {
  async function openFilters() {
    const server = await startServer()
    const { view, screen } = await open(server, 'find_model_app', { model: 'book' })
    await screen.findByRole('cell', { name: 'Dune' })
    const filters = screen.getByRole('button', { name: /Filters/ })
    pressEnter(filters)
    const popover = within(controlledBy(filters))
    return { view, screen, filters, popover, focused: () => view.document.activeElement }
  }

  it('applying filters returns focus to the Filters button', async () => {
    const { filters, popover, focused } = await openFilters()

    pressEnter(popover.getByRole('button', { name: 'Apply' }))

    expect(filters.getAttribute('aria-expanded')).toBe('false')
    expect(focused()).toBe(filters)
  })

  it('clearing all filters returns focus to the Filters button', async () => {
    const { filters, popover, focused } = await openFilters()

    pressEnter(popover.getByRole('button', { name: 'Clear all' }))

    expect(filters.getAttribute('aria-expanded')).toBe('false')
    expect(focused()).toBe(filters)
  })

  it('Escape closes the popover and returns focus to the Filters button', async () => {
    const { filters, popover, focused } = await openFilters()
    const field = popover.getByRole('combobox', { name: 'Filter field' })
    field.focus()

    fireEvent.keyDown(field, { key: 'Escape' })

    expect(filters.getAttribute('aria-expanded')).toBe('false')
    expect(focused()).toBe(filters)
  })

  it('removing a filter moves focus to the next filter, or to "+ Add filter" after the last', async () => {
    const { popover, focused } = await openFilters()
    pressEnter(popover.getByRole('button', { name: '+ Add filter' }))
    const [, second] = popover.getAllByRole('combobox', { name: 'Filter field' })

    pressEnter(popover.getByRole('button', { name: 'Remove filter Status' }))
    expect(focused()).toBe(second)

    pressEnter(popover.getByRole('button', { name: 'Remove filter Rating' }))
    expect(focused()).toBe(popover.getByRole('button', { name: '+ Add filter' }))
  })
})
