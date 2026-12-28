/**
 * What `tools/list` and `server/discover` tell a client about the tools and
 * the server, and what a data tool's call returns, over a real `HttpServer`
 * for both revisions.
 *
 * The contract: every bundled tool, the app tools among them, lists a human
 * title to a host that renders views, which is listed every app tool; a tool class's `static icons` and the `icons` given to
 * `createServer` reach the tool's listing and the server's identity; and a
 * 2025-11-25 client is listed the same output schemas as a 2026-07-28 one
 * and receives the same structured content, an object, which the SDK's own
 * client validates against the listed schema. The server refuses a complete
 * result whose structured content does not validate against the tool's
 * output schema, with an error result.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import type { ZodTypeAny } from 'zod'

import { centerOfControlExtension } from '#src/extensions/center-of-control.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import { createWorkflowPanelApp } from '#src/mcp/apps/workflow-panel-app/index.js'
import { customActionsExtension } from '#src/mcp/data-layer/api-extensions/custom-actions/custom-actions.js'
import { searchExtension } from '#src/mcp/data-layer/api-extensions/search/extension.js'
import { InMemoryDomainAdapter } from '#src/mcp/domain/adapters/inmemory.js'
import { DomainRegistry } from '#src/mcp/domain/registry.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { BasePromptRegistry } from '#src/mcp/prompts/prompt-registry.js'
import type { Icon, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { ANALYSIS_TOOL_CLASSES } from '#src/mcp/tools/analysis/index.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { DATA_TOOL_CLASSES } from '#src/mcp/tools/data/index.js'
import { DOMAIN_TOOL_CLASSES } from '#src/mcp/tools/domain/index.js'
import { FORM_STRATEGY_TOOL_CLASSES } from '#src/mcp/tools/form-strategies/index.js'
import { OPERATIONS_TOOL_CLASSES } from '#src/mcp/tools/operations/index.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

import { BOOKSHELF_MODELS, bookshelfApiClient } from '../../__fixtures__/bookshelf-backend.js'
import {
  MODERN_REVISION,
  postModernRpc,
  postRpc,
  rpcMessages
} from '../../__fixtures__/oauth-http-server.js'
import { connectOverHttp } from '../../__fixtures__/protocol-client.js'

vi.mock('#src/runtime/vector-storage.js', () => ({
  storeOperation: vi.fn().mockResolvedValue(null)
}))

const SHELF_ICON: Icon = { src: 'https://example.com/shelf.svg', mimeType: 'image/svg+xml' }
const SERVER_ICON: Icon = { src: 'https://example.com/bookshelf.png', sizes: ['48x48'] }
const SERVER_INFO = 'io.modelcontextprotocol/serverInfo'

class ShelveTool extends BaseTool {
  static override requiresAuth = false
  static override icons: Icon[] = [SHELF_ICON]
  override get name(): string {
    return 'shelve'
  }
  override get title(): string {
    return 'Shelve a Book'
  }
  override get baseDescription(): string {
    return 'Put a book back on its shelf'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult('Shelved')
  }
}

class CountShelvesTool extends BaseTool {
  static override requiresAuth = false
  static readonly schema = {
    type: 'object',
    properties: { shelves: { type: 'integer' } },
    required: ['shelves']
  }
  override get name(): string {
    return 'count_shelves'
  }
  override get title(): string {
    return 'Count Shelves'
  }
  override get baseDescription(): string {
    return 'Count the shelves'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override get outputSchema() {
    return CountShelvesTool.schema
  }
  override async execute(): Promise<ToolResult> {
    return this.structuredResponse({ shelves: 'many' })
  }
}

const listeners: http.Server[] = []

async function serve(build: (request: McpServerRequest) => ReturnType<typeof createServer>) {
  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  listener.on(
    'request',
    new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'bookshelf-token',
      mcp: { name: 'bookshelf', createServer: build }
    }).app
  )
  listeners.push(listener)
  return `${baseUrl}/mcp`
}

afterAll(async () => {
  await Promise.all(
    listeners.map((listener) => {
      listener.closeAllConnections()
      return new Promise<void>((resolve) => listener.close(() => resolve()))
    })
  )
})

async function resultOf(reply: Promise<Response>): Promise<Record<string, unknown>> {
  const [message] = await rpcMessages(await reply)
  if (!message?.result) throw new Error(`No result in ${JSON.stringify(message)}`)
  return message.result as Record<string, unknown>
}

interface ListedTool {
  name: string
  title?: string
  icons?: Icon[]
  inputSchema?: Record<string, unknown>
  outputSchema?: Record<string, unknown>
}

const RENDERS_VIEWS = {
  extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } }
}

async function listedTools(
  mcpUrl: string,
  clientCapabilities: Record<string, unknown> = {}
): Promise<ListedTool[]> {
  const params = { _meta: { 'io.modelcontextprotocol/clientCapabilities': clientCapabilities } }
  return (await resultOf(postModernRpc(mcpUrl, 'tools/list', params))).tools as ListedTool[]
}

const BUNDLED_TOOL_CLASSES = {
  ...DATA_TOOL_CLASSES,
  ...ANALYSIS_TOOL_CLASSES,
  ...DOMAIN_TOOL_CLASSES,
  ...OPERATIONS_TOOL_CLASSES,
  ...FORM_STRATEGY_TOOL_CLASSES
}

it('every bundled tool lists a title', async () => {
  const toolRegistry = new ToolRegistry({
    models: BOOKSHELF_MODELS,
    toolClasses: BUNDLED_TOOL_CLASSES,
    promptRegistry: new BasePromptRegistry(),
    domainRegistry: new DomainRegistry({ adapter: new InMemoryDomainAdapter([]) }),
    vectorStorageEnabled: true,
    analysisStorageEnabled: true,
    apiExtensions: { search: searchExtension(), customActions: customActionsExtension() },
    createApiClient: () => bookshelfApiClient()
  })
  const appRegistry = createDefaultAppRegistry({
    modelClasses: BOOKSHELF_MODELS,
    namespace: 'bookshelf'
  })
  for (const app of createWorkflowPanelApp({ workflows: [], namespace: 'bookshelf' })) {
    appRegistry.registerApp(app)
  }
  const toolFlowExtensions = { centerOfControl: centerOfControlExtension() }
  const mcpUrl = await serve((request) =>
    createServer({
      name: 'bookshelf',
      version: '1.0.0',
      ...request,
      toolRegistry,
      appRegistry,
      toolFlowExtensions
    })
  )

  const tools = await listedTools(mcpUrl, RENDERS_VIEWS)
  const names = tools.map((tool) => tool.name)

  expect(names).toEqual(
    expect.arrayContaining([
      ...Object.keys(BUNDLED_TOOL_CLASSES),
      'search_records',
      'get_filters_guide',
      'model_action',
      ...appRegistry.getToolNames(),
      'collect_form_data',
      'get_form_data'
    ])
  )
  expect(tools.filter((tool) => !tool.title?.trim()).map((tool) => tool.name)).toEqual([])
})

it("a tool's declared icons and the server's icons appear in tools/list and server/discover", async () => {
  const toolRegistry = new ToolRegistry({ models: {}, toolClasses: { shelve: ShelveTool } })
  const mcpUrl = await serve((request) =>
    createServer({
      name: 'bookshelf',
      version: '1.0.0',
      icons: [SERVER_ICON],
      ...request,
      toolRegistry
    })
  )

  const [shelve] = await listedTools(mcpUrl)
  const discovered = await resultOf(postModernRpc(mcpUrl, 'server/discover', {}))
  const initialized = await resultOf(
    postRpc(mcpUrl, 'initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
    })
  )

  expect(shelve).toMatchObject({ name: 'shelve', title: 'Shelve a Book', icons: [SHELF_ICON] })
  expect((discovered._meta as Record<string, unknown>)[SERVER_INFO]).toMatchObject({
    name: 'bookshelf',
    icons: [SERVER_ICON]
  })
  expect(initialized.serverInfo).toMatchObject({ name: 'bookshelf', icons: [SERVER_ICON] })
})

it('a 2025-11-25 client lists the same output schemas and receives object structured content', async () => {
  const toolRegistry = new ToolRegistry({
    models: BOOKSHELF_MODELS,
    toolClasses: DATA_TOOL_CLASSES,
    createApiClient: () => bookshelfApiClient()
  })
  const mcpUrl = await serve((request) =>
    createServer({ name: 'bookshelf', version: '1.0.0', ...request, toolRegistry })
  )
  const legacy = await connectOverHttp(mcpUrl)
  const modern = await connectOverHttp(mcpUrl, { revision: MODERN_REVISION })

  try {
    const schemas = async (connection: typeof legacy) =>
      Object.fromEntries(
        (await connection.client.listTools()).tools.map((tool) => [tool.name, tool.outputSchema])
      )
    const legacySchemas = await schemas(legacy)
    expect(Object.keys(legacySchemas).sort()).toEqual(Object.keys(DATA_TOOL_CLASSES).sort())
    expect(Object.values(legacySchemas).every((schema) => schema?.type === 'object')).toBe(true)
    expect(legacySchemas).toEqual(await schemas(modern))

    const calls = [
      { name: 'find_records', arguments: { model: 'book', record_id: '1' } },
      { name: 'find_records', arguments: { model: 'book' } },
      { name: 'list_models', arguments: {} }
    ]
    for (const call of calls) {
      const fromLegacy = await legacy.client.callTool(call)
      const fromModern = await modern.client.callTool(call)

      expect(fromLegacy.isError).toBeFalsy()
      expect(typeof fromLegacy.structuredContent).toBe('object')
      expect(Array.isArray(fromLegacy.structuredContent)).toBe(false)
      expect(fromLegacy.structuredContent).toEqual(fromModern.structuredContent)
      expect(fromLegacy.content).toEqual([
        { type: 'text', text: JSON.stringify(fromLegacy.structuredContent, null, 2) }
      ])
    }
  } finally {
    await legacy.close()
    await modern.close()
  }
})

it('the server answers a complete result whose structured content does not validate with an error result', async () => {
  const toolRegistry = new ToolRegistry({
    models: {},
    toolClasses: { count_shelves: CountShelvesTool }
  })
  const mcpUrl = await serve((request) =>
    createServer({ name: 'bookshelf', version: '1.0.0', ...request, toolRegistry })
  )

  const result = await resultOf(postModernRpc(mcpUrl, 'tools/call', { name: 'count_shelves' }))

  expect(result.isError).toBe(true)
  expect(result.structuredContent).toBeUndefined()
  expect(JSON.stringify(result.content)).toContain('count_shelves')
})

it('a call with an argument the tool does not declare is refused before anything is requested', async () => {
  const requests = vi.fn()
  const backend = new Proxy(bookshelfApiClient(), {
    get: (client, key) => {
      requests(key)
      return Reflect.get(client, key)
    }
  })
  const mcpUrl = await serve((request) =>
    createServer({
      name: 'bookshelf',
      version: '1.0.0',
      ...request,
      toolRegistry: new ToolRegistry({
        models: BOOKSHELF_MODELS,
        toolClasses: DATA_TOOL_CLASSES,
        createApiClient: () => backend
      }),
      appRegistry: createDefaultAppRegistry({
        modelClasses: BOOKSHELF_MODELS,
        namespace: 'bookshelf'
      })
    })
  )

  const open = (await listedTools(mcpUrl, RENDERS_VIEWS)).filter(
    (tool) => tool.inputSchema?.additionalProperties !== false
  )
  const result = await resultOf(
    postModernRpc(mcpUrl, 'tools/call', {
      name: 'delete_model',
      arguments: { model: 'book', record_id: '1', user_id: '2' }
    })
  )

  expect(open.map((tool) => tool.name)).toEqual([])
  expect(result.isError).toBe(true)
  expect(JSON.stringify(result.content)).toContain('user_id')
  expect(requests).not.toHaveBeenCalled()
})
