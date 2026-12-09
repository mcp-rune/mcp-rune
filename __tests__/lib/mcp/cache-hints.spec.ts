/**
 * The cache hints (`ttlMs`, `cacheScope`) a revision 2026-07-28 client reads
 * on `server/discover`, the lists and `resources/read`, over a real
 * `HttpServer`.
 *
 * The contract: `server/discover` and the lists carry the `cache` option of
 * `createServer`, five minutes and `private` by default, since a deployer's
 * lists may vary by caller and the framework cannot tell; a deployer whose
 * lists are the same for every caller declares them `public`. An app's UI
 * resource is its static bundle, the same for every caller, so it is
 * `public` with the same lifetime. A 2025-11-25 result carries neither field.
 *
 * Without the option every result carried the SDK's `ttlMs: 0`, so a client
 * fetched the lists again before every use; and a result marked `public` that
 * varies by caller would let a shared cache hand one caller's list to another.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import type { ZodTypeAny } from 'zod'

import { HttpServer } from '#src/mcp/http-server.js'
import type { CacheHint } from '#src/mcp/protocol/protocol-definitions.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

import {
  createBookshelfServer,
  SERVER_NAME,
  SHOW_BOOK_RESOURCE
} from '../../__fixtures__/bookshelf-server.js'
import {
  bearer,
  postModernRpc,
  postRpc,
  rpcMessages,
  type ServedOAuthHttpServer,
  serveOAuthHttpServer
} from '../../__fixtures__/oauth-http-server.js'

const FIVE_MINUTES = 5 * 60 * 1000
const CACHEABLE_LISTS = [
  'server/discover',
  'tools/list',
  'prompts/list',
  'resources/list',
  'resources/templates/list'
]

async function resultOf(reply: Promise<Response>): Promise<Record<string, unknown>> {
  const [message] = await rpcMessages(await reply)
  if (!message?.result) throw new Error(`No result in ${JSON.stringify(message)}`)
  return message.result as Record<string, unknown>
}

function cacheFields(result: Record<string, unknown>): Record<string, unknown> {
  return { ttlMs: result.ttlMs, cacheScope: result.cacheScope }
}

describe('cache hints in token mode', () => {
  const listeners: http.Server[] = []

  async function serve(cache?: CacheHint): Promise<string> {
    const listener = await new Promise<http.Server>((resolve) => {
      const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
    })
    const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
    const httpServer = new HttpServer({
      port: 0,
      baseUrl,
      accessToken: 'bookshelf-token',
      mcp: { name: SERVER_NAME, createServer: (options) => createBookshelfServer(options, cache) }
    })
    listener.on('request', httpServer.app)
    listeners.push(listener)
    return `${baseUrl}/mcp`
  }

  afterEach(async () => {
    await Promise.all(
      listeners.splice(0).map((listener) => {
        listener.closeAllConnections()
        return new Promise<void>((resolve) => listener.close(() => resolve()))
      })
    )
  })

  it('server/discover and the lists carry the configured ttlMs and cacheScope', async () => {
    const configured = await serve({ ttlMs: 60_000, scope: 'public' })

    for (const method of CACHEABLE_LISTS) {
      expect({
        method,
        ...cacheFields(await resultOf(postModernRpc(configured, method, {})))
      }).toEqual({ method, ttlMs: 60_000, cacheScope: 'public' })
    }
    const legacy = await resultOf(
      postRpc(configured, 'tools/list', {}, { 'mcp-protocol-version': '2025-11-25' })
    )
    expect(legacy).not.toHaveProperty('ttlMs')
    expect(legacy).not.toHaveProperty('cacheScope')
  })

  it('the lists are fresh for five minutes unless the deployer says otherwise', async () => {
    const unconfigured = await serve()

    for (const method of CACHEABLE_LISTS) {
      expect(cacheFields(await resultOf(postModernRpc(unconfigured, method, {})))).toMatchObject({
        ttlMs: FIVE_MINUTES
      })
    }
  })

  it("an app's UI resource is public", async () => {
    const unconfigured = await serve()
    const read = (url: string) =>
      resultOf(postModernRpc(url, 'resources/read', { uri: SHOW_BOOK_RESOURCE }))

    expect(cacheFields(await read(unconfigured))).toEqual({
      ttlMs: FIVE_MINUTES,
      cacheScope: 'public'
    })

    const configured = await serve({ ttlMs: 60_000, scope: 'private' })
    expect(cacheFields(await read(configured))).toEqual({ ttlMs: 60_000, cacheScope: 'public' })
  })
})

class FindBookTool extends BaseTool {
  override get name(): string {
    return 'find_book'
  }
  override get baseDescription(): string {
    return 'Find a book on the shelf by title'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult('Dune')
  }
}

const bookshelfTools = (): ToolRegistry =>
  new ToolRegistry({ models: {}, toolClasses: { find_book: FindBookTool } })

describe('cache hints for two callers in OAuth mode', () => {
  let served: ServedOAuthHttpServer | null = null

  afterEach(async () => {
    await served?.close()
    served = null
  })

  async function scopesSeenBy(subs: string[]): Promise<unknown[]> {
    const { authServer, baseUrl } = served!
    const scopes = []
    for (const sub of subs) {
      const headers = bearer(authServer.issueToken('books:read', { sub }))
      for (const method of ['server/discover', 'tools/list']) {
        const result = await resultOf(postModernRpc(`${baseUrl}/mcp`, method, {}, headers))
        scopes.push({ sub, method, cacheScope: result.cacheScope })
      }
    }
    return scopes
  }

  it('a list result is private unless the deployer declares it the same for every caller', async () => {
    served = await serveOAuthHttpServer({ toolRegistry: bookshelfTools })
    expect(await scopesSeenBy(['ada', 'grace'])).toEqual([
      { sub: 'ada', method: 'server/discover', cacheScope: 'private' },
      { sub: 'ada', method: 'tools/list', cacheScope: 'private' },
      { sub: 'grace', method: 'server/discover', cacheScope: 'private' },
      { sub: 'grace', method: 'tools/list', cacheScope: 'private' }
    ])
    await served.close()

    served = await serveOAuthHttpServer({
      toolRegistry: bookshelfTools,
      cache: { scope: 'public' }
    })
    expect(await scopesSeenBy(['ada', 'grace'])).toEqual([
      { sub: 'ada', method: 'server/discover', cacheScope: 'public' },
      { sub: 'ada', method: 'tools/list', cacheScope: 'public' },
      { sub: 'grace', method: 'server/discover', cacheScope: 'public' },
      { sub: 'grace', method: 'tools/list', cacheScope: 'public' }
    ])
  })
})
