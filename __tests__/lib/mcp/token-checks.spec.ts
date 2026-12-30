/**
 * How the HTTP transport reads the token a client presents
 *
 * The authentication scheme is matched without regard to case (RFC 9110
 * §11.1), so `bearer` is `Bearer`. A token the authorization server does not
 * vouch for is refused with 401 and `error="invalid_token"` (RFC 6750 §3.1),
 * while a request with no token is challenged without an error code. In
 * production the authorization server must be reached over HTTPS, so a
 * server configured with a plain-HTTP one is refused at construction.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners.
 */

import { HttpServer } from '#src/mcp/http-server.js'
import { OAuthService } from '#src/oauth2/service.js'

import {
  postRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

const initializeParams = {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
}

describe('token checks on the HTTP transport', () => {
  let server: ServedOAuthHttpServer | null = null

  afterEach(async () => {
    await server?.close()
    server = null
  })

  it('a lowercase bearer scheme is accepted', async () => {
    server = await serveOAuthHttpServer()
    const token = server.authServer.issueToken('books:read')

    const reply = await postRpc(`${server.baseUrl}/mcp`, 'initialize', initializeParams, {
      authorization: `bearer ${token}`
    })

    expect(reply.status).toBe(200)
    const [message] = await rpcMessages(reply)
    expect(message).toHaveProperty('result.serverInfo.name', 'bookshelf')
  })

  it('a 401 for an invalid token names invalid_token', async () => {
    server = await serveOAuthHttpServer()

    const invalid = await postRpc(`${server.baseUrl}/mcp`, 'initialize', initializeParams, {
      authorization: 'Bearer not-a-token-the-authorization-server-issued'
    })
    const absent = await postRpc(`${server.baseUrl}/mcp`, 'initialize', initializeParams)

    expect(invalid.status).toBe(401)
    expect(invalid.headers.get('www-authenticate')).toMatch(/^Bearer error="invalid_token", /)
    expect(absent.status).toBe(401)
    expect(absent.headers.get('www-authenticate')).not.toMatch(/error=/)
  })

  const construct = (
    authServerUrl: string,
    options: { allowPlainHttpAuthorizationServer?: boolean } = {}
  ): HttpServer =>
    new HttpServer({
      port: 0,
      baseUrl: 'https://mcp.bookshelf.example',
      isProduction: true,
      ...options,
      oauth: new OAuthService({
        authServerUrl,
        clientId: 'bookshelf-server',
        clientSecret: 'secret',
        redirectUri: 'https://mcp.bookshelf.example/oauth/callback',
        backend: { audience: 'bookshelf-api' }
      }),
      mcp: { name: 'bookshelf', createServer: vi.fn() }
    })

  it('in production an authorization server reached over plain HTTP is refused', () => {
    expect(() => construct('http://auth.bookshelf.example')).toThrow(/HTTPS/)
    expect(() => construct('https://auth.bookshelf.example')).not.toThrow()
  })

  it('the refusal of a plain-HTTP authorization server names the option that allows it and no environment variable', () => {
    expect(() => construct('http://auth.bookshelf.example')).toThrow(
      /https:\/\/ authServerUrl.*allowPlainHttpAuthorizationServer/
    )
    expect(() => construct('http://auth.bookshelf.example')).not.toThrow(/AUTH_SERVER_URL/)
  })

  it('in production a deployer that allows a plain-HTTP authorization server keeps the production defaults', async () => {
    const server = construct('http://auth.bookshelf.example', {
      allowPlainHttpAuthorizationServer: true
    })
    const listener = server.app.listen(0, '127.0.0.1')
    await new Promise((resolve) => listener.once('listening', resolve))
    const { port } = listener.address() as { port: number }

    const reply = await fetch(`http://127.0.0.1:${port}/health`)

    expect(reply.headers.get('strict-transport-security')).toMatch(/max-age/)
    await new Promise((resolve) => listener.close(resolve))
  })
})
