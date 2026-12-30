/**
 * What a client reading a resource that does not exist is answered
 *
 * The SDK's `resources/read` handler answers `-32602` with `Resource not
 * found` on both revisions. Revision 2026-07-28 asks for that; revision
 * 2025-11-25 names `-32002`, a gap recorded as left open in the protocol record, which
 * this test holds until the SDK answers by revision.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { HttpServer } from '#src/mcp/http-server.js'

import { createBookshelfServer, SERVER_NAME } from '../../__fixtures__/bookshelf-server.js'
import { postModernRpc, postRpc, rpcMessages } from '../../__fixtures__/oauth-http-server.js'

const INVALID_PARAMS = -32602
const MISSING = 'ui://bookshelf/no-such-view'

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

it('a 2026-07-28 client reading a resource that does not exist is answered -32602', async () => {
  const [reply] = await rpcMessages(await postModernRpc(mcpUrl, 'resources/read', { uri: MISSING }))

  expect(reply).toMatchObject({
    error: { code: INVALID_PARAMS, message: expect.stringMatching(/resource not found/i) }
  })
})

it('a 2025-11-25 client reading a resource that does not exist is answered -32602', async () => {
  const [reply] = await rpcMessages(
    await postRpc(
      mcpUrl,
      'resources/read',
      { uri: MISSING },
      { 'mcp-protocol-version': '2025-11-25' }
    )
  )

  expect(reply).toMatchObject({
    error: { code: INVALID_PARAMS, message: expect.stringMatching(/resource not found/i) }
  })
})
