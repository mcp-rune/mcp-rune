/**
 * HTTP extension isolation from the MCP endpoint
 *
 * An HTTP extension neither answers nor observes a request on an MCP path
 * (`/mcp`, or under a path prefix `${prefix}/mcp` and the prefix itself):
 * the extension routers are mounted after the MCP transport route, which
 * always answers or passes an error on. A route an extension registers on a
 * path of its own answers behind the same global middleware, and an error it
 * throws reaches the server's error handler.
 *
 * These tests run a real `HttpServer` in OAuth mode and an in-process
 * authorization server stub on HTTP listeners.
 */

import type { HttpExtension } from '#src/mcp/extensions/types.js'

import {
  bearer,
  postRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../../__fixtures__/oauth-http-server.js'

const initializeParams = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
}

/** An extension that answers 200 on `paths` for every method and counts the requests it answered. */
function answeringExtension(paths: string[]): HttpExtension & { answered: number } {
  const extension = {
    answered: 0,
    register({ router }) {
      router.all(paths, (_req, res) => {
        extension.answered += 1
        res.status(200).json({ from: 'extension' })
      })
    }
  } satisfies HttpExtension & { answered: number }
  return extension
}

let served: ServedOAuthHttpServer | null = null

afterEach(async () => {
  await served?.close()
  served = null
})

describe('HTTP extension isolation from the MCP endpoint', () => {
  it('an extension route on an MCP path does not answer: a request without a token is challenged with 401', async () => {
    const extension = answeringExtension(['/mcp'])
    served = await serveOAuthHttpServer({ extensions: { shadow: extension } })

    const reply = await postRpc(`${served.baseUrl}/mcp`, 'initialize', initializeParams)

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/)
    expect(extension.answered).toBe(0)
  })

  it('an access_token query parameter on an MCP path is refused with 400 whatever an extension registers', async () => {
    const extension = answeringExtension(['/mcp'])
    served = await serveOAuthHttpServer({ extensions: { shadow: extension } })

    const reply = await postRpc(
      `${served.baseUrl}/mcp?access_token=bookshelf-token`,
      'initialize',
      initializeParams
    )

    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({ error: 'invalid_request' })
    expect(extension.answered).toBe(0)
  })

  it('under a path prefix, an extension route on the prefix itself does not answer for the base-path endpoint', async () => {
    const extension = {
      served: 0,
      register({ router }) {
        router.get('/', (_req, res) => {
          extension.served += 1
          res.status(200).type('html').send('<h1>Bookshelf</h1>')
        })
      }
    } satisfies HttpExtension & { served: number }
    served = await serveOAuthHttpServer({ pathPrefix: '/api', extensions: { page: extension } })

    const reply = await fetch(served.baseUrl, { headers: { accept: 'text/event-stream' } })

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/)
    expect(extension.served).toBe(0)
  })

  it("an extension's path-less middleware never runs for a request on an MCP path", async () => {
    const seen: string[] = []
    const extension = {
      register({ router }) {
        router.use((req, _res, next) => {
          seen.push(req.originalUrl)
          next()
        })
      }
    } satisfies HttpExtension
    served = await serveOAuthHttpServer({ extensions: { observer: extension } })
    const token = served.authServer.issueToken('books:read')

    const unauthenticated = await postRpc(`${served.baseUrl}/mcp`, 'initialize', initializeParams)
    const authenticated = await postRpc(
      `${served.baseUrl}/mcp`,
      'initialize',
      initializeParams,
      bearer(token)
    )
    const ownPath = await fetch(`${served.baseUrl}/bookshelf/unknown`)

    expect(unauthenticated.status).toBe(401)
    expect(authenticated.status).toBe(200)
    expect(ownPath.status).toBe(404)
    expect(seen).toEqual(['/bookshelf/unknown'])
  })

  it('a request on an MCP path with an active token reaches the MCP handler when an extension registers the same path', async () => {
    const extension = answeringExtension(['/mcp'])
    served = await serveOAuthHttpServer({ extensions: { shadow: extension } })
    const token = served.authServer.issueToken('books:read')

    const reply = await postRpc(
      `${served.baseUrl}/mcp`,
      'initialize',
      initializeParams,
      bearer(token)
    )

    expect(reply.status).toBe(200)
    const [message] = await rpcMessages(reply)
    expect(message).toMatchObject({
      jsonrpc: '2.0',
      id: 1,
      result: { serverInfo: { name: 'bookshelf' } }
    })
    expect(extension.answered).toBe(0)
  })

  it('an extension route on a path of its own still answers', async () => {
    const extension = answeringExtension(['/bookshelf/status'])
    served = await serveOAuthHttpServer({ extensions: { status: extension } })

    const reply = await fetch(`${served.baseUrl}/bookshelf/status`)

    expect(reply.status).toBe(200)
    expect(await reply.json()).toEqual({ from: 'extension' })
    expect(extension.answered).toBe(1)
    // Behind the same global middleware: security headers and the rate limiter.
    expect(reply.headers.get('x-content-type-options')).toBe('nosniff')
    expect(reply.headers.get('ratelimit')).not.toBeNull()
  })

  it("an error an extension route throws reaches the server's error handler", async () => {
    const extension = {
      register({ router }) {
        router.get('/bookshelf/broken', () => {
          throw new Error('the shelf is missing')
        })
      }
    } satisfies HttpExtension
    served = await serveOAuthHttpServer({ extensions: { broken: extension } })

    const reply = await fetch(`${served.baseUrl}/bookshelf/broken`)

    expect(reply.status).toBe(500)
    expect(reply.headers.get('content-type')).toMatch(/^application\/json/)
    expect(await reply.json()).toEqual({
      error: 'Internal server error',
      message: 'the shelf is missing'
    })
  })
})
