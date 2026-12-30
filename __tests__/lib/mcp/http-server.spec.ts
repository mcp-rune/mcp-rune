// Define mocks using vi.hoisted()
const {
  mockLogger,
  mockRequestIdMiddleware,
  mockRequestLoggerMiddleware,
  mockOAuthRouter,
  mockExtractBearerToken,
  mockSendUnauthorized
} = vi.hoisted(() => {
  return {
    mockLogger: {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      // The startup banner is gated on canPrintBanner(); under test it stays
      // off so we keep emitting the structured `… started` info line and the
      // existing assertions over `logger.info` keep working.
      canPrintBanner: vi.fn(() => false),
      printBanner: vi.fn()
    },
    mockRequestIdMiddleware: vi.fn(() => (req, res, next) => {
      req.requestId = 'test-request-id'
      next()
    }),
    mockRequestLoggerMiddleware: vi.fn(() => (req, res, next) => next()),
    mockOAuthRouter: vi.fn(),
    mockExtractBearerToken: vi.fn((req) => req.headers?.authorization?.slice(7) || null),
    mockSendUnauthorized: vi.fn((req, res) => {
      res.status(401).json({ error: 'unauthorized' })
    })
  }
})

// Mock dependencies
vi.mock('#src/runtime/logger.js', () => mockLogger)

vi.mock('../../../src/mcp/middleware/request-id.js', () => ({
  createRequestIdMiddleware: mockRequestIdMiddleware
}))

vi.mock('../../../src/mcp/middleware/request-logger.js', () => ({
  createRequestLoggerMiddleware: mockRequestLoggerMiddleware
}))

vi.mock('../../../src/mcp/middleware/oauth-router.js', () => ({
  authorizationServerUnavailableHandler: (
    err: unknown,
    _req: unknown,
    _res: unknown,
    next: (err: unknown) => void
  ) => next(err),
  createOAuthRouter: vi.fn(() => mockOAuthRouter),
  createProtectedResourceMetadataRouter: vi.fn(() => mockOAuthRouter),
  extractBearerToken: mockExtractBearerToken,
  sendUnauthorized: mockSendUnauthorized
}))

import * as logger from '#src/runtime/logger.js'

import { HttpServer } from '../../../src/mcp/http-server.js'
import { createOAuthRouter } from '../../../src/mcp/middleware/oauth-router.js'
import { createRequestIdMiddleware } from '../../../src/mcp/middleware/request-id.js'
import { createRequestLoggerMiddleware } from '../../../src/mcp/middleware/request-logger.js'
import { SchemaValidationError } from '../../../src/mcp/schema/schema-validation-error.js'

describe('lib/mcp/http-server', () => {
  let server
  let mockOauth
  let mockMcp
  let mockMcpServer

  beforeEach(() => {
    vi.clearAllMocks()

    mockMcpServer = {
      connect: vi.fn(),
      close: vi.fn()
    }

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
      createServer: vi.fn(() => mockMcpServer)
    }

    server = new HttpServer({
      port: 3000,
      oauth: mockOauth,
      mcp: mockMcp
    })
  })

  afterEach(() => {
    // Clean up any listeners
    if (server.httpServer) {
      server.httpServer.close()
    }
  })

  describe('constructor', () => {
    it('should set default baseUrl from port', () => {
      expect(server.baseUrl).toBe('http://localhost:3000')
    })

    it('should use provided baseUrl', () => {
      const s = new HttpServer({
        port: 3000,
        baseUrl: 'https://mcp.example.com',
        oauth: mockOauth,
        mcp: mockMcp
      })
      expect(s.baseUrl).toBe('https://mcp.example.com')
    })

    it('should set path prefix', () => {
      const s = new HttpServer({
        port: 3000,
        pathPrefix: '/my-mcp-server',
        oauth: mockOauth,
        mcp: mockMcp
      })
      expect(s.pathPrefix).toBe('/my-mcp-server')
    })

    it('should default path prefix to empty string', () => {
      expect(server.pathPrefix).toBe('')
    })

    it('should setup middleware', () => {
      expect(createRequestIdMiddleware).toHaveBeenCalled()
      expect(createRequestLoggerMiddleware).toHaveBeenCalled()
    })

    // RFC 8707 single source of truth: HttpServer is the one place that knows
    // baseUrl, so it injects `${baseUrl}/mcp` into OAuthService. Without this
    // the proxy injects a resource the introspection audience check then
    // silently no-ops on, because OAuthService.resourceUri is still null.
    it('should inject default resourceUri into OAuthService from baseUrl', () => {
      const oauth = {
        authServerUrl: 'https://identity.example.com',
        resourceUri: null,
        backend: { audience: 'bookshelf-api' },
        applyDefaultResourceUri: vi.fn(function (uri) {
          if (!this.resourceUri) this.resourceUri = uri
        }),
        introspectToken: vi.fn()
      }
      new HttpServer({
        port: 3000,
        baseUrl: 'https://mcp.example.com',
        oauth,
        mcp: mockMcp
      })
      expect(oauth.applyDefaultResourceUri).toHaveBeenCalledWith('https://mcp.example.com/mcp')
    })

    it('should not overwrite an explicitly configured resourceUri on OAuthService', () => {
      const oauth = {
        authServerUrl: 'https://identity.example.com',
        resourceUri: 'https://mcp.example.com/api/v2/mcp',
        backend: { audience: 'bookshelf-api' },
        applyDefaultResourceUri: vi.fn(function (uri) {
          if (!this.resourceUri) this.resourceUri = uri
        }),
        introspectToken: vi.fn()
      }
      new HttpServer({
        port: 3000,
        baseUrl: 'https://mcp.example.com',
        oauth,
        mcp: mockMcp
      })
      expect(oauth.resourceUri).toBe('https://mcp.example.com/api/v2/mcp')
    })

    it('should register OAuth router', () => {
      expect(createOAuthRouter).toHaveBeenCalledWith({
        oauth: mockOauth,
        mcpName: 'test-mcp',
        serveProtectedResourceMetadata: true,
        // Outside production a plain-HTTP authorization server is allowed.
        allowPlainHttpEndpoints: true
      })
    })

    // RFC 9728 §3.1: .well-known URIs are origin-scoped. When mounted under a
    // sub-path, the upstream reverse proxy owns the PRM endpoints — instruct
    // the OAuth router to skip registration so we don't leave dead endpoints
    // at the wrong location inside the prefix.
    it('should disable PRM endpoints when pathPrefix is set', () => {
      createOAuthRouter.mockClear()
      new HttpServer({
        port: 3000,
        baseUrl: 'https://example.com/my-mcp-server',
        pathPrefix: '/my-mcp-server',
        oauth: mockOauth,
        mcp: mockMcp
      })
      expect(createOAuthRouter).toHaveBeenCalledWith(
        expect.objectContaining({ serveProtectedResourceMetadata: false })
      )
    })

    it('should enable PRM endpoints by default (no pathPrefix)', () => {
      createOAuthRouter.mockClear()
      new HttpServer({
        port: 3000,
        baseUrl: 'https://mcp.example.com',
        oauth: mockOauth,
        mcp: mockMcp
      })
      expect(createOAuthRouter).toHaveBeenCalledWith(
        expect.objectContaining({ serveProtectedResourceMetadata: true })
      )
    })

    it('should throw when neither oauth nor accessToken provided', () => {
      expect(() => new HttpServer({ port: 3000, mcp: mockMcp })).toThrow(
        'HttpServer requires either oauth (OAuth mode) or accessToken (token mode)'
      )
    })

    it('should throw when both oauth and accessToken provided', () => {
      expect(
        () => new HttpServer({ port: 3000, oauth: mockOauth, accessToken: 'token', mcp: mockMcp })
      ).toThrow('HttpServer cannot use both oauth and accessToken — choose one mode')
    })

    it('should accept accessToken in token mode', () => {
      const s = new HttpServer({ port: 3000, accessToken: 'my-token', mcp: mockMcp })
      expect(s.accessToken).toBe('my-token')
      expect(s.oauth).toBeNull()
    })

    it('should not register OAuth router in token mode', () => {
      const callsBefore = createOAuthRouter.mock.calls.length
      new HttpServer({ port: 3000, accessToken: 'my-token', mcp: mockMcp })
      expect(createOAuthRouter.mock.calls.length).toBe(callsBefore)
    })
  })

  // _handleHealth + _handleCacheStats moved to __tests__/lib/mcp/middleware/status-router.spec.ts
  // Auth logic moved to __tests__/lib/mcp/middleware/mcp-auth.spec.ts

  describe('start', () => {
    async function fakeListen() {
      const { EventEmitter } = await import('node:events')
      const fakeServer = new EventEmitter() as EventEmitter & { close: () => void }
      fakeServer.close = vi.fn()
      // start() subscribes to 'listening' / 'error' on the returned server
      // rather than passing a callback to listen().
      const mockListen = vi.fn(() => fakeServer)
      server.app.listen = mockListen as unknown as typeof server.app.listen
      return { fakeServer, mockListen }
    }

    it('should start HTTP server on configured port', async () => {
      const { fakeServer, mockListen } = await fakeListen()

      const started = server.start()
      await vi.waitFor(() => expect(mockListen).toHaveBeenCalledWith(3000))
      fakeServer.emit('listening')
      await started

      expect(logger.info).toHaveBeenCalledWith(
        'test-mcp (Streamable HTTP, oauth) started',
        expect.objectContaining({
          port: 3000,
          authMode: 'oauth',
          mcpEndpoint: 'http://localhost:3000/mcp',
          healthEndpoint: 'http://localhost:3000/health'
        })
      )
    })

    it('a refused configuration stops the HTTP server before it listens', async () => {
      const { mockListen } = await fakeListen()
      const refusal = new SchemaValidationError({
        errors: [{ level: 'error', scope: 'model', message: 'Book declares no attributes' }],
        warnings: []
      } as unknown as ConstructorParameters<typeof SchemaValidationError>[0])
      mockMcp.createServer.mockImplementation(() => {
        throw refusal
      })

      await expect(server.start()).rejects.toBe(refusal)

      expect(mockListen).not.toHaveBeenCalled()
    })

    it('should log ERROR and exit when listen fails (EADDRINUSE)', async () => {
      const { fakeServer, mockListen } = await fakeListen()
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {}) as never)

      void server.start()
      await vi.waitFor(() => expect(mockListen).toHaveBeenCalled())

      const err = Object.assign(new Error('listen EADDRINUSE: address already in use :::3000'), {
        code: 'EADDRINUSE',
        syscall: 'listen'
      })
      fakeServer.emit('error', err)

      // Let the async handler flush its microtasks.
      await new Promise((r) => setImmediate(r))

      expect(logger.error).toHaveBeenCalledWith(
        expect.stringContaining('HTTP server failed to bind on port 3000'),
        expect.objectContaining({
          code: 'EADDRINUSE',
          port: 3000,
          syscall: 'listen'
        })
      )
      expect(exitSpy).toHaveBeenCalledWith(1)

      exitSpy.mockRestore()
    })
  })

  describe('_shutdown', () => {
    it('closes the MCP endpoint and the listener, then exits', async () => {
      const close = vi.spyOn(server.mcpHandler, 'close')
      server.httpServer = { close: vi.fn() }
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {})

      await server._shutdown()

      expect(close).toHaveBeenCalled()
      expect(server.httpServer.close).toHaveBeenCalled()
      expect(mockExit).toHaveBeenCalledWith(0)

      mockExit.mockRestore()
    })

    it('a failure closing the MCP endpoint is logged and shutdown goes on', async () => {
      vi.spyOn(server.mcpHandler, 'close').mockRejectedValue(new Error('Close failed'))
      server.httpServer = { close: vi.fn() }
      const mockExit = vi.spyOn(process, 'exit').mockImplementation(() => {})

      await server._shutdown()

      expect(logger.error).toHaveBeenCalledWith(
        'Error closing the MCP endpoint',
        expect.objectContaining({ error: 'Close failed' })
      )
      expect(mockExit).toHaveBeenCalledWith(0)

      mockExit.mockRestore()
    })
  })
})
