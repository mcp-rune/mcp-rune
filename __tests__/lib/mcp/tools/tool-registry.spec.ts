import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ToolHandlerExtra, ToolResult } from '../../../../src/mcp/tools/base-tool.js'
import { BaseTool } from '../../../../src/mcp/tools/base-tool.js'
import type { ToolInterceptor } from '../../../../src/mcp/tools/tool-pipeline.js'
import { ToolRegistry } from '../../../../src/mcp/tools/tool-registry.js'

// Mock services
vi.mock('#src/runtime/logger.js', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}))

vi.mock('#src/runtime/tracing.js', () => ({
  traceToolCall: vi.fn((_name, _args, handler) => handler()),
  extractTraceContext: vi.fn(() => null)
}))

import * as logger from '../../../../src/runtime/logger.js'
import * as tracing from '../../../../src/runtime/tracing.js'

// ============================================================================
// Test tool classes
// ============================================================================

class NoAuthTool extends BaseTool {
  static override requiresAuth = false
  get name() {
    return 'no_auth_tool'
  }
  get baseDescription() {
    return 'A tool that does not require auth'
  }
  get inputSchema() {
    return {}
  }
  async execute(args: Record<string, unknown>): Promise<ToolResult> {
    return { content: [{ type: 'text', text: `executed with ${JSON.stringify(args)}` }] }
  }
}

class AuthTool extends BaseTool {
  // requiresAuth = true is the BaseTool default; declared here for clarity.
  static override requiresAuth = true
  get name() {
    return 'auth_tool'
  }
  get baseDescription() {
    return 'A tool that requires auth'
  }
  get inputSchema() {
    return {}
  }
  async execute(_args: Record<string, unknown>): Promise<ToolResult> {
    this.requireDataLayer()
    return { content: [{ type: 'text', text: 'authenticated' }] }
  }
}

class DomainTool extends BaseTool {
  static override requiresAuth = false
  static override requiresDomainRegistry = true
  get name() {
    return 'domain_tool'
  }
  get baseDescription() {
    return 'A domain tool'
  }
  get inputSchema() {
    return {}
  }
  async execute(): Promise<ToolResult> {
    return { content: [{ type: 'text', text: 'domain' }] }
  }
}

class AnalysisTool extends BaseTool {
  static override requiresAuth = false
  static override requiresVectorStorage = true
  get name() {
    return 'analysis_tool'
  }
  get baseDescription() {
    return 'An analysis tool'
  }
  get inputSchema() {
    return {}
  }
  async execute(): Promise<ToolResult> {
    return { content: [{ type: 'text', text: 'analysis' }] }
  }
}

class AnalysisStorageTool extends BaseTool {
  static override requiresAuth = false
  static override requiresAnalysisStorage = true
  get name() {
    return 'analysis_storage_tool'
  }
  get baseDescription() {
    return 'A tool requiring analysis storage'
  }
  get inputSchema() {
    return {}
  }
  async execute(): Promise<ToolResult> {
    return { content: [{ type: 'text', text: 'analysis-storage' }] }
  }
}

class FailingTool extends BaseTool {
  static override requiresAuth = false
  get name() {
    return 'failing_tool'
  }
  get baseDescription() {
    return 'A tool that always fails'
  }
  get inputSchema() {
    return {}
  }
  async execute(): Promise<ToolResult> {
    throw new Error('tool explosion')
  }
}

// ============================================================================
// Mock McpServer
// ============================================================================

type ToolHandler = (...args: unknown[]) => unknown

function createMockMcpServer() {
  const registeredTools = new Map<string, { config: unknown; handler: ToolHandler }>()
  return {
    registerTool: vi.fn((name: string, config: unknown, handler: ToolHandler) => {
      registeredTools.set(name, { config, handler })
    }),
    /** The low-level server, where request state verification is installed. */
    server: { use: vi.fn() },
    registeredTools,
    /** The registered tool, called the way the SDK calls it: with its request context. */
    getHandler(name: string) {
      const registered = registeredTools.get(name)
      return (
        registered &&
        ((args: unknown, extra?: ToolHandlerExtra) =>
          registered.handler(args, requestContext(extra)))
      )
    }
  }
}

function requestContext(extra: ToolHandlerExtra = {}) {
  const notify = extra.sendNotification ?? (async () => {})
  return {
    mcpReq: {
      signal: extra.signal ?? new AbortController().signal,
      _meta: extra._meta,
      requestState: () => undefined,
      notify,
      log: async (level: string, data: unknown, logger?: string) =>
        notify({ method: 'notifications/message', params: { level, data, logger } } as never)
    }
  }
}

// ============================================================================
// Tests
// ============================================================================

describe('lib/mcp/tools/tool-registry', () => {
  let mockMcpServer: ReturnType<typeof createMockMcpServer>

  beforeEach(() => {
    mockMcpServer = createMockMcpServer()
    vi.clearAllMocks()
  })

  describe('constructor', () => {
    it('should accept minimal configuration', () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })
      expect(registry.serverContext).toEqual({})
    })

    it('should expose serverContext', () => {
      const registry = new ToolRegistry({
        toolClasses: {},
        models: {},
        serverContext: { name: 'Test', namespace: 'test' }
      })
      expect(registry.serverContext).toEqual({ name: 'Test', namespace: 'test' })
    })
  })

  describe('registerTools', () => {
    it('should register all tool classes on the McpServer', () => {
      const registry = new ToolRegistry({
        toolClasses: {
          no_auth_tool: NoAuthTool as any,
          auth_tool: AuthTool as any
        },
        models: {},
        createApiClient: () => ({}) as any
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => 'token'
      })

      expect(mockMcpServer.registerTool).toHaveBeenCalledTimes(2)
      expect(mockMcpServer.registeredTools.has('no_auth_tool')).toBe(true)
      expect(mockMcpServer.registeredTools.has('auth_tool')).toBe(true)
    })

    it('should register tools with description, inputSchema, and annotations', () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      expect(mockMcpServer.registerTool).toHaveBeenCalledWith(
        'no_auth_tool',
        expect.objectContaining({
          description: expect.any(String),
          inputSchema: expect.any(Object),
          annotations: expect.any(Object)
        }),
        expect.any(Function)
      )
    })

    it('should throw at registration for tools with invalid schemas', () => {
      // Create a tool whose inputSchema getter throws
      class BadSchemaTool extends BaseTool {
        static override requiresAuth = false
        get name() {
          return 'bad_schema_tool'
        }
        get baseDescription() {
          return 'Bad schema'
        }
        get inputSchema(): Record<string, any> {
          throw new Error('schema broken')
        }
        async execute(): Promise<ToolResult> {
          return { content: [{ type: 'text', text: 'never' }] }
        }
      }

      const registry = new ToolRegistry({
        toolClasses: {
          bad_schema_tool: BadSchemaTool as any,
          no_auth_tool: NoAuthTool as any
        },
        models: {}
      })

      // A schema that cannot serialize is a programming error — the boot
      // fails loudly instead of silently shipping without the tool.
      expect(() =>
        registry.registerTools(mockMcpServer as any, {
          getAccessToken: async () => null
        })
      ).toThrow(/tool "bad_schema_tool" has an invalid input schema/)
      expect(mockMcpServer.registeredTools.has('bad_schema_tool')).toBe(false)
    })

    it('should execute no-auth tool without API client', async () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      const result = await handler({ query: 'test' })

      expect(result.content[0].text).toContain('executed with')
    })

    it('should create authenticated API client for auth-required tools', async () => {
      const mockApiClient = { get: vi.fn() }
      const createApiClient = vi.fn().mockReturnValue(mockApiClient)

      const registry = new ToolRegistry({
        toolClasses: { auth_tool: AuthTool as any },
        models: {},
        createApiClient
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => 'my-token'
      })

      const handler = mockMcpServer.getHandler('auth_tool')!
      const result = await handler({})

      expect(createApiClient).toHaveBeenCalledWith('my-token')
      expect(result.content[0].text).toBe('authenticated')
    })

    it('should return error when auth tool has no token', async () => {
      const registry = new ToolRegistry({
        toolClasses: { auth_tool: AuthTool as any },
        models: {},
        createApiClient: () => ({}) as any
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('auth_tool')!
      const result = await handler({})

      // errorInterceptor catches the auth error
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('Not authenticated')
    })

    it('should throw when auth tool is registered without createApiClient', async () => {
      const registry = new ToolRegistry({
        toolClasses: { auth_tool: AuthTool as any },
        models: {}
        // No createApiClient provided
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => 'token'
      })

      const handler = mockMcpServer.getHandler('auth_tool')!
      const result = await handler({})

      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('createApiClient')
    })

    it('should wrap all tool calls with tracing', async () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      await handler({})

      expect(tracing.traceToolCall).toHaveBeenCalledWith(
        'no_auth_tool',
        expect.any(Object),
        expect.any(Function)
      )
    })

    it('should log tool calls via built-in logging interceptor', async () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null,
        logContext: { service: 'test-server' }
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      await handler({})

      expect(logger.info).toHaveBeenCalledWith('Tool called', {
        service: 'test-server',
        tool: 'no_auth_tool'
      })
    })

    it('should catch errors via built-in error interceptor', async () => {
      const registry = new ToolRegistry({
        toolClasses: { failing_tool: FailingTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('failing_tool')!
      const result = await handler({})

      expect(result.isError).toBe(true)
      expect(result.content[0].text).toBe('Error: tool explosion')
    })
  })

  describe('capability gating', () => {
    it('skips tools that require unavailable services', () => {
      const registry = new ToolRegistry({
        toolClasses: {
          no_auth_tool: NoAuthTool as any,
          domain_tool: DomainTool as any,
          analysis_tool: AnalysisTool as any
        },
        models: {}
        // No domainRegistry, no vectorStorageEnabled → both gated tools are dropped.
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      expect(mockMcpServer.registeredTools.has('no_auth_tool')).toBe(true)
      expect(mockMcpServer.registeredTools.has('domain_tool')).toBe(false)
      expect(mockMcpServer.registeredTools.has('analysis_tool')).toBe(false)
    })

    it('registers domain tools when a domain registry is configured', () => {
      const registry = new ToolRegistry({
        toolClasses: {
          no_auth_tool: NoAuthTool as any,
          domain_tool: DomainTool as any
        },
        models: {},
        domainRegistry: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      expect(mockMcpServer.registeredTools.has('no_auth_tool')).toBe(true)
      expect(mockMcpServer.registeredTools.has('domain_tool')).toBe(true)
    })

    it('registers analysis tools when vector storage is enabled', () => {
      const registry = new ToolRegistry({
        toolClasses: {
          no_auth_tool: NoAuthTool as any,
          analysis_tool: AnalysisTool as any
        },
        models: {},
        vectorStorageEnabled: true
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      expect(mockMcpServer.registeredTools.has('no_auth_tool')).toBe(true)
      expect(mockMcpServer.registeredTools.has('analysis_tool')).toBe(true)
    })

    it('gates analysis-storage tools on analysisStorageEnabled, independent of vector storage', () => {
      // Core vector storage on, analysis storage off: the analysis-storage tool
      // must NOT register — the decoupling this split exists for (the analysis record).
      const coreOnly = new ToolRegistry({
        toolClasses: {
          analysis_tool: AnalysisTool as any,
          analysis_storage_tool: AnalysisStorageTool as any
        },
        models: {},
        vectorStorageEnabled: true,
        analysisStorageEnabled: false
      })
      coreOnly.registerTools(mockMcpServer as any, { getAccessToken: async () => null })
      expect(mockMcpServer.registeredTools.has('analysis_tool')).toBe(true)
      expect(mockMcpServer.registeredTools.has('analysis_storage_tool')).toBe(false)

      // Reverse: analysis storage on, core off — analysis tool registers, the
      // vector-storage-only tool does not.
      mockMcpServer.registeredTools.clear()
      const analysisOnly = new ToolRegistry({
        toolClasses: {
          analysis_tool: AnalysisTool as any,
          analysis_storage_tool: AnalysisStorageTool as any
        },
        models: {},
        vectorStorageEnabled: false,
        analysisStorageEnabled: true
      })
      analysisOnly.registerTools(mockMcpServer as any, { getAccessToken: async () => null })
      expect(mockMcpServer.registeredTools.has('analysis_storage_tool')).toBe(true)
      expect(mockMcpServer.registeredTools.has('analysis_tool')).toBe(false)
    })

    it('registers tools with no service requirements unconditionally', () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      expect(mockMcpServer.registeredTools.has('no_auth_tool')).toBe(true)
    })
  })

  describe('custom interceptors', () => {
    it('should run custom interceptors between logging and error-catch', async () => {
      const events: string[] = []
      const customInterceptor: ToolInterceptor = {
        name: 'audit',
        before() {
          events.push('audit:before')
        },
        after() {
          events.push('audit:after')
        }
      }

      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {},
        interceptors: [customInterceptor]
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      await handler({})

      // Custom interceptor should have run
      expect(events).toContain('audit:before')
      expect(events).toContain('audit:after')
    })

    it('should allow custom interceptor to abort execution', async () => {
      const permissionCheck: ToolInterceptor = {
        name: 'permissions',
        before(ctx) {
          if (ctx.toolName === 'no_auth_tool') {
            throw new Error('forbidden')
          }
        }
      }

      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {},
        interceptors: [permissionCheck]
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      const result = await handler({})

      // errorInterceptor catches the permission error
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toBe('Error: forbidden')
    })

    it('should support multiple custom interceptors', async () => {
      const order: string[] = []
      const interceptorA: ToolInterceptor = {
        name: 'a',
        before() {
          order.push('a:before')
        },
        after() {
          order.push('a:after')
        }
      }
      const interceptorB: ToolInterceptor = {
        name: 'b',
        before() {
          order.push('b:before')
        },
        after() {
          order.push('b:after')
        }
      }

      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {},
        interceptors: [interceptorA, interceptorB]
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      await handler({})

      // before: logging, a, b, error-catch (logging/error-catch don't push to order)
      // after: error-catch, b, a, logging (reverse)
      expect(order).toEqual(['a:before', 'b:before', 'b:after', 'a:after'])
    })
  })

  describe('extra plumbing', () => {
    it('should set _extra on tool instance before execute', async () => {
      let capturedExtra: ToolHandlerExtra | undefined

      class ExtraCaptureTool extends BaseTool {
        static override requiresAuth = false
        get name() {
          return 'extra_capture'
        }
        get baseDescription() {
          return 'Captures extra'
        }
        get inputSchema() {
          return {}
        }
        async execute(): Promise<ToolResult> {
          capturedExtra = this._extra
          return { content: [{ type: 'text', text: 'ok' }] }
        }
      }

      const registry = new ToolRegistry({
        toolClasses: { extra_capture: ExtraCaptureTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('extra_capture')!
      const extra: ToolHandlerExtra = {
        _meta: { progressToken: 'tok-abc' },
        sendNotification: vi.fn()
      }

      await handler({}, extra)

      expect(capturedExtra).toBeDefined()
      expect(capturedExtra?._meta?.progressToken).toBe('tok-abc')
    })

    it('should work without extra (backward compatible)', async () => {
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models: {}
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const handler = mockMcpServer.getHandler('no_auth_tool')!
      const result = await handler({ query: 'test' })

      expect(result.content[0].text).toContain('executed with')
    })
  })

  describe('dependency injection', () => {
    it('should pass models to tool instances', async () => {
      const models = { book: { api: { endpoint: 'books' } } }
      const registry = new ToolRegistry({
        toolClasses: { no_auth_tool: NoAuthTool as any },
        models
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      // The tool was registered — models were passed to constructor
      expect(mockMcpServer.registeredTools.has('no_auth_tool')).toBe(true)
    })

    it('should pass serverContext to tool instances', () => {
      class ServerAwareTool extends BaseTool {
        static override requiresAuth = false
        get name() {
          return 'server_aware_tool'
        }
        get baseDescription() {
          return 'A tool that reads its serverContext'
        }
        get inputSchema() {
          return {}
        }
        override getUsageRules(): string[] {
          const { name } = this.serverContext
          return name ? [`Operates on ${name}.`] : []
        }
        async execute(_args: Record<string, unknown>): Promise<ToolResult> {
          return { content: [{ type: 'text', text: 'ok' }] }
        }
      }

      const registry = new ToolRegistry({
        toolClasses: { server_aware_tool: ServerAwareTool as any },
        models: {},
        serverContext: { name: 'My Server' }
      })

      registry.registerTools(mockMcpServer as any, {
        getAccessToken: async () => null
      })

      const config = mockMcpServer.registeredTools.get('server_aware_tool')?.config as any
      expect(config.description).toContain('Operates on My Server.')
    })
  })
})
