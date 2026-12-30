/**
 * OAuth Router Tests
 *
 * Verifies OAuth route handlers: metadata proxying, token exchange, DCR,
 * callback handling, and authorization redirect.
 *
 * Express middleware pipeline:
 *   1. request-id middleware: sets req.requestId and X-Request-ID response header
 *   2. request-logger middleware: emits one `← METHOD path STATUS (...)` line on res.finish
 *   3. Route handlers (this file): handle OAuth proxy logic via the oauthAxios instance,
 *      which auto-emits `→` upstream lines through its interceptor.
 */

// Define mocks using vi.hoisted()
const { mockAxios, mockLogger } = vi.hoisted(() => ({
  mockAxios: {
    get: vi.fn(),
    post: vi.fn()
  },
  mockLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

// Mock the OAuth-instrumented axios instance used by the router for upstream calls.
vi.mock('#src/oauth2/oauth-axios.js', () => ({
  oauthAxios: mockAxios
}))

// Mock logger
vi.mock('#src/runtime/logger.js', () => mockLogger)

import * as logger from '#src/runtime/logger.js'

import {
  buildResourceMetadataUrl,
  createOAuthRouter,
  extractBearerToken,
  sendUnauthorized
} from '../../../../src/mcp/middleware/oauth-router.js'

describe('lib/mcp/middleware/oauth-router', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('extractBearerToken', () => {
    it('should extract token from valid Bearer authorization header', () => {
      const req = {
        headers: { authorization: 'Bearer abc123token' }
      }
      expect(extractBearerToken(req)).toBe('abc123token')
    })

    it('should return null when no authorization header', () => {
      const req = { headers: {} }
      expect(extractBearerToken(req)).toBeNull()
    })

    it('should return null when authorization header is undefined', () => {
      const req = { headers: { authorization: undefined } }
      expect(extractBearerToken(req)).toBeNull()
    })

    it('should return null when authorization header does not start with Bearer', () => {
      const req = { headers: { authorization: 'Basic abc123' } }
      expect(extractBearerToken(req)).toBeNull()
    })

    // RFC 9110 §11.1: the authentication scheme is case-insensitive.
    it('should extract the token whatever the case of the Bearer scheme', () => {
      for (const scheme of ['bearer', 'BEARER', 'bEaReR']) {
        expect(extractBearerToken({ headers: { authorization: `${scheme} abc123` } })).toBe(
          'abc123'
        )
      }
    })

    it('should handle token with special characters', () => {
      const req = {
        headers: {
          authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'
        }
      }
      expect(extractBearerToken(req)).toBe(
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0'
      )
    })

    it('should return empty string when only "Bearer " is provided', () => {
      const req = { headers: { authorization: 'Bearer ' } }
      expect(extractBearerToken(req)).toBe('')
    })
  })

  describe('buildResourceMetadataUrl', () => {
    it('should build RFC 9728 compliant URL for base path', () => {
      const result = buildResourceMetadataUrl('https://example.com')
      expect(result).toBe('https://example.com/.well-known/oauth-protected-resource/')
    })

    it('should build RFC 9728 compliant URL with path prefix', () => {
      const result = buildResourceMetadataUrl('https://example.com/my-mcp-server/mcp')
      expect(result).toBe(
        'https://example.com/.well-known/oauth-protected-resource/my-mcp-server/mcp'
      )
    })

    it('should handle URL with port', () => {
      const result = buildResourceMetadataUrl('http://localhost:3000/mcp')
      expect(result).toBe('http://localhost:3000/.well-known/oauth-protected-resource/mcp')
    })

    it('should handle URL with trailing slash', () => {
      const result = buildResourceMetadataUrl('https://example.com/api/')
      expect(result).toBe('https://example.com/.well-known/oauth-protected-resource/api/')
    })

    it('should preserve protocol (http vs https)', () => {
      const httpResult = buildResourceMetadataUrl('http://example.com/mcp')
      expect(httpResult).toBe('http://example.com/.well-known/oauth-protected-resource/mcp')

      const httpsResult = buildResourceMetadataUrl('https://example.com/mcp')
      expect(httpsResult).toBe('https://example.com/.well-known/oauth-protected-resource/mcp')
    })
  })

  describe('sendUnauthorized', () => {
    let mockRes

    beforeEach(() => {
      mockRes = {
        setHeader: vi.fn(),
        status: vi.fn().mockReturnThis(),
        json: vi.fn()
      }
    })

    it('should set WWW-Authenticate header with resource_metadata URL', () => {
      sendUnauthorized(mockRes, 'https://example.com/mcp')

      expect(mockRes.setHeader).toHaveBeenCalledWith(
        'WWW-Authenticate',
        'Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp"'
      )
    })

    it('should return 401 status', () => {
      sendUnauthorized(mockRes, 'https://example.com/mcp')

      expect(mockRes.status).toHaveBeenCalledWith(401)
    })

    it('should return JSON error response', () => {
      sendUnauthorized(mockRes, 'https://example.com/mcp')

      expect(mockRes.json).toHaveBeenCalledWith({
        error: 'unauthorized',
        error_description:
          'Authentication required. See WWW-Authenticate header for authorization server details.'
      })
    })

    // RFC 9728 §3.3: the metadata a challenge points at names, as its
    // resource, the URL the client connected to; under a path prefix that
    // may be the base path itself.
    it('points at the metadata of the resource it is given, path prefix included', () => {
      sendUnauthorized(mockRes, 'https://example.com/my-mcp-server')
      sendUnauthorized(mockRes, 'https://example.com/my-mcp-server/mcp')

      expect(mockRes.setHeader.mock.calls.map(([, value]) => value)).toEqual([
        'Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource/my-mcp-server"',
        'Bearer resource_metadata="https://example.com/.well-known/oauth-protected-resource/my-mcp-server/mcp"'
      ])
    })

    it('names invalid_token when the request presented a token that is not active', () => {
      sendUnauthorized(mockRes, 'https://example.com/mcp', [], { invalidToken: true })

      expect(mockRes.setHeader).toHaveBeenCalledWith(
        'WWW-Authenticate',
        'Bearer error="invalid_token", resource_metadata="https://example.com/.well-known/oauth-protected-resource/mcp"'
      )
      expect(mockRes.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'invalid_token' }))
    })
  })

  describe('createOAuthRouter', () => {
    let mockOauth
    let router
    let mockReq
    let mockRes
    let mockNext

    beforeEach(() => {
      mockOauth = {
        authServerUrl: 'https://identity.example.com',
        scopes: 'read',
        // HttpServer normally injects this; tests construct the router
        // directly so they must set it themselves. See the
        // `requires oauth.resourceUri` describe block below.
        resourceUri: 'https://mcp.example.com/mcp',
        // The proxies forward to the endpoints the discovered metadata advertises.
        getConfig: vi.fn().mockResolvedValue({
          serverMetadata: () => ({
            issuer: 'https://identity.example.com',
            authorization_endpoint: 'https://identity.example.com/oauth/authorize',
            token_endpoint: 'https://identity.example.com/oauth/token',
            registration_endpoint: 'https://identity.example.com/oauth/register'
          })
        })
      }

      router = createOAuthRouter({
        oauth: mockOauth,
        mcpName: 'test-mcp'
      })

      mockRes = {
        json: vi.fn(),
        setHeader: vi.fn(),
        status: vi.fn().mockReturnThis(),
        send: vi.fn(),
        redirect: vi.fn()
      }

      mockNext = vi.fn()
    })

    it('should return an Express router', () => {
      expect(router).toBeDefined()
      expect(typeof router).toBe('function')
    })

    // The router has no fallback for resourceUri anymore — single source of
    // truth lives on OAuthService. Throwing at router-construction time
    // surfaces the misconfiguration loudly instead of letting it manifest as
    // a silent audience-check bypass at runtime.
    it('should throw when oauth.resourceUri is not set', () => {
      expect(() =>
        createOAuthRouter({
          oauth: { ...mockOauth, resourceUri: null },
          mcpName: 'test-mcp'
        })
      ).toThrow(/oauth\.resourceUri/)
    })

    describe('GET /.well-known/oauth-protected-resource', () => {
      it('should return resource metadata', async () => {
        const handler = findRouteHandler(router, 'get', '/.well-known/oauth-protected-resource')
        mockReq = {}

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.json).toHaveBeenCalledWith({
          resource: 'https://mcp.example.com/mcp',
          authorization_servers: ['https://identity.example.com'],
          scopes_supported: ['read']
        })
      })

      // RFC 9728 §3.1: path-inserted form is the canonical metadata URL for a
      // resource with a non-root path. The server must serve it so that strict
      // clients following the `resource_metadata` parameter in WWW-Authenticate
      // do not 404. See `docs/oauth2-discovery-flow.md`.
      it('should also serve the RFC 9728 §3.1 path-inserted form at /.well-known/oauth-protected-resource/mcp', async () => {
        const handler = findRouteHandler(router, 'get', '/.well-known/oauth-protected-resource/mcp')
        mockReq = {}

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.json).toHaveBeenCalledWith({
          resource: 'https://mcp.example.com/mcp',
          authorization_servers: ['https://identity.example.com'],
          scopes_supported: ['read']
        })
      })

      // RFC 9728 §2: scopes_supported is the resource-scoped scope catalog.
      // Without it, clients fall back to the AS-wide scopes_supported and may
      // request scopes this resource doesn't accept, which the authorization
      // server answers with spurious `invalid_scope` errors.
      it('should expose oauth.scopes as scopes_supported, splitting on whitespace', async () => {
        const multiScopeRouter = createOAuthRouter({
          oauth: { ...mockOauth, scopes: 'read write' },
          mcpName: 'test-mcp'
        })
        const handler = findRouteHandler(
          multiScopeRouter,
          'get',
          '/.well-known/oauth-protected-resource'
        )

        await handler({}, mockRes, mockNext)

        expect(mockRes.json).toHaveBeenCalledWith(
          expect.objectContaining({ scopes_supported: ['read', 'write'] })
        )
      })

      // When mounted under a path prefix, .well-known URIs cannot be served
      // by the framework (they are origin-scoped per RFC 9728 §3.1) and the
      // upstream reverse proxy owns them. Skipping registration avoids dead,
      // wrong-location endpoints inside the prefix.
      it('should not register PRM routes when serveProtectedResourceMetadata is false', () => {
        const skipRouter = createOAuthRouter({
          oauth: mockOauth,
          mcpName: 'test-mcp',
          serveProtectedResourceMetadata: false
        })

        expect(() =>
          findRouteHandler(skipRouter, 'get', '/.well-known/oauth-protected-resource')
        ).toThrow(/Route not found/)
        expect(() =>
          findRouteHandler(skipRouter, 'get', '/.well-known/oauth-protected-resource/mcp')
        ).toThrow(/Route not found/)
      })

      it('should still register other OAuth routes when serveProtectedResourceMetadata is false', () => {
        const skipRouter = createOAuthRouter({
          oauth: mockOauth,
          mcpName: 'test-mcp',
          serveProtectedResourceMetadata: false
        })

        // These are not origin-scoped; the framework should keep serving them.
        expect(findRouteHandler(skipRouter, 'post', '/oauth/token')).toBeDefined()
      })
    })

    describe('GET /oauth/callback', () => {
      it('should show success page when no error', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/callback')
        mockReq = { query: {} }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.send).toHaveBeenCalledWith(
          expect.stringContaining('Authentication Successful')
        )
        expect(logger.info).toHaveBeenCalledWith('OAuth2 callback successful', {
          service: 'test-mcp'
        })
      })

      it('should show error page when error in query', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/callback')
        mockReq = {
          query: {
            error: 'access_denied',
            error_description: 'User denied access'
          }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(400)
        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('Authentication Failed'))
        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('User denied access'))
        expect(logger.error).toHaveBeenCalled()
      })

      it('should show error code when no description provided', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/callback')
        mockReq = {
          query: { error: 'server_error' }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.send).toHaveBeenCalledWith(expect.stringContaining('server_error'))
      })
    })

    describe('GET /oauth/authorize', () => {
      it('should redirect to authorization server with query params', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/authorize')
        mockReq = {
          query: {
            client_id: 'my-client',
            redirect_uri: 'https://app.example.com/callback',
            response_type: 'code',
            scope: 'read write'
          }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.redirect).toHaveBeenCalledWith(
          expect.stringContaining('https://identity.example.com/oauth/authorize')
        )
        expect(mockRes.redirect).toHaveBeenCalledWith(
          expect.stringContaining('client_id=my-client')
        )
        expect(mockRes.redirect).toHaveBeenCalledWith(expect.stringContaining('response_type=code'))
        expect(logger.info).toHaveBeenCalledWith(
          'Redirecting OAuth authorize to authorization server',
          expect.objectContaining({ clientId: 'my-client' })
        )
      })

      // RFC 8707 §2: the proxy injects the canonical resource URI so AS-issued
      // tokens are audience-bound to this resource. Without this, tokens carry
      // no `aud` and fail the audience check at introspection.
      it('should inject RFC 8707 resource parameter pointing at the resource URI', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/authorize')
        mockReq = {
          query: { client_id: 'my-client', response_type: 'code' }
        }

        await handler(mockReq, mockRes, mockNext)

        const redirectedTo = mockRes.redirect.mock.calls[0][0] as string
        const params = new URL(redirectedTo).searchParams
        expect(params.get('resource')).toBe('https://mcp.example.com/mcp')
      })

      it('should overwrite a client-supplied resource with the canonical one', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/authorize')
        mockReq = {
          query: {
            client_id: 'my-client',
            response_type: 'code',
            resource: 'https://attacker.example.com/api'
          }
        }

        await handler(mockReq, mockRes, mockNext)

        const redirectedTo = mockRes.redirect.mock.calls[0][0] as string
        const params = new URL(redirectedTo).searchParams
        expect(params.get('resource')).toBe('https://mcp.example.com/mcp')
      })

      // The router has no resourceUri knob of its own anymore — overrides flow
      // through OAuthService.resourceUri so introspection's audience check
      // matches the value injected on /authorize and /token. Without this
      // single source of truth the proxy could inject an audience the server
      // then silently refuses.
      it('should use oauth.resourceUri verbatim when set to a non-default value', async () => {
        const customRouter = createOAuthRouter({
          oauth: { ...mockOauth, resourceUri: 'https://mcp.example.com/api/v2/mcp' },
          mcpName: 'test-mcp'
        })
        const handler = findRouteHandler(customRouter, 'get', '/oauth/authorize')

        await handler({ query: { client_id: 'c', response_type: 'code' } }, mockRes, mockNext)

        const redirectedTo = mockRes.redirect.mock.calls[0][0] as string
        expect(new URL(redirectedTo).searchParams.get('resource')).toBe(
          'https://mcp.example.com/api/v2/mcp'
        )
      })

      it('should reject response_type=token (OAuth 2.1 implicit grant removed)', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/authorize')
        mockReq = {
          query: { response_type: 'token', client_id: 'my-client' }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(400)
        expect(mockRes.json).toHaveBeenCalledWith({
          error: 'unsupported_response_type',
          error_description: 'Only response_type=code is supported (OAuth 2.1)'
        })
        expect(mockRes.redirect).not.toHaveBeenCalled()
      })

      it('should reject hybrid response types (OAuth 2.1)', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/authorize')
        mockReq = {
          query: { response_type: 'code id_token', client_id: 'my-client' }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(400)
        expect(mockRes.json).toHaveBeenCalledWith(
          expect.objectContaining({ error: 'unsupported_response_type' })
        )
      })

      it('should pass through when response_type is absent', async () => {
        const handler = findRouteHandler(router, 'get', '/oauth/authorize')
        mockReq = {
          query: { client_id: 'my-client', scope: 'read' }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.redirect).toHaveBeenCalledWith(
          expect.stringContaining('https://identity.example.com/oauth/authorize')
        )
      })
    })

    describe('POST /oauth/token', () => {
      it('should proxy token request to authorization server', async () => {
        mockAxios.post.mockResolvedValue({
          data: {
            access_token: 'new-token',
            token_type: 'Bearer',
            expires_in: 3600
          }
        })

        const handler = findRouteHandler(router, 'post', '/oauth/token')
        mockReq = {
          body: {
            grant_type: 'authorization_code',
            code: 'auth-code'
          },
          headers: {
            'content-type': 'application/x-www-form-urlencoded'
          }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockAxios.post).toHaveBeenCalledWith(
          'https://identity.example.com/oauth/token',
          expect.objectContaining({
            grant_type: 'authorization_code',
            code: 'auth-code',
            resource: 'https://mcp.example.com/mcp'
          }),
          expect.objectContaining({
            headers: expect.objectContaining({
              'Content-Type': 'application/x-www-form-urlencoded'
            })
          })
        )

        expect(mockRes.json).toHaveBeenCalledWith({
          access_token: 'new-token',
          token_type: 'Bearer',
          expires_in: 3600
        })
      })

      // RFC 8707 §2.2: belt-and-braces alongside the /authorize injection so
      // refresh_token grants (which never hit /authorize) also produce
      // audience-bound access tokens.
      it('should inject RFC 8707 resource on refresh_token grants', async () => {
        mockAxios.post.mockResolvedValue({ data: { access_token: 'token' } })

        const handler = findRouteHandler(router, 'post', '/oauth/token')
        mockReq = {
          body: { grant_type: 'refresh_token', refresh_token: 'rt-1' },
          headers: { 'content-type': 'application/x-www-form-urlencoded' }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockAxios.post).toHaveBeenCalledWith(
          'https://identity.example.com/oauth/token',
          expect.objectContaining({
            grant_type: 'refresh_token',
            resource: 'https://mcp.example.com/mcp'
          }),
          expect.anything()
        )
      })

      it('should overwrite a client-supplied resource with the canonical one', async () => {
        mockAxios.post.mockResolvedValue({ data: { access_token: 'token' } })

        const handler = findRouteHandler(router, 'post', '/oauth/token')
        mockReq = {
          body: {
            grant_type: 'authorization_code',
            code: 'c',
            resource: 'https://attacker.example.com/api'
          },
          headers: {}
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockAxios.post).toHaveBeenCalledWith(
          'https://identity.example.com/oauth/token',
          expect.objectContaining({ resource: 'https://mcp.example.com/mcp' }),
          expect.anything()
        )
      })

      it('should forward authorization header if present', async () => {
        mockAxios.post.mockResolvedValue({ data: { access_token: 'token' } })

        const handler = findRouteHandler(router, 'post', '/oauth/token')
        mockReq = {
          body: { grant_type: 'client_credentials' },
          headers: {
            'content-type': 'application/json',
            authorization: 'Basic Y2xpZW50OnNlY3JldA=='
          }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockAxios.post).toHaveBeenCalledWith(
          'https://identity.example.com/oauth/token',
          expect.objectContaining({
            grant_type: 'client_credentials',
            resource: 'https://mcp.example.com/mcp'
          }),
          expect.objectContaining({
            headers: expect.objectContaining({
              Authorization: 'Basic Y2xpZW50OnNlY3JldA=='
            })
          })
        )
      })

      it('should forward error status from authorization server', async () => {
        mockAxios.post.mockRejectedValue({
          response: {
            status: 400,
            data: { error: 'invalid_grant', error_description: 'Code expired' }
          }
        })

        const handler = findRouteHandler(router, 'post', '/oauth/token')
        mockReq = {
          body: { grant_type: 'authorization_code', code: 'expired-code' },
          headers: {}
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(400)
        expect(mockRes.json).toHaveBeenCalledWith({
          error: 'invalid_grant',
          error_description: 'Code expired'
        })
      })

      it('should return 500 for network errors', async () => {
        mockAxios.post.mockRejectedValue(new Error('Network error'))

        const handler = findRouteHandler(router, 'post', '/oauth/token')
        mockReq = {
          body: { grant_type: 'authorization_code' },
          headers: {}
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(500)
        expect(mockRes.json).toHaveBeenCalledWith({ error: 'server_error' })
      })
    })

    describe('advertised endpoints over plain HTTP', () => {
      const plainHttpRouter = (allowPlainHttpEndpoints?: boolean) =>
        createOAuthRouter({
          oauth: {
            ...mockOauth,
            getConfig: vi.fn().mockResolvedValue({
              serverMetadata: () => ({
                issuer: 'https://identity.example.com',
                authorization_endpoint: 'http://identity.example.com/oauth/authorize',
                token_endpoint: 'http://identity.example.com/oauth/token',
                registration_endpoint: 'http://identity.example.com/oauth/register'
              })
            })
          },
          mcpName: 'test-mcp',
          ...(allowPlainHttpEndpoints !== undefined && { allowPlainHttpEndpoints })
        })

      it('a plain-HTTP advertised endpoint is not forwarded to where a plain-HTTP authorization server is not allowed', async () => {
        const router = plainHttpRouter()
        const request = {
          body: {},
          query: {},
          headers: { authorization: 'Basic Y2xpZW50OnNlY3JldA==' }
        }

        await findRouteHandler(router, 'get', '/oauth/authorize')(request, mockRes, mockNext)
        await findRouteHandler(router, 'post', '/oauth/token')(request, mockRes, mockNext)
        await findRouteHandler(router, 'post', '/oauth/register')(request, mockRes, mockNext)

        expect(mockRes.status.mock.calls).toEqual([[404], [404], [404]])
        expect(mockRes.redirect).not.toHaveBeenCalled()
        expect(mockAxios.post).not.toHaveBeenCalled()
      })

      it('a plain-HTTP advertised endpoint is forwarded to where a plain-HTTP authorization server is allowed', async () => {
        mockAxios.post.mockResolvedValue({ status: 200, data: {} })
        const router = plainHttpRouter(true)

        await findRouteHandler(router, 'post', '/oauth/token')(
          { body: {}, headers: {} },
          mockRes,
          mockNext
        )

        expect(mockAxios.post).toHaveBeenCalledWith(
          'http://identity.example.com/oauth/token',
          expect.anything(),
          expect.anything()
        )
      })
    })

    describe('POST /oauth/register', () => {
      it('answers 404 and forwards nothing when the authorization server advertises no registration endpoint', async () => {
        const withoutRegistration = createOAuthRouter({
          oauth: {
            ...mockOauth,
            getConfig: vi.fn().mockResolvedValue({
              serverMetadata: () => ({ issuer: 'https://identity.example.com' })
            })
          },
          mcpName: 'test-mcp'
        })
        const handler = findRouteHandler(withoutRegistration, 'post', '/oauth/register')

        await handler({ body: { client_name: 'My App' }, headers: {} }, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(404)
        expect(mockAxios.post).not.toHaveBeenCalled()
      })

      it('should proxy DCR request to authorization server', async () => {
        mockAxios.post.mockResolvedValue({
          status: 201,
          data: {
            client_id: 'new-client-id',
            client_secret: 'new-client-secret'
          }
        })

        const handler = findRouteHandler(router, 'post', '/oauth/register')
        mockReq = {
          body: {
            client_name: 'My App',
            redirect_uris: ['https://app.example.com/callback']
          },
          headers: {}
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockAxios.post).toHaveBeenCalledWith(
          'https://identity.example.com/oauth/register',
          mockReq.body,
          expect.objectContaining({
            headers: { 'Content-Type': 'application/json' }
          })
        )

        expect(mockRes.status).toHaveBeenCalledWith(201)
        expect(mockRes.json).toHaveBeenCalledWith({
          client_id: 'new-client-id',
          client_secret: 'new-client-secret'
        })
      })

      it('should forward authorization header if present', async () => {
        mockAxios.post.mockResolvedValue({ status: 201, data: {} })

        const handler = findRouteHandler(router, 'post', '/oauth/register')
        mockReq = {
          body: { client_name: 'App' },
          headers: { authorization: 'Bearer admin-token' }
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockAxios.post).toHaveBeenCalledWith(
          'https://identity.example.com/oauth/register',
          mockReq.body,
          expect.objectContaining({
            headers: expect.objectContaining({
              Authorization: 'Bearer admin-token'
            })
          })
        )
      })

      it('should forward error status from authorization server', async () => {
        mockAxios.post.mockRejectedValue({
          response: {
            status: 400,
            data: { error: 'invalid_client_metadata' }
          }
        })

        const handler = findRouteHandler(router, 'post', '/oauth/register')
        mockReq = {
          body: { client_name: '' },
          headers: {}
        }

        await handler(mockReq, mockRes, mockNext)

        expect(mockRes.status).toHaveBeenCalledWith(400)
        expect(mockRes.json).toHaveBeenCalledWith({ error: 'invalid_client_metadata' })
      })
    })
  })
})

/**
 * Helper to find route handler from Express router
 */
function findRouteHandler(router, method, path) {
  // Express router stores routes in router.stack
  const layer = router.stack.find((layer) => {
    if (!layer.route) return false
    return layer.route.path === path && layer.route.methods[method]
  })

  if (!layer) {
    throw new Error(`Route not found: ${method.toUpperCase()} ${path}`)
  }

  // The handler may be wrapped in asyncHandler, which returns before the
  // route has answered: settle pending work before the caller's assertions.
  const routeHandler = layer.route.stack[0].handle
  return async (...args) => {
    routeHandler(...args)
    await new Promise((resolve) => setImmediate(resolve))
  }
}
