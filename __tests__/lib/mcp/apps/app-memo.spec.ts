/**
 * What an app registry derives once per process, and what it never shares
 *
 * A server is built per request, and its app tools and views were derived
 * again on every build: each tool's registration, and the view's HTML with
 * the deployment's theme injected on every `resources/read`. They are now
 * derived once and kept, by a key that holds everything the value depends
 * on: whether the host renders views and the scopes the caller is granted,
 * which also decide the cache scope its views are served under. A request
 * that differs in any of them gets its own value, so no caller is handed
 * tools or views derived for another; an identical request reuses what the
 * first derived.
 *
 * A model's list, detail and form schema is derived on every call, not kept:
 * a model may change after a first call, an attribute may hold a function,
 * which no copy of a kept schema carries, and deriving one costs less than
 * copying it.
 *
 * The protocol seam's registrations are recorded, as registered, through a
 * mock that passes each one on to the real seam.
 */

import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { z } from 'zod'

import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import {
  APP_PLANS_PER_REGISTRY,
  type AppDefinition,
  AppRegistry
} from '#src/mcp/apps/lib/registry.js'
import type * as ProtocolModule from '#src/mcp/protocol/index.js'
import type { McpServerHandle } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { configureLogging } from '#src/runtime/logger.js'

import { Book, bookshelfApps } from '../../../__fixtures__/bookshelf-apps.js'

const seen = vi.hoisted(() => ({
  tools: [] as Array<{ server: unknown; name: string; registration: Record<string, unknown> }>,
  resources: [] as Array<{
    server: unknown
    uri: string
    registration: { cache: { scope: string } }
  }>
}))

vi.mock('#src/mcp/protocol/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ProtocolModule>()
  return {
    ...actual,
    registerAppTool: ((server, name, registration, handler) => {
      seen.tools.push({ server, name, registration: registration as Record<string, unknown> })
      actual.registerAppTool(server, name, registration, handler)
    }) satisfies typeof actual.registerAppTool,
    registerAppResource: ((server, name, uri, registration, read) => {
      seen.resources.push({ server, uri, registration })
      actual.registerAppResource(server, name, uri, registration, read)
    }) satisfies typeof actual.registerAppResource
  }
})

configureLogging({ level: 'error' })

const { toolRegistry } = bookshelfApps()

function appRegistry() {
  return createDefaultAppRegistry({
    modelClasses: { book: Book },
    namespace: 'bookshelf',
    themeOverrides: { cssVariables: { '--acc': '#0a84ff' } },
    requiredScopes: { 'find-model-app': ['books:read'] }
  })
}

interface Facets {
  rendersViews?: boolean
  grantedScopes?: string[]
}

function build(registry: ReturnType<typeof appRegistry>, { rendersViews, grantedScopes }: Facets) {
  return createServer({
    name: 'bookshelf',
    version: '1.0.0',
    transport: 'in-memory',
    client: { name: 'host', ...(rendersViews !== undefined && { rendersViews }) },
    toolRegistry,
    appRegistry: registry,
    getAccessToken: async () => 'token',
    ...(grantedScopes && { grantedScopes })
  })
}

function toolsOf(server: McpServerHandle) {
  return new Map(seen.tools.filter((t) => t.server === server).map((t) => [t.name, t]))
}

function resourcesOf(server: McpServerHandle) {
  return new Map(seen.resources.filter((r) => r.server === server).map((r) => [r.uri, r]))
}

async function connect(server: McpServerHandle): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'host', version: '1.0.0' })
  await client.connect(clientTransport)
  return client
}

const FIND_VIEW = 'ui://bookshelf/find-model-app'

beforeEach(() => {
  seen.tools.length = 0
  seen.resources.length = 0
})

it('two requests that differ in view support, granted scopes or cache scope never share a derived schema or view', async () => {
  const registry = appRegistry()

  // View support: the tool a host without views is listed carries no output schema.
  const renders = toolsOf(build(registry, { rendersViews: true }))
  const withoutViews = toolsOf(build(registry, { rendersViews: false }))
  expect(renders.get('find_model_app')!.registration.outputSchema).toBeDefined()
  expect(withoutViews.get('find_model_app')!.registration.outputSchema).toBeUndefined()
  expect(withoutViews.get('find_model_app')!.registration).not.toBe(
    renders.get('find_model_app')!.registration
  )
  expect(withoutViews.get('select_find_records')!.registration.listed).toBe(false)
  expect(renders.get('select_find_records')!.registration.listed).not.toBe(false)

  // Granted scopes: a caller is registered only what its scopes grant, whoever came first.
  const reader = build(registry, { rendersViews: true, grantedScopes: ['books:read'] })
  const stranger = build(registry, { rendersViews: true, grantedScopes: [] })
  expect(toolsOf(reader).has('find_model_app')).toBe(true)
  expect(toolsOf(stranger).has('find_model_app')).toBe(false)
  expect(toolsOf(stranger).has('select_find_records')).toBe(false)
  expect(resourcesOf(reader).has(FIND_VIEW)).toBe(true)
  expect(resourcesOf(stranger).has(FIND_VIEW)).toBe(false)

  // Cache scope: a view filtered by scopes is read `private`, an unfiltered one `public`.
  const unfiltered = build(registry, { rendersViews: true })
  expect(resourcesOf(reader).get(FIND_VIEW)!.registration.cache.scope).toBe('private')
  expect(resourcesOf(unfiltered).get(FIND_VIEW)!.registration.cache.scope).toBe('public')

  // A schema a call derives is the caller's own: what one call does to it reaches no other.
  const find = registry.getApp('find_model_app') as AppDefinition
  const first = await find.handleToolCall!({ model: 'book' }, { rendersViews: true })
  const schema = first.structuredContent!.schema as { columns: Array<{ label: string }> }
  schema.columns[0]!.label = 'Changed by the first caller'
  const second = await find.handleToolCall!({ model: 'book' }, { rendersViews: true })
  const again = second.structuredContent!.schema as { columns: Array<{ label: string }> }
  expect(again).not.toBe(schema)
  expect(again.columns[0]!.label).not.toBe('Changed by the first caller')
})

it('a tool registration and a view derived for one request are reused by the next identical one', async () => {
  const registry = appRegistry()
  const injected = vi.spyOn(registry, 'injectIntoHead')

  const first = build(registry, { rendersViews: true, grantedScopes: ['books:read'] })
  const second = build(registry, { rendersViews: true, grantedScopes: ['books:read'] })
  const firstTools = toolsOf(first)
  const secondTools = toolsOf(second)
  expect([...secondTools.keys()]).toEqual([...firstTools.keys()])
  for (const [name, { registration }] of firstTools) {
    expect({ name, same: secondTools.get(name)!.registration === registration }).toEqual({
      name,
      same: true
    })
  }

  // The view's HTML is injected once, then served as it was.
  const reads: string[] = []
  for (const server of [first, second]) {
    const client = await connect(server)
    const { contents } = await client.readResource({ uri: FIND_VIEW })
    reads.push((contents[0] as { text: string }).text)
    await client.close()
  }
  expect(reads[1]).toBe(reads[0])
  expect(reads[0]).toContain('--acc:#0a84ff')
  expect(injected).toHaveBeenCalledTimes(1)
})

it('a registry keeps the registrations of at most APP_PLANS_PER_REGISTRY sets of facets, deriving the least recently used again', () => {
  const registry = appRegistry()
  const registrationFor = (scope: string) =>
    toolsOf(build(registry, { rendersViews: true, grantedScopes: [scope] })).get('show_model_app')!
      .registration

  const kept = Array.from({ length: APP_PLANS_PER_REGISTRY }, (_, i) => registrationFor(`s${i}`))
  // A set used again is the one used last, and is kept.
  expect(registrationFor('s0')).toBe(kept[0])
  // One set more drops the one used least recently, s1, and no other.
  registrationFor(`s${APP_PLANS_PER_REGISTRY}`)
  expect(registrationFor('s0')).toBe(kept[0])
  expect(registrationFor('s1')).not.toBe(kept[1])
  expect(registrationFor('s1')).toBe(registrationFor('s1'))
})

describe('a model is read as it is on each call', () => {
  // A deployer's attribute may hold a function, such as a check its own code runs.
  function shelfOf(attributes: Record<string, Record<string, unknown>>) {
    class Novel extends Book {
      static override attributes = { ...Book.attributes, ...attributes } as typeof Book.attributes
    }
    const { store } = bookshelfApps({ models: { book: Novel } })
    const registry = createDefaultAppRegistry({
      modelClasses: { book: Novel },
      namespace: 'bookshelf',
      // The form names a field the model is given only after the first call.
      formClasses: { book: { fields: ['title', 'shelf'] } },
      validate: 'off'
    })
    const call = (tool: string, args: Record<string, unknown>) =>
      (registry.getApp(tool) as AppDefinition).handleToolCall!(args, {
        dataLayer: store,
        rendersViews: true
      })
    return { Novel, call }
  }

  it('a model whose attribute holds a function still opens its form and its record', async () => {
    const { call } = shelfOf({
      title: {
        type: 'string',
        label: 'Title',
        required: true,
        validation: { maxLength: 200, check: (value: string) => value.trim() === value }
      }
    })
    const form = await call('new_model_app', { model: 'book', mode: 'form' })
    expect(form.isError ?? false).toBe(false)
    const record = await call('show_model_app', { model: 'book', ids: ['1'] })
    expect(record.isError ?? false).toBe(false)
  })

  it('an attribute added after a first call is shown', async () => {
    const { Novel, call } = shelfOf({})
    const fieldsOf = async () => {
      const form = await call('new_model_app', { model: 'book', mode: 'form' })
      return JSON.stringify(form.structuredContent!.schema)
    }
    const detailOf = async () => {
      const record = await call('show_model_app', { model: 'book', ids: ['1'] })
      return JSON.stringify(record.structuredContent!.schema)
    }
    const columnsOf = async () => {
      const table = await call('find_model_app', { model: 'book' })
      return JSON.stringify(table.structuredContent!.schema)
    }
    for (const read of [fieldsOf, detailOf, columnsOf]) {
      expect(await read()).not.toContain('Shelf')
    }

    Novel.attributes = { ...Novel.attributes, shelf: { type: 'string', label: 'Shelf' } }

    expect(await fieldsOf()).toContain('Shelf')
    expect(await detailOf()).toContain('Shelf')
    expect(await columnsOf()).toContain('Shelf')
  })
})

it('an app registered again is listed, called and served as it now is', async () => {
  const shelf = {
    name: 'Shelf',
    description: 'Shows a shelf',
    toolName: 'show_shelf_app',
    resourceUri: 'ui://bookshelf/shelf',
    toolDescription: 'Shows a shelf',
    toolInputSchema: { shelf: z.string().optional() } as Record<string, z.ZodTypeAny>,
    handleToolCall: async (args: Record<string, unknown>) => ({
      content: [{ type: 'text' as const, text: JSON.stringify(args) }]
    }),
    getHtml: () => '<html><head></head><body>first shelf</body></html>'
  } satisfies AppDefinition
  const registry = new AppRegistry([shelf])

  async function served() {
    const client = await connect(
      createServer({
        name: 'bookshelf',
        version: '1.0.0',
        transport: 'in-memory',
        client: { name: 'host', rendersViews: true },
        toolRegistry,
        appRegistry: registry,
        getAccessToken: async () => 'token'
      })
    )
    const tool = (await client.listTools()).tools.find((t) => t.name === 'show_shelf_app')!
    const resource = (await client.listResources()).resources.find(
      (r) => r.uri === 'ui://bookshelf/shelf'
    )!
    const { contents } = await client.readResource({ uri: 'ui://bookshelf/shelf' })
    const called = await client.callTool({ name: 'show_shelf_app', arguments: { row: 2 } })
    await client.close()
    return {
      description: tool.description,
      properties: Object.keys(tool.inputSchema.properties ?? {}),
      resourceDescription: resource.description,
      html: (contents[0] as { text: string }).text,
      rowAccepted: !called.isError
    }
  }

  expect(await served()).toEqual({
    description: 'Shows a shelf',
    properties: ['shelf'],
    resourceDescription: 'Shows a shelf',
    html: '<html><head></head><body>first shelf</body></html>',
    rowAccepted: false
  })

  // Changed in place, as a deployer wrapping it after getApp may, and registered again.
  shelf.toolInputSchema.row = z.number().optional()
  shelf.toolDescription = 'Shows a shelf and a row'
  shelf.description = 'Shows a shelf and its rows'
  shelf.getHtml = () => '<html><head></head><body>second shelf</body></html>'
  registry.registerApp(shelf)

  expect(await served()).toEqual({
    description: 'Shows a shelf and a row',
    properties: ['shelf', 'row'],
    resourceDescription: 'Shows a shelf and its rows',
    html: '<html><head></head><body>second shelf</body></html>',
    rowAccepted: true
  })
})

it('a server built before an app is registered again serves the view it was built with, and keeps nothing a later server serves', async () => {
  const app = (body: string) =>
    ({
      name: 'Shelf',
      description: 'Shows a shelf',
      toolName: 'show_shelf_app',
      resourceUri: 'ui://bookshelf/shelf',
      handleToolCall: async () => ({ content: [{ type: 'text' as const, text: body }] }),
      getHtml: () => `<html><head></head><body>${body}</body></html>`
    }) satisfies AppDefinition
  const registry = new AppRegistry([app('first shelf')])
  const serve = () =>
    connect(
      createServer({
        name: 'bookshelf',
        version: '1.0.0',
        transport: 'in-memory',
        client: { name: 'host', rendersViews: true },
        toolRegistry,
        appRegistry: registry,
        getAccessToken: async () => 'token'
      })
    )
  const read = async (client: Client) =>
    ((await client.readResource({ uri: 'ui://bookshelf/shelf' })).contents[0] as { text: string })
      .text

  const older = await serve()
  registry.registerApp(app('second shelf'))

  // The older server reads after the registration: it serves its own app's view, as its tools are.
  expect(await read(older)).toContain('first shelf')
  const newer = await serve()
  expect(await read(newer)).toContain('second shelf')
  // What the newer server keeps does not reach the older one.
  expect(await read(older)).toContain('first shelf')
  expect(await read(newer)).toContain('second shelf')
  await older.close()
  await newer.close()
})

describe('registering one app again leaves the views of the others kept', () => {
  const app = (
    name: string,
    body: string,
    getHtml = () => `<html><head></head><body>${body}</body></html>`
  ) =>
    ({
      name,
      description: `Shows a ${name}`,
      toolName: `show_${name}_app`,
      resourceUri: `ui://bookshelf/${name}`,
      handleToolCall: async () => ({ content: [{ type: 'text' as const, text: body }] }),
      getHtml
    }) satisfies AppDefinition

  it('registering one app again leaves the views of the others kept, on older servers and newer ones', async () => {
    const authorHtml = vi.fn(() => '<html><head></head><body>authors</body></html>')
    const registry = new AppRegistry([
      app('shelf', 'first shelf'),
      app('author', 'authors', authorHtml)
    ])
    const serve = () =>
      connect(
        createServer({
          name: 'bookshelf',
          version: '1.0.0',
          transport: 'in-memory',
          client: { name: 'host', rendersViews: true },
          toolRegistry,
          appRegistry: registry,
          getAccessToken: async () => 'token'
        })
      )
    const read = async (client: Client, name: string) =>
      (
        (await client.readResource({ uri: `ui://bookshelf/${name}` })).contents[0] as {
          text: string
        }
      ).text

    const older = await serve()
    expect(await read(older, 'author')).toContain('authors')
    registry.registerApp(app('shelf', 'second shelf'))
    const newer = await serve()
    for (let i = 0; i < 5; i++) {
      expect(await read(older, 'author')).toContain('authors')
      expect(await read(newer, 'author')).toContain('authors')
    }
    // Only the app registered again is served apart on the older server.
    expect(await read(older, 'shelf')).toContain('first shelf')
    expect(await read(newer, 'shelf')).toContain('second shelf')
    await older.close()
    await newer.close()
    expect(authorHtml).toHaveBeenCalledTimes(1)
  })

  it('an app registered again 2,000 times leaves one entry per app in every map the registry keeps', async () => {
    const registry = new AppRegistry([app('shelf', 'shelf 0'), app('author', 'authors')])
    const serveAndRead = async () => {
      const client = await connect(
        createServer({
          name: 'bookshelf',
          version: '1.0.0',
          transport: 'in-memory',
          client: { name: 'host', rendersViews: true },
          toolRegistry,
          appRegistry: registry,
          getAccessToken: async () => 'token'
        })
      )
      await client.readResource({ uri: 'ui://bookshelf/shelf' })
      await client.readResource({ uri: 'ui://bookshelf/author' })
      await client.close()
    }
    await serveAndRead()
    for (let i = 1; i <= 2000; i++) registry.registerApp(app('shelf', `shelf ${i}`))
    await serveAndRead()
    // Every Map the registry holds, whatever its name: none holds more than one entry per app.
    const sizes = Object.fromEntries(
      Object.entries(registry as unknown as Record<string, unknown>)
        .filter(([, value]) => value instanceof Map)
        .map(([name, value]) => [name, (value as Map<unknown, unknown>).size])
    )
    expect(Object.keys(sizes).length).toBeGreaterThan(0)
    expect(Object.values(sizes).every((size) => size <= 2)).toBe(true)
    expect(sizes).toMatchObject({ _apps: 2, _views: 2 })
  })
})
