/**
 * Token validation on the HTTP transport
 *
 * A token is accepted only when its introspection names this resource in
 * `aud` (RFC 8707) and, when it names an issuer, the issuer discovered at
 * `oauth.authServerUrl`, which Protected Resource Metadata advertises. An
 * introspection response without `iss`, which RFC 7662 allows, is judged by
 * its audience alone (the authorization record). Without the issuer check, a token another
 * authorization server issued for this resource was accepted whenever the
 * configured one vouched for it.
 *
 * An introspection result is cached for `INTROSPECTION_CACHE_TTL_MS`, and no
 * longer than the token's `exp`. Without the `exp` bound, a token was
 * accepted for up to the cache lifetime after it expired.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

import { INTROSPECTION_CACHE_TTL_MS } from '#src/oauth2/service.js'

import {
  bearer,
  postRpc,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

const initializeParams = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
}

let served: ServedOAuthHttpServer | null = null

afterEach(async () => {
  vi.useRealTimers()
  await served?.close()
  served = null
})

describe('token validation on the HTTP transport', () => {
  it('a token whose issuer is not the configured authorization server is refused', async () => {
    served = await serveOAuthHttpServer()
    const token = served.authServer.issueToken('books:read', {
      iss: 'https://library.example.com'
    })

    const reply = await postRpc(
      `${served.baseUrl}/mcp`,
      'initialize',
      initializeParams,
      bearer(token)
    )

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toMatch(
      /^Bearer error="invalid_token", resource_metadata="/
    )
  })

  it('a token issued for another resource is refused', async () => {
    served = await serveOAuthHttpServer()
    const token = served.authServer.issueToken('books:read', {
      aud: 'https://library.example.com/mcp'
    })

    const reply = await postRpc(
      `${served.baseUrl}/mcp`,
      'initialize',
      initializeParams,
      bearer(token)
    )

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toMatch(
      /^Bearer error="invalid_token", resource_metadata="/
    )
  })

  it('a token whose introspection names no issuer is judged by its audience alone', async () => {
    served = await serveOAuthHttpServer()
    const token = served.authServer.issueToken('books:read', { iss: null })

    const reply = await postRpc(
      `${served.baseUrl}/mcp`,
      'initialize',
      initializeParams,
      bearer(token)
    )

    expect(reply.status).toBe(200)
    expect(await reply.text()).toContain('"protocolVersion"')
  })

  it('a token naming the discovered issuer for this resource is accepted', async () => {
    served = await serveOAuthHttpServer()
    const token = served.authServer.issueToken('books:read')

    const reply = await postRpc(
      `${served.baseUrl}/mcp`,
      'initialize',
      initializeParams,
      bearer(token)
    )

    expect(reply.status).toBe(200)
    expect(await reply.text()).toContain('"protocolVersion"')
  })

  it('a cached token is refused once its exp has passed', async () => {
    served = await serveOAuthHttpServer()
    vi.useFakeTimers({ toFake: ['Date'] })
    const exp = Math.floor(Date.now() / 1000) + 10
    const token = served.authServer.issueToken('books:read', { exp })
    const initialize = () =>
      postRpc(`${served!.baseUrl}/mcp`, 'initialize', initializeParams, bearer(token))

    const beforeExp = await initialize()
    vi.setSystemTime(exp * 1000)
    const atExp = await initialize()

    expect(beforeExp.status).toBe(200)
    expect(atExp.status).toBe(401)
  })

  it.each([
    ['without exp', undefined],
    ['expiring in an hour', 3600]
  ])(
    'a token %s revoked at the authorization server is refused once the cache lifetime has passed',
    async (_label, expiresIn) => {
      served = await serveOAuthHttpServer()
      vi.useFakeTimers({ toFake: ['Date'] })
      const exp = expiresIn === undefined ? undefined : Math.floor(Date.now() / 1000) + expiresIn
      const token = served.authServer.issueToken('books:read', { exp })
      const initialize = () =>
        postRpc(`${served!.baseUrl}/mcp`, 'initialize', initializeParams, bearer(token))
      const cachedAt = Date.now()

      const beforeRevocation = await initialize()
      served.authServer.revoke(token)
      vi.setSystemTime(cachedAt + INTROSPECTION_CACHE_TTL_MS - 1)
      const withinLifetime = await initialize()
      vi.setSystemTime(cachedAt + INTROSPECTION_CACHE_TTL_MS)
      const afterLifetime = await initialize()

      expect(beforeRevocation.status).toBe(200)
      expect(withinLifetime.status).toBe(200)
      expect(afterLifetime.status).toBe(401)
    }
  )
})
