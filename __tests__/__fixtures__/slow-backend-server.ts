/**
 * A bookshelf MCP server whose backend answers slowly, for the cancellation
 * tests. Its tools and app reach the backend through the framework's data
 * layer and the default `ModelService` adapter, with an API client written
 * on `fetch` that hands the backend request the `signal` its options carry,
 * as a deployer's axios or fetch client does:
 *
 * - `read_book` reads a book (`dataLayer.find`);
 * - `retitle_book` writes one (`dataLayer.update`);
 * - `retitle_books` reads and then writes each of several books in turn,
 *   as a deployer's tool that reads between writes does;
 * - `show_slow_book_app`, an app with `needsAuth`, reads one through its
 *   `context.dataLayer`.
 *
 * The backend is an HTTP server the test runs: `SLOW_BACKEND_URL` names it,
 * so the same server can be built in the test's process for HTTP and in a
 * child process for stdio.
 *
 * Imported by plain Node through `source-loader.mjs` as well as by Vitest, so
 * it uses only TypeScript syntax Node can strip.
 */

import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import type { ApiClient, RequestOptions } from '#src/core/api-client.js'
import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { ApiConfig, AttributesConfig } from '#src/mcp/models/model-definitions.js'
import type { McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

export const SLOW_SERVER_NAME = 'slow-bookshelf'

class Book extends BaseModel {
  static override description = 'A book on the shelf'
  static override api: ApiConfig = { endpoint: 'books' }
  static override attributes: AttributesConfig = { title: { type: 'string' } }
}

class ReadBookTool extends BaseTool {
  override get name(): string {
    return 'read_book'
  }
  override get baseDescription(): string {
    return 'Read a book from the backend'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { id: z.string() }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    const book = await this.dataLayer!.find('book', String(args.id))
    return textResult(JSON.stringify(book))
  }
}

class RetitleBookTool extends BaseTool {
  override get name(): string {
    return 'retitle_book'
  }
  override get baseDescription(): string {
    return "Change a book's title on the backend"
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { id: z.string(), title: z.string() }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    const book = await this.dataLayer!.update('book', String(args.id), { title: args.title })
    return textResult(JSON.stringify(book))
  }
}

class RetitleBooksTool extends BaseTool {
  override get name(): string {
    return 'retitle_books'
  }
  override get baseDescription(): string {
    return 'Read each book, then change its title, one book after another'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { ids: z.array(z.string()), title: z.string() }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    for (const id of args.ids as string[]) {
      await this.dataLayer!.find('book', id)
      await this.dataLayer!.update('book', id, { title: args.title })
    }
    return textResult('Retitled')
  }
}

/** An API client on `fetch`, handing each request the `signal` its options carry. */
function fetchApiClient(): ApiClient {
  const base = process.env.SLOW_BACKEND_URL ?? ''
  const send = async (
    method: string,
    url: string,
    body: unknown,
    options?: RequestOptions
  ): Promise<Record<string, unknown>> => {
    const reply = await fetch(`${base}/${url}`, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      ...(options?.signal instanceof AbortSignal && { signal: options.signal })
    })
    return (await reply.json()) as Record<string, unknown>
  }
  return {
    get: (url, _params, options) => send('GET', url, undefined, options),
    post: (url, data, options) => send('POST', url, data, options),
    put: (url, data, options) => send('PUT', url, data, options),
    patch: (url, data, options) => send('PATCH', url, data, options),
    delete: (url, options) => send('DELETE', url, undefined, options)
  }
}

const toolRegistry = new ToolRegistry({
  models: { book: Book },
  toolClasses: {
    read_book: ReadBookTool,
    retitle_book: RetitleBookTool,
    retitle_books: RetitleBooksTool
  },
  createApiClient: fetchApiClient
})

const appRegistry = new AppRegistry(
  [
    {
      toolName: 'show_slow_book_app',
      name: 'Show slow book',
      description: 'Shows a book read from the backend',
      toolDescription: 'Show a book read from the backend',
      toolInputSchema: { id: z.string() },
      needsAuth: true,
      handleToolCall: async (args, context) => {
        const dataLayer = context.dataLayer as DataLayer
        return textResult(JSON.stringify(await dataLayer.find('book', String(args.id))))
      }
    }
  ],
  { models: { book: Book } }
)

export function createSlowBackendServer(
  options: McpServerRequest
): ReturnType<typeof createServer> {
  return createServer({
    name: SLOW_SERVER_NAME,
    version: '1.0.0',
    ...options,
    toolRegistry,
    appRegistry
  })
}
