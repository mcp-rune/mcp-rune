/**
 * The server issues no access token
 *
 * In OAuth mode `HttpServer` validates tokens an authorization server issued;
 * it never hands one out. A route that answered any caller with a token the
 * server obtained with its own client credentials gave every caller who could
 * reach the server a token that passed introspection. A client without a user
 * obtains its token at the authorization server with its own credentials.
 *
 * This test runs a real `HttpServer` on an HTTP listener, with an
 * `OAuthService` stand-in that would hand out a token if asked.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { HttpServer } from '#src/mcp/http-server.js'
import type { OAuthService } from '#src/oauth2/service.js'

describe('the server issues no access token', () => {
  let listener: http.Server
  let baseUrl: string
  let getClientCredentialsToken: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    getClientCredentialsToken = vi.fn(async () => ({
      access_token: 'server-client-token',
      token_type: 'Bearer',
      expires_in: 3600
    }))
    const oauth = {
      authServerUrl: 'https://identity.example.com',
      scopes: 'books:read',
      resourceUri: null as string | null,
      applyDefaultResourceUri(uri: string) {
        this.resourceUri ??= uri
      },
      introspectToken: vi.fn(async () => ({ active: false })),
      getClientCredentialsToken
    } as unknown as OAuthService
    listener = await new Promise<http.Server>((resolve) => {
      const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
    })
    baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
    const httpServer = new HttpServer({
      port: 0,
      baseUrl,
      oauth,
      mcp: { name: 'bookshelf', createServer: vi.fn() }
    })
    listener.on('request', httpServer.app)
  })

  afterEach(async () => {
    listener.closeAllConnections()
    await new Promise<void>((resolve) => listener.close(() => resolve()))
  })

  it('an unauthenticated caller cannot obtain a token from the server', async () => {
    const reply = await fetch(`${baseUrl}/mcp/m2m/token`, { method: 'POST' })

    expect(reply.status).toBe(404)
    expect(await reply.text()).not.toContain('server-client-token')
    expect(getClientCredentialsToken).not.toHaveBeenCalled()
  })
})
