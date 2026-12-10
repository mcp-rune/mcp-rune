/**
 * A catalog MCP server serving the bundled `create_model` tool over models
 * held in memory: a book whose required fields a form can ask for, a shelf
 * with a required field no form can express, an account with a required
 * secret, and a ledger with more required fields than one form may hold.
 * Its tools run behind two interceptors a deployer would write: one that
 * records the attributes of every call it sees, and a permission policy
 * refusing a book marked completed.
 * The tests of a create that asks the user for its missing fields serve it
 * over HTTP in process and over stdio from a child process.
 *
 * Imported by plain Node through `source-loader.mjs` as well as by Vitest, so
 * it uses only TypeScript syntax Node can strip.
 */

import type { ApiClient } from '#src/core/api-client.js'
import { InMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import type { ApiConfig, AttributesConfig } from '#src/mcp/models/model-definitions.js'
import type { McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import { createServer } from '#src/mcp/server-factory.js'
import { CreateModelTool } from '#src/mcp/tools/data/create-model-tool.js'
import type { ToolInterceptor } from '#src/mcp/tools/tool-pipeline.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'

export const CATALOG_NAME = 'catalog'

export class Book extends BaseModel {
  static override description = 'A book on the shelf'
  static override api: ApiConfig = { endpoint: 'books' }
  static override attributes: AttributesConfig = {
    title: {
      type: 'string',
      required: true,
      label: 'Title',
      description: 'The title on the cover'
    },
    status: { type: 'enum', required: true, enumValues: ['reading', 'completed'] },
    pages: { type: 'integer', required: true },
    signed: { type: 'boolean', required: true, label: 'Signed by the author' },
    notes: { type: 'text' }
  }
}

export class Shelf extends BaseModel {
  static override description = 'A shelf books stand on'
  static override api: ApiConfig = { endpoint: 'shelves' }
  static override attributes: AttributesConfig = {
    name: { type: 'string', required: true },
    layout: { type: 'json', required: true }
  }
}

export class Account extends BaseModel {
  static override description = "A reader's account with a lending service"
  static override api: ApiConfig = { endpoint: 'accounts' }
  static override attributes: AttributesConfig = {
    email: { type: 'email', required: true },
    api_key: { type: 'string', required: true, secret: true }
  }
}

export class Ledger extends BaseModel {
  static override description = 'A ledger with one required column for each of 65 days'
  static override api: ApiConfig = { endpoint: 'ledgers' }
  static override attributes: AttributesConfig = Object.fromEntries(
    Array.from({ length: 65 }, (_, day) => [`day_${day + 1}`, { type: 'integer', required: true }])
  )
}

const models = { book: Book, shelf: Shelf, account: Account, ledger: Ledger }

/** The records the catalog's tools create, shared by every request this process serves. */
export const catalog = new InMemoryDataLayer({ models })

/** The attributes of every call the audit interceptor saw, oldest first. */
export const audited: Record<string, unknown>[] = []

const audit: ToolInterceptor = {
  name: 'audit',
  before(ctx) {
    audited.push({ ...(ctx.args.attributes as Record<string, unknown>) })
  }
}

export const COMPLETED_BOOK_REFUSAL = 'Only a librarian may mark a book completed'

const completedBookPolicy: ToolInterceptor = {
  name: 'completed-book-policy',
  before(ctx) {
    const attributes = ctx.args.attributes as Record<string, unknown> | undefined
    if (ctx.args.model === 'book' && attributes?.status === 'completed') {
      throw new Error(COMPLETED_BOOK_REFUSAL)
    }
  }
}

const toolRegistry = new ToolRegistry({
  models,
  interceptors: [audit, completedBookPolicy],
  toolClasses: { create_model: CreateModelTool },
  createApiClient: () => ({}) as ApiClient,
  dataLayer: () => catalog
})

export function createCatalogServer(options: McpServerRequest): ReturnType<typeof createServer> {
  return createServer({ name: CATALOG_NAME, version: '1.0.0', ...options, toolRegistry })
}
