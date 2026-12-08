/**
 * Stateful sessions on the HTTP transport
 *
 * A session answers only the principal that opened it, on every route that
 * accepts a session id: POST, GET and DELETE, at `/mcp` and, under a path
 * prefix, at the base path. A session id that names no session, or a session
 * another principal opened, is answered 404, as the transport specification
 * requires for an unknown session. Without this, any valid token that held
 * another user's session id could call tools in that user's session, read
 * its stream, or terminate it; and a POST naming an unknown session opened a
 * new one.
 *
 * These tests run a real `HttpServer` under a path prefix and an in-process
 * authorization server stub on HTTP listeners, with the MCP SDK client
 * opening the session.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

import {
  bearer,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

let served: ServedOAuthHttpServer | null = null
let owner: Client | null = null

afterEach(async () => {
  await owner?.close()
  await served?.close()
  owner = null
  served = null
})

async function openSession(url: string, token: string): Promise<string> {
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: bearer(token) }
  })
  owner = new Client({ name: 'bookshelf-client', version: '1.0.0' })
  await owner.connect(transport)
  return transport.sessionId!
}

/** Every route that accepts a session id, as `METHOD path`. */
function sessionRoutes({ origin, pathPrefix }: ServedOAuthHttpServer): [string, string][] {
  const paths = [`${pathPrefix}/mcp`, pathPrefix]
  return paths.flatMap((path) =>
    ['POST', 'GET', 'DELETE'].map((method): [string, string] => [method, `${origin}${path}`])
  )
}

/** Send one request naming `sessionId` on each route and collect the statuses by route. */
async function statusesFor(
  routes: [string, string][],
  sessionId: string,
  token: string
): Promise<Record<string, number>> {
  const statuses: Record<string, number> = {}
  for (const [method, url] of routes) {
    const reply = await fetch(url, {
      method,
      headers: {
        ...bearer(token),
        'mcp-session-id': sessionId,
        'mcp-protocol-version': '2025-06-18',
        'content-type': 'application/json',
        accept: method === 'GET' ? 'text/event-stream' : 'application/json, text/event-stream'
      },
      ...(method === 'POST' && {
        body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping', params: {} })
      })
    })
    await reply.body?.cancel()
    statuses[`${method} ${new URL(url).pathname}`] = reply.status
  }
  return statuses
}

function allAnswered(routes: [string, string][], status: number): Record<string, number> {
  return Object.fromEntries(
    routes.map(([method, url]) => [`${method} ${new URL(url).pathname}`, status])
  )
}

describe('stateful sessions on the HTTP transport', () => {
  it('a request for a session by a different principal is refused', async () => {
    served = await serveOAuthHttpServer({ pathPrefix: '/bookshelf' })
    const { authServer } = served
    const sessionId = await openSession(
      `${served.baseUrl}/mcp`,
      authServer.issueToken('books:read', { sub: 'ada' })
    )
    const routes = sessionRoutes(served)

    const statuses = await statusesFor(
      routes,
      sessionId,
      authServer.issueToken('books:read', { sub: 'grace' })
    )

    expect(statuses).toEqual(allAnswered(routes, 404))
    await expect(owner!.ping()).resolves.toEqual({})
  })

  it('a request naming an unknown session is answered 404', async () => {
    served = await serveOAuthHttpServer({ pathPrefix: '/bookshelf' })
    const routes = sessionRoutes(served)

    const statuses = await statusesFor(
      routes,
      '6f1c2a7e-0000-4000-8000-000000000000',
      served.authServer.issueToken('books:read')
    )

    expect(statuses).toEqual(allAnswered(routes, 404))
  })

  it('a session answers its principal on a new token after a refresh', async () => {
    served = await serveOAuthHttpServer({ pathPrefix: '/bookshelf' })
    const { authServer } = served
    const sessionId = await openSession(
      `${served.baseUrl}/mcp`,
      authServer.issueToken('books:read', { sub: 'ada' })
    )

    const reply = await fetch(`${served.baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        ...bearer(authServer.issueToken('books:read', { sub: 'ada' })),
        'mcp-session-id': sessionId,
        'mcp-protocol-version': '2025-06-18',
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream'
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping', params: {} })
    })

    expect(reply.status).toBe(200)
    expect(await reply.text()).toContain('"result":{}')
  })

  it('a token whose introspection carries no subject is identified by its client', async () => {
    served = await serveOAuthHttpServer({ pathPrefix: '/bookshelf' })
    const { authServer } = served
    const clientToken = (client_id: string) =>
      authServer.issueToken('books:read', { sub: null, client_id })
    const sessionId = await openSession(`${served.baseUrl}/mcp`, clientToken('shared-client'))
    const ping: [string, string][] = [['POST', `${served.baseUrl}/mcp`]]

    const sameClient = await statusesFor(ping, sessionId, clientToken('shared-client'))
    const otherClient = await statusesFor(ping, sessionId, clientToken('other-client'))

    expect(sameClient).toEqual(allAnswered(ping, 200))
    expect(otherClient).toEqual(allAnswered(ping, 404))
  })
})
