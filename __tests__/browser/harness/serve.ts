/**
 * The browser suite's second entry point: the same host page, site and
 * bookshelf apps the harness serves through `page.route`, served from a
 * listener for a person or an agent's browser to open any app.
 *
 *   npm run test:browser:serve            # an ephemeral port
 *   PORT=4173 npm run test:browser:serve  # a port of your choosing
 *
 * It prints the address of the app list. It listens on the loopback interface
 * only. The host page is served on `localhost` and the views on `127.0.0.1`,
 * two origins on the one port, so
 * each view runs cross-origin under the policy it declares, as in the suite.
 * `?tool=find_model_app&args={"model":"book"}&theme=dark` opens one app.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { configureLogging } from '#src/runtime/logger.js'

import { serveBookshelfApps } from '../../__fixtures__/bookshelf-apps.js'
import { createHostSite } from './host-site.js'
import { EVERY_VIEW_APPS } from './views.js'

configureLogging({ level: 'error' })

const server = await serveBookshelfApps(EVERY_VIEW_APPS)
const listener = http.createServer()
// The loopback interface only: the listener adds the test token to every
// `/mcp` request it forwards, so nothing off this machine may reach it.
await new Promise<void>((resolve) =>
  listener.listen(Number(process.env.PORT ?? 0), '127.0.0.1', resolve)
)
const { port } = listener.address() as AddressInfo
const site = createHostSite({
  mcpUrl: `${server.baseUrl}/mcp`,
  token: server.token,
  hostOrigin: `http://localhost:${port}`,
  sandboxOrigin: `http://127.0.0.1:${port}`
})

listener.on('request', async (request: http.IncomingMessage, response: http.ServerResponse) => {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const reply = await site.handle({
    method: request.method ?? 'GET',
    url: `http://${request.headers.host}${request.url}`,
    headers: Object.fromEntries(
      Object.entries(request.headers).flatMap(([name, value]) =>
        typeof value === 'string' ? [[name, value]] : []
      )
    ),
    body: Buffer.concat(chunks)
  })
  response.writeHead(reply.status, reply.headers).end(reply.body)
})

console.log(`MCP Apps test host: ${site.hostUrl}?list`)
console.log('Press Ctrl+C to stop.')

process.on('SIGINT', () => {
  listener.close()
  void server.close().then(() => process.exit(0))
})
