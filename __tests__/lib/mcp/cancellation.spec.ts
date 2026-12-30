/**
 * A client that cancels a call, or disconnects during it, stops the backend
 * read the call is waiting on; a write already sent completes
 *
 * The slow-backend server's tools and app reach a backend this test runs
 * over HTTP, through the data layer and an API client on `fetch` that hands
 * each request the `signal` its options carry. The backend holds every read
 * open and answers a write after a pause, recording whether each request
 * was aborted before it was answered.
 *
 * Each of the four client classes the server holds (2026-07-28 and
 * 2025-11-25, over HTTP and over stdio) calls a tool, and an app, whose
 * backend read is slow, and cancels it: the backend sees the request
 * aborted. Over HTTP a client that drops its connection does the same. A
 * write the backend already received completes when the client disconnects,
 * so no backend write is left half done.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { HttpServer } from '#src/mcp/http-server.js'

import { MODERN_REVISION } from '../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  type ConnectOptions,
  connectOverHttp,
  connectOverStdio
} from '../../__fixtures__/protocol-client.js'
import {
  createSlowBackendServer,
  SLOW_SERVER_NAME
} from '../../__fixtures__/slow-backend-server.js'

const LEGACY_REVISION = '2025-11-25'
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../__fixtures__/slow-backend-stdio.ts')
const WRITE_PAUSE_MS = 300

interface BackendRequest {
  method: string
  path: string
  aborted: boolean
  answered: boolean
}

let backend: http.Server
const received: BackendRequest[] = []

beforeAll(async () => {
  backend = await new Promise<http.Server>((resolve) => {
    const server = http
      .createServer((req, res) => {
        const seen: BackendRequest = {
          method: req.method ?? '',
          path: req.url ?? '',
          aborted: false,
          answered: false
        }
        received.push(seen)
        res.on('close', () => {
          if (!res.writableFinished) seen.aborted = true
        })
        res.on('finish', () => (seen.answered = true))
        // A read of the book `held` is held open until it is aborted.
        if (req.method === 'GET' && req.url === '/books/held') return
        req.resume()
        setTimeout(() => {
          res.setHeader('content-type', 'application/json')
          res.end(JSON.stringify({ data: { id: '1', type: 'books', attributes: {} } }))
        }, WRITE_PAUSE_MS)
      })
      .listen(0, '127.0.0.1', () => resolve(server))
  })
  process.env.SLOW_BACKEND_URL = `http://127.0.0.1:${(backend.address() as AddressInfo).port}`
})

afterAll(async () => {
  delete process.env.SLOW_BACKEND_URL
  backend.closeAllConnections()
  await new Promise<void>((resolve) => backend.close(() => resolve()))
})

let listener: http.Server | null = null

async function serveOverHttp(): Promise<string> {
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const server = new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: { name: SLOW_SERVER_NAME, createServer: createSlowBackendServer }
  })
  listener.on('request', server.app)
  return `${baseUrl}/mcp`
}

afterEach(async () => {
  received.length = 0
  listener?.closeAllConnections()
  await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
  listener = null
})

/** Resolves the first backend request `matches` names, once it has arrived. */
async function backendReceives(
  matches: (request: BackendRequest) => boolean
): Promise<BackendRequest> {
  for (let waited = 0; waited < 5000; waited += 20) {
    const request = received.find(matches)
    if (request) return request
    await delay(20)
  }
  throw new Error(`The backend never received the request; it received ${JSON.stringify(received)}`)
}

/** Waits until `holds` is true of `request`, or five seconds pass. */
async function eventually(
  request: BackendRequest,
  holds: (r: BackendRequest) => boolean
): Promise<void> {
  for (let waited = 0; waited < 5000 && !holds(request); waited += 20) await delay(20)
}

const READ = (request: BackendRequest): boolean =>
  request.method === 'GET' && request.path === '/books/held'
const WRITE = (request: BackendRequest): boolean => request.method === 'PATCH'

const classes: Array<[string, (options: ConnectOptions) => Promise<Connection>, ConnectOptions]> = [
  [
    `${MODERN_REVISION} over HTTP`,
    async (o) => connectOverHttp(await serveOverHttp(), o),
    { revision: MODERN_REVISION }
  ],
  [
    `${MODERN_REVISION} over stdio`,
    (o) => connectOverStdio(STDIO_SERVER, o),
    { revision: MODERN_REVISION }
  ],
  [`${LEGACY_REVISION} over stdio`, (o) => connectOverStdio(STDIO_SERVER, o), {}]
]

const callers: Array<[string, string]> = [
  ['a tool', 'read_book'],
  ['an app', 'show_slow_book_app']
]

describe.each(classes)('a client on %s', (_name, connect, options) => {
  let connection: Connection

  beforeEach(async () => {
    connection = await connect(options)
  }, 20000)

  afterEach(async () => {
    await connection?.close()
  })

  it.each(callers)(
    'a client that cancels a read stops the backend call, made by %s',
    async (_caller, toolName) => {
      const cancel = new AbortController()
      const call = connection.client
        .callTool({ name: toolName, arguments: { id: 'held' } }, { signal: cancel.signal })
        .catch((error: unknown) => error)

      const read = await backendReceives(READ)
      cancel.abort()
      await call
      await eventually(read, (r) => r.aborted)

      expect(read).toMatchObject({ path: '/books/held', aborted: true, answered: false })
    },
    20000
  )
})

describe(`a client on ${LEGACY_REVISION} over HTTP`, () => {
  it.each(callers)(
    'a client that cancels a read stops the backend call once it closes the connection, made by %s',
    async (_caller, toolName) => {
      const connection = await connectOverHttp(await serveOverHttp())
      const cancel = new AbortController()
      const call = connection.client
        .callTool({ name: toolName, arguments: { id: 'held' } }, { signal: cancel.signal })
        .catch((error: unknown) => error)

      const read = await backendReceives(READ)
      cancel.abort()
      await call
      // Its `notifications/cancelled` is a request of its own, which a stateless endpoint
      // cannot tie to the call (the protocol record): the read stops
      // when the call's connection does.
      await delay(200)
      expect(read.aborted).toBe(false)

      await connection.close()
      await eventually(read, (r) => r.aborted)

      expect(read).toMatchObject({ path: '/books/held', aborted: true, answered: false })
    },
    20000
  )
})

/** Sends one `tools/call` at `revision` over a connection `signal` drops. */
function callOverHttp(
  mcpUrl: string,
  revision: string,
  name: string,
  args: Record<string, unknown>,
  signal: AbortSignal
): Promise<unknown> {
  const modern = revision === MODERN_REVISION
  const params = {
    name,
    arguments: args,
    ...(modern && {
      _meta: {
        'io.modelcontextprotocol/protocolVersion': MODERN_REVISION,
        'io.modelcontextprotocol/clientInfo': { name: 'curl', version: '8.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {}
      }
    })
  }
  return fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': revision,
      ...(modern && { 'mcp-method': 'tools/call', 'mcp-name': name })
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
    signal
  }).catch((error: unknown) => error)
}

describe.each([MODERN_REVISION, LEGACY_REVISION])('a client over HTTP at %s', (revision) => {
  it.each(callers)(
    'a client that disconnects during a read stops the backend call, made by %s',
    async (_caller, toolName) => {
      const mcpUrl = await serveOverHttp()
      const connection = new AbortController()
      const call = callOverHttp(mcpUrl, revision, toolName, { id: 'held' }, connection.signal)

      const read = await backendReceives(READ)
      connection.abort()
      await call
      await eventually(read, (r) => r.aborted)

      expect(read).toMatchObject({ path: '/books/held', aborted: true, answered: false })
    },
    20000
  )

  it('a write already sent to the backend completes when the client disconnects', async () => {
    const mcpUrl = await serveOverHttp()
    const connection = new AbortController()
    const call = callOverHttp(
      mcpUrl,
      revision,
      'retitle_book',
      { id: '1', title: 'Dune Messiah' },
      connection.signal
    )

    const write = await backendReceives(WRITE)
    connection.abort()
    await call
    await eventually(write, (r) => r.answered || r.aborted)

    expect(write).toMatchObject({ path: '/books/1', aborted: false, answered: true })
  }, 20000)

  it('a call that has started writing completes its later reads and writes when the client disconnects', async () => {
    const mcpUrl = await serveOverHttp()
    const connection = new AbortController()
    const call = callOverHttp(
      mcpUrl,
      revision,
      'retitle_books',
      { ids: ['1', '2', '3'], title: 'Dune Messiah' },
      connection.signal
    )

    await backendReceives((r) => r.method === 'GET' && r.path === '/books/2')
    connection.abort()
    await call
    const last = await backendReceives((r) => r.method === 'PATCH' && r.path === '/books/3')
    await eventually(last, (r) => r.answered || r.aborted)

    expect(
      received.map(({ method, path, aborted, answered }) => ({ method, path, aborted, answered }))
    ).toEqual(
      ['1', '2', '3'].flatMap((id) => [
        { method: 'GET', path: `/books/${id}`, aborted: false, answered: true },
        { method: 'PATCH', path: `/books/${id}`, aborted: false, answered: true }
      ])
    )
  }, 20000)
})
