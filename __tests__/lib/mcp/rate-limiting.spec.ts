/**
 * Rate limiting on the HTTP transport
 *
 * One limiter covers every route the server registers, extensions included,
 * and runs after authentication: a request with an active token counts
 * against the principal its introspection names, whatever the token, and any
 * other request against its address. Without this, the limiter covered only
 * `/mcp` and keyed on the raw Authorization header, so a caller sending a
 * different invalid token each time was never limited, and the metadata,
 * OAuth and status routes had no limit at all.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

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

const shelves: HttpExtension = {
  register: ({ router }) => {
    router.get('/shelves', (_req, res) => {
      res.json([])
    })
  }
}

describe('rate limiting on the HTTP transport', () => {
  it('requests carrying different invalid tokens from one address share one limit', async () => {
    served = await serveOAuthHttpServer()

    const statuses = await send(ADDRESS_LIMIT + 1, (i) => listTools(`forged-token-${i}`))

    expect(statuses.slice(0, ADDRESS_LIMIT).every((status) => status === 401)).toBe(true)
    expect(statuses[ADDRESS_LIMIT]).toBe(429)
  })

  it('the tokens of one principal share one limit', async () => {
    served = await serveOAuthHttpServer()
    const { authServer } = served

    const statuses = await send(PRINCIPAL_LIMIT + 1, () =>
      listTools(authServer.issueToken('books:read', { sub: 'ada' }))
    )

    expect(statuses.slice(0, PRINCIPAL_LIMIT).every((status) => status !== 429)).toBe(true)
    expect(statuses[PRINCIPAL_LIMIT]).toBe(429)
  })

  it('principals behind one address are limited independently', async () => {
    served = await serveOAuthHttpServer()
    const { authServer } = served
    const ada = authServer.issueToken('books:read', { sub: 'ada' })
    await send(PRINCIPAL_LIMIT + 1, () => listTools(ada))

    const reply = await listTools(authServer.issueToken('books:read', { sub: 'grace' }))

    expect(reply.status).not.toBe(429)
    expect(reply.headers.get('ratelimit')).toMatch(/remaining=99\b/)
  })

  it('every registered route answers through the rate limiter', async () => {
    const limited: Record<string, boolean> = {}
    for (const pathPrefix of ['', '/bookshelf']) {
      served = await serveOAuthHttpServer({ pathPrefix, extensions: { shelves } })
      for (const [method, path] of registeredRoutes(served)) {
        const reply = await fetch(`${served.origin}${path}`, {
          method,
          redirect: 'manual',
          headers: { 'content-type': 'application/json' },
          ...(method !== 'GET' && { body: '{}' })
        })
        await reply.body?.cancel()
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
        'POST /bookshelf/mcp',
        'POST /bookshelf'
      ])
    )
    expect(limited).toEqual(Object.fromEntries(Object.keys(limited).map((route) => [route, true])))
  })
})
