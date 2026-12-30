const { mockRegisterAppTool, mockRegisterAppResource, mockLogger } = vi.hoisted(() => ({
  mockRegisterAppTool: vi.fn(),
  mockRegisterAppResource: vi.fn(),
  mockLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('@modelcontextprotocol/ext-apps/server', () => ({
  registerAppTool: mockRegisterAppTool,
  registerAppResource: mockRegisterAppResource,
  RESOURCE_MIME_TYPE: 'text/html;profile=mcp-app'
}))

vi.mock('#src/runtime/logger.js', () => mockLogger)

import { AppRegistry } from '../../../../src/mcp/apps/lib/registry.js'
import { createProtocolServer } from '../../../../src/mcp/protocol/index.js'

const server = createProtocolServer({ name: 'test', version: '0.0.0' })

function makeApp(overrides = {}) {
  return {
    resourceUri: 'ui://test/app',
    toolName: 'test_tool',
    needsAuth: false,
    name: 'Test App',
    description: 'A test app',
    toolDescription: 'A test tool',
    toolInputSchema: {},
    handleToolCall: vi.fn(() => ({ content: [{ type: 'text', text: 'ok' }] })),
    getHtml: vi.fn(() => '<html></html>'),
    ...overrides
  }
}

describe('AppRegistry logging', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('registerTools — error boundary', () => {
    it('logs info on tool call entry', async () => {
      const app = makeApp()
      const registry = new AppRegistry([app])
      registry.registerTools(server)

      const handler = mockRegisterAppTool.mock.calls[0][3]
      await handler({})

      expect(mockLogger.info).toHaveBeenCalledWith('App tool called', {
        service: 'mcp-app',
        app: 'test_tool'
      })
    })

    it.each([
      ['an error', new DOMException('This operation was aborted', 'AbortError')],
      ['a bare string', 'AbortError: This operation was aborted']
    ])(
      'logs a cancelled call once, below error level, when the call rejects with %s',
      async (_shape, rejection) => {
        const app = makeApp({ handleToolCall: vi.fn(() => Promise.reject(rejection)) })
        const registry = new AppRegistry([app])
        registry.registerTools(server)
        const cancel = new AbortController()
        cancel.abort()

        const handler = mockRegisterAppTool.mock.calls[0][3]
        const result = await handler({}, { mcpReq: { signal: cancel.signal } })

        expect(mockLogger.error).not.toHaveBeenCalled()
        expect(mockLogger.info).toHaveBeenCalledWith('App tool call cancelled', {
          service: 'mcp-app',
          app: 'test_tool'
        })
        expect(result.isError).toBe(true)
        expect(result.content[0].text).toContain('cancelled')
        expect(result.content[0].text).not.toContain('undefined')
      }
    )

    it('names a failure that rejects with a bare string, never undefined', async () => {
      const app = makeApp({ handleToolCall: vi.fn(() => Promise.reject('backend unreachable')) })
      const registry = new AppRegistry([app])
      registry.registerTools(server)

      const handler = mockRegisterAppTool.mock.calls[0][3]
      const result = await handler({})

      expect(result.content[0].text).toBe('Error: test_tool failed -- backend unreachable')
    })

    it('logs error and returns isError response on auth failure', async () => {
      const app = makeApp({ needsAuth: true })
      const createDataLayer = vi.fn(async () => {
        throw new Error('Token expired')
      })
      const registry = new AppRegistry([app])
      registry.registerTools(server, { createDataLayer })

      const handler = mockRegisterAppTool.mock.calls[0][3]
      const result = await handler({})

      expect(mockLogger.error).toHaveBeenCalledWith(
        'App tool error',
        expect.objectContaining({
          service: 'mcp-app',
          app: 'test_tool',
          errorType: 'Error',
          error: 'Token expired'
        })
      )
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain('test_tool failed')
      expect(result.content[0].text).toContain('Token expired')
    })

    it('logs error and returns isError response on handleToolCall failure', async () => {
      const app = makeApp({
        handleToolCall: vi.fn(() => {
          throw new Error('Unexpected crash')
        })
      })
      const registry = new AppRegistry([app])
      registry.registerTools(server)

      const handler = mockRegisterAppTool.mock.calls[0][3]
      const result = await handler({})

      expect(mockLogger.error).toHaveBeenCalledWith(
        'App tool error',
        expect.objectContaining({
          service: 'mcp-app',
          app: 'test_tool',
          error: 'Unexpected crash'
        })
      )
      expect(result.isError).toBe(true)
    })

    it('does not log error on successful call', async () => {
      const app = makeApp()
      const registry = new AppRegistry([app])
      registry.registerTools(server)

      const handler = mockRegisterAppTool.mock.calls[0][3]
      await handler({})

      expect(mockLogger.error).not.toHaveBeenCalled()
    })

    it('includes httpStatus in error meta when available', async () => {
      const app = makeApp({ needsAuth: true })
      const createDataLayer = vi.fn(async () => {
        const err = new Error('Unauthorized')
        err.response = { status: 401 }
        throw err
      })
      const registry = new AppRegistry([app])
      registry.registerTools(server, { createDataLayer })

      const handler = mockRegisterAppTool.mock.calls[0][3]
      await handler({})

      expect(mockLogger.error).toHaveBeenCalledWith(
        'App tool error',
        expect.objectContaining({
          httpStatus: 401
        })
      )
    })
  })

  describe('registerResources — HTML error handling', () => {
    it('logs error and re-throws when getHtml fails', () => {
      const app = makeApp({
        getHtml: vi.fn(() => {
          throw new Error('ENOENT: file not found')
        })
      })
      const registry = new AppRegistry([app])
      registry.registerResources(server)

      const readCallback = mockRegisterAppResource.mock.calls[0][4]

      expect(() => readCallback()).toThrow('ENOENT: file not found')
      expect(mockLogger.error).toHaveBeenCalledWith(
        'Failed to load app HTML',
        expect.objectContaining({
          service: 'mcp-app',
          app: 'Test App',
          resourceUri: 'ui://test/app',
          errorType: 'Error',
          error: 'ENOENT: file not found'
        })
      )
    })

    it('does not log error when getHtml succeeds', () => {
      const app = makeApp()
      const registry = new AppRegistry([app])
      registry.registerResources(server)

      const readCallback = mockRegisterAppResource.mock.calls[0][4]
      readCallback()

      expect(mockLogger.error).not.toHaveBeenCalled()
    })
  })

  describe('getToolNames', () => {
    it('should return all registered app tool names', () => {
      const app1 = makeApp({ toolName: 'find_model_app' })
      const app2 = makeApp({ toolName: 'show_model_app' })
      const registry = new AppRegistry([app1, app2])
      expect(registry.getToolNames()).toEqual(['find_model_app', 'show_model_app'])
    })

    it('should return empty array when no apps', () => {
      const registry = new AppRegistry([])
      expect(registry.getToolNames()).toEqual([])
    })
  })

  describe('injectIntoHead', () => {
    const BASE_HTML = '<html><head><title>App</title></head><body></body></html>'

    it('returns the html unchanged when no overrides or header icon are configured', () => {
      const registry = new AppRegistry()
      expect(registry.injectIntoHead(BASE_HTML)).toBe(BASE_HTML)
    })

    it('injects the header icon as a CSS variable inside a single style block', () => {
      const registry = new AppRegistry([], { headerIcon: 'data:image/svg+xml,icon' })

      const out = registry.injectIntoHead(BASE_HTML)

      expect(out).toContain('<style>:root{--header-icon:url("data:image/svg+xml,icon");}</style>')
      expect(out).toContain('</style></head>')
      expect(out.match(/<style>/g)).toHaveLength(1)
    })

    it('merges themeOverrides cssVariables and raw css into one style block', () => {
      const registry = new AppRegistry([], {
        themeOverrides: {
          cssVariables: { '--color-accent': '#0a84ff', '--border-radius-md': '10px' },
          css: '.app{margin:0}'
        }
      })

      const out = registry.injectIntoHead(BASE_HTML)

      expect(out).toContain('--color-accent:#0a84ff')
      expect(out).toContain('--border-radius-md:10px')
      expect(out).toContain('.app{margin:0}')
      expect(out.match(/<style>/g)).toHaveLength(1)
    })

    it('combines headerIcon and themeOverrides into the same style block', () => {
      const registry = new AppRegistry([], {
        headerIcon: 'data:icon',
        themeOverrides: { cssVariables: { '--color-accent': '#0a84ff' } }
      })

      const out = registry.injectIntoHead(BASE_HTML)
      const styleMatch = out.match(/<style>([^<]*)<\/style>/)

      expect(styleMatch).not.toBeNull()
      expect(styleMatch![1]).toContain('--header-icon:url("data:icon")')
      expect(styleMatch![1]).toContain('--color-accent:#0a84ff')
    })

    it('emits only raw css when no cssVariables are configured', () => {
      const registry = new AppRegistry([], {
        themeOverrides: { css: '.app{padding:8px}' }
      })

      const out = registry.injectIntoHead(BASE_HTML)

      expect(out).toContain('<style>.app{padding:8px}</style></head>')
      expect(out).not.toContain(':root{')
    })

    it('serializes the kind render hints into a script block before the style block', () => {
      const registry = new AppRegistry([], {
        kinds: { date: { render: { locale: 'en-GB' } } },
        themeOverrides: { cssVariables: { '--color-accent': '#0a84ff' } }
      })

      const out = registry.injectIntoHead(BASE_HTML)

      const scriptIdx = out.indexOf('<script>')
      const styleIdx = out.indexOf('<style>')
      expect(scriptIdx).toBeGreaterThan(-1)
      expect(styleIdx).toBeGreaterThan(-1)
      expect(scriptIdx).toBeLessThan(styleIdx)
      expect(out).toContain('window.__MCP_RUNE_KIND_RENDERERS__=')
      expect(out).toContain('"date"')
      expect(out).toContain('en-GB')
    })

    it('registers the descriptor half of a custom kind on the server (label/validate visible to getKind)', async () => {
      const { getKind } = await import('../../../../src/mcp/models/kinds/index.js')

      new AppRegistry([], {
        kinds: {
          'string:test-isbn': {
            label: 'ISBN',
            htmlInputType: 'text',
            promptType: 'string',
            validate: (v) =>
              typeof v === 'string' && /^[0-9-]+$/.test(v) ? null : 'must be an ISBN',
            render: { template: 'ISBN: {value}' }
          }
        }
      })

      const k = getKind('string', 'test-isbn')
      expect(k.label).toBe('ISBN')
      expect(k.htmlInputType).toBe('text')
      expect(k.validate('123-456')).toBeNull()
      expect(k.validate('not-an-isbn')).toBe('must be an ISBN')
    })

    it('only the render hint reaches the iframe — descriptor fields stay server-side', () => {
      const registry = new AppRegistry([], {
        kinds: {
          'string:test-iframe-isbn': {
            label: 'ISBN',
            htmlInputType: 'text',
            promptType: 'string',
            render: { template: 'ISBN: {value}' }
          }
        }
      })

      const out = registry.injectIntoHead(BASE_HTML)

      expect(out).toContain('"template":"ISBN: {value}"')
      // Descriptor-half fields must not be serialized into the iframe payload.
      expect(out).not.toContain('"label"')
      expect(out).not.toContain('"htmlInputType"')
      expect(out).not.toContain('"promptType"')
    })

    it('escapes </script> sequences inside the serialized JSON', () => {
      const registry = new AppRegistry([], {
        kinds: { string: { render: { template: '</script><x>' } } }
      })

      const out = registry.injectIntoHead(BASE_HTML)

      expect(out).not.toMatch(/<\/script><x>/)
      expect(out).toContain('<\\/script>')
    })
  })
})
