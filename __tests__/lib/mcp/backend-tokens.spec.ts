/**
 * The token a tool or app sends the backend in OAuth mode
 *
 * The contract: the backend only ever sees a token issued for its own
 * audience, obtained for the calling principal, by RFC 8693 token exchange at
 * the authorization server, or through the deployer's own `backendToken`
 * function. Without it, the server forwarded the token the MCP client
 * presented, whose audience is the MCP server, which the MCP authorization
 * specification forbids: a server "MUST NOT pass through the token it
 * received from the MCP client".
 *
 * These tests run a real `HttpServer`, the in-process authorization server
 * stub with token exchange, and a backend stub that introspects every token
 * it is sent and accepts only those whose audience names it.
 */

import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { type ApiClientFactory, ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { OAuthService } from '#src/oauth2/service.js'
import { configureLogging } from '#src/runtime/logger.js'

import { type BackendStub, digestOf, startBackendStub } from '../../__fixtures__/backend-stub.js'
import {
  BACKEND_AUDIENCE,
  BACKEND_RESOURCE,
  bearer,
  postModernRpc,
  postRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

configureLogging({ level: 'error' })

interface Reader {
  sub: string | null
  client_id: string | null
}

/** Reads who the backend says the token it was sent belongs to. */
class WhoAmITool extends BaseTool {
  override get name(): string {
    return 'who_am_i'
  }
  override get baseDescription(): string {
    return 'Name the reader the backend sees'
  }
  override get inputSchema(): Record<string, never> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult(JSON.stringify(await this.requireDataLayer().find('reader', 'me')))
  }
}

/** A data layer whose `find` asks the backend who its token belongs to. */
function backendDataLayer(backend: () => BackendStub) {
  return ({ apiClient }: { apiClient: unknown }) =>
    ({
      find: async () => {
        const { token } = apiClient as { token: string }
        const reply = await fetch(`${backend().url}/whoami`, { headers: bearer(token) })
        if (!reply.ok) throw new Error(`The backend answered ${reply.status}`)
        return reply.json()
      }
    }) as unknown as DataLayer
}

const createApiClient = ((token: string) => ({ token })) as unknown as ApiClientFactory

function backendTools(backend: () => BackendStub): ToolRegistry {
  return new ToolRegistry({
    models: {},
    toolClasses: { who_am_i: WhoAmITool },
    createApiClient,
    dataLayer: backendDataLayer(backend)
  })
}

function whoAmIApp(): AppRegistry {
  return new AppRegistry().registerApp({
    toolName: 'who_am_i_app',
    name: 'Who am I',
    description: 'Shows the reader the backend sees',
    needsAuth: true,
    toolInputSchema: {},
    handleToolCall: async (_args, context) =>
      textResult(JSON.stringify(await (context.dataLayer as DataLayer).find('reader', 'me')))
  })
}

interface Served {
  server: ServedOAuthHttpServer
  backend: BackendStub
}

const running: Array<{ close(): Promise<void> }> = []

afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(running.splice(0).map((each) => each.close()))
})

async function serve(
  options: Parameters<typeof serveOAuthHttpServer>[0] = {},
  audience: string = BACKEND_RESOURCE
): Promise<Served> {
  const started: { backend?: BackendStub } = {}
  const server = await serveOAuthHttpServer({
    toolRegistry: () => backendTools(() => started.backend!),
    appRegistry: whoAmIApp(),
    ...options
  })
  running.push(server)
  const backend = await startBackendStub({
    introspectionEndpoint: `${server.authServer.url}/oauth/introspect`,
    audience,
    clientId: 'bookshelf-api',
    clientSecret: 'api-secret'
  })
  started.backend = backend
  running.push(backend)
  return { server, backend }
}

interface CallResult {
  content: Array<{ type: string; text: string }>
  isError?: boolean
}

async function call(
  { server }: Served,
  token: string,
  name: string = 'who_am_i'
): Promise<CallResult> {
  const [message] = await rpcMessages(
    await postModernRpc(
      `${server.baseUrl}/mcp`,
      'tools/call',
      { name, arguments: {} },
      bearer(token)
    )
  )
  if (!message?.result) throw new Error(`No result in ${JSON.stringify(message)}`)
  return message.result as CallResult
}

function readerIn(result: CallResult): Reader {
  if (result.isError) throw new Error(`The call failed: ${result.content[0]?.text}`)
  return JSON.parse(result.content[0]!.text) as Reader
}

function userToken({ server }: Served, sub: string = 'ada'): string {
  return server.authServer.issueToken('books:read', { sub })
}

describe('backend tokens in OAuth mode', () => {
  it('the token sent to the backend is never the token the client presented', async () => {
    const served = await serve()
    const clientToken = userToken(served)

    readerIn(await call(served, clientToken))

    expect(served.backend.requests).toHaveLength(1)
    expect(served.backend.requests[0]!.tokenDigest).not.toBe(digestOf(clientToken))
  })

  it.each([
    { target: { resource: BACKEND_RESOURCE }, audience: BACKEND_RESOURCE },
    { target: { audience: BACKEND_AUDIENCE }, audience: BACKEND_AUDIENCE }
  ])(
    "the backend token is requested for the backend's resource or audience, on behalf of the calling user (%j)",
    async ({ target, audience }) => {
      const served = await serve({ backend: target }, audience)

      readerIn(await call(served, userToken(served, 'ada')))

      expect(served.server.authServer.exchanges).toEqual([
        { client: 'bookshelf-server', subject: 'ada', ...target, scope: 'books:read' }
      ])
    }
  )

  it("a 2025-11-25 tool call reaches the backend with the exchanged token, never the client's", async () => {
    const served = await serve()
    const clientToken = userToken(served)

    const [message] = await rpcMessages(
      await postRpc(
        `${served.server.baseUrl}/mcp`,
        'tools/call',
        { name: 'who_am_i', arguments: {} },
        { ...bearer(clientToken), 'mcp-protocol-version': '2025-11-25' }
      )
    )

    expect(readerIn(message!.result as CallResult).sub).toBe('ada')
    expect(served.server.authServer.exchanges).toHaveLength(1)
    expect(served.backend.requests).toHaveLength(1)
    expect(served.backend.requests[0]!.tokenDigest).not.toBe(digestOf(clientToken))
  })

  it('a tool call reaches a backend that accepts only its own audience', async () => {
    const served = await serve()

    const reader = readerIn(await call(served, userToken(served, 'ada')))

    expect(reader.sub).toBe('ada')
    expect(served.backend.requests.map(({ status, sub }) => ({ status, sub }))).toEqual([
      { status: 200, sub: 'ada' }
    ])
  })

  it('the backend refuses the token the client presented', async () => {
    const served = await serve()

    const reply = await fetch(`${served.backend.url}/whoami`, {
      headers: bearer(userToken(served))
    })

    expect(reply.status).toBe(401)
  })

  it("an app's call reaches the backend with the backend token, as a tool's does", async () => {
    const served = await serve()
    const clientToken = userToken(served, 'ada')

    const reader = readerIn(await call(served, clientToken, 'who_am_i_app'))

    expect(reader.sub).toBe('ada')
    expect(served.backend.requests).toHaveLength(1)
    expect(served.backend.requests[0]!.tokenDigest).not.toBe(digestOf(clientToken))
    expect(served.server.authServer.exchanges).toHaveLength(1)
  })

  it("a machine client's tool call reaches the backend as its client", async () => {
    const served = await serve()
    const machineToken = served.server.authServer.issueToken('books:read', {
      sub: null,
      client_id: 'nightly-sync'
    })

    const reader = readerIn(await call(served, machineToken))

    expect(reader).toEqual({ sub: null, client_id: 'nightly-sync' })
    expect(served.server.authServer.exchanges.map(({ subject }) => subject)).toEqual([
      'nightly-sync'
    ])
  })

  it("one user's backend token is never used for another user's call", async () => {
    const served = await serve()

    const ada = readerIn(await call(served, userToken(served, 'ada')))
    const grace = readerIn(await call(served, userToken(served, 'grace')))

    expect([ada.sub, grace.sub]).toEqual(['ada', 'grace'])
    expect(served.server.authServer.exchanges.map(({ subject }) => subject)).toEqual([
      'ada',
      'grace'
    ])
  })

  it('a backend token is reused for the same client token until it nears expiry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const served = await serve()
    const clientToken = userToken(served)

    readerIn(await call(served, clientToken))
    readerIn(await call(served, clientToken))
    const afterTwoCalls = served.server.authServer.exchanges.length
    vi.setSystemTime(Date.now() + (3600 - 29) * 1000)
    readerIn(await call(served, clientToken))

    expect(afterTwoCalls).toBe(1)
    expect(served.server.authServer.exchanges).toHaveLength(2)
  })

  it('a backend token whose exchange response carries no expires_in is reused for 60 seconds', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const served = await serve()
    served.server.authServer.exchangeExpiresIn = null
    const clientToken = userToken(served)
    const startedAt = Date.now()

    readerIn(await call(served, clientToken))
    vi.setSystemTime(startedAt + 59_000)
    readerIn(await call(served, clientToken))
    const withinTheMinute = served.server.authServer.exchanges.length
    vi.setSystemTime(startedAt + 61_000)
    readerIn(await call(served, clientToken))

    expect(withinTheMinute).toBe(1)
    expect(served.server.authServer.exchanges).toHaveLength(2)
  })

  it('a backend token that expires within 30 seconds is not reused', async () => {
    const served = await serve()
    served.server.authServer.exchangeExpiresIn = 20
    const clientToken = userToken(served)

    readerIn(await call(served, clientToken))
    readerIn(await call(served, clientToken))

    expect(served.server.authServer.exchanges).toHaveLength(2)
  })

  it('a new client token from the same user gets a backend token of its own', async () => {
    const served = await serve()

    readerIn(await call(served, userToken(served, 'ada')))
    readerIn(await call(served, userToken(served, 'ada')))

    expect(served.server.authServer.exchanges).toHaveLength(2)
    const [first, second] = served.backend.requests
    expect(first!.tokenDigest).not.toBe(second!.tokenDigest)
  })

  it('concurrent calls with one client token make one exchange', async () => {
    const served = await serve()
    const clientToken = userToken(served)

    const readers = await Promise.all([
      call(served, clientToken),
      call(served, clientToken),
      call(served, clientToken)
    ])

    expect(readers.map((result) => readerIn(result).sub)).toEqual(['ada', 'ada', 'ada'])
    expect(served.server.authServer.exchanges).toHaveLength(1)
  })

  it('an exchange refused by the authorization server fails the tool call with an authorization error', async () => {
    const served = await serve()
    served.server.authServer.refuseNextExchange('invalid_target')

    const result = await call(served, userToken(served))

    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toBe(
      'Error: The authorization server refused a token for the backend: invalid_target'
    )
    expect(served.backend.requests).toHaveLength(0)
  })

  it('an authorization server that cannot answer the exchange fails the tool call as unavailable, and is asked again on the next call', async () => {
    const served = await serve()
    served.server.authServer.refuseNextExchange('temporarily_unavailable', 503)
    const clientToken = userToken(served)

    const refused = await call(served, clientToken)
    const retried = await call(served, clientToken)

    expect(refused.isError).toBe(true)
    expect(refused.content[0]!.text).toMatch(/^Error: The authorization server is unavailable/)
    expect(readerIn(retried).sub).toBe('ada')
    expect(served.server.authServer.exchanges).toHaveLength(1)
  })

  it('a request that never reaches the backend makes no exchange', async () => {
    const served = await serve()
    const clientToken = userToken(served)
    const url = `${served.server.baseUrl}/mcp`

    const listed = await rpcMessages(
      await postModernRpc(url, 'tools/list', {}, bearer(clientToken))
    )
    const discovered = await rpcMessages(
      await postModernRpc(url, 'server/discover', {}, bearer(clientToken))
    )

    expect(listed[0]!.result).toBeDefined()
    expect(discovered[0]!.result).toBeDefined()
    expect(served.server.authServer.exchanges).toHaveLength(0)
  })

  it('a server in OAuth mode refuses to start without a way to obtain a backend token', () => {
    const oauth = (backend?: { audience: string }) =>
      new OAuthService({
        authServerUrl: 'http://127.0.0.1:1',
        clientId: 'bookshelf-server',
        clientSecret: 'secret',
        redirectUri: 'http://localhost:3000/oauth/callback',
        ...(backend && { backend })
      })
    const mcp = {
      name: 'bookshelf',
      createServer: () => {
        throw new Error('not built')
      }
    }
    const backendToken = async () => 'backend-token'

    expect(() => new HttpServer({ port: 0, oauth: oauth(), mcp })).toThrow(
      'HttpServer in OAuth mode needs a way to obtain a token for the backend'
    )
    expect(
      () =>
        new HttpServer({
          port: 0,
          oauth: oauth({ audience: BACKEND_AUDIENCE }),
          backendToken,
          mcp
        })
    ).toThrow('HttpServer takes either oauth.backend or backendToken, not both')
    expect(() => new HttpServer({ port: 0, accessToken: 'static', backendToken, mcp })).toThrow(
      'HttpServer backendToken requires oauth'
    )
    expect(() => new HttpServer({ port: 0, oauth: oauth(), backendToken, mcp })).not.toThrow()
  })

  it("a backend token equal to the client's token is refused", async () => {
    const served = await serve({ backendToken: ({ token }) => Promise.resolve(token) })

    const result = await call(served, userToken(served))

    expect(result.isError).toBe(true)
    expect(result.content[0]!.text).toContain('The backend token is the token the client presented')
    expect(served.backend.requests).toHaveLength(0)
  })

  it("a backend token source of the deployer's own is used in place of token exchange", async () => {
    const asked: Array<{ token: string; principal: string }> = []
    let issueBackendToken: (sub: string) => string = () => ''
    const served = await serve({
      backendToken: async (request) => {
        asked.push(request)
        return issueBackendToken('ada')
      }
    })
    issueBackendToken = (sub) =>
      served.server.authServer.issueToken('books:read', { sub, aud: BACKEND_RESOURCE })
    const clientToken = userToken(served, 'ada')

    const reader = readerIn(await call(served, clientToken))

    expect(reader.sub).toBe('ada')
    expect(asked).toEqual([{ token: clientToken, principal: 'sub:ada' }])
    expect(served.server.authServer.exchanges).toHaveLength(0)
  })

  it('token mode reaches the backend with its configured token', async () => {
    const sent: string[] = []
    const tools = new ToolRegistry({
      models: {},
      toolClasses: { who_am_i: WhoAmITool },
      createApiClient,
      dataLayer: ({ apiClient }) =>
        ({
          find: async () => {
            sent.push((apiClient as unknown as { token: string }).token)
            return { sub: null, client_id: null }
          }
        }) as unknown as DataLayer
    })
    const httpServer = new HttpServer({
      port: 0,
      accessToken: 'bookshelf-token',
      mcp: {
        name: 'bookshelf',
        createServer: (options) =>
          createServer({ name: 'bookshelf', version: '1.0.0', ...options, toolRegistry: tools })
      }
    })
    const listener = httpServer.app.listen(0, '127.0.0.1')
    await new Promise((resolve) => listener.once('listening', resolve))
    running.push({
      close: () => {
        listener.closeAllConnections()
        return new Promise<void>((resolve) => listener.close(() => resolve()))
      }
    })
    const { port } = listener.address() as { port: number }

    const [message] = await rpcMessages(
      await postModernRpc(`http://127.0.0.1:${port}/mcp`, 'tools/call', {
        name: 'who_am_i',
        arguments: {}
      })
    )

    expect((message!.result as CallResult).isError).toBeUndefined()
    expect(sent).toEqual(['bookshelf-token'])
  })
})
