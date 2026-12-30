/**
 * Clients on revisions older than 2025-11-25 are served at their own revision
 *
 * The endpoint serves a request without the 2026-07-28 envelope statelessly,
 * as revision 2025-11-25 allows, and the SDK agrees in `initialize` to the
 * revision the client asks for when it supports it. So a client on
 * 2025-06-18 or 2025-03-26 is answered at its own revision, with no session
 * id, and lists and calls a tool, sending its revision in the
 * `MCP-Protocol-Version` header as 2025-06-18 requires (2025-03-26 sends
 * none). Over stdio, a 2024-11-05 client's `initialize` is answered at
 * 2024-11-05, and the connection is served on the path a 2025-11-25 one
 * is. What such a client is served is stated in the transport guide.
 */

import { spawn } from 'node:child_process'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { createInterface } from 'node:readline'

import { HttpServer } from '#src/mcp/http-server.js'

import { createBookshelfServer, SERVER_NAME } from '../../__fixtures__/bookshelf-server.js'
import { postRpc, rpcMessages } from '../../__fixtures__/oauth-http-server.js'

let listener: http.Server
let mcpUrl: string

beforeAll(async () => {
  listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const server = new HttpServer({
    port: 0,
    baseUrl,
    accessToken: 'bookshelf-token',
    mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
  })
  listener.on('request', server.app)
  mcpUrl = `${baseUrl}/mcp`
})

afterAll(async () => {
  listener.closeAllConnections()
  await new Promise<void>((resolve) => listener.close(() => resolve()))
})

const SOURCE_LOADER = path.resolve(import.meta.dirname, '../../__fixtures__/source-loader.mjs')
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../__fixtures__/bookshelf-stdio.ts')

const revisions: Array<[string, Record<string, string>]> = [
  ['2025-06-18', { 'mcp-protocol-version': '2025-06-18' }],
  ['2025-03-26', {}]
]

describe.each(revisions)('a client on %s over HTTP', (revision, headers) => {
  it(`a ${revision} client lists and calls a tool`, async () => {
    const opening = await postRpc(mcpUrl, 'initialize', {
      protocolVersion: revision,
      capabilities: {},
      clientInfo: { name: 'older-client', version: '1.0.0' }
    })
    expect(opening.status).toBe(200)
    expect(opening.headers.get('mcp-session-id')).toBeNull()
    const [initialized] = await rpcMessages(opening)
    expect(initialized).toMatchObject({
      result: { protocolVersion: revision, serverInfo: { name: SERVER_NAME } }
    })

    const listing = await postRpc(mcpUrl, 'tools/list', {}, headers)
    const [listed] = await rpcMessages(listing)
    const names = (listed!.result as { tools: Array<{ name: string }> }).tools.map(
      (tool) => tool.name
    )
    expect(names).toContain('find_book')

    const calling = await postRpc(
      mcpUrl,
      'tools/call',
      { name: 'find_book', arguments: { title: 'Dune' } },
      headers
    )
    const [called] = await rpcMessages(calling)
    expect(called).toMatchObject({
      result: { content: [{ type: 'text', text: 'Found "Dune" on the shelf' }] }
    })
  })
})

describe('a client on 2024-11-05 over stdio', () => {
  it('a 2024-11-05 client lists and calls a tool', async () => {
    const child = spawn(process.execPath, ['--import', SOURCE_LOADER, STDIO_SERVER], {
      env: { ...process.env, LOG_LEVEL: 'error' },
      stdio: ['pipe', 'pipe', 'inherit']
    })
    const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const ask = async (id: number, method: string, params: Record<string, unknown>) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      const { value } = await replies.next()
      return JSON.parse(value as string) as { result: Record<string, unknown> }
    }
    try {
      const initialized = await ask(1, 'initialize', {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: { name: 'older-client', version: '1.0.0' }
      })
      expect(initialized.result).toMatchObject({
        protocolVersion: '2024-11-05',
        serverInfo: { name: SERVER_NAME }
      })
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`
      )

      const listed = await ask(2, 'tools/list', {})
      expect((listed.result.tools as Array<{ name: string }>).map((tool) => tool.name)).toContain(
        'find_book'
      )

      const called = await ask(3, 'tools/call', { name: 'find_book', arguments: { title: 'Dune' } })
      expect(called.result).toMatchObject({
        content: [{ type: 'text', text: 'Found "Dune" on the shelf' }]
      })
    } finally {
      child.kill()
    }
  }, 20000)
})
