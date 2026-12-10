/**
 * Lists filtered by the caller's scopes (`scopes.filterLists` on `HttpServer`)
 *
 * With the option on, each request's server is built for the scopes its token
 * grants, expanded by the implications: `tools/list`, `prompts/list` and
 * `resources/list` hold only the tools, prompts and apps those scopes satisfy.
 * Listing and calling agree: a tool, prompt or app view a caller is not listed
 * is answered, whatever route names it, exactly as a name the server does not
 * know, so the refusal reveals nothing the specification's unknown-name error
 * does not. A filtered list is marked `private`, and a deployment that would
 * mark it `public` is refused at start, since a shared cache would hand one
 * caller's list to another. Without the option, or when nothing declares a
 * scope, every caller is listed what an unfiltered server lists.
 *
 * Without this, a caller was listed every operation, including those its
 * token could never call, and each one the model tried cost a refused call.
 */

import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { AppRegistry } from '#src/mcp/apps/lib/registry.js'
import { InMemoryDomainAdapter } from '#src/mcp/domain/adapters/inmemory.js'
import { DomainRegistry } from '#src/mcp/domain/registry.js'
import { WorkflowDefinition } from '#src/mcp/domain/workflows.js'
import { HttpServer } from '#src/mcp/http-server.js'
import { BasePrompt } from '#src/mcp/prompts/base-prompt.js'
import { BasePromptRegistry } from '#src/mcp/prompts/prompt-registry.js'
import type { CacheHint, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import type { ScopeEnforcement } from '#src/mcp/scope-enforcement.js'
import { createServer } from '#src/mcp/server-factory.js'
import { BaseTool } from '#src/mcp/tools/base-tool.js'
import { GetDomainContextTool } from '#src/mcp/tools/domain/get-domain-context-tool.js'
import { GetWorkflowStepTool } from '#src/mcp/tools/domain/get-workflow-step-tool.js'
import { SuggestWorkflowTool } from '#src/mcp/tools/domain/suggest-workflow-tool.js'
import { GetPromptGuideTool } from '#src/mcp/tools/form-strategies/get-prompt-guide-tool.js'
import { SaveModelBaseTool } from '#src/mcp/tools/save-model-base-tool.js'
import { ToolRegistry } from '#src/mcp/tools/tool-registry.js'
import type { ToolResult } from '#src/mcp/tools/tool-result.js'
import { textResult } from '#src/mcp/tools/tool-result.js'
import { OAuthService } from '#src/oauth2/service.js'

import {
  type AuthorizationServerStub,
  startAuthorizationServerStub
} from '../../__fixtures__/authorization-server-stub.js'
import {
  bearer,
  postModernRpc,
  postRpc,
  rpcMessages
} from '../../__fixtures__/oauth-http-server.js'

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

class PurgeTasksTool extends BaseTool {
  static override requiresAuth = false
  static override requiredScopes = ['tasks:write']
  static override requiredScopesFor(args: Record<string, unknown>): readonly string[] {
    return args.everyone === true ? [...this.requiredScopes, 'tasks:admin'] : this.requiredScopes
  }
  override get name(): string {
    return 'purge_tasks'
  }
  override get baseDescription(): string {
    return 'Purge done tasks'
  }
  override get inputSchema(): Record<string, never> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult('purged')
  }
}

class SaveRecordTool extends SaveModelBaseTool {
  static override requiresAuth = false
  override get name(): string {
    return 'save_record'
  }
  override get baseDescription(): string {
    return 'Save a record'
  }
  override get inputSchema(): Record<string, never> {
    return {}
  }
  override async execute(): Promise<ToolResult> {
    return textResult('saved')
  }
}

class TaskPrompt extends BasePrompt {
  static override requiredScopes = ['tasks:write']
  static override formStrategy = 'hybrid' as const
  static override fieldDefinitions = {
    status: {
      type: 'string' as const,
      description: 'Task status',
      enumValues: ['todo', 'done'],
      completion: { enabled: true }
    }
  }
  override get promptContent(): string {
    return 'Ask for the task title.'
  }
}

class TagPrompt extends BasePrompt {
  override get promptContent(): string {
    return 'Ask for the tag name.'
  }
}

const promptRegistry = new BasePromptRegistry()
promptRegistry.register('task_prompt', TaskPrompt, { description: 'Create a task', model: 'task' })
promptRegistry.register('tag_prompt', TagPrompt, { description: 'Create a tag', model: 'tag' })

const toolRegistry = new ToolRegistry({
  models: {},
  promptRegistry,
  toolClasses: {
    get_prompt_guide: GetPromptGuideTool,
    list_tasks: taskTool('list_tasks', ['tasks:read']),
    add_task: taskTool('add_task', ['tasks:write']),
    list_tags: taskTool('list_tags', []),
    purge_tasks: PurgeTasksTool
  }
})

function app(toolName: string, resourceUri: string, requiredScopes?: readonly string[]) {
  return {
    toolName,
    name: toolName,
    description: `The ${toolName} app`,
    toolDescription: `The ${toolName} app`,
    toolInputSchema: {},
    resourceUri,
    ...(requiredScopes && { requiredScopes }),
    handleToolCall: async (): Promise<ToolResult> => textResult(`${toolName} shown`),
    getHtml: () => '<html><head></head><body></body></html>'
  }
}

const appRegistry = new AppRegistry([
  app('show_book_app', 'ui://show-book', ['books:read']),
  app('list_tag_app', 'ui://list-tags')
])

const ALL_TOOLS = [
  'add_task',
  'get_prompt_guide',
  'list_tag_app',
  'list_tags',
  'list_tasks',
  'purge_tasks',
  'show_book_app'
]

interface Served {
  url: string
  baseUrl: string
  authServer: AuthorizationServerStub
  httpServer: HttpServer
}

const listeners: http.Server[] = []
const authServers: AuthorizationServerStub[] = []

async function serve({
  filterLists = true,
  implications,
  cache,
  tools = toolRegistry,
  prompts = promptRegistry,
  apps = appRegistry,
  build = (request) => request,
  scopeTools = tools
}: {
  filterLists?: boolean
  implications?: Record<string, readonly string[]>
  cache?: CacheHint
  tools?: ToolRegistry
  prompts?: BasePromptRegistry
  apps?: AppRegistry
  build?: (request: McpServerRequest) => McpServerRequest
  scopeTools?: ScopeEnforcement['toolRegistry']
} = {}): Promise<Served> {
  const listener = await new Promise<http.Server>((resolve) => {
    const server = http.createServer().listen(0, '127.0.0.1', () => resolve(server))
  })
  listeners.push(listener)
  const baseUrl = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`
  const authServer = await startAuthorizationServerStub(`${baseUrl}/mcp`)
  authServers.push(authServer)

  const httpServer = new HttpServer({
    port: 0,
    baseUrl,
    oauth: new OAuthService({
      authServerUrl: authServer.url,
      clientId: 'tasks-server',
      clientSecret: 'secret',
      redirectUri: `${baseUrl}/oauth/callback`,
      scopes: 'tasks:read'
    }),
    backendToken: async ({ principal }) => `backend-token-for-${principal}`,
    mcp: {
      name: 'tasks',
      createServer: (request) =>
        createServer({
          name: 'tasks',
          version: '1.0.0',
          ...build(request),
          toolRegistry: tools,
          promptRegistry: prompts,
          appRegistry: apps,
          ...(cache && { cache })
        })
    },
    scopes: {
      toolRegistry: scopeTools,
      promptRegistry: prompts,
      appRegistry: apps,
      ...(implications && { implications }),
      filterLists
    }
  })
  listener.on('request', httpServer.app)
  return { url: `${baseUrl}/mcp`, baseUrl, authServer, httpServer }
}

afterEach(async () => {
  await Promise.all(
    listeners.splice(0).map((listener) => {
      listener.closeAllConnections()
      return new Promise<void>((resolve) => listener.close(() => resolve()))
    })
  )
  await Promise.all(authServers.splice(0).map((authServer) => authServer.close()))
})

const LEGACY = { 'mcp-protocol-version': '2025-11-25' }

type Era = 'legacy' | 'modern'
const ERAS: Era[] = ['legacy', 'modern']

function post(
  era: Era,
  url: string,
  method: string,
  params: Record<string, unknown>,
  token?: string
): Promise<Response> {
  const authorization = token ? { authorization: `Bearer ${token}` } : {}
  return era === 'modern'
    ? postModernRpc(url, method, params, authorization)
    : postRpc(url, method, params, { ...LEGACY, ...authorization })
}

async function resultOf(reply: Promise<Response>): Promise<Record<string, unknown>> {
  const response = await reply
  expect(response.status).toBe(200)
  const [message] = await rpcMessages(response)
  if (!message?.result) throw new Error(`No result in ${JSON.stringify(message)}`)
  return message.result as Record<string, unknown>
}

async function listed(
  era: Era,
  url: string,
  token: string,
  method: 'tools/list' | 'prompts/list' | 'resources/list' = 'tools/list'
): Promise<string[]> {
  const result = await resultOf(post(era, url, method, {}, token))
  const key =
    method === 'tools/list' ? 'tools' : method === 'prompts/list' ? 'prompts' : 'resources'
  return (result[key] as Array<{ name: string; uri?: string }>)
    .map((item) => item.uri ?? item.name)
    .sort()
}

/** A reply as a client sees it, with `name` written as a placeholder and the request id dropped. */
async function answerFor(reply: Promise<Response>, name: string): Promise<unknown> {
  const response = await reply
  const messages = await rpcMessages(response)
  return {
    status: response.status,
    challenge: response.headers.get('www-authenticate'),
    messages: JSON.parse(JSON.stringify(messages).replaceAll(name, '<name>'))
  }
}

describe('lists filtered by the caller scopes', () => {
  it('a caller is listed only the tools its scopes allow', async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')
    const writer = authServer.issueToken('tasks:read tasks:write books:read')

    for (const era of ERAS) {
      expect(await listed(era, url, reader)).toEqual([
        'get_prompt_guide',
        'list_tag_app',
        'list_tags',
        'list_tasks'
      ])
      expect(await listed(era, url, writer)).toEqual(ALL_TOOLS)
    }
  })

  it('a scope implied by a granted one lists the tools that require it', async () => {
    const { url, authServer } = await serve({
      implications: { 'tasks:admin': ['tasks:write'], 'tasks:write': ['tasks:read'] }
    })
    const admin = authServer.issueToken('tasks:admin')

    for (const era of ERAS) {
      expect(await listed(era, url, admin)).toEqual(
        expect.arrayContaining(['add_task', 'list_tasks', 'purge_tasks'])
      )
    }
  })

  it('a caller is listed only the prompts and apps its scopes allow', async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')
    const writer = authServer.issueToken('tasks:write books:read')

    for (const era of ERAS) {
      expect(await listed(era, url, reader, 'prompts/list')).toEqual(['tag_prompt'])
      expect(await listed(era, url, reader, 'resources/list')).toEqual(['ui://list-tags'])
      expect(await listed(era, url, reader)).not.toContain('show_book_app')

      expect(await listed(era, url, writer, 'prompts/list')).toEqual(['tag_prompt', 'task_prompt'])
      expect(await listed(era, url, writer, 'resources/list')).toEqual([
        'ui://list-tags',
        'ui://show-book'
      ])
      expect(await listed(era, url, writer)).toContain('show_book_app')
    }
  })

  it("get_prompt_guide offers only the guides a caller's scopes allow", async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')

    for (const era of ERAS) {
      const { tools } = (await resultOf(post(era, url, 'tools/list', {}, reader))) as {
        tools: Array<{
          name: string
          description: string
          inputSchema: { properties: { guide_name: unknown } }
        }>
      }
      const guide = tools.find((tool) => tool.name === 'get_prompt_guide')!
      expect(guide.inputSchema.properties.guide_name).toMatchObject({ enum: ['tag_prompt'] })
      expect(guide.description).toContain('- "tag_prompt" - Create a tag')
      expect(guide.description).not.toContain('task_prompt')
    }
  })

  it("a save tool's description names only the required guides, and their models, a caller may read", async () => {
    const prompts = new BasePromptRegistry()
    prompts.register('task_prompt', TaskPrompt, {
      description: 'Create a task',
      model: 'task',
      required: true
    })
    prompts.register('tag_prompt', TagPrompt, {
      description: 'Create a tag',
      model: 'tag',
      required: true
    })
    const tools = new ToolRegistry({
      models: {},
      promptRegistry: prompts,
      toolClasses: { get_prompt_guide: GetPromptGuideTool, save_record: SaveRecordTool }
    })
    const { url, authServer } = await serve({ tools, prompts })
    const description = async (era: Era, token: string): Promise<string> => {
      const { tools: listedTools } = (await resultOf(post(era, url, 'tools/list', {}, token))) as {
        tools: Array<{ name: string; description: string }>
      }
      return listedTools.find((tool) => tool.name === 'save_record')!.description
    }
    const tagLine = '- "tag" - First call get_prompt_guide(guide_name: "tag_prompt")'
    const taskLine = '- "task" - First call get_prompt_guide(guide_name: "task_prompt")'

    for (const era of ERAS) {
      const reader = await description(era, authServer.issueToken('tasks:read'))
      expect(reader).toContain(tagLine)
      expect(reader).not.toMatch(/task_prompt|"task"/)

      const writer = await description(era, authServer.issueToken('tasks:write'))
      expect(writer).toContain(tagLine)
      expect(writer).toContain(taskLine)
    }
  })

  it('the workflow tools name only tools a caller is listed, and offer no workflow that needs another', async () => {
    const domainRegistry = new DomainRegistry({
      adapter: new InMemoryDomainAdapter({
        workflows: [
          new WorkflowDefinition({
            name: 'browse_tags',
            title: 'Browse tags',
            description: 'Look through the tags',
            models: ['tag'],
            steps: [
              { order: 1, title: 'Find', description: 'Find the tags', tool: 'find_records' },
              { order: 2, title: 'Show', description: 'Show the tags', tool: 'list_tag_app' }
            ]
          }),
          new WorkflowDefinition({
            name: 'plan_tasks',
            title: 'Plan tasks',
            description: 'Plan the week',
            models: ['tag'],
            steps: [{ order: 1, title: 'Add', description: 'Add the tasks', tool: 'add_task' }]
          })
        ]
      })
    })
    const tools = new ToolRegistry({
      models: {},
      domainRegistry,
      toolClasses: {
        find_records: taskTool('find_records', []),
        add_task: taskTool('add_task', ['tasks:write']),
        suggest_workflow: SuggestWorkflowTool,
        get_workflow_step: GetWorkflowStepTool,
        get_domain_context: GetDomainContextTool
      }
    })
    const { url, authServer } = await serve({ tools })
    const reader = authServer.issueToken('tasks:read')
    const writer = authServer.issueToken('tasks:write books:read')
    const text = async (era: Era, token: string, name: string, args: Record<string, unknown>) => {
      const { content } = (await resultOf(
        post(era, url, 'tools/call', { name, arguments: args }, token)
      )) as { content: Array<{ text: string }> }
      return content.map((block) => block.text).join('\n')
    }
    const readerAnswers = (era: Era) =>
      Promise.all([
        text(era, reader, 'suggest_workflow', {}),
        text(era, reader, 'suggest_workflow', { workflow: 'browse_tags' }),
        text(era, reader, 'suggest_workflow', { goal: 'tasks' }),
        text(era, reader, 'get_workflow_step', { workflow: 'browse_tags', step: 1 }),
        text(era, reader, 'get_workflow_step', { workflow: 'no_such_workflow', step: 1 }),
        text(era, reader, 'get_domain_context', { model: 'tag' })
      ])

    for (const era of ERAS) {
      const answers = (await readerAnswers(era)).join('\n')
      expect(answers).toContain('`list_tag_app`')
      expect(answers).not.toMatch(/show_book_app|add_task|plan_tasks/)

      const hidden = (name: string) =>
        answerFor(
          post(
            era,
            url,
            'tools/call',
            { name: 'suggest_workflow', arguments: { workflow: name } },
            reader
          ),
          name
        )
      expect(await hidden('plan_tasks')).toEqual(await hidden('no_such_workflow'))

      const step = await text(era, writer, 'get_workflow_step', {
        workflow: 'browse_tags',
        step: 1
      })
      expect(step).toContain('`show_book_app`')
      expect(await text(era, writer, 'suggest_workflow', {})).toContain('plan_tasks')
    }
  })

  it('a tool hidden from a caller is answered exactly as a tool the server does not know', async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')

    for (const era of ERAS) {
      for (const hidden of ['add_task', 'show_book_app']) {
        const call = (name: string) =>
          answerFor(post(era, url, 'tools/call', { name, arguments: {} }, reader), name)
        expect(await call(hidden)).toEqual(await call('no_such_tool'))
      }
    }
  })

  it('a prompt hidden from a caller is answered as an unknown prompt on every route that hands it out', async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')

    for (const era of ERAS) {
      const get = (name: string) => answerFor(post(era, url, 'prompts/get', { name }, reader), name)
      expect(await get('task_prompt')).toEqual(await get('no_such_prompt'))

      const complete = (name: string) =>
        answerFor(
          post(
            era,
            url,
            'completion/complete',
            { ref: { type: 'ref/prompt', name }, argument: { name: 'status', value: '' } },
            reader
          ),
          name
        )
      expect(await complete('task_prompt')).toEqual(await complete('no_such_prompt'))

      const guide = (name: string) =>
        answerFor(
          post(
            era,
            url,
            'tools/call',
            { name: 'get_prompt_guide', arguments: { guide_name: name } },
            reader
          ),
          name
        )
      expect(await guide('task_prompt')).toEqual(await guide('no_such_prompt'))
    }
  })

  it("an app's view hidden from a caller is answered as an unknown resource", async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')

    for (const era of ERAS) {
      const read = (uri: string) =>
        answerFor(post(era, url, 'resources/read', { uri }, reader), uri)
      expect(await read('ui://show-book')).toEqual(await read('ui://no-such-view'))
    }
  })

  it('a tool listed by its static scopes is still judged per call on the scopes its arguments add', async () => {
    const { url, authServer } = await serve()
    const writer = authServer.issueToken('tasks:write')

    for (const era of ERAS) {
      expect(await listed(era, url, writer)).toContain('purge_tasks')
      const reply = await post(
        era,
        url,
        'tools/call',
        { name: 'purge_tasks', arguments: { everyone: true } },
        writer
      )
      expect(reply.status).toBe(403)
      expect(reply.headers.get('www-authenticate')).toContain(
        'error="insufficient_scope", scope="tasks:write tasks:admin"'
      )
    }
  })

  it('an unauthenticated call to a filtered server is challenged with the basic scopes, naming no operation', async () => {
    const { url, baseUrl } = await serve()

    for (const era of ERAS) {
      const reply = await post(era, url, 'tools/call', { name: 'add_task', arguments: {} })
      expect(reply.status).toBe(401)
      expect(reply.headers.get('www-authenticate')).toBe(
        `Bearer resource_metadata="${baseUrl}/.well-known/oauth-protected-resource/mcp", ` +
          'scope="tasks:read"'
      )
    }
  })

  it("each request is listed from its own token, never from another caller's list", async () => {
    const { url, authServer } = await serve()
    const reader = authServer.issueToken('tasks:read')
    const writer = authServer.issueToken('tasks:read tasks:write books:read')

    for (const era of ERAS) {
      const lists = await Promise.all(
        [reader, writer, reader, writer].map((token) => listed(era, url, token))
      )
      expect(lists[0]).toEqual(lists[2])
      expect(lists[1]).toEqual(ALL_TOOLS)
      expect(lists[3]).toEqual(ALL_TOOLS)
      expect(lists[0]).not.toContain('add_task')
    }
  })

  it("a filtered server's lists and app views are marked private for caching", async () => {
    const { url, authServer } = await serve({ cache: { ttlMs: 60_000 } })
    const writer = authServer.issueToken('tasks:write books:read')

    for (const method of ['server/discover', 'tools/list', 'prompts/list', 'resources/list']) {
      const result = await resultOf(postModernRpc(url, method, {}, bearer(writer)))
      expect({ method, cacheScope: result.cacheScope }).toEqual({ method, cacheScope: 'private' })
    }
    const view = await resultOf(
      postModernRpc(url, 'resources/read', { uri: 'ui://show-book' }, bearer(writer))
    )
    expect(view.cacheScope).toBe('private')
  })

  it('filterLists with a public list cache refuses to start', async () => {
    const { httpServer } = await serve({ cache: { scope: 'public' } })

    await expect(httpServer.start()).rejects.toThrow(/filterLists.*public|public.*filterLists/)
  })

  it("filterLists refuses to start when createServer is not handed the request's granted scopes", async () => {
    const { httpServer } = await serve({
      build: ({ grantedScopes: _dropped, ...request }) => request
    })

    await expect(httpServer.start()).rejects.toThrow(/filterLists.*grantedScopes/)
  })

  it('without filterLists, a scope registry that only resolves required scopes still judges every call', async () => {
    const { url, authServer } = await serve({
      filterLists: false,
      scopeTools: { getRequiredScopes: toolRegistry.getRequiredScopes.bind(toolRegistry) }
    })
    const reader = authServer.issueToken('tasks:read')
    const writer = authServer.issueToken('tasks:write')

    for (const era of ERAS) {
      expect(
        await resultOf(post(era, url, 'tools/call', { name: 'list_tasks', arguments: {} }, reader))
      ).toMatchObject({
        content: [{ text: 'list_tasks done' }]
      })
      expect(
        (await post(era, url, 'tools/call', { name: 'add_task', arguments: {} }, reader)).status
      ).toBe(403)
      expect(
        await resultOf(post(era, url, 'tools/call', { name: 'add_task', arguments: {} }, writer))
      ).toMatchObject({
        content: [{ text: 'add_task done' }]
      })
    }
  })

  it('filterLists refuses to start with a scope registry that cannot say which scopes a tool declares', async () => {
    const { httpServer } = await serve({
      scopeTools: { getRequiredScopes: toolRegistry.getRequiredScopes.bind(toolRegistry) }
    })

    await expect(httpServer.start()).rejects.toThrow(/filterLists.*getDeclaredScopes/)
  })

  it("a server built for another caller's scopes is refused for this request", async () => {
    const { url, authServer } = await serve({
      build: (request) => ({ ...request, grantedScopes: ['tasks:read'] })
    })
    const writer = authServer.issueToken('tasks:read tasks:write books:read')

    for (const era of ERAS) {
      const reply = await post(era, url, 'tools/list', {}, writer)
      expect(reply.status).toBe(500)
    }
  })

  it('filterLists refuses to start when createServer is handed a fixed set of scopes', async () => {
    const { httpServer } = await serve({
      build: (request) => ({ ...request, grantedScopes: [] })
    })

    await expect(httpServer.start()).rejects.toThrow(
      /filterLists.*each request's own grantedScopes/
    )
  })

  it('without filterLists every caller is listed every tool, prompt and app', async () => {
    const { url, authServer } = await serve({ filterLists: false })
    const reader = authServer.issueToken('tasks:read')

    for (const era of ERAS) {
      expect(await listed(era, url, reader)).toEqual(ALL_TOOLS)
      expect(await listed(era, url, reader, 'prompts/list')).toEqual(['tag_prompt', 'task_prompt'])
      expect(await listed(era, url, reader, 'resources/list')).toEqual([
        'ui://list-tags',
        'ui://show-book'
      ])
    }
  })

  it('with filterLists on, a deployment that declares no scopes lists every tool, prompt and app to any token', async () => {
    const prompts = new BasePromptRegistry()
    prompts.register('tag_prompt', TagPrompt, { description: 'Create a tag', model: 'tag' })
    const tools = new ToolRegistry({
      models: {},
      promptRegistry: prompts,
      toolClasses: {
        get_prompt_guide: GetPromptGuideTool,
        list_tags: taskTool('list_tags', [])
      }
    })
    const apps = new AppRegistry([app('list_tag_app', 'ui://list-tags')])
    const filtered = await serve({ tools, prompts, apps })
    const unfiltered = await serve({ tools, prompts, apps, filterLists: false })

    for (const era of ERAS) {
      for (const method of ['tools/list', 'prompts/list', 'resources/list'] as const) {
        expect(await listed(era, filtered.url, filtered.authServer.issueToken(''), method)).toEqual(
          await listed(era, unfiltered.url, unfiltered.authServer.issueToken(''), method)
        )
      }
    }
  })
})
