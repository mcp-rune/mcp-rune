/**
 * The MCP protocol over each transport, driven by the SDK's own client
 *
 * A bookshelf server built from the framework's registries is served over
 * Streamable HTTP (`HttpServer` on a real listener) and over stdio
 * (`StdioServer` in a child process, spoken to over its pipes). Over each, a
 * client negotiates the protocol revision the framework speaks, lists and
 * calls a tool with arguments, receives a failing tool's error as a result,
 * lists and gets a prompt and reads an app's UI resource, and an unknown
 * tool or prompt is refused with invalid params, as revision 2025-11-25
 * specifies, and a tool's log message is dropped, since the server declares
 * no logging capability; over HTTP, a tool's progress reaches the client during its call,
 * a terminated session is refused, and over stdio the server exits on its own
 * once its host closes its input. In OAuth mode, concurrent sessions opened
 * with different tokens each reach the backend with their own caller's token.
 *
 * Every other transport test mocks the SDK, so nothing proved the servers
 * work on the wire. These are the tests an SDK upgrade is made behind: they
 * reach the SDK only through `protocol-client.ts`.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import type { ZodTypeAny } from 'zod'

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { type ApiClientFactory, ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

import type { AuthorizationServerStub } from '../../__fixtures__/authorization-server-stub.js'
import {
  createBookshelfServer,
  SERVER_NAME,
  SHOW_BOOK_HTML,
  SHOW_BOOK_RESOURCE
} from '../../__fixtures__/bookshelf-server.js'
import {
  bearer,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  connectOverHttp,
  connectOverStdio
} from '../../__fixtures__/protocol-client.js'

const PROTOCOL_REVISION = '2025-11-25'
const INVALID_PARAMS = -32602
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../__fixtures__/bookshelf-stdio.ts')

let listener: http.Server | null = null

async function serveOverHttp(): Promise<string> {
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
  })
  listener.on('request', httpServer.app)
  return `${baseUrl}/mcp`
}

const transports: Array<[string, () => Promise<Connection>]> = [
  ['Streamable HTTP', async () => connectOverHttp(await serveOverHttp())],
  ['stdio', () => connectOverStdio(STDIO_SERVER)]
]

describe.each(transports)('the MCP protocol over %s', (transport, connect) => {
  let connection: Connection

  beforeEach(async () => {
    connection = await connect()
  }, 20000)

  afterEach(async () => {
    await connection?.close()
    listener?.closeAllConnections()
    await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
    listener = null
  })

  it(`a client lists and calls a tool over ${transport}`, async () => {
    const { client } = connection

    expect(connection.initializeResult()).toMatchObject({
      protocolVersion: PROTOCOL_REVISION,
      serverInfo: { name: SERVER_NAME, version: '1.0.0' }
    })
    const { tools } = await client.listTools()
    expect(tools.find((tool) => tool.name === 'find_book')).toMatchObject({
      description: expect.stringContaining('Find a book on the shelf by title'),
      inputSchema: { type: 'object', properties: { title: { type: 'string' } } }
    })

    const result = await client.callTool({ name: 'find_book', arguments: { title: 'Dune' } })

    expect(result.content).toEqual([{ type: 'text', text: 'Found "Dune" on the shelf' }])
    expect(result.isError).toBeFalsy()
  })

  it(`a tool that throws reaches the client as an error result over ${transport}`, async () => {
    const result = await connection.client.callTool({ name: 'rate_book', arguments: { rating: 9 } })

    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('A rating must be between 1 and 5, got 9') }
    ])
  })

  it(`a call to an unknown tool is refused with invalid params over ${transport}`, async () => {
    await expect(
      connection.client.callTool({ name: 'burn_book', arguments: {} })
    ).rejects.toMatchObject({
      code: INVALID_PARAMS,
      message: expect.stringContaining('burn_book')
    })
  })

  it(`a tool's log message reaches no client, since the server declares no logging capability, over ${transport}`, async () => {
    const result = await connection.client.callTool({ name: 'note_book', arguments: {} })

    expect(result.content).toEqual([{ type: 'text', text: 'Noted' }])
    expect(result.isError).toBeFalsy()
    expect(connection.initializeResult()).not.toHaveProperty('capabilities.logging')
    expect(connection.notificationsReceived('notifications/message')).toEqual([])
  })

  it(`a call with arguments that fail the tool's schema is answered as an error result over ${transport}`, async () => {
    const result = await connection.client.callTool({
      name: 'find_book',
      arguments: { title: 42 }
    })

    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('Input validation error') }
    ])
  })

  it(`a request for an unknown prompt is refused with invalid params over ${transport}`, async () => {
    await expect(connection.client.getPrompt({ name: 'burn_prompt' })).rejects.toMatchObject({
      code: INVALID_PARAMS,
      message: expect.stringContaining('Prompt "burn_prompt" not found')
    })
  })

  it(`a client lists and gets a prompt over ${transport}`, async () => {
    const { client } = connection

    const { prompts } = await client.listPrompts()
    const prompt = await client.getPrompt({ name: 'book_prompt' })

    expect(prompts).toContainEqual(expect.objectContaining({ name: 'book_prompt' }))
    expect(prompt.messages).toEqual([
      {
        role: 'user',
        content: { type: 'text', text: "Ask for the book's title, then its author." }
      }
    ])
  })

  it(`a client reads an app's UI resource over ${transport}`, async () => {
    const { client } = connection

    const { tools } = await client.listTools()
    const appTool = tools.find((tool) => tool.name === 'show_book_app')
    const resource = await client.readResource({ uri: SHOW_BOOK_RESOURCE })

    expect(appTool?._meta).toMatchObject({ ui: { resourceUri: SHOW_BOOK_RESOURCE } })
    expect(resource.contents).toEqual([
      { uri: SHOW_BOOK_RESOURCE, mimeType: 'text/html;profile=mcp-app', text: SHOW_BOOK_HTML }
    ])
  })
})

describe('a tool call over Streamable HTTP', () => {
  let connection: Connection | null = null

  afterEach(async () => {
    await connection?.close()
    connection = null
    listener?.closeAllConnections()
    await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
    listener = null
  })

  it("a tool's progress reaches the client during its call over Streamable HTTP", async () => {
    connection = await connectOverHttp(await serveOverHttp())

    const { content, progress } = await connection.callToolReportingProgress('shelve_books', {
      count: 2
    })

    expect(progress).toEqual([
      { progress: 1, total: 2, message: 'Shelved 1' },
      { progress: 2, total: 2, message: 'Shelved 2' }
    ])
    expect(content).toEqual([{ type: 'text', text: 'Shelved 2 books' }])
  })
})

describe('session termination over Streamable HTTP', () => {
  afterEach(async () => {
    listener?.closeAllConnections()
    await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
    listener = null
  })

  it('a terminated session is answered 404 over Streamable HTTP', async () => {
    const mcpUrl = await serveOverHttp()
    const connection = await connectOverHttp(mcpUrl)
    expect(connection.sessionId).toEqual(expect.any(String))

    await connection.terminateSession!()
    const reply = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': connection.sessionId!,
        'mcp-protocol-version': PROTOCOL_REVISION
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    })

    expect(reply.status).toBe(404)
    await connection.close()
  })

  it('a request carrying an unsupported protocol version is answered 400 over Streamable HTTP', async () => {
    const mcpUrl = await serveOverHttp()
    const connection = await connectOverHttp(mcpUrl)

    const reply = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-session-id': connection.sessionId!,
        'mcp-protocol-version': '1999-01-01'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} })
    })

    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({
      jsonrpc: '2.0',
      error: { code: -32000, message: expect.stringContaining('Unsupported protocol version') }
    })
    await connection.close()
  })
})

describe('the stdio server when its host disconnects', () => {
  let connection: Connection | null = null

  afterEach(async () => {
    await connection?.close()
    connection = null
  })

  it('the stdio server exits on its own once its input closes', async () => {
    connection = await connectOverStdio(STDIO_SERVER)

    await expect(connection.endInput!(3000)).resolves.toBe(true)
  }, 20000)
})

class WhoAmITool extends BaseTool {
  override get name(): string {
    return 'who_am_i'
  }
  override get baseDescription(): string {
    return 'Name the reader the access token belongs to'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    const reader = await this.requireDataLayer().find('reader', 'me')
    return textResult(String(reader.sub))
  }
}

/** A backend that answers `find` with the introspection of the token its client carries. */
function introspectingToolRegistry(authServer: AuthorizationServerStub): ToolRegistry {
  const createApiClient = ((token: string) => ({ token })) as unknown as ApiClientFactory
  return new ToolRegistry({
    models: {},
    toolClasses: { who_am_i: WhoAmITool },
    createApiClient,
    dataLayer: ({ apiClient }) =>
      ({
        find: async () => {
          const reply = await fetch(`${authServer.url}/oauth/introspect`, {
            method: 'POST',
            body: new URLSearchParams({ token: (apiClient as unknown as { token: string }).token })
          })
          return reply.json()
        }
      }) as unknown as DataLayer
  })
}

describe('concurrent sessions in OAuth mode', () => {
  let served: ServedOAuthHttpServer | null = null
  const connections: Connection[] = []

  afterEach(async () => {
    await Promise.all(connections.splice(0).map((connection) => connection.close()))
    await served?.close()
    served = null
  })

  it("each session's tool calls reach the backend with its own caller's token", async () => {
    served = await serveOAuthHttpServer({ toolRegistry: introspectingToolRegistry })
    const { authServer } = served
    const open = async (sub: string) => {
      const connection = await connectOverHttp(`${served!.baseUrl}/mcp`, {
        headers: bearer(authServer.issueToken('books:read', { sub }))
      })
      connections.push(connection)
      return connection.client
    }
    const ada = await open('ada')
    const grace = await open('grace')
    const whoAmI = async (client: typeof ada) =>
      (await client.callTool({ name: 'who_am_i', arguments: {} })).content

    const replies = await Promise.all([whoAmI(ada), whoAmI(grace), whoAmI(ada), whoAmI(grace)])

    const reader = (sub: string) => [{ type: 'text', text: sub }]
    expect(replies).toEqual([reader('ada'), reader('grace'), reader('ada'), reader('grace')])
  })
})
