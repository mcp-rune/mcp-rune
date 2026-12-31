/**
 * The bookshelf apps server the app result tests call over every client
 * class: the default apps, the workflow panel and its data tool, the domain
 * and data tools, the form-data tools, and one app whose result does not
 * match the output schema it declares. The test serves it over Streamable
 * HTTP in process and over stdio from a child process
 * (`app-results-stdio.ts`), so the same registries answer both.
 *
 * Imported by plain Node through `source-loader.mjs` as well as by Vitest, so
 * it uses only TypeScript syntax Node can strip.
 */

import type { AppDefinition } from '#src/mcp/apps/lib/registry.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'

import { Book, bookshelfApps } from './bookshelf-apps.js'

export const APP_RESULTS_SERVER_NAME = 'bookshelf-apps'

export const WORKFLOWS = [
  {
    name: 'shelve_book',
    title: 'Shelve a book',
    description: 'Put a finished book on its shelf',
    tags: ['housekeeping']
  },
  {
    name: 'review_book',
    title: 'Review a book',
    description: 'Rate a book and note what you thought of it',
    tags: ['analysis']
  }
]

/**
 * An app declaring that its view reads a `shelf` name, whose result carries a
 * number there: the result fails the schema it declares.
 */
export const MISDECLARED_APP: AppDefinition = {
  toolName: 'show_shelf_app',
  resourceUri: 'ui://bookshelf/show-shelf-app',
  name: 'Show shelf',
  description: 'Shows the shelf a book is on',
  toolInputSchema: {},
  outputSchema: {
    type: 'object',
    properties: { shelf: { type: 'string' } },
    required: ['shelf']
  },
  handleToolCall: async () => ({
    content: [{ type: 'text', text: 'Showed the shelf of 1 book.' }],
    structuredContent: { shelf: 7 }
  }),
  getHtml: () => '<!doctype html><html><head></head><body>Shelf</body></html>'
}

/** A review of a book: its form opens only once the model has said which book. */
export class Review extends BaseModel {
  static override api = { endpoint: 'reviews' }
  static override associations = {
    belongsTo: { book: { target_model: 'book', required: true } }
  }
  static override attributes = {
    rating: { type: 'integer', label: 'Rating', required: true },
    book_id: { type: 'string', label: 'Book' }
  }
}

/** The registries the server is built from, for a test that calls an app's handler directly. */
export const registries = bookshelfApps({
  models: { book: Book, review: Review },
  formClasses: {
    review: { fields: ['rating', 'book_id'], associations: ['book'] }
  } as unknown as NonNullable<Parameters<typeof bookshelfApps>[0]>['formClasses'],
  workflowPanel: true,
  workflows: WORKFLOWS,
  domain: {},
  centerOfControl: true,
  apps: [MISDECLARED_APP]
})

export function createAppResultsServer(options: McpServerRequest): ReturnType<typeof createServer> {
  return createServer({
    name: APP_RESULTS_SERVER_NAME,
    version: '1.0.0',
    ...options,
    toolRegistry: registries.toolRegistry,
    appRegistry: registries.appRegistry,
    ...(registries.toolFlowExtensions && { toolFlowExtensions: registries.toolFlowExtensions })
  })
}
