/**
 * The MCP protocol over each transport, for both revisions, driven by the SDK's own client
 *
 * A bookshelf server built from the framework's registries is served over
 * Streamable HTTP (`HttpServer` on a real listener) and over stdio
 * (`StdioServer` in a child process, spoken to over its pipes), to a client
 * pinned to revision 2026-07-28 and to a client in the SDK's default mode,
 * which opens with the `initialize` handshake of 2025-11-25. Over each, a
 * client lists and calls a tool with arguments, receives a failing tool's
 * error as a result, lists and gets a prompt and reads an app's UI resource,
 * and an unknown tool or prompt is refused with invalid params.
 *
 * Over HTTP one endpoint serves both revisions with no session: a request is
 * answered with no prior `initialize`, no session id is issued, a session id
 * sent is ignored, GET and DELETE are answered 405, a 2026-07-28 request's
 * headers are checked against its body, `server/discover` names the
 * revisions a request with an envelope may claim (2026-07-28 only, since a
 * 2025-11-25 client opens with `initialize` instead), every 2026-07-28 result carries `resultType`, and an open
 * `subscriptions/listen` stream is closed gracefully at shutdown. In OAuth
 * mode concurrent callers each reach the backend with their own token. Over
 * stdio the opening message fixes the connection's revision, and the server
 * exits on its own once its host closes its input.
 *
 * A host's declaration of the MCP Apps extension reaches the server: a
 * 2026-07-28 request that declares it, or a 2025-11-25 connection over stdio
 * whose `initialize` did, is served views, and a 2025-11-25 request over HTTP,
 * whose `initialize` was another request, is served as a host whose support
 * is unknown.
 *
 * Every other transport test mocks the SDK, so nothing proved the servers
 * work on the wire. These are the tests an SDK upgrade is made behind: they
 * reach the SDK only through `protocol-client.ts`.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { z, type ZodTypeAny } from 'zod'

import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { HttpServer } from '#src/mcp/http-server.js'
import type { McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { type ApiClientFactory, ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { setTracingApi } from '#src/runtime/integrations/langfuse/mcp-integration.js'

import type { AuthorizationServerStub } from '../../__fixtures__/authorization-server-stub.js'
import {
  createBookshelfServer,
  SERVER_NAME,
  SHOW_BOOK_HTML,
  SHOW_BOOK_RESOURCE
} from '../../__fixtures__/bookshelf-server.js'
import {
  bearer,
  MODERN_REVISION,
  postModernRpc,
  postRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  type ConnectOptions,
  connectOverHttp,
  connectOverStdio
} from '../../__fixtures__/protocol-client.js'

const LEGACY_REVISION = '2025-11-25'
const INVALID_PARAMS = -32602
const HEADER_MISMATCH = -32020
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../__fixtures__/bookshelf-stdio.ts')
const LOG_LEVEL = 'io.modelcontextprotocol/logLevel'

let listener: http.Server | null = null
let httpServer: HttpServer | null = null
const builtFor: McpServerRequest[] = []

async function serveOverHttp(): Promise<string> {
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  httpServer = new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: {
      name: SERVER_NAME,
      createServer: (options) => {
        builtFor.push(options)
        return createBookshelfServer(options)
      }
    }
  })
  listener.on('request', httpServer.app)
  return `${baseUrl}/mcp`
}

async function closeListener(): Promise<void> {
  listener?.closeAllConnections()
  await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
  listener = null
  httpServer = null
  builtFor.length = 0
}

const transports: Array<[string, (options: ConnectOptions) => Promise<Connection>]> = [
  ['Streamable HTTP', async (options) => connectOverHttp(await serveOverHttp(), options)],
  ['stdio', (options) => connectOverStdio(STDIO_SERVER, options)]
]

const revisions: Array<[string, ConnectOptions]> = [
  [LEGACY_REVISION, {}],
  [MODERN_REVISION, { revision: MODERN_REVISION }]
]

describe.each(transports)('the MCP protocol over %s', (transport, connect) => {
  describe.each(revisions)('at %s', (revision, options) => {
    let connection: Connection

    beforeEach(async () => {
      connection = await connect(options)
    }, 20000)

    afterEach(async () => {
      await connection?.close()
      await closeListener()
    })

    it(`a client lists and calls a tool over ${transport} at ${revision}`, async () => {
      const { client } = connection

      expect(connection.negotiatedRevision()).toBe(revision)
      expect(client.getServerVersion()).toMatchObject({ name: SERVER_NAME, version: '1.0.0' })
      const { tools } = await client.listTools()
      expect(tools.find((tool) => tool.name === 'find_book')).toMatchObject({
        description: expect.stringContaining('Find a book on the shelf by title'),
        inputSchema: { type: 'object', properties: { title: { type: 'string' } } }
      })

      const result = await client.callTool({ name: 'find_book', arguments: { title: 'Dune' } })

      expect(result.content).toEqual([{ type: 'text', text: 'Found "Dune" on the shelf' }])
      expect(result.isError).toBeFalsy()
    })

    it(`a tool that throws reaches the client as an error result over ${transport} at ${revision}`, async () => {
      const result = await connection.client.callTool({
        name: 'rate_book',
        arguments: { rating: 9 }
      })

      expect(result.isError).toBe(true)
      expect(result.content).toEqual([
        { type: 'text', text: expect.stringContaining('A rating must be between 1 and 5, got 9') }
      ])
    })

    it(`a call to an unknown tool is refused with invalid params over ${transport} at ${revision}`, async () => {
      await expect(
        connection.client.callTool({ name: 'burn_book', arguments: {} })
      ).rejects.toMatchObject({
        code: INVALID_PARAMS,
        message: expect.stringContaining('burn_book')
      })
    })

    it(`a call with arguments that fail the tool's schema is answered as an error result over ${transport} at ${revision}`, async () => {
      const result = await connection.client.callTool({
        name: 'find_book',
        arguments: { title: 42 }
      })

      expect(result.isError).toBe(true)
      expect(result.content).toEqual([
        { type: 'text', text: expect.stringContaining('Input validation error') }
      ])
    })

    it(`a request for an unknown prompt is refused with invalid params over ${transport} at ${revision}`, async () => {
      await expect(connection.client.getPrompt({ name: 'burn_prompt' })).rejects.toMatchObject({
        code: INVALID_PARAMS,
        message: expect.stringContaining('Prompt "burn_prompt" not found')
      })
    })

    it(`a client lists and gets a prompt over ${transport} at ${revision}`, async () => {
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

    it(`a client reads an app's UI resource over ${transport} at ${revision}`, async () => {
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

  it(`a tool's log message reaches no 2025-11-25 client, since the server declares no logging capability, over ${transport}`, async () => {
    const connection = await connect({})
    try {
      const result = await connection.client.callTool({ name: 'note_book', arguments: {} })

      expect(result.content).toEqual([{ type: 'text', text: 'Noted' }])
      expect(connection.initializeResult()).not.toHaveProperty('capabilities.logging')
      expect(connection.notificationsReceived('notifications/message')).toEqual([])
    } finally {
      await connection.close()
      await closeListener()
    }
  }, 20000)
})

it("a tool's log message reaches a 2026-07-28 client only when its request named a log level", async () => {
  for (const [, connect] of transports) {
    const connection = await connect({ revision: MODERN_REVISION })
    try {
      await connection.client.callTool({ name: 'note_book', arguments: {} })
      expect(connection.notificationsReceived('notifications/message')).toEqual([])

      const result = await connection.client.callTool({
        name: 'note_book',
        arguments: {},
        _meta: { [LOG_LEVEL]: 'info' }
      })

      expect(result.content).toEqual([{ type: 'text', text: 'Noted' }])
      expect(connection.notificationsReceived('notifications/message')).toEqual([
        expect.objectContaining({
          params: expect.objectContaining({ level: 'info', data: 'Noted' })
        })
      ])
    } finally {
      await connection.close()
      await closeListener()
    }
  }
}, 30000)

describe('one endpoint for both revisions over Streamable HTTP', () => {
  let mcpUrl: string
  const connections: Connection[] = []

  beforeEach(async () => {
    mcpUrl = await serveOverHttp()
  })

  afterEach(async () => {
    await Promise.all(connections.splice(0).map((connection) => connection.close()))
    await closeListener()
  })

  async function open(options: ConnectOptions): Promise<Connection> {
    const connection = await connectOverHttp(mcpUrl, options)
    connections.push(connection)
    return connection
  }

  it('a tool call succeeds with no prior initialize and no session header', async () => {
    const args = { name: 'find_book', arguments: { title: 'Dune' } }

    const legacy = await postRpc(mcpUrl, 'tools/call', args, {
      'mcp-protocol-version': LEGACY_REVISION
    })
    const modern = await postModernRpc(mcpUrl, 'tools/call', args)

    for (const reply of [legacy, modern]) {
      expect(reply.status).toBe(200)
      expect(await rpcMessages(reply)).toContainEqual(
        expect.objectContaining({
          result: expect.objectContaining({
            content: [{ type: 'text', text: 'Found "Dune" on the shelf' }]
          })
        })
      )
    }
  })

  it('a 2025-11-25 client and a 2026-07-28 client are served by the same endpoint', async () => {
    const legacy = await open({})
    const modern = await open({ revision: MODERN_REVISION })
    const findDune = (connection: Connection) =>
      connection.client.callTool({ name: 'find_book', arguments: { title: 'Dune' } })

    const replies = await Promise.all([findDune(legacy), findDune(modern)])

    expect([legacy.negotiatedRevision(), modern.negotiatedRevision()]).toEqual([
      LEGACY_REVISION,
      MODERN_REVISION
    ])
    expect(replies.map((reply) => reply.content)).toEqual([
      [{ type: 'text', text: 'Found "Dune" on the shelf' }],
      [{ type: 'text', text: 'Found "Dune" on the shelf' }]
    ])
  })

  it('a 2025-11-25 client is served without a session id', async () => {
    const initialize = await postRpc(mcpUrl, 'initialize', {
      protocolVersion: LEGACY_REVISION,
      capabilities: {},
      clientInfo: { name: 'curl', version: '8.0.0' }
    })
    const connection = await open({})

    expect(initialize.status).toBe(200)
    expect(initialize.headers.has('mcp-session-id')).toBe(false)
    expect(connection.sessionId).toBeUndefined()
    expect((await connection.client.listTools()).tools.length).toBeGreaterThan(0)
  })

  it('GET and DELETE on the endpoint are answered 405', async () => {
    const answers = await Promise.all(
      ['GET', 'DELETE'].map((method) =>
        fetch(mcpUrl, { method, headers: { accept: 'text/event-stream' } })
      )
    )

    expect(answers.map((reply) => reply.status)).toEqual([405, 405])
  })

  it('an Mcp-Session-Id header on a request is ignored', async () => {
    const headers = { 'mcp-session-id': 'a-session-this-server-never-issued' }
    const args = { name: 'find_book', arguments: { title: 'Dune' } }

    const legacy = await postRpc(mcpUrl, 'tools/call', args, {
      ...headers,
      'mcp-protocol-version': LEGACY_REVISION
    })
    const modern = await postModernRpc(mcpUrl, 'tools/call', args, headers)

    expect([legacy.status, modern.status]).toEqual([200, 200])
  })

  it('a request whose Mcp-Method header disagrees with its body is refused with 400', async () => {
    const reply = await postModernRpc(mcpUrl, 'server/discover', {}, { 'mcp-method': 'tools/list' })

    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({ error: { code: HEADER_MISMATCH } })
  })

  it('a 2026-07-28 request without MCP-Protocol-Version is refused with 400', async () => {
    const reply = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-method': 'tools/list'
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: {
          _meta: {
            'io.modelcontextprotocol/protocolVersion': MODERN_REVISION,
            'io.modelcontextprotocol/clientInfo': { name: 'curl', version: '8.0.0' },
            'io.modelcontextprotocol/clientCapabilities': {}
          }
        }
      })
    })

    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({ error: { code: HEADER_MISMATCH } })
  })

  it("server/discover returns the server's capabilities and supported revisions", async () => {
    const reply = await postModernRpc(mcpUrl, 'server/discover', {})

    expect(reply.status).toBe(200)
    const [message] = await rpcMessages(reply)
    expect(message.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN_REVISION],
      capabilities: expect.objectContaining({ tools: expect.any(Object) })
    })
  })

  it('every result carries a resultType', async () => {
    const connection = await open({ revision: MODERN_REVISION })
    const { client } = connection

    await client.listTools()
    await client.callTool({ name: 'find_book', arguments: { title: 'Dune' } })
    await client.callTool({ name: 'rate_book', arguments: { rating: 9 } })
    await client.listPrompts()
    await client.getPrompt({ name: 'book_prompt' })
    await client.readResource({ uri: SHOW_BOOK_RESOURCE })

    const results = connection.resultsReceived()
    expect(results.length).toBeGreaterThanOrEqual(7)
    expect(results.filter((result) => result.resultType !== 'complete')).toEqual([])
  })

  it('a request carrying an unsupported protocol version is answered 400 over Streamable HTTP', async () => {
    const reply = await postRpc(
      mcpUrl,
      'tools/list',
      {},
      {
        'mcp-protocol-version': '1999-01-01'
      }
    )

    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({
      jsonrpc: '2.0',
      error: { message: expect.stringContaining('Unsupported protocol version') }
    })
  })

  it('the retired SSE endpoint is not served', async () => {
    const reply = await fetch(mcpUrl.replace(/\/mcp$/, '/sse'))

    expect(reply.status).toBe(404)
  })

  it('the client a request names reaches the server built for it', async () => {
    await open({ clientName: 'modern-client', revision: MODERN_REVISION })
    await open({ clientName: 'legacy-client' })

    expect(builtFor).toContainEqual(
      expect.objectContaining({
        era: 'modern',
        client: { name: 'modern-client', version: '1.0.0', rendersViews: false }
      })
    )
    expect(builtFor).toContainEqual(
      expect.objectContaining({
        era: 'legacy',
        client: { name: 'legacy-client', version: '1.0.0', rendersViews: false }
      })
    )
  })

  it("a tool's progress reaches the client during its call over Streamable HTTP", async () => {
    for (const options of [{}, { revision: MODERN_REVISION }]) {
      const connection = await open(options)

      const { content, progress } = await connection.callToolReportingProgress('shelve_books', {
        count: 2
      })

      expect(progress).toEqual([
        { progress: 1, total: 2, message: 'Shelved 1' },
        { progress: 2, total: 2, message: 'Shelved 2' }
      ])
      expect(content).toEqual([{ type: 'text', text: 'Shelved 2 books' }])
    }
  })

  it('a subscriptions/listen stream is acknowledged and closed when the server shuts down', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    try {
      const reply = await postModernRpc(mcpUrl, 'subscriptions/listen', {
        notifications: { toolsListChanged: true }
      })
      expect(reply.headers.get('content-type')).toContain('text/event-stream')
      const reader = reply.body!.pipeThrough(new TextDecoderStream()).getReader()
      let received = ''
      while (!received.includes('notifications/subscriptions/acknowledged')) {
        received += (await reader.read()).value ?? ''
      }

      await (httpServer as unknown as { _shutdown(): Promise<void> })._shutdown()
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        received += chunk.value
      }

      const messages = received
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice('data:'.length)))
      expect(messages[0]).toMatchObject({ method: 'notifications/subscriptions/acknowledged' })
      expect(messages.at(-1)).toMatchObject({ id: 1, result: expect.any(Object) })
      expect(exit).toHaveBeenCalledWith(0)
    } finally {
      exit.mockRestore()
    }
  })
})

it('a createServer callback written for the session-shaped request still serves, with no session id', async () => {
  const seen: unknown[] = []
  // The callback every published scaffolder generates, typed as it types it.
  const mcpConfig = {
    name: SERVER_NAME,
    createServer({
      sessionId,
      transport,
      getAccessToken
    }: {
      sessionId: string
      transport: string
      getAccessToken: () => Promise<string>
    }) {
      seen.push(sessionId)
      return createServer({
        name: SERVER_NAME,
        version: '1.0.0',
        sessionId,
        transport,
        getAccessToken,
        toolRegistry: new ToolRegistry({ models: {}, toolClasses: { who_am_i: WhoAmITool } })
      })
    }
  }
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  listener.on(
    'request',
    new HttpServer({ port: 0, baseUrl, accessToken: 'bookshelf-token', mcp: mcpConfig }).app
  )
  const connection = await connectOverHttp(`${baseUrl}/mcp`, { revision: MODERN_REVISION })
  try {
    const { tools } = await connection.client.listTools()

    expect(tools.map((tool) => tool.name)).toEqual(['who_am_i'])
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((sessionId) => sessionId === undefined)).toBe(true)
  } finally {
    await connection.close()
    await closeListener()
  }
})

class PausingTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'pause'
  }
  override get baseDescription(): string {
    return 'Answers once its argument has been validated, which takes pauseMs'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { pauseMs: z.number().refine(async (ms) => (await delay(ms), true)) }
  }
  override async execute(): Promise<ToolResult> {
    return textResult('done')
  }
}

it('two overlapping requests are each traced under their own client and request id', async () => {
  const traces: Array<{ name: string; attributes: unknown }> = []
  let propagated: unknown
  setTracingApi({
    propagateAttributes: ((attributes: unknown, run: () => unknown) => {
      propagated = attributes
      return run()
    }) as never,
    startActiveObservation: ((name: string, run: (span: unknown) => unknown) => {
      traces.push({ name, attributes: propagated })
      propagated = undefined
      return run({ update: () => undefined })
    }) as never
  })
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const toolRegistry = new ToolRegistry({ models: {}, toolClasses: { pause: PausingTool } })
  listener.on(
    'request',
    new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'bookshelf-token',
      mcp: {
        name: SERVER_NAME,
        createServer: (request) =>
          createServer({ name: SERVER_NAME, version: '1.0.0', ...request, toolRegistry })
      }
    }).app
  )
  const call = async (clientName: string, pauseMs: number, startAfterMs: number) => {
    const connection = await connectOverHttp(`${baseUrl}/mcp`, {
      clientName,
      revision: MODERN_REVISION
    })
    await delay(startAfterMs)
    await connection.client.callTool({ name: 'pause', arguments: { pauseMs } })
    await connection.close()
  }
  try {
    await Promise.all([call('alpha', 150, 0), call('beta', 0, 30)])
  } finally {
    setTracingApi(null)
    await closeListener()
  }

  const toolTraces = traces.filter((trace) => trace.name === 'mcp.tool.pause')
  const metadata = (clientName: string) =>
    toolTraces
      .map((trace) => (trace.attributes as { metadata: Record<string, string> }).metadata)
      .filter((entry) => entry.clientName === clientName)
  expect(toolTraces).toHaveLength(2)
  expect(metadata('alpha')).toHaveLength(1)
  expect(metadata('beta')).toHaveLength(1)
  expect(metadata('alpha')[0]!.requestId).not.toBe(metadata('beta')[0]!.requestId)
})

describe('stdio connections', () => {
  let connection: Connection | null = null

  afterEach(async () => {
    await connection?.close()
    connection = null
  })

  it('a client over stdio negotiates 2026-07-28, and a 2025-11-25 client over stdio still initializes', async () => {
    connection = await connectOverStdio(STDIO_SERVER, { revision: MODERN_REVISION })
    expect(connection.negotiatedRevision()).toBe(MODERN_REVISION)
    await connection.close()

    connection = await connectOverStdio(STDIO_SERVER)
    expect(connection.initializeResult()).toMatchObject({
      protocolVersion: LEGACY_REVISION,
      serverInfo: { name: SERVER_NAME, version: '1.0.0' }
    })
  }, 20000)

  it('the stdio server exits on its own once its input closes', async () => {
    connection = await connectOverStdio(STDIO_SERVER)

    await expect(connection.endInput!(3000)).resolves.toBe(true)
  }, 20000)
})

describe('which hosts are served views', () => {
  const SHOWN = /user can see these records/
  const MAY_NOT_BE_SHOWN = /may not have been shown/
  const connections: Connection[] = []

  afterEach(async () => {
    await Promise.all(connections.splice(0).map((connection) => connection.close()))
    await closeListener()
  })

  async function opened(connection: Promise<Connection>): Promise<Connection> {
    connections.push(await connection)
    return connections.at(-1)!
  }

  async function shown(connection: Connection): Promise<string> {
    const { content } = await connection.client.callTool({ name: 'show_book_app', arguments: {} })
    return (content as Array<{ text: string }>)[0]!.text
  }

  async function listed(connection: Connection): Promise<string[]> {
    return (await connection.client.listTools()).tools.map((tool) => tool.name)
  }

  it('a 2026-07-28 request that declares the Apps extension is served views', async () => {
    const mcpUrl = await serveOverHttp()
    const host = await opened(
      connectOverHttp(mcpUrl, { revision: MODERN_REVISION, rendersViews: true })
    )
    const terminal = await opened(connectOverHttp(mcpUrl, { revision: MODERN_REVISION }))

    expect(await shown(host)).toMatch(SHOWN)
    expect(await listed(host)).toContain('shelve_book_app_data')
    expect(await listed(terminal)).not.toContain('shelve_book_app_data')
    expect(builtFor).toContainEqual(
      expect.objectContaining({
        era: 'modern',
        client: expect.objectContaining({ rendersViews: true })
      })
    )
  })

  it('a 2025-11-25 client over stdio that declared the Apps extension is served views', async () => {
    const host = await opened(connectOverStdio(STDIO_SERVER, { rendersViews: true }))

    expect(host.initializeResult()).toMatchObject({ protocolVersion: LEGACY_REVISION })
    expect(await shown(host)).toMatch(SHOWN)
    expect(await listed(host)).toContain('shelve_book_app_data')
  }, 20000)

  it('a 2025-11-25 client over stdio that does not declare the Apps extension gets the text fallback', async () => {
    const terminal = await opened(connectOverStdio(STDIO_SERVER))

    expect(terminal.initializeResult()).toMatchObject({ protocolVersion: LEGACY_REVISION })
    expect(await shown(terminal)).toMatch(/the user has not seen them/)
    expect(await listed(terminal)).not.toContain('shelve_book_app_data')
  }, 20000)

  it('a 2025-11-25 request over HTTP is served as a host whose support is unknown', async () => {
    const host = await opened(connectOverHttp(await serveOverHttp(), { rendersViews: true }))

    expect(await shown(host)).toMatch(MAY_NOT_BE_SHOWN)
    expect(await listed(host)).toContain('shelve_book_app_data')
    const toolRequests = builtFor.filter(({ client }) => client.name === undefined)
    expect(toolRequests).not.toEqual([])
    expect(toolRequests.every(({ client }) => client.rendersViews === undefined)).toBe(true)
  })
})

class WhoAmITool extends BaseTool {
  override get name(): string {
    return 'who_am_i'
  }
  override get baseDescription(): string {
    return 'Name the reader the access token belongs to'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    // Validated before the call resolves its token, so a call made first can
    // resolve it after a later call's server was built.
    return {
      pauseMs: z.number().refine(async (ms) => (await delay(ms), true))
    }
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

describe('concurrent callers in OAuth mode', () => {
  let served: ServedOAuthHttpServer | null = null
  const connections: Connection[] = []

  afterEach(async () => {
    await Promise.all(connections.splice(0).map((connection) => connection.close()))
    await served?.close()
    served = null
  })

  it('concurrent callers each reach the backend with their own token', async () => {
    served = await serveOAuthHttpServer({ toolRegistry: introspectingToolRegistry })
    const { authServer } = served
    const open = async (sub: string, options: ConnectOptions) => {
      const connection = await connectOverHttp(`${served!.baseUrl}/mcp`, {
        ...options,
        headers: bearer(authServer.issueToken('books:read', { sub }))
      })
      connections.push(connection)
      return connection.client
    }
    const ada = await open('ada', { revision: MODERN_REVISION })
    const grace = await open('grace', {})
    const whoAmI = async (client: typeof ada, pauseMs: number) =>
      (await client.callTool({ name: 'who_am_i', arguments: { pauseMs } })).content

    const replies = await Promise.all([
      whoAmI(ada, 200),
      whoAmI(grace, 0),
      whoAmI(ada, 0),
      whoAmI(grace, 200)
    ])

    const reader = (sub: string) => [{ type: 'text', text: sub }]
    expect(replies).toEqual([reader('ada'), reader('grace'), reader('ada'), reader('grace')])
  })
})
