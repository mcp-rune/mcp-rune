/**
 * What the MCP endpoint answers a body it cannot parse, for both revisions
 *
 * The JSON body parser refuses a body that is not JSON (400) or is over its
 * 100 kB limit (413). The endpoint answers each with that status and a
 * JSON-RPC error a client can read: a parse error (-32700) for malformed
 * JSON, and an error naming the limit for a body that is too large. JSON
 * that is not an object or a batch is an invalid request (`-32600`, 400),
 * and a body the parser refuses for another reason, such as an encoding it
 * cannot read, gets the parser's own status. A 2026-07-28 request names its
 * revision in the `MCP-Protocol-Version` header; a 2025-11-25 one in the
 * same header, after its `initialize`.
 *
 * The parsers run for every route, but only the MCP endpoint answers in
 * JSON-RPC: an OAuth route or an unknown path that is sent a body it cannot
 * parse gets the parser's status with the server's ordinary error body.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { HttpServer } from '#src/mcp/http-server.js'

import { createBookshelfServer, SERVER_NAME } from '../../__fixtures__/bookshelf-server.js'
import {
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

const PARSE_ERROR = -32700
const INVALID_REQUEST = -32600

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

function post(
  revision: string,
  body: string,
  headers: Record<string, string> = {}
): Promise<Response> {
  return fetch(mcpUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': revision,
      ...headers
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

describe.each(['2026-07-28', '2025-11-25'])('a body that is not a request, at %s', (revision) => {
  it.each(['123', 'null', '"x"'])(
    'valid JSON that is not a request object (%s) is answered 400 with an invalid request',
    async (body) => {
      const reply = await post(revision, body)

      expect(reply.status).toBe(400)
      expect(await reply.json()).toEqual({
        jsonrpc: '2.0',
        id: null,
        error: { code: INVALID_REQUEST, message: expect.any(String) }
      })
    }
  )

  it('a body in an encoding the parser cannot read is answered 415', async () => {
    const reply = await post(revision, '{}', { 'content-encoding': 'compress' })

    expect(reply.status).toBe(415)
    expect(await reply.json()).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: INVALID_REQUEST, message: expect.any(String) }
    })
  })
})

it('a malformed body sent to the endpoint under another letter case is answered in JSON-RPC, as the router serves it', async () => {
  const reply = await fetch(mcpUrl.replace(/\/mcp$/, '/MCP'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: '{"jsonrpc": '
  })

  expect(reply.status).toBe(400)
  expect(await reply.json()).toMatchObject({
    jsonrpc: '2.0',
    id: null,
    error: { code: PARSE_ERROR }
  })
})

describe('a body another route cannot parse', () => {
  let served: ServedOAuthHttpServer

  beforeAll(async () => {
    served = await serveOAuthHttpServer()
  })

  afterAll(async () => {
    await served.close()
  })

  function postTo(url: string, body: string, contentType = 'application/json'): Promise<Response> {
    return fetch(url, { method: 'POST', headers: { 'content-type': contentType }, body })
  }

  it('malformed JSON to the registration route is answered 400 without a JSON-RPC envelope', async () => {
    const reply = await postTo(`${served.baseUrl}/oauth/register`, '{"client_name": ')

    expect(reply.status).toBe(400)
    const body = (await reply.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('jsonrpc')
    expect(body).toHaveProperty('error')
  })

  it('an oversized form to the token route is answered 413 without a JSON-RPC envelope', async () => {
    const reply = await postTo(
      `${served.baseUrl}/oauth/token`,
      `grant_type=authorization_code&code=${'x'.repeat(11 * 1024)}`,
      'application/x-www-form-urlencoded'
    )

    expect(reply.status).toBe(413)
    const body = (await reply.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('jsonrpc')
    expect(body).toHaveProperty('error')
  })

  it('malformed JSON to an unknown path is answered 400 without a JSON-RPC envelope', async () => {
    const reply = await postTo(`${served.baseUrl}/no-such-route`, '{"oops": ')

    expect(reply.status).toBe(400)
    const body = (await reply.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('jsonrpc')
    expect(body).toHaveProperty('error')
  })

  it('JSON that is not an object, sent to another route, is refused without naming JSON-RPC', async () => {
    const reply = await postTo(`${served.baseUrl}/oauth/register`, '123')

    expect(reply.status).toBe(400)
    const body = (await reply.json()) as Record<string, unknown>
    expect(body).not.toHaveProperty('jsonrpc')
    expect(JSON.stringify(body)).not.toMatch(/json-rpc/i)
  })
})
