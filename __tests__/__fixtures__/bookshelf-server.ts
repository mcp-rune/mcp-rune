/**
 * A bookshelf MCP server built only from the framework's own registries: a
 * tool that reads its arguments, a tool that fails, a tool that reports its
 * progress, a tool that sends a log message, a tool that asks the user to
 * confirm before it completes, a prompt, an app with a `ui://` resource
 * whose result says whether the user can see its view, and a tool only that
 * view calls. The protocol handshake tests serve it over Streamable HTTP
 * in process and over stdio from a child process, to clients of both revisions.
 *
 * Imported by plain Node through `source-loader.mjs` as well as by Vitest, so
 * it uses only TypeScript syntax Node can strip.
 */

import type { ZodTypeAny } from 'zod'
import { z } from 'zod'

import { formatAppSummary } from '#src/mcp/apps/lib/format-summary.js'
import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import { BasePrompt } from '#src/mcp/prompts/base-prompt.js'
import { BasePromptRegistry } from '#src/mcp/prompts/prompt-registry.js'
import type { CacheHint, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolCallResult, ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'

export const SERVER_NAME = 'bookshelf'
export const SHOW_BOOK_RESOURCE = 'ui://bookshelf/show-book-app'
export const SHOW_BOOK_HTML = '<!doctype html><html><head></head><body>Show book</body></html>'

class FindBookTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'find_book'
  }
  override get baseDescription(): string {
    return 'Find a book on the shelf by title'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { title: z.string().describe('The title to look for') }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    return textResult(`Found "${args.title}" on the shelf`)
  }
}

class RateBookTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'rate_book'
  }
  override get baseDescription(): string {
    return 'Rate a book from 1 to 5'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { rating: z.number() }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    throw new Error(`A rating must be between 1 and 5, got ${args.rating}`)
  }
}

class ShelveBooksTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'shelve_books'
  }
  override get baseDescription(): string {
    return 'Shelve a number of books, reporting progress after each one'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { count: z.number() }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolResult> {
    const total = Number(args.count)
    for (let shelved = 1; shelved <= total; shelved++) {
      await this.sendProgress({ progress: shelved, total, message: `Shelved ${shelved}` })
    }
    return textResult(`Shelved ${total} books`)
  }
}

class NoteBookTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'note_book'
  }
  override get baseDescription(): string {
    return 'Note a book, sending the note to the client as a log message'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    await this._extra?.sendNotification?.({
      method: 'notifications/message',
      params: { level: 'info', data: 'Noted' }
    })
    return textResult('Noted')
  }
}

const RESERVATION = z.object({ confirm: z.boolean() })

/**
 * Reserves a book once the user confirms. Its first round asks, carrying the
 * title it read as state; the retry reads the answer and that state back.
 */
export class ReserveBookTool extends BaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'reserve_book'
  }
  override get baseDescription(): string {
    return 'Reserve a book, once the user confirms'
  }
  override get inputSchema(): Record<string, ZodTypeAny> {
    return { title: z.string() }
  }
  override async execute(args: Record<string, unknown>): Promise<ToolCallResult> {
    const answer = this.inputResponse('confirmation', RESERVATION)
    const reserving = this.requestState<{ title: string }>()
    if (answer === undefined || reserving === undefined) {
      return this.requireInput(
        { confirmation: this.elicit(`Reserve "${args.title}"?`, RESERVATION) },
        { title: String(args.title) }
      )
    }
    if (answer.action !== 'accept') {
      const outcome = answer.action === 'decline' ? 'declined' : 'cancelled'
      return textResult(`The reservation of "${reserving.title}" was ${outcome}`)
    }
    return textResult(
      answer.content.confirm
        ? `Reserved "${reserving.title}"`
        : `"${reserving.title}" was not reserved`
    )
  }
}

class BookPrompt extends BasePrompt {
  override get promptContent(): string {
    return "Ask for the book's title, then its author."
  }
}

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('book_prompt', BookPrompt, { description: 'Add a book', model: 'book' })

const toolRegistry = new ToolRegistry({
  models: {},
  promptRegistry,
  toolClasses: {
    find_book: FindBookTool,
    rate_book: RateBookTool,
    shelve_books: ShelveBooksTool,
    note_book: NoteBookTool,
    reserve_book: ReserveBookTool
  }
})

const appRegistry = new AppRegistry([
  {
    toolName: 'show_book_app',
    resourceUri: SHOW_BOOK_RESOURCE,
    name: 'Show book',
    description: 'Shows a book',
    toolDescription: 'Show a book in a view',
    toolInputSchema: {},
    handleToolCall: async (_args, context) =>
      textResult(
        formatAppSummary({
          toolName: 'show_book_app',
          count: 1,
          ids: ['dune'],
          rendersViews: context.rendersViews as boolean | undefined
        })
      ),
    getHtml: () => SHOW_BOOK_HTML
  },
  {
    toolName: 'shelve_book_app_data',
    resourceUri: SHOW_BOOK_RESOURCE,
    name: 'Shelve book data',
    description: 'The shelves the show-book view offers',
    toolInputSchema: {},
    visibility: ['app'],
    handleToolCall: async () => textResult('{"shelves":["fiction"]}')
  }
])

export function createBookshelfServer(
  options: McpServerRequest,
  cache?: CacheHint
): ReturnType<typeof createServer> {
  return createServer({
    name: SERVER_NAME,
    version: '1.0.0',
    ...options,
    ...(cache && { cache }),
    toolRegistry,
    promptRegistry,
    appRegistry
  })
}
