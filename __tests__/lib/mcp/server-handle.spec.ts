/**
 * The server handles the registries register on
 *
 * `McpServerHandle` is a structural interface with `connect` and `close`, so
 * any object with those two methods type-checks where a registry takes a
 * server. The registries register only on a server mcp-rune built
 * (`createServer`) or an SDK `McpServer` a deployer built, and refuse any other
 * handle at registration with a message naming what to pass. Without the
 * check, a handle written by hand compiled and then failed on a method the
 * SDK server has and the handle does not.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { describe, expect, it } from 'vitest'

import type { AppDefinition } from '#src/mcp/apps/lib/registry.js'
import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type { McpServerHandle } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import type { ToolResult } from '#src/mcp/tools/base-tool.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'

class EchoTool extends BaseTool {
  static override requiresAuth = false
  get name() {
    return 'echo'
  }
  get baseDescription() {
    return 'Echo'
  }
  get inputSchema() {
    return {}
  }
  async execute(): Promise<ToolResult> {
    return { content: [{ type: 'text', text: 'echo' }] }
  }
}

const app = {
  name: 'Shelf',
  description: 'A shelf view',
  toolName: 'show_shelf_app',
  toolDescription: 'Show the shelf',
  toolInputSchema: {},
  resourceUri: 'ui://shelf/app',
  handleToolCall: async () => ({ content: [{ type: 'text', text: 'shelf' }] }),
  getHtml: () => '<html><head></head><body></body></html>'
} as unknown as AppDefinition

const toolRegistry = (): ToolRegistry =>
  new ToolRegistry({ toolClasses: { echo: EchoTool }, models: {} })

const handWritten: McpServerHandle = { connect: async () => {}, close: async () => {} }

const registrations: Array<[string, (server: McpServerHandle) => void]> = [
  [
    'ToolRegistry.registerTools',
    (server) => toolRegistry().registerTools(server, { getAccessToken: async () => 'token' })
  ],
  ['AppRegistry.registerTools', (server) => new AppRegistry([app]).registerTools(server)],
  ['AppRegistry.registerResources', (server) => new AppRegistry([app]).registerResources(server)]
]

async function listedBy(server: McpServer): Promise<{ tools: string[]; resources: string[] }> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.connect(serverSide)
  const client = new Client({ name: 'probe', version: '0.0.0' })
  await client.connect(clientSide)
  try {
    const { tools } = await client.listTools()
    const { resources } = await client.listResources()
    return { tools: tools.map((tool) => tool.name), resources: resources.map((r) => r.uri) }
  } finally {
    await client.close()
    await server.close()
  }
}

describe('server handles', () => {
  it.each(registrations)(
    '%s refuses a handle written by hand, naming what to pass',
    (caller, register) => {
      expect(() => register(handWritten)).toThrow(
        `${caller}: the server was not built by mcp-rune. Pass the server createServer returns, or an McpServer from @modelcontextprotocol/sdk/server/mcp.js`
      )
    }
  )

  it.each(registrations)('%s registers on the server createServer returns', (_caller, register) => {
    const server = createServer({
      name: 'shelf',
      version: '0.0.0',
      sessionId: 'session',
      transport: 'stdio',
      toolRegistry: new ToolRegistry({ toolClasses: {}, models: {} }),
      getAccessToken: async () => 'token'
    })
    expect(() => register(server)).not.toThrow()
  })

  it("registers the registries' tools, app tools and app resources on a deployer's own SDK server", async () => {
    const own = new McpServer({ name: 'own', version: '0.0.0' })
    toolRegistry().registerTools(own, { getAccessToken: async () => 'token' })
    new AppRegistry([app]).registerTools(own)
    new AppRegistry([app]).registerResources(own)

    expect(await listedBy(own)).toEqual({
      tools: ['echo', 'show_shelf_app'],
      resources: ['ui://shelf/app']
    })
  })
})
