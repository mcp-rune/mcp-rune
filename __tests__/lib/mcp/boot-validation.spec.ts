import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { Client, InMemoryTransport } from '@modelcontextprotocol/client'

const { validationRuns } = vi.hoisted(() => ({ validationRuns: { count: 0 } }))

vi.mock('#src/mcp/schema/validate-registries.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ValidateRegistriesModule>()
  return {
    ...actual,
    validateRegistries: (...args: Parameters<typeof actual.validateRegistries>) => {
      validationRuns.count++
      return actual.validateRegistries(...args)
    }
  }
})

import { HttpServer } from '#src/mcp/http-server.js'
import type * as ValidateRegistriesModule from '#src/mcp/schema/validate-registries.js'

import type { ApiClient } from '../../../src/core/api-client.js'
import { createDefaultAppRegistry } from '../../../src/mcp/apps/lib/create-default-registry.js'
import { InMemoryDataLayer } from '../../../src/mcp/data-layer/stub.js'
import { BasePromptRegistry } from '../../../src/mcp/prompts/prompt-registry.js'
import { SchemaValidationError } from '../../../src/mcp/schema/schema-validation-error.js'
import { createServer } from '../../../src/mcp/server-factory.js'
import { ToolRegistry } from '../../../src/mcp/tools/tool-registry.js'

const badModels = {
  book: {
    modelName: 'book',
    singularName: 'book',
    api: { endpoint: 'books' },
    attributes: {
      title: { type: 'strng' }
    }
  }
} as any

const goodModels = {
  book: {
    modelName: 'book',
    singularName: 'book',
    api: { endpoint: 'books' },
    attributes: {
      title: { type: 'string' }
    }
  }
} as any

function serverConfig(overrides: Record<string, unknown> = {}) {
  return {
    name: 'boot-validation-probe',
    version: '0.0.0',
    transport: 'stdio',
    getAccessToken: async () => 'token',
    ...overrides
  } as any
}

describe('lib/mcp/boot-validation', () => {
  it('registries are validated once per process, not once per request', async () => {
    const toolRegistry = new ToolRegistry({ toolClasses: {}, models: goodModels })
    const listener = await new Promise<http.Server>((resolve) => {
      const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
    })
    const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/mcp`
    const httpServer = new HttpServer({
      port: 0,
      accessToken: 'token',
      mcp: {
        name: 'boot-validation-probe',
        createServer: (options) => createServer(serverConfig({ ...options, toolRegistry }))
      }
    })
    listener.on('request', httpServer.app)
    validationRuns.count = 0
    try {
      for (let id = 1; id <= 3; id++) {
        const reply = await fetch(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2025-11-25'
          },
          body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/list', params: {} })
        })
        expect(reply.status).toBe(200)
      }
    } finally {
      listener.closeAllConnections()
      await new Promise<void>((resolve) => listener.close(() => resolve()))
    }

    expect(validationRuns.count).toBe(1)
  })

  describe('createServer', () => {
    it('throws SchemaValidationError for declaration errors by default', () => {
      const toolRegistry = new ToolRegistry({ toolClasses: {}, models: badModels })
      expect(() => createServer(serverConfig({ toolRegistry }))).toThrow(SchemaValidationError)
      expect(() => createServer(serverConfig({ toolRegistry }))).toThrow(/unknown type "strng"/)
    })

    it("validate: 'warn' logs and continues", () => {
      const toolRegistry = new ToolRegistry({ toolClasses: {}, models: badModels })
      expect(() => createServer(serverConfig({ toolRegistry, validate: 'warn' }))).not.toThrow()
    })

    it("validate: 'off' skips validation entirely", () => {
      const toolRegistry = new ToolRegistry({ toolClasses: {}, models: badModels })
      expect(() => createServer(serverConfig({ toolRegistry, validate: 'off' }))).not.toThrow()
    })

    it('passes clean registries silently', () => {
      const toolRegistry = new ToolRegistry({ toolClasses: {}, models: goodModels })
      expect(() => createServer(serverConfig({ toolRegistry }))).not.toThrow()
    })

    describe('search groups an app searches', () => {
      const lookupModels = {
        book: {
          ...goodModels.book,
          search: { lookup: { fields: ['title'] } }
        }
      } as any
      const groups = {
        catalogue: {
          endpoint: 'https://search.test/catalogue',
          modelsParam: 'types',
          models: ['book'],
          label: 'Catalogue'
        }
      } as any

      class SearchBackend extends InMemoryDataLayer {
        override async dispatch(method: string, url: string, payload?: any, params?: any) {
          if (url.includes('catalogue')) {
            return { data: [{ id: '1', type: 'book', attributes: { title: 'Dune' } }] }
          }
          return super.dispatch(method, url, payload, params)
        }
      }

      function registries(toolGroups: Record<string, unknown> | undefined) {
        const store = new SearchBackend({ models: lookupModels })
        const toolRegistry = new ToolRegistry({
          toolClasses: {},
          models: lookupModels,
          dataLayer: () => store,
          createApiClient: () => ({}) as ApiClient,
          ...(toolGroups && { searchGroups: toolGroups as any })
        })
        const appRegistry = createDefaultAppRegistry({
          modelClasses: lookupModels,
          namespace: 'probe',
          searchGroups: groups
        })
        return { toolRegistry, appRegistry }
      }

      it('refuses to start when the tool registry does not route a group the picker searches', () => {
        expect(() => createServer(serverConfig(registries(undefined)))).toThrow(
          /pick_model_app searches group "catalogue".*searchGroups.*ToolRegistry/s
        )
      })

      it('starts when the tool registry routes the same groups, and the picker finds records', async () => {
        const server = createServer(serverConfig(registries(groups)))
        const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
        await server.connect(serverSide)
        const client = new Client({ name: 'probe', version: '0' })
        await client.connect(clientSide)
        const result: any = await client.callTool({
          name: 'pick_model_app',
          arguments: { group: 'catalogue', query: 'du' }
        })
        expect(result.isError).toBeFalsy()
        expect(JSON.parse(result.content[0].text).results).toEqual([
          expect.objectContaining({ id: '1', entityType: 'book' })
        ])
      })
    })

    it('includes model-bound prompt classes from the prompt registry', () => {
      const toolRegistry = new ToolRegistry({ toolClasses: {}, models: goodModels })
      const promptRegistry = new BasePromptRegistry()
      promptRegistry.register(
        'book_prompt',
        {
          formStrategy: 'statefull',
          fieldGroups: {},
          sections: {},
          fieldDefinitions: {}
        } as any,
        { model: 'book' }
      )
      expect(() => createServer(serverConfig({ toolRegistry, promptRegistry }))).toThrow(
        /formStrategy "statefull" is not a registered form strategy/
      )
    })
  })

  describe('BasePromptRegistry.getModelBoundClasses', () => {
    it('returns only model-bound classes keyed by model', () => {
      const registry = new BasePromptRegistry()
      const bound = { fieldGroups: {}, sections: {}, fieldDefinitions: {} } as any
      const unbound = { fieldGroups: {}, sections: {}, fieldDefinitions: {} } as any
      registry.register('book_prompt', bound, { model: 'book' })
      registry.register('helper_prompt', unbound)
      expect(registry.getModelBoundClasses()).toEqual({ book: bound })
    })
  })

  describe('createDefaultAppRegistry', () => {
    it('throws SchemaValidationError for declaration errors by default', () => {
      expect(() =>
        createDefaultAppRegistry({ modelClasses: badModels, namespace: 'probe' })
      ).toThrow(SchemaValidationError)
    })

    it("validate: 'off' returns the registry despite errors", () => {
      const registry = createDefaultAppRegistry({
        modelClasses: badModels,
        namespace: 'probe',
        validate: 'off'
      })
      expect(registry.size).toBeGreaterThan(0)
    })

    it('passes clean registries silently', () => {
      expect(() =>
        createDefaultAppRegistry({ modelClasses: goodModels, namespace: 'probe' })
      ).not.toThrow()
    })
  })
})
