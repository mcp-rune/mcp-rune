/**
 * Token validation on the HTTP transport
 *
 * A token is accepted only when its introspection names this resource in
 * `aud` (RFC 8707) and, when it names an issuer, the issuer discovered at
 * `oauth.authServerUrl`, which Protected Resource Metadata advertises. An
 * introspection response without `iss`, which RFC 7662 allows, is judged by
 * its audience alone (ADR 0019). Without the issuer check, a token another
 * authorization server issued for this resource was accepted whenever the
 * configured one vouched for it.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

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
    expect(reply.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/)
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
    expect(reply.headers.get('www-authenticate')).toMatch(/^Bearer resource_metadata="/)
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
    expect(reply.headers.get('mcp-session-id')).toEqual(expect.any(String))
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
    expect(reply.headers.get('mcp-session-id')).toEqual(expect.any(String))
  })
})
