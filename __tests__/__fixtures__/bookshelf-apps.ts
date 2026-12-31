/**
 * The bookshelf apps server both view suites open apps against: the default
 * apps over a `Book` model, the data tools, and the shipped in-memory data
 * layer from `createInMemoryDataLayer`, configured on the tool registry only,
 * as the documented minimal configuration is. The default apps reach it
 * through `createServer`.
 *
 * `startServer` and `startServerWithEveryTool` connect a client that declares
 * the MCP Apps extension over an in-memory transport, for the happy-dom suite
 * (`__tests__/lib/mcp/apps/views/`). `serveBookshelfApps` serves the same
 * registries from the framework's real HTTP server in OAuth mode on an
 * ephemeral port, for the browser suite (`__tests__/browser/`), whose host
 * page reaches it with a token the authorization server stub issued.
 *
 * The host contexts are what a real host sends a view at `ui/initialize`:
 * its theme and the style variables it names, with its own values.
 */

import { Client, InMemoryTransport } from '@modelcontextprotocol/client'

import type { ApiClient } from '#src/core/api-client.js'
import { centerOfControlExtension } from '#src/extensions/center-of-control.js'
import type { AppFormClass } from '#src/mcp/apps/lib/app-form-entities.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import type { AppDefinition, AppRegistry, ThemeOverrides } from '#src/mcp/apps/lib/registry.js'
import {
  createWorkflowPanelApp,
  type WorkflowPanelEntry
} from '#src/mcp/apps/workflow-panel-app/index.js'
import type { SearchGroup } from '#src/mcp/data-layer/api-extensions/search/search-service.js'
import type { DataLayer } from '#src/mcp/data-layer/data-layer.js'
import type { StubFixtures } from '#src/mcp/data-layer/stub.js'
import { createInMemoryDataLayer } from '#src/mcp/data-layer/stub.js'
import { InMemoryDomainAdapter } from '#src/mcp/domain/adapters/index.js'
import type { DomainModule } from '#src/mcp/domain/domain-definitions.js'
import { DomainRegistry } from '#src/mcp/domain/registry.js'
import type { ToolFlowExtensionMap } from '#src/mcp/extensions/tool-flow.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { createServer } from '#src/mcp/server-factory.js'
import { DATA_TOOL_CLASSES } from '#src/mcp/tools/data/index.js'
import { DOMAIN_TOOL_CLASSES } from '#src/mcp/tools/domain/index.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'

import { type ServedOAuthHttpServer, serveOAuthHttpServer } from './oauth-http-server.js'

export class Book extends BaseModel {
  static override api = { endpoint: 'books' }
  static override extensions = {
    search: {
      lookup: { endpoint: 'books', fields: ['title'] },
      filters: {
        status: { type: 'enum', label: 'Status', enumValues: ['unread', 'reading', 'completed'] },
        rating: { type: 'integer_range', label: 'Rating' },
        author: { type: 'text', label: 'Author' }
      }
    }
  }
  static override attributes = {
    title: { type: 'string', label: 'Title', required: true },
    author: { type: 'string', label: 'Author' },
    status: {
      type: 'enum',
      label: 'Status',
      enumValues: ['unread', 'reading', 'completed'],
      default: 'unread'
    },
    rating: { type: 'integer', label: 'Rating' },
    notes: { type: 'text', label: 'Notes' },
    available: { type: 'boolean', label: 'Available' }
  }
}

export const MODELS = { book: Book }

export const BOOKS: StubFixtures = {
  book: {
    '1': {
      id: '1',
      title: 'Dune',
      author: 'Frank Herbert',
      status: 'reading',
      rating: 4,
      notes: 'Spice',
      available: true
    },
    '2': { id: '2', title: 'Hyperion', author: 'Dan Simmons', available: false }
  }
}

/** What a host tells a view of itself at `ui/initialize`: its theme and its style variables. */
export interface HostTheme {
  theme?: 'light' | 'dark'
  styles?: { variables?: Record<string, string> }
}

/** A dark host's theme and style variables, as Claude's dark theme sends them. */
export const DARK_HOST = {
  theme: 'dark',
  styles: {
    variables: {
      '--color-background-primary': '#262624',
      '--color-text-primary': '#faf9f5',
      '--color-text-secondary': '#c2c0b6',
      '--color-border-tertiary': '#3e3e38'
    }
  }
} satisfies HostTheme

/** A light host's theme and style variables, as Claude's light theme sends them. */
export const LIGHT_HOST = {
  theme: 'light',
  styles: {
    variables: {
      '--color-background-primary': '#faf9f5',
      '--color-text-primary': '#141413',
      '--color-text-secondary': '#3d3d3a',
      '--color-border-tertiary': '#e8e6dc'
    }
  }
} satisfies HostTheme

export interface BookshelfAppsOptions {
  /** The records the in-memory data layer starts with; `BOOKS` by default. */
  fixtures?: StubFixtures
  /** Registers the workflow panel and its data tool, listing `workflows`. */
  workflowPanel?: boolean
  workflows?: WorkflowPanelEntry[]
  themeOverrides?: ThemeOverrides
  models?: Record<string, typeof BaseModel>
  /** Wraps the data layer every tool and app reads, as a deployer's interceptor does. */
  wrapDataLayer?: (dataLayer: DataLayer) => DataLayer
  /** Registers the domain tools, such as `suggest_workflow`, over this knowledge. */
  domain?: DomainModule
  /** Registers the form-data tools of the center-of-control extension. */
  centerOfControl?: boolean
  /** Apps registered beside the default ones. */
  apps?: AppDefinition[]
  /** The forms of the new and edit apps, by model; synthesized from each model otherwise. */
  formClasses?: Record<string, AppFormClass>
  /** Search groups, given to both registries as a deployer does; the data layer answers their searches. */
  searchGroups?: Record<string, SearchGroup>
}

export interface BookshelfApps {
  toolRegistry: ToolRegistry
  appRegistry: AppRegistry
  toolFlowExtensions?: ToolFlowExtensionMap
  /** The data layer the tools and apps read and write, for a test to read back. */
  store: DataLayer
}

const unusedApiClient = () => ({}) as ApiClient

/** The registries of a bookshelf apps server, built once and served by any transport. */
export function bookshelfApps({
  fixtures = BOOKS,
  workflowPanel = false,
  workflows = [],
  models = MODELS,
  themeOverrides,
  wrapDataLayer,
  domain,
  centerOfControl = false,
  apps = [],
  formClasses,
  searchGroups
}: BookshelfAppsOptions = {}): BookshelfApps {
  const dataLayer = createInMemoryDataLayer({ fixtures: structuredClone(fixtures) })
  const inMemory = dataLayer({ models })
  const store = wrapDataLayer ? wrapDataLayer(inMemory) : inMemory
  const toolRegistry = new ToolRegistry({
    toolClasses: domain ? { ...DATA_TOOL_CLASSES, ...DOMAIN_TOOL_CLASSES } : DATA_TOOL_CLASSES,
    models,
    serverContext: { name: 'Bookshelf' },
    dataLayer: wrapDataLayer ? () => store : dataLayer,
    createApiClient: unusedApiClient,
    ...(searchGroups && { searchGroups }),
    ...(domain && {
      domainRegistry: new DomainRegistry({ adapter: new InMemoryDomainAdapter(domain), models })
    })
  })
  const appRegistry = createDefaultAppRegistry({
    modelClasses: models,
    namespace: 'bookshelf',
    themeOverrides,
    ...(formClasses && { formClasses }),
    ...(searchGroups && { searchGroups })
  })
  if (workflowPanel) {
    for (const app of createWorkflowPanelApp({ workflows, namespace: 'bookshelf' })) {
      appRegistry.registerApp(app)
    }
  }
  for (const app of apps) appRegistry.registerApp(app)
  return {
    toolRegistry,
    appRegistry,
    ...(centerOfControl && {
      toolFlowExtensions: { centerOfControl: centerOfControlExtension() }
    }),
    store
  }
}

/** A client that declares the MCP Apps extension, as a host that renders views does. */
export function renderingHostClient(): Client {
  return new Client(
    { name: 'view-harness', version: '1.0.0' },
    {
      capabilities: {
        extensions: {
          'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] }
        }
      }
    }
  )
}

/** A connected client of a bookshelf apps server, and the data layer behind it. */
export interface Server {
  client: Client
  store: DataLayer
}

async function connectInMemory({
  toolRegistry,
  appRegistry,
  toolFlowExtensions
}: BookshelfApps): Promise<Client> {
  const server = createServer({
    name: 'bookshelf',
    version: '1.0.0',
    transport: 'in-memory',
    client: { name: 'view-harness', version: '1.0.0', rendersViews: true },
    toolRegistry,
    appRegistry,
    ...(toolFlowExtensions && { toolFlowExtensions }),
    getAccessToken: async () => 'token'
  })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = renderingHostClient()
  await client.connect(clientTransport)
  return client
}

/** A bookshelf apps server over an in-memory transport, built for a host that renders views. */
export async function startServer(options: BookshelfAppsOptions = {}): Promise<Server> {
  const apps = bookshelfApps(options)
  return { client: await connectInMemory(apps), store: apps.store }
}

/**
 * A server registering every tool a bundled view can call: the data and
 * domain tools, the default apps, the workflow panel and the form-data
 * tools of the center-of-control extension.
 */
export async function startServerWithEveryTool(): Promise<Client> {
  return connectInMemory(bookshelfApps({ workflowPanel: true, domain: {}, centerOfControl: true }))
}

export interface ServedBookshelfApps extends ServedOAuthHttpServer {
  /** A token for the reader the stub names, carrying the scopes the tools ask for. */
  token: string
  store: DataLayer
}

/**
 * A bookshelf apps server on the framework's real HTTP server, in OAuth mode,
 * listening on an ephemeral port of the loopback interface.
 */
export async function serveBookshelfApps(
  options: BookshelfAppsOptions = {}
): Promise<ServedBookshelfApps> {
  const { toolRegistry, appRegistry, toolFlowExtensions, store } = bookshelfApps(options)
  const served = await serveOAuthHttpServer({
    toolRegistry: () => toolRegistry,
    appRegistry,
    ...(toolFlowExtensions && { toolFlowExtensions })
  })
  return { ...served, token: served.authServer.issueToken('books:read books:write'), store }
}
