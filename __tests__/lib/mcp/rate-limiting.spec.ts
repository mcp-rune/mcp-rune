/**
 * Rate limiting on the HTTP transport
 *
 * One limiter covers every route the server registers, extensions included,
 * and runs after authentication: a request with an active token counts
 * against the principal its introspection names, whatever its token or
 * client, and any other request against its address. Without this, the limiter covered only
 * `/mcp` and keyed on the raw Authorization header, so a caller sending a
 * different invalid token each time was never limited, and the metadata,
 * OAuth and status routes had no limit at all.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { Router } from 'express'

import type { HttpExtension } from '#src/mcp/extensions/types.js'
import { ADDRESS_LIMIT, PRINCIPAL_LIMIT } from '#src/mcp/middleware/rate-limit.js'

import {
  bearer,
  postRpc,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

let served: ServedOAuthHttpServer | null = null

afterEach(async () => {
  await served?.close()
  served = null
})

/** Send `count` requests, a batch at a time, and return their statuses in order. */
async function send(count: number, request: (i: number) => Promise<Response>): Promise<number[]> {
  const statuses: number[] = []
  for (let start = 0; start < count; start += 50) {
    const batch = Array.from({ length: Math.min(50, count - start) }, (_, k) => start + k)
    const replies = await Promise.all(batch.map(request))
    for (const reply of replies) {
      await reply.body?.cancel()
      statuses.push(reply.status)
    }
  }
  return statuses
}

/** The requests left in the window, from the `RateLimit` header. */
function remaining(reply: Response): number {
  return Number(/remaining=(\d+)/.exec(reply.headers.get('ratelimit') ?? '')?.[1])
}

function listTools(token: string): Promise<Response> {
  return postRpc(`${served!.baseUrl}/mcp`, 'tools/list', {}, bearer(token))
}

interface RouterLayer {
  route?: { path: string | string[]; methods: Record<string, boolean> }
  handle: { stack?: RouterLayer[] }
}

/**
 * Every route registered on the server's Express app, as `[method, path]`.
 * Routers mounted with `app.use(pathPrefix, router)` contribute their routes
 * under the prefix.
 */
function registeredRoutes({ httpServer, pathPrefix }: ServedOAuthHttpServer): [string, string][] {
  const routes: [string, string][] = []
  const walk = (stack: RouterLayer[], prefix: string): void => {
    for (const layer of stack) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods)
        // `app.all` registers every method; one request stands for them all.
        const method = methods.includes('post') ? 'POST' : methods[0]!.toUpperCase()
        for (const path of [layer.route.path].flat()) routes.push([method, prefix + path])
      } else if (layer.handle.stack) {
        walk(layer.handle.stack, pathPrefix)
      }
    }
  }
  walk((httpServer.app as unknown as { router: Router }).router.stack as RouterLayer[], '')
  return routes
}

/** Routes deliberately outside the limiter: an orchestrator's probe must not share a count it can exhaust. */
const UNLIMITED_ROUTES = new Set(['GET /health', 'GET /bookshelf/health'])

/** Spend the address limit of the test's address with requests no principal is behind. */
async function exhaustAddressLimit(): Promise<void> {
  await send(ADDRESS_LIMIT, (i) => listTools(`forged-token-${i}`))
}

async function request(method: string, url: string): Promise<Response> {
  const reply = await fetch(url, {
    method,
    redirect: 'manual',
    headers: { 'content-type': 'application/json' },
    ...(method !== 'GET' && { body: '{}' })
  })
  await reply.body?.cancel()
  return reply
}

const shelves: HttpExtension = {
  register: ({ router }) => {
    router.get('/shelves', (_req, res) => {
      res.json([])
    })
  }
}

// A thousand requests take seconds, many on a loaded machine.
vi.setConfig({ testTimeout: 60_000 })

describe('rate limiting on the HTTP transport', () => {
  it('requests carrying different invalid tokens from one address share one limit', async () => {
    served = await serveOAuthHttpServer()

    const statuses = await send(ADDRESS_LIMIT + 1, (i) => listTools(`forged-token-${i}`))

    expect(statuses.slice(0, ADDRESS_LIMIT).every((status) => status === 401)).toBe(true)
    expect(statuses[ADDRESS_LIMIT]).toBe(429)
  })

  it('a principal may make 1000 requests per 15 minutes', async () => {
    served = await serveOAuthHttpServer()

    const reply = await listTools(served.authServer.issueToken('books:read'))
    await reply.body?.cancel()

    expect(reply.headers.get('ratelimit-policy')).toBe('1000;w=900')
  })

  it('two tokens of one subject, issued to different clients, share one count', async () => {
    served = await serveOAuthHttpServer()
    const { authServer } = served
    const desktop = authServer.issueToken('books:read', { sub: 'ada', client_id: 'desktop' })
    const cli = authServer.issueToken('books:read', { sub: 'ada', client_id: 'cli' })
    await send(5, () => listTools(desktop))

    const reply = await listTools(cli)
    await reply.body?.cancel()

    expect(remaining(reply)).toBe(PRINCIPAL_LIMIT - 6)
  })

  it("an interactive session costs its principal its calls and the session's own requests", async () => {
    served = await serveOAuthHttpServer()
    const { authServer } = served
    let requests = 0
    const transport = new StreamableHTTPClientTransport(new URL(`${served.baseUrl}/mcp`), {
      requestInit: { headers: bearer(authServer.issueToken('books:read', { sub: 'ada' })) },
      fetch: (url, init) => {
        requests++
        return fetch(url, init)
      }
    })
    const client = new Client({ name: 'bookshelf-client', version: '1.0.0' })
    await client.connect(transport)
    for (let call = 0; call < 5; call++) await client.ping()
    await transport.terminateSession()
    await client.close()

    const reply = await listTools(authServer.issueToken('books:read', { sub: 'ada' }))
    await reply.body?.cancel()

    expect(requests).toBeGreaterThan(5)
    expect(remaining(reply)).toBe(PRINCIPAL_LIMIT - requests - 1)
  })

  it('a principal past its limit is answered 429 with Retry-After', async () => {
    served = await serveOAuthHttpServer()
    const token = served.authServer.issueToken('books:read')
    await send(PRINCIPAL_LIMIT, () => listTools(token))

    const reply = await listTools(token)
    await reply.body?.cancel()

    expect(reply.status).toBe(429)
    expect(Number(reply.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('principals behind one address are limited independently', async () => {
    served = await serveOAuthHttpServer()
    const { authServer } = served
    const ada = authServer.issueToken('books:read', { sub: 'ada' })
    await send(PRINCIPAL_LIMIT + 1, () => listTools(ada))

    const reply = await listTools(authServer.issueToken('books:read', { sub: 'grace' }))
    await reply.body?.cancel()

    expect(reply.status).not.toBe(429)
    expect(remaining(reply)).toBe(PRINCIPAL_LIMIT - 1)
  })

  it('every registered route but the health route answers through the rate limiter', async () => {
    const limited: Record<string, boolean> = {}
    for (const pathPrefix of ['', '/bookshelf']) {
      served = await serveOAuthHttpServer({ pathPrefix, extensions: { shelves } })
      for (const [method, path] of registeredRoutes(served)) {
        const reply = await request(method, `${served.origin}${path}`)
        limited[`${method} ${path}`] = reply.headers.has('ratelimit-policy')
      }
      await served.close()
      served = null
    }

    expect(Object.keys(limited)).toEqual(
      expect.arrayContaining([
        'GET /.well-known/oauth-protected-resource/mcp',
        'GET /health',
        'POST /oauth/token',
        'POST /oauth/register',
        'GET /shelves',
        'POST /mcp',
        'GET /bookshelf/health',
        'POST /bookshelf/mcp',
        'POST /bookshelf'
      ])
    )
    expect(limited).toEqual(
      Object.fromEntries(Object.keys(limited).map((route) => [route, !UNLIMITED_ROUTES.has(route)]))
    )
  })

  it('an address at its limit still gets 200 from the health route', async () => {
    served = await serveOAuthHttpServer()
    await exhaustAddressLimit()

    const reply = await request('GET', `${served.baseUrl}/health`)

    expect(reply.status).toBe(200)
  })

  it('an address at its limit is answered 429 with Retry-After on every other route', async () => {
    served = await serveOAuthHttpServer({ extensions: { shelves } })
    await exhaustAddressLimit()

    const answers: Record<string, [number, boolean]> = {}
    for (const [method, path] of registeredRoutes(served)) {
      if (UNLIMITED_ROUTES.has(`${method} ${path}`)) continue
      const reply = await request(method, `${served.origin}${path}`)
      answers[`${method} ${path}`] = [reply.status, Number(reply.headers.get('retry-after')) > 0]
    }

    expect(Object.keys(answers)).toContain('POST /mcp')
    expect(answers).toEqual(
      Object.fromEntries(Object.keys(answers).map((route) => [route, [429, true]]))
    )
  })
})
