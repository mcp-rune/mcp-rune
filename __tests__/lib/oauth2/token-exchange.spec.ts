/**
 * RFC 8693 token exchange for the backend's audience
 *
 * `OAuthService.backendToken` exchanges the token a client presented for one
 * issued for the backend, at the authorization server this server discovers,
 * and caches it by principal and the client token's digest. The contract
 * here: the target is the backend's, never this server however its resource
 * or audience is spelled; only a bearer access token is accepted from the
 * exchange; and no token, the client's or the backend's, is ever a key of the
 * cache.
 */

import { HttpServer } from '#src/mcp/http-server.js'
import { OAuthService } from '#src/oauth2/service.js'
import { BackendTokenExchangeError } from '#src/oauth2/token-exchange.js'
import { configureLogging } from '#src/runtime/logger.js'

import {
  ACCESS_TOKEN_TYPE,
  type AuthorizationServerStub,
  startAuthorizationServerStub,
  TOKEN_EXCHANGE_GRANT
} from '../../__fixtures__/authorization-server-stub.js'

configureLogging({ level: 'error' })

const MCP_RESOURCE = 'http://localhost:3000/mcp'
const BACKEND_RESOURCE = 'https://api.bookshelf.example/'

function service(options: Partial<ConstructorParameters<typeof OAuthService>[0]> = {}) {
  return new OAuthService({
    authServerUrl: 'http://127.0.0.1:1',
    clientId: 'bookshelf-server',
    clientSecret: 'secret',
    redirectUri: 'http://localhost:3000/oauth/callback',
    ...options
  })
}

describe('token exchange for the backend', () => {
  let authServer: AuthorizationServerStub | null = null

  afterEach(async () => {
    await authServer?.close()
    authServer = null
  })

  async function exchanging(): Promise<{
    oauth: OAuthService
    authServer: AuthorizationServerStub
  }> {
    authServer = await startAuthorizationServerStub(MCP_RESOURCE, { backends: [BACKEND_RESOURCE] })
    authServer.registerClient('bookshelf-server', 'secret', 'books:read', [TOKEN_EXCHANGE_GRANT])
    const oauth = service({
      authServerUrl: authServer.url,
      resourceUri: MCP_RESOURCE,
      backend: { resource: BACKEND_RESOURCE }
    })
    return { oauth, authServer }
  }

  it.each([
    { resourceUri: MCP_RESOURCE, backend: { resource: MCP_RESOURCE } },
    { resourceUri: MCP_RESOURCE, backend: { resource: 'http://localhost:3000/mcp/' } },
    { resourceUri: MCP_RESOURCE, backend: { resource: 'HTTP://LOCALHOST:3000/mcp' } },
    {
      resourceUri: 'https://mcp.example/mcp',
      backend: { resource: 'https://mcp.example:443/mcp' }
    },
    { resourceUri: MCP_RESOURCE, backend: { audience: MCP_RESOURCE } },
    { resourceUri: MCP_RESOURCE, backend: { audience: 'http://Localhost:3000/mcp/' } },
    { resourceUri: MCP_RESOURCE, backend: { audience: 'bookshelf-server' } },
    { backend: { audience: 'bookshelf-server' } }
  ])(
    'a backend that identifies this server, however it is spelled, is refused at construction (%j)',
    (options) => {
      expect(() => service(options)).toThrow('identifies this server')
    }
  )

  it.each([{ resource: 'http://localhost:3000/mcp/' }, { audience: 'HTTP://localhost:3000/mcp' }])(
    'a backend that identifies the resource HttpServer injects is refused at construction (%j)',
    (backend) => {
      const injected = service({ backend })
      expect(
        () =>
          new HttpServer({
            port: 3000,
            baseUrl: 'http://localhost:3000',
            oauth: injected,
            mcp: {
              name: 'bookshelf',
              createServer: () => {
                throw new Error('not built')
              }
            }
          })
      ).toThrow('identifies this server')
    }
  )

  it.each([
    { resource: 'http://localhost:3000/api' },
    { resource: 'http://localhost:3001/mcp' },
    { audience: 'bookshelf-api' }
  ])('a backend on another resource or audience is accepted (%j)', (backend) => {
    expect(service({ resourceUri: MCP_RESOURCE, backend }).backend).toEqual(backend)
  })

  it('a backend naming neither a resource nor an audience, or a resource that is not an absolute URI, is refused at construction', () => {
    expect(() => service({ backend: {} })).toThrow(
      'The backend option names neither a resource nor an audience'
    )
    expect(() => service({ backend: { resource: 'api/books' } })).toThrow(
      'RFC 8707: resourceUri must be an absolute URI'
    )
  })

  it.each([
    { issued_token_type: 'urn:ietf:params:oauth:token-type:refresh_token' },
    { issued_token_type: 'urn:ietf:params:oauth:token-type:id_token' },
    { token_type: 'N_A' },
    { token_type: 'DPoP' }
  ])('an exchange response that is not a bearer access token is refused (%j)', async (fields) => {
    const { oauth, authServer } = await exchanging()
    authServer.answerNextExchangeWith(fields)
    const subjectToken = authServer.issueToken('books:read', { sub: 'ada' })

    const exchange = oauth.backendToken(subjectToken, 'sub:ada')

    await expect(exchange).rejects.toBeInstanceOf(BackendTokenExchangeError)
    await expect(exchange).rejects.toMatchObject({ error: 'invalid_response' })
  })

  it('a bearer access token is accepted whatever the case of its token type', async () => {
    const { oauth, authServer } = await exchanging()
    authServer.answerNextExchangeWith({
      token_type: 'bearer',
      issued_token_type: ACCESS_TOKEN_TYPE
    })
    const subjectToken = authServer.issueToken('books:read', { sub: 'ada' })

    const backendToken = await oauth.backendToken(subjectToken, 'sub:ada')

    expect(backendToken).not.toBe(subjectToken)
  })

  it('the cache never holds a token in its keys', async () => {
    // Guards a property, not a behaviour: a raw token held as a map key is a
    // credential in every heap snapshot.
    const { oauth, authServer } = await exchanging()
    const subjectToken = authServer.issueToken('books:read', { sub: 'ada' })

    const backendToken = await oauth.backendToken(subjectToken, 'sub:ada')

    const keys = [...oauth['_backendTokens'].keys()]
    expect(keys).toHaveLength(1)
    for (const key of keys) {
      expect(key).not.toContain(subjectToken)
      expect(key).not.toContain(backendToken)
    }
  })
})
