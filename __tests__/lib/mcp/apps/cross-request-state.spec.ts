/**
 * Selections and collected form data across requests
 *
 * A selection a view stores and the form data the Center-of-Control flow
 * collects are read by a later tool call, which may reach another server
 * build than the one that stored them, since the transport builds a server
 * per request. So the stores live
 * once per process, outside `createServer`; an entry is addressed by the
 * handle its store minted, and is partitioned by the principal that stored
 * it, so a handle presented by anyone else is not found.
 *
 * Without this, each server build had empty stores of its own, and entries
 * were keyed by model name alone, so a process-wide store would have mixed
 * every caller's selections.
 *
 * These tests run a real `HttpServer` in OAuth mode with the in-process
 * authorization server stub; every request gets its own server build, and
 * each token names its principal, or, without a subject, its client. The
 * server's `createServer` callback forwards no principal: it reaches the
 * stores from the request itself.
 */

import { centerOfControlExtension } from '#src/extensions/center-of-control.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import type { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { configureLogging } from '#src/runtime/logger.js'

import {
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../../__fixtures__/oauth-http-server.js'
import { type Connection, connectOverHttp } from '../../../__fixtures__/protocol-client.js'

class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true }
  }
}

const MODELS = { book: Book }

configureLogging({ level: 'error' })

let served: ServedOAuthHttpServer | null = null
const connections: Connection[] = []

afterEach(async () => {
  await Promise.all(connections.splice(0).map((connection) => connection.close()))
  await served?.close()
  served = null
})

function appRegistry(): AppRegistry {
  return createDefaultAppRegistry({ modelClasses: MODELS, namespace: 'bookshelf' })
}

async function serve(apps: AppRegistry = appRegistry(), withCenterOfControl = false) {
  served = await serveOAuthHttpServer({
    toolRegistry: () => new ToolRegistry({ models: MODELS, toolClasses: {} }),
    appRegistry: apps,
    ...(withCenterOfControl
      ? { toolFlowExtensions: { centerOfControl: centerOfControlExtension() } }
      : {})
  })
  return served
}

/** A new client for the principal `sub`, each of whose requests gets its own server build. */
async function connectAs(sub: string) {
  return connectWithToken(served!.authServer.issueToken('books:read', { sub }))
}

/** A new client of the OAuth client `client_id`, with a token whose introspection names no subject. */
async function connectAsClient(client_id: string) {
  return connectWithToken(served!.authServer.issueToken('books:read', { sub: null, client_id }))
}

async function connectWithToken(token: string) {
  const connection = await connectOverHttp(`${served!.baseUrl}/mcp`, {
    headers: { Authorization: `Bearer ${token}` }
  })
  connections.push(connection)
  const client = connection.client
  return async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args })
    const [first] = result.content as Array<{ text: string }>
    return { isError: result.isError === true, body: JSON.parse(first.text) }
  }
}

async function selectBooks(call: Awaited<ReturnType<typeof connectAs>>, ids: string[]) {
  const { body } = await call('select_find_records', {
    model: 'book',
    mode: 'ids',
    ids,
    total: ids.length
  })
  return body.selection.selectionId as string
}

describe('selections across requests', () => {
  it('a selection stored in one request is read back in a later request by its handle', async () => {
    await serve()
    const selectionId = await selectBooks(await connectAs('ada'), ['1', '2'])

    const later = await connectAs('ada')
    const { isError, body } = await later('get_selection', { selectionId })

    expect(isError).toBe(false)
    expect(body.selection).toMatchObject({ selectionId, model: 'book', ids: ['1', '2'] })
  })

  it("two principals behind a createServer callback that forwards nothing never see each other's selection", async () => {
    await serve()
    const ada = await connectAs('ada')
    const selectionId = await selectBooks(ada, ['secret-1'])

    const grace = await connectAs('grace')
    const listed = await grace('get_selection', {})
    await grace('clear_selection', {})

    expect(listed.body.selections).toEqual([])
    expect((await ada('get_selection', { selectionId })).body.selection.ids).toEqual(['secret-1'])
  })

  it('a selection handle presented by another principal is not found', async () => {
    await serve()
    const selectionId = await selectBooks(await connectAs('ada'), ['1'])

    const grace = await connectAs('grace')
    const read = await grace('get_selection', { selectionId })
    const listed = await grace('get_selection', {})

    expect(read.isError).toBe(true)
    expect(read.body.error).toMatch(/not found/)
    expect(listed.body.selections).toEqual([])
  })

  it('a token whose introspection carries no subject is identified by its client', async () => {
    await serve()
    const selectionId = await selectBooks(await connectAsClient('shared-client'), ['1'])

    const sameClient = await connectAsClient('shared-client')
    const otherClient = await connectAsClient('other-client')

    expect((await sameClient('get_selection', { selectionId })).body.selection.ids).toEqual(['1'])
    expect((await otherClient('get_selection', { selectionId })).body.code).toBe(
      'selection_not_found'
    )
  })

  it('two selections of the same model by one principal are kept apart', async () => {
    await serve()
    const ada = await connectAs('ada')
    const first = await selectBooks(ada, ['1'])
    const second = await selectBooks(ada, ['2', '3'])

    expect(second).not.toBe(first)
    expect((await ada('get_selection', { selectionId: first })).body.selection.ids).toEqual(['1'])
    expect((await ada('get_selection', { selectionId: second })).body.selection.ids).toEqual([
      '2',
      '3'
    ])
  })

  it('the store is built once, not once per server build', async () => {
    const apps = appRegistry()
    const storesSeen: unknown[] = []
    apps.registerApp({
      toolName: 'probe_selection_store',
      name: 'Probe',
      description: 'Records the selection store its context carries',
      toolInputSchema: {},
      handleToolCall: async (_args, context) => {
        storesSeen.push(context.selectionStore)
        return textResult('{}')
      }
    })
    await serve(apps)

    await (
      await connectAs('ada')
    )('probe_selection_store', {})
    await (
      await connectAs('ada')
    )('probe_selection_store', {})

    expect(storesSeen).toHaveLength(2)
    expect(storesSeen[0]).toBeDefined()
    expect(storesSeen[1]).toBe(storesSeen[0])
  })
})

describe('collected form data across requests', () => {
  it('form data collected for review is found by the request that submits it', async () => {
    await serve(appRegistry(), true)
    const collected = await (
      await connectAs('ada')
    )('collect_form_data', { model: 'book', fields: { title: 'Dune' } })
    const formDataId = collected.body.entry.formDataId as string

    const submitting = await connectAs('ada')
    const { isError, body } = await submitting('get_form_data', { formDataId })
    const otherPrincipal = await (await connectAs('grace'))('get_form_data', { formDataId })

    expect(isError).toBe(false)
    expect(body.entry).toMatchObject({ formDataId, model: 'book', fields: { title: 'Dune' } })
    expect(otherPrincipal.isError).toBe(true)
  })
})
