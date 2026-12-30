/**
 * A tool asks the user for input through an input-required result
 *
 * A tool returns `requireInput(...)` with form requests and a state; the
 * client fulfils the requests and calls the tool again with the same
 * arguments, its answers and the state, which the tool reads back. The state
 * round-trips through the client, which the specification treats as an
 * attacker: the server seals it with HMAC-SHA256, bound to the principal,
 * the tool and a digest of its arguments, for ten minutes, and refuses with
 * the same `-32602` a state that is altered, expired, presented by another
 * principal or on a call with other arguments, before the tool runs. The
 * seal does not make a state single-use: within its lifetime the same
 * principal may present it again on the same call, which a tool with a side
 * effect must survive. A retry is judged for scopes like the first call.
 *
 * A 2026-07-28 client is served over any transport, a 2025-11-25 client over
 * stdio through an `elicitation/create` request, and a 2025-11-25 client over
 * HTTP, where the server has no channel to send that request, gets an error
 * result naming the capability (the protocol record).
 *
 * Without the seal a client could rewrite the state to act on a record the
 * user never confirmed, or replay one user's state as another's.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { HttpServer } from '#src/mcp/http-server.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import logger from '#src/runtime/logger.js'

import {
  createBookshelfServer,
  ReserveBookTool,
  SERVER_NAME
} from '../../__fixtures__/bookshelf-server.js'
import {
  bearer,
  postModernRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  connectOverHttp,
  connectOverStdio,
  type ElicitationAnswer
} from '../../__fixtures__/protocol-client.js'

const STDIO_SERVER = path.resolve(import.meta.dirname, '../../__fixtures__/bookshelf-stdio.ts')
const INVALID_REQUEST_STATE = { code: -32602, message: 'Invalid or expired requestState' }
const KEY = 'a key of at least thirty-two bytes, shared by every process'

class GuardedReserveBookTool extends ReserveBookTool {
  static override requiredScopes = ['books:write']
}

const tools = (): ToolRegistry =>
  new ToolRegistry({
    models: {},
    toolClasses: { reserve_book: ReserveBookTool, reserve_rare_book: GuardedReserveBookTool }
  })

interface Call {
  tool?: string
  title?: string
  inputResponses?: Record<string, unknown>
  requestState?: string
}

async function callTool(
  served: ServedOAuthHttpServer,
  token: string,
  { tool = 'reserve_book', title = 'Dune', inputResponses, requestState }: Call = {}
): Promise<{ status: number; message: Record<string, any> }> {
  const reply = await postModernRpc(
    `${served.baseUrl}/mcp`,
    'tools/call',
    {
      name: tool,
      arguments: { title },
      ...(inputResponses && { inputResponses }),
      ...(requestState !== undefined && { requestState }),
      _meta: { 'io.modelcontextprotocol/clientCapabilities': { elicitation: { form: {} } } }
    },
    bearer(token)
  )
  if (reply.status !== 200) return { status: reply.status, message: {} }
  const [message] = await rpcMessages(reply)
  return { status: reply.status, message: message as Record<string, any> }
}

const CONFIRMED = { confirmation: { action: 'accept', content: { confirm: true } } }

/** The state a first call of `reserve_book` hands the client. */
async function firstRound(served: ServedOAuthHttpServer, token: string): Promise<string> {
  const { message } = await callTool(served, token)
  return message.result.requestState
}

describe('a tool asking for input over HTTP at 2026-07-28', () => {
  let served: ServedOAuthHttpServer
  let token: string

  beforeEach(async () => {
    served = await serveOAuthHttpServer({
      toolRegistry: tools,
      scopes: (toolRegistry) => ({ toolRegistry }),
      requestState: { key: KEY }
    })
    token = served.authServer.issueToken('books:read books:write')
  })

  afterEach(async () => {
    vi.useRealTimers()
    await served.close()
  })

  it('a tool asks for input and completes on the retry', async () => {
    const { message: first } = await callTool(served, token)

    expect(first.result).toMatchObject({
      resultType: 'input_required',
      inputRequests: {
        confirmation: {
          method: 'elicitation/create',
          params: {
            message: 'Reserve "Dune"?',
            requestedSchema: {
              type: 'object',
              properties: { confirm: { type: 'boolean' } },
              required: ['confirm']
            }
          }
        }
      },
      requestState: expect.any(String)
    })

    const { message: retry } = await callTool(served, token, {
      inputResponses: CONFIRMED,
      requestState: first.result.requestState
    })

    expect(retry.result).toMatchObject({
      resultType: 'complete',
      content: [{ type: 'text', text: 'Reserved "Dune"' }]
    })
  })

  it('a declined elicitation reaches the tool as declined', async () => {
    const requestState = await firstRound(served, token)

    const { message } = await callTool(served, token, {
      inputResponses: { confirmation: { action: 'decline' } },
      requestState
    })

    expect(message.result.content).toEqual([
      { type: 'text', text: 'The reservation of "Dune" was declined' }
    ])
  })

  it('a tampered request state is refused', async () => {
    const requestState = await firstRound(served, token)
    const [version, body, mac] = requestState.split('.')
    const envelope = JSON.parse(Buffer.from(body!, 'base64url').toString())
    envelope.p.title = 'Neuromancer'
    const forged = [version, Buffer.from(JSON.stringify(envelope)).toString('base64url'), mac].join(
      '.'
    )

    const { message } = await callTool(served, token, {
      title: 'Neuromancer',
      inputResponses: CONFIRMED,
      requestState: forged
    })

    expect(message.error).toMatchObject(INVALID_REQUEST_STATE)
  })

  it('request state minted for one principal is refused for another', async () => {
    const requestState = await firstRound(served, token)
    const otherReader = served.authServer.issueToken('books:read books:write', { sub: 'mallory' })

    const { message } = await callTool(served, otherReader, {
      inputResponses: CONFIRMED,
      requestState
    })

    expect(message.error).toMatchObject(INVALID_REQUEST_STATE)
  })

  it('request state minted for one call is refused on a call with other arguments', async () => {
    const requestState = await firstRound(served, token)

    const { message } = await callTool(served, token, {
      title: 'Neuromancer',
      inputResponses: CONFIRMED,
      requestState
    })

    expect(message.error).toMatchObject(INVALID_REQUEST_STATE)
  })

  it('request state minted for one tool is refused on a call of another', async () => {
    const requestState = await firstRound(served, token)

    const { message } = await callTool(served, token, {
      tool: 'reserve_rare_book',
      inputResponses: CONFIRMED,
      requestState
    })

    expect(message.error).toMatchObject(INVALID_REQUEST_STATE)
  })

  it('expired request state is refused', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    const requestState = await firstRound(served, token)

    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 2000)
    const { message } = await callTool(served, token, {
      inputResponses: CONFIRMED,
      requestState
    })

    expect(message.error).toMatchObject(INVALID_REQUEST_STATE)
  })

  it('the same request state replayed is accepted only for the same principal, tool and arguments within its lifetime', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
    const requestState = await firstRound(served, token)
    const replay = { inputResponses: CONFIRMED, requestState }
    const otherReader = served.authServer.issueToken('books:read books:write', { sub: 'mallory' })

    const accepted = [
      await callTool(served, token, replay),
      await callTool(served, token, replay)
    ].map(({ message }) => message.result?.content)
    const refused = [
      await callTool(served, otherReader, replay),
      await callTool(served, token, { ...replay, tool: 'reserve_rare_book' }),
      await callTool(served, token, { ...replay, title: 'Neuromancer' })
    ]
    vi.setSystemTime(Date.now() + 10 * 60 * 1000 + 2000)
    refused.push(await callTool(served, token, replay))

    expect(accepted).toEqual([
      [{ type: 'text', text: 'Reserved "Dune"' }],
      [{ type: 'text', text: 'Reserved "Dune"' }]
    ])
    expect(refused.map(({ message }) => message.error)).toEqual(
      Array(4).fill(expect.objectContaining(INVALID_REQUEST_STATE))
    )
  })

  it("a retry is refused with 403 when the token lacks the tool's scope", async () => {
    const { message: first } = await callTool(served, token, { tool: 'reserve_rare_book' })
    expect(first.result.resultType).toBe('input_required')
    const readOnly = served.authServer.issueToken('books:read')

    const { status } = await callTool(served, readOnly, {
      tool: 'reserve_rare_book',
      inputResponses: CONFIRMED,
      requestState: first.result.requestState
    })

    expect(status).toBe(403)
  })
})

describe('the key sealing request state', () => {
  let served: ServedOAuthHttpServer[] = []

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(served.map((server) => server.close()))
    served = []
  })

  it('without a configured key the server warns and seals with a per-process key', async () => {
    const warned = vi.spyOn(logger, 'warn')
    const server = await serveOAuthHttpServer({ toolRegistry: tools })
    served.push(server)
    const token = server.authServer.issueToken('books:read')

    expect(warned).toHaveBeenCalledWith(
      expect.stringContaining('no requestState.key is configured'),
      expect.anything()
    )
    const requestState = await firstRound(server, token)
    const { message } = await callTool(server, token, { inputResponses: CONFIRMED, requestState })
    expect(message.result.content).toEqual([{ type: 'text', text: 'Reserved "Dune"' }])
  })

  it('request state sealed by one process is accepted by another holding the same key', async () => {
    const first = await serveOAuthHttpServer({ toolRegistry: tools, requestState: { key: KEY } })
    const second = await serveOAuthHttpServer({ toolRegistry: tools, requestState: { key: KEY } })
    served.push(first, second)
    const requestState = await firstRound(first, first.authServer.issueToken('books:read'))

    const { message } = await callTool(second, second.authServer.issueToken('books:read'), {
      inputResponses: CONFIRMED,
      requestState
    })

    expect(message.result.content).toEqual([{ type: 'text', text: 'Reserved "Dune"' }])
  })

  it('a key of one repeated byte is refused at construction', () => {
    expect(
      () =>
        new HttpServer({
          port: 0,
          accessToken: 'bookshelf-token',
          requestState: { key: 'a'.repeat(32) },
          mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
        })
    ).toThrow('requestState.key is one byte repeated')
  })

  it('a key shorter than 32 bytes is refused at construction', () => {
    expect(
      () =>
        new HttpServer({
          port: 0,
          accessToken: 'bookshelf-token',
          requestState: { key: 'too short' },
          mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
        })
    ).toThrow('requestState.key must be at least 32 bytes')
  })
})

describe('a tool asking for input, by revision and transport', () => {
  let connection: Connection | undefined
  let listener: http.Server | undefined
  const asked: string[] = []
  const confirm: ElicitationAnswer = ({ message }) => {
    asked.push(message)
    return { action: 'accept', content: { confirm: true } }
  }

  afterEach(async () => {
    await connection?.close()
    listener?.closeAllConnections()
    await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
    connection = undefined
    listener = undefined
    asked.length = 0
  })

  async function serveOverHttp(): Promise<string> {
    listener = await new Promise<http.Server>((resolve) => {
      const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
    })
    const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
    const httpServer = new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'bookshelf-token',
      requestState: { key: KEY },
      mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
    })
    listener.on('request', httpServer.app)
    return `${baseUrl}/mcp`
  }

  it('a 2025-11-25 client over stdio answers the same tool through an elicitation request', async () => {
    connection = await connectOverStdio(STDIO_SERVER, { elicitation: confirm })

    const result = await connection.client.callTool({
      name: 'reserve_book',
      arguments: { title: 'Dune' }
    })

    expect(connection.negotiatedRevision()).toBe('2025-11-25')
    expect(asked).toEqual(['Reserve "Dune"?'])
    expect(result.content).toEqual([{ type: 'text', text: 'Reserved "Dune"' }])
  }, 20000)

  it('a 2026-07-28 client over stdio answers the same tool on its retry', async () => {
    connection = await connectOverStdio(STDIO_SERVER, {
      revision: '2026-07-28',
      elicitation: confirm
    })

    const result = await connection.client.callTool({
      name: 'reserve_book',
      arguments: { title: 'Dune' }
    })

    expect(asked).toEqual(['Reserve "Dune"?'])
    expect(result.content).toEqual([{ type: 'text', text: 'Reserved "Dune"' }])
  }, 20000)

  it('a 2025-11-25 client over HTTP gets an error result naming the missing capability', async () => {
    connection = await connectOverHttp(await serveOverHttp(), { elicitation: confirm })

    const result = await connection.client.callTool({
      name: 'reserve_book',
      arguments: { title: 'Dune' }
    })

    expect(connection.negotiatedRevision()).toBe('2025-11-25')
    expect(asked).toEqual([])
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining("the client's `elicitation` capability") }
    ])
  })
})
