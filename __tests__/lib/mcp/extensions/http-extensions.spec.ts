/**
 * HttpExtension mechanism tests
 *
 * Verifies how HttpServer registers extensions: ctx shape, capability
 * validation, mount ordering relative to built-in routers. The mount-order
 * checks inspect the Express router stack; what that order promises a
 * request is held by `http-extension-isolation.spec.ts`, which sends real
 * requests.
 */

const {
  mockLogger,
  mockRequestIdMiddleware,
  mockRequestLoggerMiddleware,
  mockOAuthRouter,
  mockExtractBearerToken,
  mockSendUnauthorized
} = vi.hoisted(() => ({
  mockLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  mockRequestIdMiddleware: vi.fn(() => (req, res, next) => {
    req.requestId = 'test-request-id'
    next()
  }),
  mockRequestLoggerMiddleware: vi.fn(() => (req, res, next) => next()),
  mockOAuthRouter: vi.fn(() => (req, res, next) => next()),
  mockExtractBearerToken: vi.fn(() => null),
  mockSendUnauthorized: vi.fn()
}))

vi.mock('#src/runtime/logger.js', () => mockLogger)
vi.mock('../../../../src/mcp/middleware/request-id.js', () => ({
  createRequestIdMiddleware: mockRequestIdMiddleware
}))
vi.mock('../../../../src/mcp/middleware/request-logger.js', () => ({
  createRequestLoggerMiddleware: mockRequestLoggerMiddleware
}))
vi.mock('../../../../src/mcp/middleware/oauth-router.js', () => ({
  authorizationServerUnavailableHandler: (
    err: unknown,
    _req: unknown,
    _res: unknown,
    next: (err: unknown) => void
  ) => next(err),
  createOAuthRouter: mockOAuthRouter,
  createProtectedResourceMetadataRouter: mockOAuthRouter,
  extractBearerToken: mockExtractBearerToken,
  sendUnauthorized: mockSendUnauthorized
}))

import { HttpServer } from '../../../../src/mcp/http-server.js'

describe('lib/mcp/extensions — HttpExtension mechanism', () => {
  let mockOauth
  let mockMcp

  beforeEach(() => {
    vi.clearAllMocks()

    mockOauth = {
      authServerUrl: 'https://identity.example.com',
      resourceUri: null,
      backend: { audience: 'bookshelf-api' },
      applyDefaultResourceUri: vi.fn(function (uri) {
        if (!this.resourceUri) this.resourceUri = uri
      }),
      acceptResourceUri: vi.fn(),
      introspectToken: vi.fn()
    }
    mockMcp = {
      name: 'test-mcp',
      createServer: vi.fn(() => ({ connect: vi.fn(), close: vi.fn() }))
    }
  })

  describe('registration ctx', () => {
    it('invokes register() once per extension with the registration key as ctx.name', () => {
      const register = vi.fn()
      new HttpServer({
        port: 0,
        oauth: mockOauth,
        mcp: mockMcp,
        extensions: { 'my-ext': { register } }
      })

      expect(register).toHaveBeenCalledTimes(1)
      expect(register).toHaveBeenCalledWith(expect.objectContaining({ name: 'my-ext' }))
    })

    it('passes baseUrl, pathPrefix, mcpName, oauth, logger, and a fresh router', () => {
      const register = vi.fn()
      new HttpServer({
        port: 3000,
        baseUrl: 'https://mcp.example.com',
        pathPrefix: '/api',
        oauth: mockOauth,
        mcp: mockMcp,
        extensions: { probe: { register } }
      })

      const ctx = register.mock.calls[0][0]
      expect(ctx.baseUrl).toBe('https://mcp.example.com')
      expect(ctx.pathPrefix).toBe('/api')
      expect(ctx.mcpName).toBe('test-mcp')
      expect(ctx.oauth).toBe(mockOauth)
      expect(ctx.logger).toBeDefined()
      // Express Router is a function with .use/.get/.post/etc
      expect(typeof ctx.router).toBe('function')
      expect(typeof ctx.router.get).toBe('function')
    })

    it('passes oauth as null in token mode', () => {
      const register = vi.fn()
      new HttpServer({
        port: 0,
        accessToken: 'static-token',
        mcp: mockMcp,
        extensions: { probe: { register } }
      })

      expect(register).toHaveBeenCalledWith(expect.objectContaining({ oauth: null }))
    })

    it('invokes extensions in object insertion order', () => {
      const calls = []
      const ext = (label) => ({
        register: () => {
          calls.push(label)
        }
      })

      new HttpServer({
        port: 0,
        oauth: mockOauth,
        mcp: mockMcp,
        extensions: { alpha: ext('a'), beta: ext('b'), gamma: ext('c') }
      })

      expect(calls).toEqual(['a', 'b', 'c'])
    })

    it('logs an info line on each registration', () => {
      new HttpServer({
        port: 0,
        oauth: mockOauth,
        mcp: mockMcp,
        extensions: { alpha: { register: () => {} } }
      })

      expect(mockLogger.info).toHaveBeenCalledWith(
        'Extension "alpha" registered',
        expect.objectContaining({ extensionName: 'alpha', service: 'test-mcp' })
      )
    })
  })

  describe('capability validation', () => {
    it('throws when requires:["oauth"] but server is in token mode', () => {
      const ext = { requires: ['oauth'], register: vi.fn() }
      expect(
        () =>
          new HttpServer({
            port: 0,
            accessToken: 'token',
            mcp: mockMcp,
            extensions: { needsOauth: ext }
          })
      ).toThrow(/Extension "needsOauth" requires OAuth/)
    })

    it('does not invoke register() when the capability check fails', () => {
      const register = vi.fn()
      expect(
        () =>
          new HttpServer({
            port: 0,
            accessToken: 'token',
            mcp: mockMcp,
            extensions: { needsOauth: { requires: ['oauth'], register } }
          })
      ).toThrow()
      expect(register).not.toHaveBeenCalled()
    })

    it('does not throw when requires is omitted on a token-mode server', () => {
      expect(
        () =>
          new HttpServer({
            port: 0,
            accessToken: 'token',
            mcp: mockMcp,
            extensions: { noReqs: { register: () => {} } }
          })
      ).not.toThrow()
    })

    it('does not throw when requires:["oauth"] and oauth IS configured', () => {
      expect(
        () =>
          new HttpServer({
            port: 0,
            oauth: mockOauth,
            mcp: mockMcp,
            extensions: { needsOauth: { requires: ['oauth'], register: () => {} } }
          })
      ).not.toThrow()
    })
  })

  describe('mount ordering', () => {
    // Extensions mount after the built-in OAuth and status routers and the
    // MCP transport route, and before the error handlers. We assert this by
    // the positions of the layers in the Express stack.
    it('mounts extension routers after the built-in OAuth router', () => {
      // mockOAuthRouter is the function returned by vi.fn(() => () => {}); on
      // each HttpServer construction it's invoked and the returned middleware
      // is added to app._router.stack. Count `use`-type layers before and
      // after wiring the extension.
      const sentinel = vi.fn((req, res, next) => next())
      const ext = {
        register({ router }) {
          // Mount distinctive middleware so we can find this extension's
          // router in app._router.stack.
          router.use(sentinel)
        }
      }
      const server = new HttpServer({
        port: 0,
        oauth: mockOauth,
        mcp: mockMcp,
        extensions: { probe: ext }
      })

      // Find the position of the extension's mounted router in the app stack.
      // Express wraps each `app.use(prefix, router)` as a layer with `.handle`
      // pointing at the router. The router instance has `.stack` containing
      // the sentinel.
      const layers = server.app.router.stack
      const extLayerIdx = layers.findIndex(
        (l) =>
          l.handle &&
          typeof l.handle === 'function' &&
          l.handle.stack?.some((s) => s.handle === sentinel)
      )

      // The OAuth router was registered by app.use(prefix, oauthRouter); its
      // layer index must precede the extension layer.
      const oauthLayerIdx = layers.findIndex(
        (l) => l.handle === mockOAuthRouter.mock.results[0]?.value
      )

      expect(extLayerIdx).toBeGreaterThan(-1)
      expect(oauthLayerIdx).toBeGreaterThan(-1)
      expect(extLayerIdx).toBeGreaterThan(oauthLayerIdx)
    })

    it('extension routers are mounted after the MCP transport route and before the error handlers', () => {
      const sentinel = vi.fn((req, res, next) => next())
      const ext = {
        register({ router }) {
          router.use(sentinel)
        }
      }
      const server = new HttpServer({
        port: 0,
        oauth: mockOauth,
        mcp: mockMcp,
        extensions: { probe: ext }
      })

      const layers = server.app.router.stack
      const extLayerIdx = layers.findIndex(
        (l) =>
          l.handle &&
          typeof l.handle === 'function' &&
          l.handle.stack?.some((s) => s.handle === sentinel)
      )
      // The /mcp transport is the last route registered via `app.all` on
      // the MCP paths; authentication is registered on them earlier.
      const mcpRouteIdx = layers.findLastIndex((l) => [l.route?.path].flat().includes('/mcp'))
      // The error handlers are the four-argument middleware.
      const firstErrorHandlerIdx = layers.findIndex((l) => !l.route && l.handle?.length === 4)

      expect(extLayerIdx).toBeGreaterThan(-1)
      expect(mcpRouteIdx).toBeGreaterThan(-1)
      expect(firstErrorHandlerIdx).toBeGreaterThan(-1)
      expect(extLayerIdx).toBeGreaterThan(mcpRouteIdx)
      expect(extLayerIdx).toBeLessThan(firstErrorHandlerIdx)
    })
  })

  describe('omitted extensions', () => {
    it('treats extensions as an empty map by default', () => {
      expect(
        () =>
          new HttpServer({
            port: 0,
            oauth: mockOauth,
            mcp: mockMcp
          })
      ).not.toThrow()
    })
  })

  // Suppress unused-import noise from the vi.hoisted helpers.
  void mockExtractBearerToken
  void mockSendUnauthorized
})
