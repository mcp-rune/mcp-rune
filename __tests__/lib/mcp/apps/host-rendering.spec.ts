/**
 * What an app tool answers, and which app tools are listed, by whether the host renders views
 *
 * A host renders MCP App views only when it declares the Apps extension; the
 * seam reads that from the request (see `protocol-handshake.spec.ts`) and
 * `createServer` is handed it as `client.rendersViews`. Three cases follow:
 *
 * - known to render: the view shows the records, the result says the user
 *   can see them and marks the bulky payload `transient`;
 * - known not to render: no tool only a view calls and no picker or form is
 *   listed, the data tools that do their work are, and a result tells the
 *   model to present the records, with nothing marked `transient`;
 * - unknown (a 2025-11-25 request over HTTP, or a factory that forwards no
 *   client): every tool is listed, and a result says the records may not
 *   have been shown, so the model neither repeats every field nor claims the
 *   user sees them.
 *
 * Without this, every result claimed the user could see a view, so in a host
 * that renders none the user saw nothing and the model was told not to say
 * it, and a harness honouring `transient` could drop the only copy.
 *
 * Also covered: the policy, permissions, border preference and origin an app
 * declares reach the host on the `resources/read` content item, and apps
 * sharing a view that declare different policies are refused at start-up,
 * since a view is served with one and the other would be dropped silently.
 */

import { type CallToolResult, Client, InMemoryTransport } from '@modelcontextprotocol/client'

import type { ApiClient } from '#src/core/api-client.js'
import { centerOfControlExtension } from '#src/extensions/center-of-control.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import { type AppDefinition, AppRegistry } from '#src/mcp/apps/lib/registry.js'
import { createWorkflowPanelApp } from '#src/mcp/apps/workflow-panel-app/index.js'
import { createInMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { InMemoryDomainAdapter } from '#src/mcp/domain/adapters/index.js'
import { DomainRegistry } from '#src/mcp/domain/registry.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { AppResourcePolicy, ClientIdentity } from '#src/mcp/protocol/protocol-definitions.js'
import { SchemaValidationError } from '#src/mcp/schema/schema-validation-error.js'
import { createServer } from '#src/mcp/server-factory.js'
import { DATA_TOOL_CLASSES } from '#src/mcp/tools/data/index.js'
import { DOMAIN_TOOL_CLASSES } from '#src/mcp/tools/domain/index.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { configureLogging } from '#src/runtime/logger.js'

configureLogging({ level: 'error' })

class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override extensions = { search: { lookup: { endpoint: 'books', fields: ['title'] } } }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    author: { type: 'string', label: 'Author' }
  }
}

const MODELS = { book: Book }
const BOOKS = {
  book: {
    '1': { id: '1', title: 'Dune', author: 'Frank Herbert' },
    '2': { id: '2', title: 'Hyperion', author: 'Dan Simmons' }
  }
}

const RENDERS: ClientIdentity = { name: 'host', rendersViews: true }
const DOES_NOT_RENDER: ClientIdentity = { name: 'terminal', rendersViews: false }
const UNKNOWN: ClientIdentity = { name: 'legacy-over-http' }

const toolRegistry = new ToolRegistry({
  toolClasses: { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES },
  models: MODELS,
  serverContext: { name: 'Bookshelf' },
  dataLayer: createInMemoryDataLayer({ fixtures: BOOKS }),
  createApiClient: () => ({}) as ApiClient,
  domainRegistry: new DomainRegistry({ adapter: new InMemoryDomainAdapter({}), models: MODELS })
})
const appRegistry = createDefaultAppRegistry({ modelClasses: MODELS, namespace: 'bookshelf' })
for (const app of createWorkflowPanelApp({
  workflows: [{ name: 'shelve', title: 'Shelve a book', description: 'Shelve it', tags: [] }],
  namespace: 'bookshelf'
})) {
  appRegistry.registerApp(app)
}
const centerOfControl = centerOfControlExtension()

const clients: Client[] = []

async function connect(client: ClientIdentity): Promise<Client> {
  const server = createServer({
    name: 'bookshelf',
    version: '1.0.0',
    transport: 'in-memory',
    client,
    toolRegistry,
    appRegistry,
    toolFlowExtensions: { centerOfControl },
    getAccessToken: async () => 'token'
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const connected = new Client({ name: client.name ?? 'client', version: '1.0.0' })
  await connected.connect(clientTransport)
  clients.push(connected)
  return connected
}

afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()))
})

async function listedTools(client: ClientIdentity): Promise<Map<string, string[]>> {
  const { tools } = await (await connect(client)).listTools()
  return new Map(
    tools.map((tool) => [
      tool.name,
      (tool._meta?.ui as { visibility?: string[] } | undefined)?.visibility ?? ['model', 'app']
    ])
  )
}

async function call(
  client: ClientIdentity,
  name: string,
  args: Record<string, unknown>
): Promise<CallToolResult> {
  return (await (await connect(client)).callTool({ name, arguments: args })) as CallToolResult
}

function textOf(result: CallToolResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
}

/** The results of every app tool whose answer depends on whether the user saw a view. */
async function recordResults(client: ClientIdentity): Promise<Record<string, CallToolResult>> {
  const connected = await connect(client)
  const added = (await connected.callTool({
    name: 'add_to_selection',
    arguments: { model: 'book', ids: ['1', '2'] }
  })) as CallToolResult
  const { selectionId } = JSON.parse(textOf(added)).selection
  const callTool = async (name: string, args: Record<string, unknown>) =>
    (await connected.callTool({ name, arguments: args })) as CallToolResult
  return {
    find_model_app: await callTool('find_model_app', { model: 'book' }),
    show_model_app: await callTool('show_model_app', { model: 'book', ids: ['1'] }),
    view_selection_app: await callTool('view_selection_app', { selectionId })
  }
}

const CAN_SEE = /user can see/i

describe('a host that does not render views', () => {
  it('a host that does not render views receives the records as text', async () => {
    const result = await call(DOES_NOT_RENDER, 'find_model_app', { model: 'book' })

    const text = textOf(result)
    expect(text).toContain('Dune')
    expect(text).toContain('Frank Herbert')
    expect(text).toContain('Hyperion')
    expect(text).toMatch(/present these records to the user/i)
  })

  it('a host that does not render views is told of no control that exists only in a view', async () => {
    const VIEW_CONTROL =
      /\bclick|×|Send Selection|Clear selection|\bbuttons?\b|\bchips?\b|\bpanel\b|App UI|\brows?\b/i
    const connected = await connect(DOES_NOT_RENDER)
    const callTool = async (name: string, args: Record<string, unknown>) =>
      textOf((await connected.callTool({ name, arguments: args })) as CallToolResult)
    const added = await callTool('add_to_selection', { model: 'book', ids: ['1', '2'] })
    const { selectionId } = JSON.parse(added).selection
    const answers: Record<string, string> = {
      add_to_selection: added,
      find_model_app: await callTool('find_model_app', { model: 'book' }),
      show_model_app: await callTool('show_model_app', { model: 'book', ids: ['1'] }),
      'view_selection_app, every selection': await callTool('view_selection_app', {}),
      'view_selection_app, one selection': await callTool('view_selection_app', { selectionId }),
      'view_selection_app, unknown selection': await callTool('view_selection_app', {
        selectionId: 'gone'
      }),
      get_selection: await callTool('get_selection', { selectionId }),
      remove_from_selection: await callTool('remove_from_selection', { selectionId, ids: ['2'] }),
      clear_selection: await callTool('clear_selection', { selectionId })
    }
    const listedAppTools = [...(await listedTools(DOES_NOT_RENDER)).keys()].filter((name) =>
      appRegistry.getToolNames().includes(name)
    )
    const called = Object.keys(answers).map((name) => name.split(',')[0])
    expect(listedAppTools.filter((name) => !called.includes(name))).toEqual([
      'materialize_selection'
    ])

    const mentions = Object.entries(answers)
      .filter(([, text]) => VIEW_CONTROL.test(text))
      .map(([tool, text]) => `${tool}: ${text.match(VIEW_CONTROL)![0]}`)
    expect(mentions).toEqual([])
  })

  it('a host that does not render views is listed no tool description that describes a view', async () => {
    const DESCRIBES_A_VIEW =
      /\b(?:visually|interactive|table|chips?|cards?|removable|renders?|panel)\b|MCP App|a view handed/i
    const { tools } = await (await connect(DOES_NOT_RENDER)).listTools()
    const appTools = tools.filter((tool) => appRegistry.getToolNames().includes(tool.name))
    expect(appTools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['find_model_app', 'show_model_app', 'view_selection_app'])
    )

    const describing = appTools
      .filter((tool) => DESCRIBES_A_VIEW.test(tool.description ?? ''))
      .map((tool) => `${tool.name}: ${tool.description!.match(DESCRIBES_A_VIEW)![0]}`)
    expect(describing).toEqual([])

    const { tools: shown } = await (await connect(RENDERS)).listTools()
    expect(shown.find((tool) => tool.name === 'find_model_app')!.description).toMatch(
      /interactive, paginated table/
    )
  })

  it('a host that does not render views is not listed the tools only a view calls', async () => {
    const unknown = await listedTools(UNKNOWN)
    const viewOnly = [...unknown].filter(([, visibility]) => !visibility.includes('model'))
    expect(viewOnly.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'select_find_records',
        'select_autocomplete_records',
        'select_multi_records',
        'workflow_panel_app_data',
        'collect_form_data'
      ])
    )

    const listed = await listedTools(DOES_NOT_RENDER)

    const listedViewOnly = viewOnly.filter(([name]) => listed.has(name)).map(([name]) => name)
    expect(listedViewOnly).toEqual([])
    expect([...listed.values()].every((visibility) => visibility.includes('model'))).toBe(true)
  })

  it('a host that does not render views is not listed the pickers and forms, and is listed the data tools that do their work', async () => {
    const listed = await listedTools(DOES_NOT_RENDER)

    for (const collectsInput of [
      'pick_model_app',
      'multi_pick_model_app',
      'new_model_app',
      'edit_model_app',
      'workflow_panel_app',
      'get_form_data'
    ]) {
      expect({ tool: collectsInput, listed: listed.has(collectsInput) }).toEqual({
        tool: collectsInput,
        listed: false
      })
    }
    for (const doesTheirWork of [
      'find_records',
      'create_model',
      'update_model',
      'suggest_workflow',
      'find_model_app',
      'show_model_app'
    ]) {
      expect({ tool: doesTheirWork, listed: listed.has(doesTheirWork) }).toEqual({
        tool: doesTheirWork,
        listed: true
      })
    }
  })
})

describe('what a result claims the user saw', () => {
  it('a result claims the user can see a view only when the host declared it renders views', async () => {
    const shown = await recordResults(RENDERS)
    const notShown = await recordResults(DOES_NOT_RENDER)
    const unknown = await recordResults(UNKNOWN)

    for (const [tool, result] of Object.entries(shown)) {
      expect({ tool, claimsShown: CAN_SEE.test(textOf(result)) }).toEqual({
        tool,
        claimsShown: true
      })
    }
    for (const [tool, result] of [...Object.entries(notShown), ...Object.entries(unknown)]) {
      expect({ tool, claimsShown: CAN_SEE.test(textOf(result)) }).toEqual({
        tool,
        claimsShown: false
      })
    }
    expect(textOf(await call(RENDERS, 'workflow_panel_app', {}))).toMatch(/user can see them/)
    expect(textOf(await call(UNKNOWN, 'workflow_panel_app', {}))).not.toMatch(/user can see/)
  })

  it('a host whose support is unknown is told the records may not have been shown', async () => {
    const results = await recordResults(UNKNOWN)

    for (const [tool, result] of Object.entries(results)) {
      expect({ tool, text: textOf(result) }).toEqual({
        tool,
        text: expect.stringMatching(/may not have been shown/)
      })
    }
    expect(textOf(await call(UNKNOWN, 'workflow_panel_app', {}))).toContain('Shelve a book')
    expect(textOf(results.find_model_app!)).toContain(
      'If the view was shown: Users may select records and click Send Selection'
    )
  })

  it('a records payload is marked transient only for a host that renders views', async () => {
    const lifecycle = (result: CallToolResult) =>
      (result._meta?.context as { lifecycle?: string } | undefined)?.lifecycle

    for (const result of Object.values(await recordResults(RENDERS))) {
      expect(lifecycle(result)).toBe('transient')
    }
    for (const result of [
      ...Object.values(await recordResults(DOES_NOT_RENDER)),
      ...Object.values(await recordResults(UNKNOWN))
    ]) {
      expect(lifecycle(result)).toBeUndefined()
    }
  })
})

function sharedViewApp(toolName: string, ui?: AppResourcePolicy): AppDefinition {
  return {
    toolName,
    resourceUri: 'ui://bookshelf/shelf-app',
    name: toolName,
    description: 'Shows a shelf',
    toolInputSchema: {},
    ...(ui && { ui }),
    handleToolCall: async () => textResult('{}'),
    getHtml: () => '<!doctype html><html><head></head><body>Shelf</body></html>'
  }
}

function startWith(apps: AppDefinition[]) {
  return () =>
    createServer({
      name: 'bookshelf',
      version: '1.0.0',
      transport: 'in-memory',
      toolRegistry: new ToolRegistry({ toolClasses: {}, models: {} }),
      appRegistry: new AppRegistry(apps),
      getAccessToken: async () => 'token'
    })
}

describe('the policy a view declares', () => {
  it('apps sharing a view that declare different policies are refused at start-up, naming both and the view', () => {
    const start = startWith([
      sharedViewApp('show_shelf_app', { csp: { connectDomains: ['https://first.test'] } }),
      sharedViewApp('shelve_book_app', { csp: { connectDomains: ['https://second.test'] } })
    ])

    expect(start).toThrow(SchemaValidationError)
    expect(start).toThrow(
      /show_shelf_app and shelve_book_app share the view ui:\/\/bookshelf\/shelf-app but declare different ui policies/
    )
  })

  it('apps sharing a view start when they declare the same policy, or one of them declares it', () => {
    const policy = { prefersBorder: true, csp: { resourceDomains: ['https://cdn.test'] } }
    const reordered = { csp: { resourceDomains: ['https://cdn.test'] }, prefersBorder: true }

    expect(
      startWith([
        sharedViewApp('show_shelf_app', policy),
        sharedViewApp('shelve_book_app', reordered)
      ])
    ).not.toThrow()
    expect(
      startWith([sharedViewApp('show_shelf_app', policy), sharedViewApp('shelve_book_app')])
    ).not.toThrow()
  })

  it("an app's declared policy, permissions and border reach the host on the resource it reads", async () => {
    const ui = {
      csp: {
        connectDomains: ['https://api.bookshelf.test'],
        resourceDomains: ['https://cdn.bookshelf.test'],
        frameDomains: ['https://player.bookshelf.test'],
        baseUriDomains: ['https://bookshelf.test']
      },
      permissions: { clipboardWrite: {} },
      prefersBorder: false,
      domain: 'bookshelf-test.example-host.test'
    }
    const registry = new AppRegistry([
      {
        toolName: 'show_cover_app',
        resourceUri: 'ui://bookshelf/show-cover-app',
        name: 'Show cover',
        description: 'Shows a book cover',
        toolInputSchema: {},
        ui,
        handleToolCall: async () => textResult('{}'),
        getHtml: () => '<!doctype html><html><head></head><body>Cover</body></html>'
      }
    ])
    const server = createServer({
      name: 'bookshelf',
      version: '1.0.0',
      transport: 'in-memory',
      toolRegistry: new ToolRegistry({ toolClasses: {}, models: {} }),
      appRegistry: registry,
      getAccessToken: async () => 'token'
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    await server.connect(serverTransport)
    const client = new Client({ name: 'host', version: '1.0.0' })
    await client.connect(clientTransport)
    clients.push(client)

    const { contents } = await client.readResource({ uri: 'ui://bookshelf/show-cover-app' })

    expect(contents[0]).toMatchObject({ text: expect.stringContaining('Cover'), _meta: { ui } })
  })
})
