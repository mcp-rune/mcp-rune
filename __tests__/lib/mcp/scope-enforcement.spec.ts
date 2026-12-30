/**
 * Scope enforcement on the HTTP transport
 *
 * A tool, prompt or app declares the OAuth scopes it requires. In OAuth mode
 * `HttpServer` judges every request on `/mcp` against them: a token lacking
 * one is refused with 403 and `WWW-Authenticate: Bearer error="insufficient_scope"`
 * naming every scope the operation needs, an unauthenticated request is
 * challenged with them, and a broader scope satisfies the narrower ones it
 * implies. Protected Resource Metadata and every challenge leave out
 * `offline_access`. Without this, any valid token could call any tool.
 *
 * These tests run a real `HttpServer` and an in-process authorization server
 * stub on HTTP listeners, with the MCP SDK client where a session is needed.
 *
 * A prompt's scopes guard its content on every route that hands it out, not
 * only `prompts/get`: the bundled form-strategy tools read a prompt by name or
 * by model, and without that any valid token read a guarded prompt through them.
 *
 * Every request method the server handles is classified, guarded or unguarded:
 * a method left out was judged as needing no scope, which is how a completion
 * request handed out a guarded prompt's field values.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import {
  Client,
  type OAuthClientProvider,
  type OAuthTokens,
  StreamableHTTPClientTransport,
  UnauthorizedError
} from '@modelcontextprotocol/client'

import type { ApiClient } from '#src/core/api-client.js'
import { createDefaultAppRegistry } from '#src/mcp/apps/lib/create-default-registry.js'
import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { BaseModel } from '#src/mcp/models/base-model.js'
import { BasePrompt } from '#src/mcp/prompts/base-prompt.js'
import { BasePromptRegistry } from '#src/mcp/prompts/prompt-registry.js'
import type { McpServerHandle } from '#src/mcp/protocol/protocol-definitions.js'
import type { ScopeEnforcement } from '#src/mcp/scope-enforcement.js'
import { CLASSIFIED_METHODS } from '#src/mcp/scope-enforcement.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { FORM_STRATEGY_TOOL_CLASSES } from '#src/mcp/tools/form-strategies/index.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { OAuthService } from '#src/oauth2/service.js'

import {
  type AuthorizationServerStub,
  startAuthorizationServerStub,
  TOKEN_EXCHANGE_GRANT
} from '../../__fixtures__/authorization-server-stub.js'
import { postModernRpc } from '../../__fixtures__/oauth-http-server.js'

function taskTool(name: string, requiredScopes: readonly string[]): typeof BaseTool {
  return class extends BaseTool {
    static override requiresAuth = false
    static override requiredScopes = requiredScopes
    override get name(): string {
      return name
    }
    override get baseDescription(): string {
      return `The ${name} tool`
    }
    override get inputSchema(): Record<string, never> {
      return {}
    }
    override async execute(): Promise<ToolResult> {
      return textResult(`${name} done`)
    }
  }
}

class TaskPrompt extends BasePrompt {
  static override requiredScopes = ['tasks:write']
  static override formStrategy = 'hybrid' as const
  static override fieldDefinitions = {
    title: { type: 'string' as const, required: true, description: 'Task title' },
    status: {
      type: 'string' as const,
      description: 'Task status',
      enumValues: ['todo', 'done'],
      completion: { enabled: true }
    }
  }
  override get promptContent(): string {
    return 'Ask for the task title, then its due date.'
  }
}

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('task_prompt', TaskPrompt, { description: 'Create a task', model: 'task' })

const toolRegistry = new ToolRegistry({
  models: {},
  promptRegistry,
  toolClasses: {
    ...FORM_STRATEGY_TOOL_CLASSES,
    add_task: taskTool('add_task', ['tasks:write']),
    list_tasks: taskTool('list_tasks', ['tasks:read']),
    archive_project: taskTool('archive_project', ['projects:write', 'tasks:write']),
    list_tags: taskTool('list_tags', []),
    sync_tasks: taskTool('sync_tasks', ['tasks:read', 'offline_access'])
  }
})

const appRegistry = new AppRegistry([
  {
    toolName: 'show_book_app',
    name: 'Show book',
    description: 'Shows a book',
    requiredScopes: ['books:read']
  }
])

interface Served {
  baseUrl: string
  authServer: AuthorizationServerStub
}

let served: Served | null = null
let mcpListener: http.Server | null = null

const builtServers: McpServerHandle[] = []

async function serve({
  oauthScopes = 'tasks:read',
  implications,
  apps,
  enforcedApps = appRegistry,
  backends,
  tools = toolRegistry
}: {
  oauthScopes?: string
  implications?: ScopeEnforcement['implications']
  /** The apps each request's server is built with; none by default. */
  apps?: AppRegistry
  /** The apps whose scopes are enforced; the `show_book_app` registry by default. */
  enforcedApps?: AppRegistry
  /** The backends the authorization server exchanges a token for; none by default. */
  backends?: readonly string[]
  /** The tools each request's server is built with and enforced over; the task tools by default. */
  tools?: ToolRegistry
} = {}): Promise<Served> {
  mcpListener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  const baseUrl = `http://127.0.0.1:${(mcpListener.address() as AddressInfo).port}`
  const authServer = await startAuthorizationServerStub(`${baseUrl}/mcp`, { backends })

  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    oauth: new OAuthService({
      authServerUrl: authServer.url,
      clientId: 'bookshelf-server',
      clientSecret: 'secret',
      redirectUri: `${baseUrl}/oauth/callback`,
      scopes: oauthScopes,
      backend: { audience: 'tasks-api' }
    }),
    mcp: {
      name: 'tasks',
      createServer: (options) => {
        const server = createServer({
          name: 'tasks',
          version: '1.0.0',
          ...options,
          toolRegistry: tools,
          promptRegistry,
          ...(apps && { appRegistry: apps })
        })
        builtServers.push(server)
        return server
      }
    },
    scopes: { toolRegistry: tools, promptRegistry, appRegistry: enforcedApps, implications }
  })
  mcpListener.on('request', httpServer.app)

  served = { baseUrl, authServer }
  return served
}

afterEach(async () => {
  mcpListener?.closeAllConnections()
  await new Promise<void>((resolve) =>
    mcpListener ? mcpListener.close(() => resolve()) : resolve()
  )
  await served?.authServer.close()
  mcpListener = null
  served = null
  builtServers.length = 0
})

function postRpc(
  baseUrl: string,
  method: string,
  params: Record<string, unknown>,
  token?: string
): Promise<Response> {
  return fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(token && { authorization: `Bearer ${token}` })
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })
}

const initializeParams = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'bookshelf-client', version: '1.0.0' }
}

async function connectWithToken(baseUrl: string, token: string): Promise<Client> {
  const client = new Client({ name: 'bookshelf-client', version: '1.0.0' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } }
    })
  )
  return client
}

function resourceMetadataUrl(baseUrl: string): string {
  return `${baseUrl}/.well-known/oauth-protected-resource/mcp`
}

describe('scope enforcement on the HTTP transport', () => {
  it("a token lacking a tool's scope is refused with 403 insufficient_scope naming every required scope", async () => {
    const { baseUrl, authServer } = await serve()
    const call = { name: 'archive_project', arguments: {} }
    const token = authServer.issueToken('tasks:write')

    const replies = [
      await postRpc(baseUrl, 'tools/call', call, token),
      await postModernRpc(`${baseUrl}/mcp`, 'tools/call', call, {
        authorization: `Bearer ${token}`
      })
    ]

    for (const reply of replies) {
      expect(reply.status).toBe(403)
      expect(reply.headers.get('www-authenticate')).toBe(
        `Bearer error="insufficient_scope", scope="projects:write tasks:write", ` +
          `resource_metadata="${resourceMetadataUrl(baseUrl)}"`
      )
    }
  })

  it("a 2025-11-25 client's step-up challenge names the scopes it already holds and the ones it needs", async () => {
    const { baseUrl, authServer } = await serve()
    const token = authServer.issueToken('tasks:read projects:write offline_access')

    const reply = await postRpc(baseUrl, 'tools/call', { name: 'add_task', arguments: {} }, token)

    expect(reply.status).toBe(403)
    expect(reply.headers.get('www-authenticate')).toBe(
      `Bearer error="insufficient_scope", scope="tasks:write tasks:read projects:write", ` +
        `resource_metadata="${resourceMetadataUrl(baseUrl)}"`
    )
  })

  it("a 2026-07-28 client's step-up challenge names the scopes the operation needs", async () => {
    const { baseUrl, authServer } = await serve()
    const token = authServer.issueToken('tasks:read projects:write offline_access')

    const reply = await postModernRpc(
      `${baseUrl}/mcp`,
      'tools/call',
      { name: 'add_task', arguments: {} },
      { authorization: `Bearer ${token}` }
    )

    expect(reply.status).toBe(403)
    expect(reply.headers.get('www-authenticate')).toBe(
      `Bearer error="insufficient_scope", scope="tasks:write", ` +
        `resource_metadata="${resourceMetadataUrl(baseUrl)}"`
    )
  })

  it("a token without a bundled app's scope is refused as insufficient scope, and with it is served", async () => {
    class Book extends BaseModel {
      static override api = { endpoint: 'books' }
      static override attributes = { title: { type: 'string', label: 'Title' } }
    }
    const bundled = createDefaultAppRegistry({
      modelClasses: { book: Book },
      namespace: 'bookshelf',
      requiredScopes: { 'view-selection-app': ['books:read'] }
    })
    const { baseUrl, authServer } = await serve({
      apps: bundled,
      enforcedApps: bundled,
      backends: ['tasks-api'],
      oauthScopes: 'books:read',
      tools: new ToolRegistry({
        models: { book: Book },
        toolClasses: {},
        createApiClient: () => ({}) as ApiClient
      })
    })
    authServer.registerClient('bookshelf-server', 'secret', 'books:read', [TOKEN_EXCHANGE_GRANT])
    const call = { name: 'view_selection_app', arguments: {} }

    const refused = await postRpc(baseUrl, 'tools/call', call, authServer.issueToken('tasks:read'))
    expect(refused.status).toBe(403)
    // A 2025-11-25 client's challenge names the scope it needs and the ones it holds.
    expect(refused.headers.get('www-authenticate')).toContain(
      'Bearer error="insufficient_scope", scope="books:read tasks:read"'
    )

    const client = await connectWithToken(baseUrl, authServer.issueToken('books:read'))
    const served = await client.callTool(call)
    expect(served.isError).toBeFalsy()
    expect(JSON.parse((served.content as Array<{ text: string }>)[0]!.text)).toEqual({
      view: 'summary',
      selections: []
    })
    await client.close()
  })

  it('a token holding a broader scope that implies the required one is accepted', async () => {
    const { baseUrl, authServer } = await serve({
      implications: { 'tasks:write': ['tasks:read'] }
    })
    const client = await connectWithToken(baseUrl, authServer.issueToken('tasks:write'))

    const result = await client.callTool({ name: 'list_tasks', arguments: {} })

    expect(result.content).toEqual([{ type: 'text', text: 'list_tasks done' }])
    await client.close()
  })

  it('an unauthenticated request is challenged with the scopes the operation needs', async () => {
    const { baseUrl } = await serve()

    const reply = await postRpc(baseUrl, 'tools/call', { name: 'add_task', arguments: {} })

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${resourceMetadataUrl(baseUrl)}", scope="tasks:write"`
    )
  })

  it('an unauthenticated request for an operation that declares no scope is challenged with the basic scopes', async () => {
    const { baseUrl } = await serve({ oauthScopes: 'tasks:read' })

    const reply = await postRpc(baseUrl, 'initialize', initializeParams)

    expect(reply.status).toBe(401)
    expect(reply.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${resourceMetadataUrl(baseUrl)}", scope="tasks:read"`
    )
  })

  it('a tool that declares no scope is callable by any valid token', async () => {
    const { baseUrl, authServer } = await serve()
    const client = await connectWithToken(baseUrl, authServer.issueToken(''))

    const result = await client.callTool({ name: 'list_tags', arguments: {} })

    expect(result.content).toEqual([{ type: 'text', text: 'list_tags done' }])
    await client.close()
  })

  it('a token whose introspection response omits scope is refused a scoped operation with 403 insufficient_scope', async () => {
    const { baseUrl, authServer } = await serve()

    const reply = await postRpc(
      baseUrl,
      'tools/call',
      { name: 'list_tasks', arguments: {} },
      authServer.issueToken()
    )

    expect(reply.status).toBe(403)
    expect(reply.headers.get('www-authenticate')).toBe(
      `Bearer error="insufficient_scope", scope="tasks:read", ` +
        `resource_metadata="${resourceMetadataUrl(baseUrl)}"`
    )
  })

  it('a token whose introspection response omits scope still calls an operation that declares none', async () => {
    const { baseUrl, authServer } = await serve()
    const client = await connectWithToken(baseUrl, authServer.issueToken())

    const result = await client.callTool({ name: 'list_tags', arguments: {} })

    expect(result.content).toEqual([{ type: 'text', text: 'list_tags done' }])
    await client.close()
  })

  it("a prompt's declared scope guards prompts/get", async () => {
    const { baseUrl, authServer } = await serve()

    const reply = await postRpc(
      baseUrl,
      'prompts/get',
      { name: 'task_prompt' },
      authServer.issueToken('tasks:read')
    )

    expect(reply.status).toBe(403)
    // A 2025-11-25 request: the challenge also names the scope the token holds.
    expect(reply.headers.get('www-authenticate')).toContain('scope="tasks:write tasks:read"')
  })

  it.each([
    ['get_prompt_guide', { guide_name: 'task_prompt' }],
    ['validate_form', { model: 'task', fields: {} }],
    ['get_form_summary', { model: 'task', fields: { title: 'Pay rent' } }]
  ])("a token lacking a prompt's scope cannot read that prompt through %s", async (tool, args) => {
    const { baseUrl, authServer } = await serve()
    const client = await connectWithToken(baseUrl, authServer.issueToken('tasks:read'))

    await expect(client.callTool({ name: tool, arguments: args })).rejects.toMatchObject({
      requiredScope: 'tasks:write tasks:read'
    })
    await client.close()
  })

  it("a token lacking a prompt's scope cannot read that prompt through completion/complete", async () => {
    const { baseUrl, authServer } = await serve()
    const client = await connectWithToken(baseUrl, authServer.issueToken('tasks:read'))

    await expect(
      client.complete({
        ref: { type: 'ref/prompt', name: 'task_prompt' },
        argument: { name: 'status', value: '' }
      })
    ).rejects.toMatchObject({ requiredScope: 'tasks:write tasks:read' })
    await client.close()
  })

  it("a token holding a prompt's scope completes that prompt's fields", async () => {
    const { baseUrl, authServer } = await serve()
    const client = await connectWithToken(baseUrl, authServer.issueToken('tasks:write'))

    const result = await client.complete({
      ref: { type: 'ref/prompt', name: 'task_prompt' },
      argument: { name: 'status', value: '' }
    })

    expect(result.completion.values).toEqual(['todo', 'done'])
    await client.close()
  })

  it("a token holding a prompt's scope reads that prompt through get_prompt_guide", async () => {
    const { baseUrl, authServer } = await serve()
    const client = await connectWithToken(baseUrl, authServer.issueToken('tasks:write'))

    const result = await client.callTool({
      name: 'get_prompt_guide',
      arguments: { guide_name: 'task_prompt' }
    })

    expect(result.content).toEqual([
      { type: 'text', text: expect.stringContaining('Ask for the task title') }
    ])
    await client.close()
  })

  it("an app's declared scope guards a call of its tool", async () => {
    const { baseUrl, authServer } = await serve()

    const reply = await postRpc(
      baseUrl,
      'tools/call',
      { name: 'show_book_app', arguments: {} },
      authServer.issueToken('tasks:read')
    )

    expect(reply.status).toBe(403)
    expect(reply.headers.get('www-authenticate')).toContain('scope="books:read tasks:read"')
  })

  it('offline_access never appears in scopes_supported or in a challenge', async () => {
    const { baseUrl } = await serve({ oauthScopes: 'tasks:read offline_access' })

    const metadata = await fetch(resourceMetadataUrl(baseUrl)).then((r) => r.json())
    const challenge = await postRpc(baseUrl, 'initialize', initializeParams)

    expect(metadata.scopes_supported).toEqual(['tasks:read'])
    expect(challenge.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${resourceMetadataUrl(baseUrl)}", scope="tasks:read"`
    )
  })

  it('offline_access declared by an operation appears in neither its 401 nor its 403 challenge', async () => {
    const { baseUrl, authServer } = await serve()

    const unauthenticated = await postRpc(baseUrl, 'tools/call', {
      name: 'sync_tasks',
      arguments: {}
    })
    const insufficient = await postRpc(
      baseUrl,
      'tools/call',
      { name: 'sync_tasks', arguments: {} },
      authServer.issueToken('')
    )

    expect(unauthenticated.status).toBe(401)
    expect(unauthenticated.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${resourceMetadataUrl(baseUrl)}", scope="tasks:read"`
    )
    expect(insufficient.status).toBe(403)
    expect(insufficient.headers.get('www-authenticate')).toBe(
      `Bearer error="insufficient_scope", scope="tasks:read", ` +
        `resource_metadata="${resourceMetadataUrl(baseUrl)}"`
    )
  })

  it('scope enforcement without OAuth is refused at construction', () => {
    expect(
      () =>
        new HttpServer({
          port: 0,
          accessToken: 'static-token',
          mcp: { name: 'tasks', createServer: vi.fn() },
          scopes: { toolRegistry }
        })
    ).toThrow(/requires oauth/)
  })

  describe('end to end', () => {
    class SteppingUpClient implements OAuthClientProvider {
      private _tokens: OAuthTokens
      private _codeVerifier = ''
      authorizationCode: string | null = null

      constructor(accessToken: string) {
        this._tokens = { access_token: accessToken, token_type: 'Bearer' }
      }

      get redirectUrl(): string {
        return 'http://127.0.0.1:1/callback'
      }
      get clientMetadata() {
        return {
          client_name: 'bookshelf-client',
          redirect_uris: [this.redirectUrl],
          token_endpoint_auth_method: 'none'
        }
      }
      clientInformation() {
        return { client_id: 'bookshelf-client' }
      }
      tokens(): OAuthTokens {
        return this._tokens
      }
      saveTokens(tokens: OAuthTokens): void {
        this._tokens = tokens
      }
      saveCodeVerifier(codeVerifier: string): void {
        this._codeVerifier = codeVerifier
      }
      codeVerifier(): string {
        return this._codeVerifier
      }
      async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
        let location = authorizationUrl.toString()
        while (!location.startsWith(this.redirectUrl)) {
          const reply = await fetch(location, { redirect: 'manual' })
          location = reply.headers.get('location')!
        }
        this.authorizationCode = new URL(location).searchParams.get('code')
      }
    }

    it('a client that steps up after a 403 challenge completes the call', async () => {
      const { baseUrl, authServer } = await serve()
      const provider = new SteppingUpClient(authServer.issueToken('tasks:read'))
      const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        authProvider: provider
      })
      const client = new Client({ name: 'bookshelf-client', version: '1.0.0' })
      await client.connect(transport)

      await expect(client.callTool({ name: 'add_task', arguments: {} })).rejects.toThrow(
        UnauthorizedError
      )
      await transport.finishAuth(provider.authorizationCode!)
      const result = await client.callTool({ name: 'add_task', arguments: {} })

      // The SDK client speaks 2025-11-25: its challenge named the scope it
      // held, so the new token keeps it.
      expect(provider.tokens().scope).toBe('tasks:write tasks:read')
      expect(result.content).toEqual([{ type: 'text', text: 'add_task done' }])
      await client.close()
    })
  })
})

it('every request method the server handles is classified for scope enforcement', async () => {
  const { baseUrl, authServer } = await serve({
    apps: new AppRegistry([
      {
        toolName: 'show_book_app',
        name: 'Show book',
        description: 'Shows a book',
        resourceUri: 'ui://show-book',
        getHtml: () => '<html><head></head></html>'
      }
    ])
  })
  const authorization = { authorization: `Bearer ${authServer.issueToken('tasks:read')}` }

  // One server is built per request; each era installs its own handlers.
  await postModernRpc(`${baseUrl}/mcp`, 'server/discover', {}, authorization)
  await postRpc(baseUrl, 'initialize', initializeParams, authServer.issueToken('tasks:read'))
  // The SDK exposes no list of the request methods a server has handlers for.
  const handled = new Set(
    builtServers.flatMap((server) => [
      ...(
        (server as unknown as { server: { _requestHandlers: Map<string, unknown> } }).server
          ._requestHandlers as Map<string, unknown>
      ).keys()
    ])
  )
  // Answered by the SDK's HTTP and stdio entries themselves, before any server is built.
  handled.add('subscriptions/listen')

  expect([...handled]).toEqual(
    expect.arrayContaining([
      'server/discover',
      'initialize',
      'tools/call',
      'resources/read',
      'completion/complete'
    ])
  )
  expect([...handled].filter((method) => !CLASSIFIED_METHODS.has(method))).toEqual([])
})
