/**
 * What the MCP endpoint answers a body it cannot parse, for both revisions
 *
 * The JSON body parser refuses a body that is not JSON (400) or is over its
 * 100 kB limit (413). The endpoint answers each with that status and a
 * JSON-RPC error a client can read: a parse error (-32700) for malformed
 * JSON, and an error naming the limit for a body that is too large. A
 * 2026-07-28 request names its revision in the `MCP-Protocol-Version`
 * header; a 2025-11-25 one in the same header, after its `initialize`.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { HttpServer } from '#src/mcp/http-server.js'

import { createBookshelfServer, SERVER_NAME } from '../../__fixtures__/bookshelf-server.js'

const PARSE_ERROR = -32700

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

function post(revision: string, body: string): Promise<Response> {
  return fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': revision
    },
    body
  })
}

describe.each(['2026-07-28', '2025-11-25'])(
  'a body the endpoint cannot parse, at %s',
  (revision) => {
    it('a malformed JSON body is answered 400 with a JSON-RPC parse error', async () => {
      const reply = await post(revision, '{"jsonrpc": "2.0", "id": 1, "method": ')

      expect(reply.status).toBe(400)
      expect(reply.headers.get('content-type')).toContain('application/json')
      expect(await reply.json()).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: { code: PARSE_ERROR, message: expect.stringMatching(/parse error/i) }
      })
    })

    it('a body over the size limit is answered 413', async () => {
      const padding = 'x'.repeat(101 * 1024)
      const reply = await post(
        revision,
        JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { padding } })
      )

      expect(reply.status).toBe(413)
      expect(reply.headers.get('content-type')).toContain('application/json')
      expect(await reply.json()).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: { code: expect.any(Number), message: expect.stringMatching(/too large/i) }
      })
    })
  }
)
