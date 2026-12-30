/**
 * The server advertises `listChanged` only for a list that can change
 *
 * The framework builds each server's tools, prompts and app resources once,
 * before it serves a request, and changes none of them afterwards, so it
 * never sends a `list_changed` notification. A capability advertising
 * `listChanged: true` would tell a client on a `subscriptions/listen`
 * stream to wait for one that never comes. Checked in `server/discover`
 * for 2026-07-28 and in the `initialize` result for 2025-11-25, over HTTP
 * and stdio, on the bookshelf server, which has tools, prompts and an app
 * resource.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

import { HttpServer } from '#src/mcp/http-server.js'

import { createBookshelfServer, SERVER_NAME } from '../../__fixtures__/bookshelf-server.js'
import { MODERN_REVISION } from '../../__fixtures__/oauth-http-server.js'
import {
  type Connection,
  type ConnectOptions,
  connectOverHttp,
  connectOverStdio
} from '../../__fixtures__/protocol-client.js'

const LEGACY_REVISION = '2025-11-25'
const STDIO_SERVER = path.resolve(import.meta.dirname, '../../__fixtures__/bookshelf-stdio.ts')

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
    mcp: { name: SERVER_NAME, createServer: createBookshelfServer }
  })
  listener.on('request', server.app)
  return `${baseUrl}/mcp`
}

const classes: Array<[string, (options: ConnectOptions) => Promise<Connection>, ConnectOptions]> = [
  [
    `${MODERN_REVISION} over HTTP`,
    async (o) => connectOverHttp(await serveOverHttp(), o),
    { revision: MODERN_REVISION }
  ],
  [`${LEGACY_REVISION} over HTTP`, async (o) => connectOverHttp(await serveOverHttp(), o), {}],
  [
    `${MODERN_REVISION} over stdio`,
    (o) => connectOverStdio(STDIO_SERVER, o),
    { revision: MODERN_REVISION }
  ],
  [`${LEGACY_REVISION} over stdio`, (o) => connectOverStdio(STDIO_SERVER, o), {}]
]

describe.each(classes)('a client on %s', (_name, connect, options) => {
  let connection: Connection

  afterEach(async () => {
    await connection?.close()
    listener?.closeAllConnections()
    await new Promise<void>((resolve) => (listener ? listener.close(() => resolve()) : resolve()))
    listener = null
  })

  it('the server advertises list changes only for lists that can change', async () => {
    connection = await connect(options)

    const capabilities = connection.client.getServerCapabilities()

    expect(capabilities).toMatchObject({ tools: {}, prompts: {}, resources: {} })
    expect(capabilities?.tools?.listChanged).not.toBe(true)
    expect(capabilities?.prompts?.listChanged).not.toBe(true)
    expect(capabilities?.resources?.listChanged).not.toBe(true)
  }, 20000)
})
