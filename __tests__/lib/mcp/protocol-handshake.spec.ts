/**
 * The MCP protocol over each transport, driven by the SDK's own client
 *
 * A bookshelf server built from the framework's registries is served over
 * Streamable HTTP (`HttpServer` on a real listener) and over stdio
 * (`StdioServer` in a child process, spoken to over its pipes). Over each, a
 * client negotiates the protocol revision the framework speaks, lists and
 * calls a tool with arguments, receives a failing tool's error as a result,
 * lists and gets a prompt and reads an app's UI resource; over HTTP, a
 * terminated session is refused, and over stdio the server exits on its own
 * once its host closes its input.
 *
 * Error replies are pinned as the framework sends them today. Two differ from
 * revision 2025-11-25, which answers an unknown tool and an unknown prompt
 * with a JSON-RPC invalid-params error: the server answers the first with an
 * error result and the second with an internal error. An SDK migration that
 * changes either reply turns its test red on purpose.
 *
 * Every other transport test mocks the SDK, so nothing proved the servers
 * work on the wire. These are the tests an SDK upgrade is made behind: they
 * reach the SDK only through `protocol-client.ts`.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { HttpServer } from '#src/mcp/http-server.js'

import {
  createBookshelfServer,
  SERVER_NAME,
  SHOW_BOOK_HTML,
  SHOW_BOOK_RESOURCE
} from '../../__fixtures__/bookshelf-server.js'
import {
  type Connection,
  connectOverHttp,
  connectOverStdio
} from '../../__fixtures__/protocol-client.js'

const PROTOCOL_REVISION = '2025-11-25'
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

  it(`a call to an unknown tool is answered as an error result over ${transport}`, async () => {
    const result = await connection.client.callTool({ name: 'burn_book', arguments: {} })

    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('Tool burn_book not found') }
    ])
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

  it(`a request for an unknown prompt is answered with an internal error over ${transport}`, async () => {
    await expect(connection.client.getPrompt({ name: 'burn_prompt' })).rejects.toMatchObject({
      code: -32603,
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
