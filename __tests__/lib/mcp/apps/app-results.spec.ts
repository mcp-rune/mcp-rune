/**
 * What an app tool's result carries, for each client class the server holds
 *
 * The dated MCP Apps revision (2026-01-26) puts text for the model and for a
 * text-only host in `content`, and the data a view renders in
 * `structuredContent`, which a host need not show the model. Each app tool
 * whose result a view renders answers so:
 *
 * - a host that renders views, or whose support is unknown, gets the view's
 *   data in `structuredContent`, under the `outputSchema` the tool declares,
 *   and the summary of `format-summary.ts` first in `content`: the count
 *   and the ids, never the records' fields;
 * - a host known not to render views is listed the tool without an output
 *   schema and gets today's text result, the records in `content`.
 *
 * The payloads are small whatever the channel, since not every host keeps
 * `structuredContent` from the model: the find tool sends the columns asked
 * for and the schema once, the view-selection tool a page of records, not
 * the selection's id list.
 *
 * A declared output schema makes the SDK refuse a complete result without
 * valid structured content, so every error path of every app tool is marked
 * `isError`, and a view reads `structuredContent` first and the JSON in
 * `content` when there is none, as a host's cached view or a server on the
 * old shape sends it. The workflow panel's workflows ride in its own result;
 * its data tool stays, for a view a host has cached. A view's first paint is
 * a skeleton.
 *
 * Every test runs over the four client classes: revisions 2026-07-28 and
 * 2025-11-25, over Streamable HTTP and stdio. Whether a host renders views
 * is read per request: a 2026-07-28 request and a stdio `initialize` declare
 * their capabilities, so their host is known; a 2025-11-25 request over
 * HTTP declares none after `initialize`, so its host is always unknown there,
 * and the known-not-to-render case cannot arise on that class.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { HttpServer } from '#src/mcp/http-server.js'
import { configureLogging } from '#src/runtime/logger.js'

import {
  APP_RESULTS_SERVER_NAME,
  createAppResultsServer
} from '../../../__fixtures__/app-results-server.js'
import { MODERN_REVISION } from '../../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  type ConnectOptions,
  connectOverHttp,
  connectOverStdio
} from '../../../__fixtures__/protocol-client.js'

configureLogging({ level: 'error' })

const LEGACY_REVISION = '2025-11-25'
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../../__fixtures__/app-results-stdio.ts')

interface ToolResultShape {
  content: Array<{ type: string; text?: string }>
  structuredContent?: Record<string, unknown>
  isError?: boolean
  _meta?: Record<string, unknown>
}

let listener: http.Server | null = null

async function serveOverHttp(): Promise<string> {
  listener ??= await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  if (listener.listenerCount('request') === 0) {
    const server = new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'bookshelf-token',
      mcp: { name: APP_RESULTS_SERVER_NAME, createServer: createAppResultsServer }
    })
    listener.on('request', server.app)
  }
  return `${baseUrl}/mcp`
}

afterAll(async () => {
  listener?.closeAllConnections()
  await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
})

type Connect = (options: ConnectOptions) => Promise<Connection>

interface ClientClass {
  name: string
  connect: Connect
  options: ConnectOptions
  /** Whether a host declaring no Apps extension is known not to render views on this class. */
  knowsAHostWithoutViews: boolean
}

const CLASSES: ClientClass[] = [
  {
    name: `${MODERN_REVISION} over HTTP`,
    connect: async (o) => connectOverHttp(await serveOverHttp(), o),
    options: { revision: MODERN_REVISION },
    knowsAHostWithoutViews: true
  },
  {
    name: `${MODERN_REVISION} over stdio`,
    connect: (o) => connectOverStdio(STDIO_SERVER, o),
    options: { revision: MODERN_REVISION },
    knowsAHostWithoutViews: true
  },
  {
    name: `${LEGACY_REVISION} over HTTP`,
    connect: async (o) => connectOverHttp(await serveOverHttp(), o),
    options: {},
    knowsAHostWithoutViews: false
  },
  {
    name: `${LEGACY_REVISION} over stdio`,
    connect: (o) => connectOverStdio(STDIO_SERVER, o),
    options: {},
    knowsAHostWithoutViews: true
  }
]

function textOf(result: ToolResultShape): string {
  return result.content.map((block) => (block.type === 'text' ? (block.text ?? '') : '')).join('\n')
}

/** The data a view reads from `result`: its structured content, or the JSON its first text carries. */
function payloadOf(result: ToolResultShape): Record<string, unknown> {
  return (
    result.structuredContent ??
    (JSON.parse(result.content.find((block) => block.type === 'text')!.text!) as Record<
      string,
      unknown
    >)
  )
}

describe.each(CLASSES)('a client on $name', (clientClass) => {
  const { connect, options, knowsAHostWithoutViews } = clientClass
  let renders: Connection
  let withoutViews: Connection

  beforeAll(async () => {
    ;[renders, withoutViews] = await Promise.all([
      connect({ ...options, rendersViews: true }),
      connect({ ...options, rendersViews: false })
    ])
  }, 30000)

  afterAll(async () => {
    await Promise.all([renders?.close(), withoutViews?.close()])
  })

  async function call(
    connection: Connection,
    name: string,
    args: Record<string, unknown>
  ): Promise<ToolResultShape> {
    return (await connection.client.callTool({ name, arguments: args })) as ToolResultShape
  }

  async function selectionOf(connection: Connection, ids: string[]): Promise<string> {
    const added = await call(connection, 'add_to_selection', { model: 'book', ids })
    return (JSON.parse(textOf(added)) as { selection: { selectionId: string } }).selection
      .selectionId
  }

  it('the find tool sends only the columns asked for, and the schema once per result', async () => {
    for (const connection of knowsAHostWithoutViews ? [renders, withoutViews] : [renders]) {
      const result = await call(connection, 'find_model_app', { model: 'book', columns: ['title'] })
      const payload = payloadOf(result) as {
        schema: { columns: Array<{ name: string }> }
        records: Array<Record<string, unknown>>
      }

      expect(payload.schema.columns.map((column) => column.name)).toEqual(['title'])
      expect(payload.records).toEqual([
        { id: '1', title: 'Dune' },
        { id: '2', title: 'Hyperion' }
      ])
      // `searchFields` is a key of the list schema alone.
      expect(JSON.stringify(result).split('searchFields').length - 1).toBe(1)
    }
  })

  it('the view-selection tool sends a page of records, not the full id list', async () => {
    const ids = Array.from({ length: 120 }, (_, i) => String(i + 1))
    for (const connection of knowsAHostWithoutViews ? [renders, withoutViews] : [renders]) {
      const selectionId = await selectionOf(connection, ids)
      const result = await call(connection, 'view_selection_app', { selectionId })
      const payload = payloadOf(result) as Record<string, unknown> & {
        records: Array<{ id: string }>
      }

      expect(payload.records).toHaveLength(50)
      expect(payload.records.map((record) => record.id)).toEqual(ids.slice(0, 50))
      expect(payload).toMatchObject({ view: 'ids', total: 120 })
      expect(payload).not.toHaveProperty('ids')
      expect(JSON.stringify(result)).not.toContain('"120"')
    }
  })
})
