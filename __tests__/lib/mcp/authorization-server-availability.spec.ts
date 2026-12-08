/**
 * Discovery and introspection while the authorization server is down or hanging
 *
 * Every Protected Resource Metadata request and every authenticated `/mcp`
 * request needs the discovered authorization server. While it cannot be
 * discovered, concurrent callers share one discovery, a failure is
 * remembered for the period `Retry-After` reports, and a caller waits for a
 * hanging server only a short timeout. The discovery itself runs on: an
 * answer that arrives after the timeout is kept, and a request never
 * answered is cancelled. Without this, each request made its own upstream
 * fetch, a hanging upstream held every request open for the HTTP client's
 * 30-second default, and a slow but healthy server was never discovered.
 *
 * Introspection has two outcomes: the authorization server's answer, active
 * or inactive, decides the token, and anything else (a network failure, a
 * timeout, any other status, 401 and 429 included) is answered the same way
 * as an undiscoverable server, with the upstream's `Retry-After` when it
 * sends one. Without this, a client whose token was valid concluded it was
 * not and restarted sign-in, while the server was down, while this server's
 * own client credentials were wrong, or while the authorization server was
 * shedding load.
 *
 * These tests run a real `HttpServer` in front of an authorization server on
 * an HTTP listener whose availability the test controls.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as realDelay } from 'node:timers/promises'

import { HttpServer } from '#src/mcp/http-server.js'
import { createServer } from '#src/mcp/server-factory.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import * as oauth2 from '#src/oauth2.js'
import {
  DISCOVERY_RETRY_AFTER_MS,
  DISCOVERY_TIMEOUT_MS,
  INTROSPECTION_RETRY_AFTER_MAX_MS,
  OAuthService
} from '#src/oauth2/service.js'
import logger from '#src/runtime/logger.js'

type Availability = 'down' | 'hanging' | 'slow' | 'up'
type Introspection = 'answering' | 'inactive' | 'failing' | 'rejecting-client' | 'throttling'

/** How much later than the discovery timeout a `slow` authorization server answers. */
const SLOW_BY_MS = 1_000

interface Upstream {
  url: string
  availability: Availability
  introspection: Introspection
  /** The resource an active introspection names in `aud`. */
  resource: string
  /** The `Retry-After` a throttling introspection sends. */
  retryAfter: string
  /** Discovery requests received. */
  fetches: number
  /** Discovery requests whose connection is still open. */
  open: number
  /** Resolves on the next discovery request received. */
  nextFetch(): Promise<void>
}

const listeners: http.Server[] = []

async function listen(handler?: http.RequestListener): Promise<string> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s))
  })
  listeners.push(server)
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function startUpstream(): Promise<Upstream> {
  let onFetch: () => void = () => {}
  const upstream: Upstream = {
    url: '',
    availability: 'down',
    introspection: 'answering',
    resource: '',
    retryAfter: '120',
    fetches: 0,
    open: 0,
    nextFetch: () => new Promise<void>((resolve) => (onFetch = resolve))
  }
  upstream.url = await listen((req, res) => {
    if (req.url === '/oauth/introspect') {
      introspect(upstream, res)
      return
    }
    upstream.fetches++
    upstream.open++
    res.on('close', () => upstream.open--)
    onFetch()
    const answer = () =>
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          issuer: upstream.url,
          authorization_endpoint: `${upstream.url}/oauth/authorize`,
          token_endpoint: `${upstream.url}/oauth/token`,
          introspection_endpoint: `${upstream.url}/oauth/introspect`,
          response_types_supported: ['code']
        })
      )
    switch (upstream.availability) {
      case 'hanging':
        return
      case 'down':
        res.writeHead(502).end('bad gateway')
        return
      case 'slow':
        setTimeout(answer, DISCOVERY_TIMEOUT_MS + SLOW_BY_MS)
        return
      case 'up':
        answer()
    }
  })
  return upstream
}

function introspect(upstream: Upstream, res: http.ServerResponse): void {
  const json = { 'content-type': 'application/json' }
  switch (upstream.introspection) {
    case 'failing':
      res.writeHead(503).end('service unavailable')
      return
    case 'rejecting-client':
      res.writeHead(401, json).end(JSON.stringify({ error: 'invalid_client' }))
      return
    case 'throttling':
      res
        .writeHead(429, { ...json, 'retry-after': upstream.retryAfter })
        .end(JSON.stringify({ error: 'slow_down' }))
      return
    case 'inactive':
      res.writeHead(200, json).end(JSON.stringify({ active: false }))
      return
    case 'answering':
      res.writeHead(200, json).end(
        JSON.stringify({
          active: true,
          sub: 'reader',
          scope: 'books:read',
          aud: upstream.resource
        })
      )
  }
}

async function serve(): Promise<{
  baseUrl: string
  upstream: Upstream
  closeUpstream(): Promise<void>
}> {
  const upstream = await startUpstream()
  const upstreamListener = listeners.at(-1)!
  const mcpListener = await new Promise<http.Server>((resolve) => {
    const s = http.createServer().listen(0, '127.0.0.1', () => resolve(s))
  })
  listeners.push(mcpListener)
  const baseUrl = `http://127.0.0.1:${(mcpListener.address() as AddressInfo).port}`
  upstream.resource = `${baseUrl}/mcp`
  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    oauth: new OAuthService({
      authServerUrl: upstream.url,
      clientId: 'bookshelf-server',
      clientSecret: 'secret',
      redirectUri: `${baseUrl}/oauth/callback`,
      scopes: 'books:read'
    }),
    mcp: {
      name: 'bookshelf',
      createServer: ({ sessionId, transport, getAccessToken }) =>
        createServer({
          name: 'bookshelf',
          version: '1.0.0',
          sessionId,
          transport,
          getAccessToken,
          toolRegistry: new ToolRegistry({ models: {}, toolClasses: {} })
        })
    }
  })
  mcpListener.on('request', httpServer.app)
  const closeUpstream = async (): Promise<void> => {
    upstreamListener.closeAllConnections()
    await new Promise<void>((resolve) => upstreamListener.close(() => resolve()))
    listeners.splice(listeners.indexOf(upstreamListener), 1)
  }
  return { baseUrl, upstream, closeUpstream }
}

const protectedResourceMetadata = (baseUrl: string): Promise<Response> =>
  fetch(`${baseUrl}/.well-known/oauth-protected-resource/mcp`)

const postMcp = (baseUrl: string, method: string, params: Record<string, unknown> = {}) =>
  fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      authorization: 'Bearer some-token',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })

const initializeParams = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
}

const unavailableAnswer = async (reply: Response) => ({
  status: reply.status,
  retryAfter: Number(reply.headers.get('retry-after')) > 0,
  body: await reply.json()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const server of listeners.splice(0)) {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

describe('authorization server discovery while the authorization server is unavailable', () => {
  it('concurrent metadata requests while the authorization server is down share one discovery fetch', async () => {
    const { baseUrl, upstream } = await serve()

    const replies = await Promise.all(
      Array.from({ length: 50 }, () => protectedResourceMetadata(baseUrl))
    )

    expect(replies.map((reply) => reply.status)).toEqual(Array(50).fill(503))
    expect(upstream.fetches).toBe(1)
  })

  it('a hanging authorization server answers 503 once the discovery timeout elapses', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'hanging'
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const fetched = upstream.nextFetch()
    const reply = protectedResourceMetadata(baseUrl).then((r) => r.status)
    await fetched
    const settledBy = (ms: number) =>
      Promise.race([reply, realDelay(ms).then(() => 'pending' as const)])

    await vi.advanceTimersByTimeAsync(DISCOVERY_TIMEOUT_MS - 1)
    expect(await settledBy(100)).toBe('pending')
    await vi.advanceTimersByTimeAsync(1)
    expect(await settledBy(2000)).toBe(503)
  })

  it('a discovery that answers after the timeout is kept and used by the next request', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'slow'
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    const fetched = upstream.nextFetch()
    const timedOut = protectedResourceMetadata(baseUrl)
    await fetched
    await vi.advanceTimersByTimeAsync(DISCOVERY_TIMEOUT_MS)
    expect((await timedOut).status).toBe(503)
    await vi.advanceTimersByTimeAsync(SLOW_BY_MS)

    await expect
      .poll(async () => (await protectedResourceMetadata(baseUrl)).status, { timeout: 2000 })
      .toBe(200)
    expect(upstream.fetches).toBe(1)
  })

  it('a discovery request the authorization server never answers is cancelled, not left open', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'hanging'
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const controller = new AbortController()
      setTimeout(() => controller.abort(new DOMException('timed out', 'TimeoutError')), ms)
      return controller.signal
    })

    const fetched = upstream.nextFetch()
    const reply = protectedResourceMetadata(baseUrl)
    await fetched
    await vi.advanceTimersByTimeAsync(DISCOVERY_TIMEOUT_MS)
    expect((await reply).status).toBe(503)
    expect(upstream.open).toBe(1)
    await vi.advanceTimersByTimeAsync(DISCOVERY_RETRY_AFTER_MS)

    await expect.poll(() => upstream.open, { timeout: 2000 }).toBe(0)
  })

  it('a recovered authorization server is discovered again once the Retry-After period has passed', async () => {
    const { baseUrl, upstream } = await serve()
    vi.useFakeTimers({ toFake: ['Date'] })

    const failed = await protectedResourceMetadata(baseUrl)
    const retryAfterSeconds = Number(failed.headers.get('retry-after'))
    upstream.availability = 'up'
    const remembered = await protectedResourceMetadata(baseUrl)
    vi.setSystemTime(Date.now() + retryAfterSeconds * 1000)
    const recovered = await protectedResourceMetadata(baseUrl)

    expect(failed.status).toBe(503)
    expect(retryAfterSeconds).toBeGreaterThan(0)
    expect(remembered.status).toBe(503)
    expect(Number(remembered.headers.get('retry-after'))).toBeLessThanOrEqual(retryAfterSeconds)
    expect(recovered.status).toBe(200)
    expect((await recovered.json()).authorization_servers).toEqual([upstream.url])
    expect(upstream.fetches).toBe(2)
  })

  it('every route that needs the authorization server answers 503 temporarily_unavailable with Retry-After while it cannot be discovered or cannot answer introspection', async () => {
    const { baseUrl } = await serve()
    const routes: Record<string, () => Promise<Response>> = {
      'GET /.well-known/oauth-protected-resource/mcp': () => protectedResourceMetadata(baseUrl),
      'POST /mcp': () => postMcp(baseUrl, 'tools/list'),
      'POST /mcp/m2m/token': () => fetch(`${baseUrl}/mcp/m2m/token`, { method: 'POST' })
    }

    const answers: Record<string, unknown> = {}
    for (const [route, request] of Object.entries(routes)) {
      answers[route] = await unavailableAnswer(await request())
    }
    const discovered = await serve()
    discovered.upstream.availability = 'up'
    discovered.upstream.introspection = 'failing'
    answers['POST /mcp, introspection answering 503'] = await unavailableAnswer(
      await postMcp(discovered.baseUrl, 'tools/list')
    )
    await discovered.closeUpstream()
    answers['POST /mcp, authorization server unreachable after discovery'] =
      await unavailableAnswer(await postMcp(discovered.baseUrl, 'tools/list'))

    const unavailable = {
      status: 503,
      retryAfter: true,
      body: {
        error: 'temporarily_unavailable',
        error_description: 'The authorization server is unavailable.'
      }
    }
    expect(answers).toEqual(Object.fromEntries(Object.keys(answers).map((r) => [r, unavailable])))
  })

  it('an inactive introspection answer is an invalid token, answered 401 with the challenge', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'up'
    upstream.introspection = 'inactive'

    const reply = await postMcp(baseUrl, 'tools/list')

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/)
  })

  it("an introspection that rejects this server's client credentials answers 503, not a challenge, and logs the status, the error code and the refused credentials", async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'up'
    upstream.introspection = 'rejecting-client'
    const logged = vi.spyOn(logger, 'error')

    const reply = await postMcp(baseUrl, 'tools/list')

    expect(await unavailableAnswer(reply)).toMatchObject({ status: 503, retryAfter: true })
    expect(reply.headers.get('www-authenticate')).toBeNull()
    const messages = logged.mock.calls.map(([message]) => String(message))
    expect(messages).toContainEqual(
      expect.stringMatching(/HTTP 401 invalid_client.*refused this server's client credentials/)
    )
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/some-token|secret/)
  })

  it('an introspection answered 429 answers 503 carrying the upstream Retry-After', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'up'
    upstream.introspection = 'throttling'

    const reply = await postMcp(baseUrl, 'tools/list')

    expect(reply.status).toBe(503)
    expect(reply.headers.get('retry-after')).toBe('120')
  })

  it('an upstream Retry-After beyond the bound is answered as the bound', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'up'
    upstream.introspection = 'throttling'
    upstream.retryAfter = '86400'

    const reply = await postMcp(baseUrl, 'tools/list')

    expect(reply.headers.get('retry-after')).toBe(String(INTROSPECTION_RETRY_AFTER_MAX_MS / 1000))
  })

  it('a token whose introspection failed is accepted by the next request once the authorization server answers', async () => {
    const { baseUrl, upstream } = await serve()
    upstream.availability = 'up'
    upstream.introspection = 'failing'

    const failed = await postMcp(baseUrl, 'initialize', initializeParams)
    upstream.introspection = 'answering'
    const recovered = await postMcp(baseUrl, 'initialize', initializeParams)

    expect(failed.status).toBe(503)
    expect(failed.headers.get('retry-after')).toBe(String(DISCOVERY_RETRY_AFTER_MS / 1000))
    expect(recovered.status).toBe(200)
  })

  it('the error OAuthService throws while the authorization server cannot be discovered is exported from the oauth2 subpath', async () => {
    const upstream = await startUpstream()
    const oauth = new oauth2.OAuthService({
      authServerUrl: upstream.url,
      clientId: 'bookshelf-server',
      clientSecret: 'secret',
      redirectUri: 'http://127.0.0.1/oauth/callback',
      scopes: 'books:read'
    })

    await expect(oauth.getConfig()).rejects.toBeInstanceOf(
      oauth2.AuthorizationServerUnavailableError
    )
  })
})
