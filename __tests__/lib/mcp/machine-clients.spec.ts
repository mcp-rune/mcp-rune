/**
 * Machine clients on the HTTP transport
 *
 * A client with no user, such as a scheduled job, obtains its access token
 * at the authorization server with the client-credentials grant, authenticated
 * by its own credentials and bound to this server's resource, and presents it
 * like any other token: introspected, judged against each operation's scopes,
 * served as the principal its `client_id` names. In OAuth mode the server
 * advertises the OAuth Client Credentials extension in `server/discover` and
 * in a 2025-11-25 `initialize` result.
 *
 * The server issues no token. A route that answered any caller with a token
 * obtained with the server's own client credentials gave every caller who
 * could reach the server a token that passed introspection.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

import {
  Client,
  ClientCredentialsProvider,
  StreamableHTTPClientTransport
} from '@modelcontextprotocol/client'

import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

import {
  bearer,
  postModernRpc,
  postRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

const CLIENT_CREDENTIALS_EXTENSION = 'io.modelcontextprotocol/oauth-client-credentials'

function bookTool(name: string, requiredScopes: readonly string[]): typeof BaseTool {
  return class extends BaseTool {
    static override requiresAuth = false
    static override requiredScopes = requiredScopes
    override get name(): string {
      return name
    }
    override get baseDescription(): string {
      return `The ${name} tool`
    }
    override get inputSchema(): Record<string, never> {
      return {}
    }
    override async execute(): Promise<ToolResult> {
      return textResult(`${name} done`)
    }
  }
}

const tools = () =>
  new ToolRegistry({
    models: {},
    toolClasses: {
      list_books: bookTool('list_books', ['books:read']),
      add_book: bookTool('add_book', ['books:write'])
    }
  })

async function clientCredentialsToken(
  { authServer }: ServedOAuthHttpServer,
  clientId: string,
  secret: string,
  scope: string
): Promise<string> {
  const reply = await fetch(`${authServer.url}/oauth/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`
    },
    body: new URLSearchParams({ grant_type: 'client_credentials', scope }).toString()
  })
  return ((await reply.json()) as { access_token: string }).access_token
}

async function resultOf(reply: Promise<Response>): Promise<Record<string, unknown>> {
  const [message] = await rpcMessages(await reply)
  if (!message?.result) throw new Error(`No result in ${JSON.stringify(message)}`)
  return message.result as Record<string, unknown>
}

function extensionsIn(result: Record<string, unknown>): Record<string, unknown> | undefined {
  return (result.capabilities as { extensions?: Record<string, unknown> }).extensions
}

const FORMER_ROUTE_SPELLINGS = [
  '/mcp/m2m/token',
  '/mcp/m2m/token/',
  '/MCP/M2M/TOKEN',
  '/Mcp/m2m/Token/',
  '/mcp/m2m/token?grant_type=client_credentials'
]

const HTTP_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']

const LEGACY_INITIALIZE = {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'curl', version: '8.0.0' }
}

describe('machine clients', () => {
  const served: ServedOAuthHttpServer[] = []

  async function serve(
    options: Parameters<typeof serveOAuthHttpServer>[0] = {}
  ): Promise<ServedOAuthHttpServer> {
    const server = await serveOAuthHttpServer({
      toolRegistry: tools,
      scopes: (toolRegistry) => ({ toolRegistry }),
      ...options
    })
    served.push(server)
    return server
  }

  afterEach(async () => {
    await Promise.all(served.splice(0).map((server) => server.close()))
  })

  it('a POST to the former machine-token route is answered 404 and reaches no authorization server', async () => {
    const server = await serve()
    server.authServer.registerClient('bookshelf-server', 'secret', 'books:read')

    const formerRoute = await fetch(`${server.baseUrl}/mcp/m2m/token`, { method: 'POST' })

    expect(formerRoute.status).toBe(404)
    expect(server.authServer.tokensIssued).toBe(0)
  })

  it.each(['', '/api'])(
    "no caller obtains a token minted with the server's credentials under any spelling or method of the former route (path prefix %j)",
    async (pathPrefix) => {
      const server = await serve({ pathPrefix })
      server.authServer.registerClient('bookshelf-server', 'secret', 'books:read')

      const replies = []
      const expected = []
      for (const path of FORMER_ROUTE_SPELLINGS) {
        for (const method of HTTP_METHODS) {
          const reply = await fetch(`${server.baseUrl}${path}`, { method })
          const body = method === 'HEAD' ? '' : await reply.text()
          replies.push({
            request: `${method} ${path}`,
            status: reply.status,
            carriesNoToken: !body.includes('access_token')
          })
          expected.push({
            request: `${method} ${path}`,
            status: method === 'OPTIONS' ? 204 : 404,
            carriesNoToken: true
          })
        }
      }

      expect(replies).toEqual(expected)
      expect(server.authServer.tokensIssued).toBe(0)
    }
  )

  it('the token proxy refuses a client-credentials request that carries no client authentication', async () => {
    const server = await serve()
    server.authServer.registerClient('bookshelf-server', 'secret', 'books:read')

    const tokenProxy = await fetch(`${server.baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials' }).toString()
    })

    expect(tokenProxy.status).toBe(401)
    expect(await tokenProxy.json()).toEqual({ error: 'invalid_client' })
    expect(server.authServer.tokensIssued).toBe(0)
  })

  it('a client-credentials token from the authorization server calls a tool as its client', async () => {
    const principals: Array<string | undefined> = []
    const server = await serve({ served: ({ principal }) => principals.push(principal) })
    server.authServer.registerClient('nightly-sync', 'sync-secret', 'books:read')
    const client = new Client({ name: 'nightly-sync', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${server.baseUrl}/mcp`), {
      authProvider: new ClientCredentialsProvider({
        clientId: 'nightly-sync',
        clientSecret: 'sync-secret',
        scope: 'books:read',
        expectedIssuer: server.authServer.issuer
      })
    })

    await client.connect(transport)
    const result = await client.callTool({ name: 'list_books', arguments: {} })
    await client.close()

    expect(result.content).toEqual([{ type: 'text', text: 'list_books done' }])
    expect(server.authServer.tokensIssued).toBe(1)
    expect(principals.at(-1)).toBe('client:nightly-sync')
  })

  it("a client-credentials token lacking a tool's scope is refused with 403 insufficient_scope", async () => {
    const server = await serve()
    server.authServer.registerClient('nightly-sync', 'sync-secret', 'books:read')
    const token = await clientCredentialsToken(server, 'nightly-sync', 'sync-secret', 'books:read')

    const reply = await postModernRpc(
      `${server.baseUrl}/mcp`,
      'tools/call',
      { name: 'add_book', arguments: {} },
      bearer(token)
    )

    expect(reply.status).toBe(403)
    expect(reply.headers.get('www-authenticate')).toContain('error="insufficient_scope"')
    expect(reply.headers.get('www-authenticate')).toContain('scope="books:write"')
  })

  it('server/discover advertises the client-credentials extension in OAuth mode', async () => {
    const server = await serve()
    const token = server.authServer.issueToken('books:read')

    const discovered = await resultOf(
      postModernRpc(`${server.baseUrl}/mcp`, 'server/discover', {}, bearer(token))
    )

    expect(extensionsIn(discovered)).toEqual({ [CLIENT_CREDENTIALS_EXTENSION]: {} })
  })

  it('an initialize result advertises the client-credentials extension in OAuth mode', async () => {
    const server = await serve()
    const token = server.authServer.issueToken('books:read')

    const initialized = await resultOf(
      postRpc(`${server.baseUrl}/mcp`, 'initialize', LEGACY_INITIALIZE, bearer(token))
    )

    expect(extensionsIn(initialized)).toEqual({ [CLIENT_CREDENTIALS_EXTENSION]: {} })
  })

  it('a server in token mode advertises no authorization extension', async () => {
    const httpServer = new HttpServer({
      port: 0,
      accessToken: 'bookshelf-token',
      mcp: {
        name: 'bookshelf',
        createServer: (options) =>
          createServer({ name: 'bookshelf', version: '1.0.0', ...options, toolRegistry: tools() })
      }
    })
    const listener = httpServer.app.listen(0, '127.0.0.1')
    await new Promise((resolve) => listener.once('listening', resolve))
    const { port } = listener.address() as { port: number }
    const url = `http://127.0.0.1:${port}/mcp`

    try {
      const discovered = await resultOf(postModernRpc(url, 'server/discover', {}))
      const initialized = await resultOf(postRpc(url, 'initialize', LEGACY_INITIALIZE))

      expect(extensionsIn(discovered)).toBeUndefined()
      expect(extensionsIn(initialized)).toBeUndefined()
    } finally {
      listener.closeAllConnections()
      await new Promise<void>((resolve) => listener.close(() => resolve()))
    }
  })
})
