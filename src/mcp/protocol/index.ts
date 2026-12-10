/**
 * The protocol seam: the one Node module that imports the MCP SDK
 * (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`) and the MCP
 * Apps server helpers (`@modelcontextprotocol/ext-apps/server`).
 *
 * Every other file under `src` reaches the protocol through what this module
 * exports: building a server, registering tools, app tools and app
 * resources, the low-level prompt and completion handlers, the per-request
 * HTTP handler and the per-connection stdio entry, and the SDK's
 * `tools/list` schema serialization. Each registration is a typed function
 * whose handler is written in the framework's terms; the request schema it
 * pairs with, and the conversion of its result, live here.
 *
 * What may pass through: the framework-owned types of
 * `./protocol-definitions.ts`, which public modules import from that file and
 * never from here, and the types of this module's handler and option
 * parameters, declared below, which no public module names. The HTTP handler
 * and the stdio entry take a builder written in those types, so no module
 * outside this one names an SDK class or its options. No SDK type is
 * re-exported, so none can reach a public declaration; the compile-time
 * checks at the foot of this file prove each framework type fits the SDK
 * type it stands for. The lint rule in `eslint.config.js` and the guard test
 * `only the protocol seam imports the MCP SDK packages` keep the SDK out of
 * every other file. The view bundles running in the host's iframe have their
 * own browser-side seam, `src/mcp/apps/shared/apps-client.js`.
 *
 * Moving to another SDK line changes this file: its imports, and the body of
 * each function. What it exports keeps its signature, so the rest of the
 * framework compiles unchanged; where the SDK's types stop matching the framework's, the
 * compiler fails here.
 *
 * Both entries serve revisions 2026-07-28 and 2025-11-25 from one builder,
 * with no session: the HTTP handler builds a server per request, the stdio
 * entry one per connection, and each tells the builder the request's era,
 * the client it names and the auth the framework attached (ADR 0021).
 *
 * See docs/architecture/decisions/0020-one-seam-around-the-mcp-sdk.md.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

import {
  registerAppResource as registerAppsResource,
  registerAppTool as registerAppsTool,
  RESOURCE_MIME_TYPE
} from '@modelcontextprotocol/ext-apps/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import {
  type AuthInfo,
  type CacheHint as SdkCacheHint,
  type CallToolResult,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  type GetPromptResult,
  type Implementation,
  type McpRequestContext,
  McpServer,
  type PromptMessage as SdkPromptMessage,
  ProtocolError,
  ProtocolErrorCode,
  type ServerContext,
  type ServerNotification,
  type ToolAnnotations as SdkToolAnnotations
} from '@modelcontextprotocol/server'
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z, type ZodTypeAny } from 'zod'

import type {
  CacheHint,
  CacheScope,
  ClientIdentity,
  McpServerHandle,
  PromptMessage,
  ProtocolEra,
  ProtocolTransport,
  ToolAnnotations,
  ToolNotification,
  ToolResult
} from './protocol-definitions.js'

/** The credentials a transport authenticated a request with. */
export interface RequestAuth {
  /** The access token the request's tools reach the backend with. */
  token: string
  /** The caller an active token names; absent in token mode. */
  principal?: string
}

/** What a builder is told about the request, or the stdio connection, it builds a server for. */
export interface ServerRequest {
  era: ProtocolEra
  /** The client the request names: its envelope, or the `initialize` that opened a 2025-11-25 exchange. */
  client: ClientIdentity
  /** The auth the HTTP server attached; absent over stdio. */
  auth?: RequestAuth
}

export type ServerBuilder = (request: ServerRequest) => McpServerHandle | Promise<McpServerHandle>

/** The MCP endpoint's handler: one server per request, for both revisions. */
export interface HttpRequestHandler {
  /** Serve one request whose JSON body was already parsed. */
  handle(req: IncomingMessage, res: ServerResponse, body: unknown, auth: RequestAuth): Promise<void>
  /** End every exchange in flight, closing open `subscriptions/listen` streams gracefully. */
  close(): Promise<void>
}

/** A stdio connection being served. */
export interface StdioConnection {
  close(): Promise<void>
}

/** The fields of a `prompts/list` entry the framework fills. */
export interface PromptListing {
  name: string
  description?: string
  [key: string]: unknown
}

/** What `prompts/get` returns for one prompt. */
export interface PromptContent {
  description?: string
  messages: unknown[]
}

/** The parameters of a `completion/complete` request. */
export interface CompletionRequest {
  ref?: { type?: string; name?: string; uri?: string }
  argument?: { name?: string; value?: string }
}

export type CompletionResult = {
  completion: { values: string[]; total?: number; hasMore?: boolean }
}

/** The MIME type of an MCP App's `ui://` resource. */
export const APP_RESOURCE_MIME_TYPE: string = RESOURCE_MIME_TYPE

/** What a tool's handler receives besides its arguments. */
export interface ToolCallExtra {
  signal?: AbortSignal
  sendNotification?: (notification: ToolNotification) => Promise<void>
  _meta?: { progressToken?: string | number; [key: string]: unknown }
}

export type ToolCallHandler = (
  args: Record<string, unknown>,
  extra?: ToolCallExtra
) => Promise<ToolResult>

export interface ToolRegistration {
  description?: string
  inputSchema?: Record<string, ZodTypeAny>
  annotations?: ToolAnnotations
}

export interface AppToolRegistration {
  description?: string
  inputSchema?: Record<string, unknown>
  annotations?: Record<string, unknown>
  ui: { resourceUri?: string; visibility: string[] }
}

export interface AppResourceRegistration {
  description?: string
  /** How long, and by whom, a 2026-07-28 client may reuse what `resources/read` returns. */
  cache: { ttlMs: number; scope: CacheScope }
}

export type AppResourceContents = {
  contents: Array<{ uri: string; mimeType: string; text: string }>
}

/** How long a cacheable result stays fresh when the deployer names no lifetime: five minutes. */
export const DEFAULT_CACHE_TTL_MS: number = 5 * 60 * 1000

/** The methods whose result the `lists` hint of `createProtocolServer` applies to. */
const LIST_METHODS = [
  'server/discover',
  'tools/list',
  'prompts/list',
  'resources/list',
  'resources/templates/list'
] as const

const builtServers = new WeakSet<McpServerHandle>()

/**
 * Build a server with no tools, prompts or resources registered yet. On a
 * 2026-07-28 request, `server/discover` and the lists carry `lists`, whose
 * absent fields take five minutes and `private`; a 2025-11-25 result carries
 * no cache fields. An invalid `ttlMs` throws a `RangeError`.
 */
export function createProtocolServer(
  info: { name: string; version: string },
  lists: CacheHint = {}
): McpServerHandle {
  const hint = { ttlMs: lists.ttlMs ?? DEFAULT_CACHE_TTL_MS, cacheScope: lists.scope ?? 'private' }
  const server = new McpServer(info, {
    cacheHints: Object.fromEntries(LIST_METHODS.map((method) => [method, hint]))
  })
  builtServers.add(server)
  return server
}

/**
 * Declare the `logging` capability, so a tool's log message reaches a client
 * whose request names a log level. Call before the server is connected.
 */
export function declareLoggingCapability(server: McpServerHandle): void {
  sdkServer(server).server.registerCapabilities({ logging: {} })
}

/**
 * The client a JSON-RPC message names: the `clientInfo` of a revision
 * 2026-07-28 envelope, or of the `initialize` request that opens a 2025-11-25
 * exchange. A batch names the client of its first message that names one.
 */
function clientNamedBy(body: unknown): ClientIdentity {
  for (const message of Array.isArray(body) ? body : [body]) {
    if (typeof message !== 'object' || message === null) continue
    const { method, params } = message as { method?: unknown; params?: Record<string, unknown> }
    const meta = params?._meta as Record<string, unknown> | undefined
    const info = (meta?.[CLIENT_INFO_META_KEY] ??
      (method === 'initialize' ? params?.clientInfo : undefined)) as
      | Partial<Implementation>
      | undefined
    if (info && typeof info === 'object') {
      return {
        ...(typeof info.name === 'string' && { name: info.name }),
        ...(typeof info.version === 'string' && { version: info.version })
      }
    }
  }
  return {}
}

interface RequestExtra {
  client: ClientIdentity
  auth: RequestAuth
}

/**
 * Build the MCP endpoint's handler. Each request is classified by the SDK:
 * a request carrying the 2026-07-28 envelope is served on the modern path,
 * which checks the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`
 * headers against the body; any other is served statelessly as 2025-11-25.
 * Neither issues a session id, and GET and DELETE are answered `405`. The
 * request's token and principal travel as the SDK's `authInfo`, whose
 * `extra` also carries the client the body names, so `build` reads them per
 * request.
 */
export function createHttpRequestHandler(build: ServerBuilder): HttpRequestHandler {
  const handler = createMcpHandler(
    async (ctx: McpRequestContext) => {
      const extra = ctx.authInfo?.extra as RequestExtra | undefined
      return sdkServer(
        await build({
          era: ctx.era,
          client: extra?.client ?? {},
          ...(extra?.auth && { auth: extra.auth })
        })
      )
    },
    { legacy: 'stateless' }
  )
  const node = toNodeHandler(handler)
  return {
    handle: (req, res, body, auth) => {
      const extra: RequestExtra = { client: clientNamedBy(body), auth }
      const authInfo: AuthInfo = {
        token: auth.token,
        clientId: auth.principal ?? '',
        scopes: [],
        extra: extra as unknown as Record<string, unknown>
      }
      return node(Object.assign(req, { auth: authInfo }), res, body)
    },
    close: () => handler.close()
  }
}

/**
 * Serve MCP over the process's stdin and stdout. The connection's opening
 * message fixes its era: a 2026-07-28 request, or the `initialize` of a
 * 2025-11-25 client, which is served as before. `build` is called once for
 * the connection, and once more for a `server/discover` probe a client that
 * then falls back to `initialize` sends first, with the client that opening
 * message names.
 */
export function serveStdioConnection(build: ServerBuilder): StdioConnection {
  const transport = new StdioServerTransport()
  let client: ClientIdentity = {}
  let deliver: StdioServerTransport['onmessage']
  Object.defineProperty(transport, 'onmessage', {
    configurable: true,
    get: () => deliver,
    set: (next: StdioServerTransport['onmessage']) => {
      deliver =
        next &&
        ((message) => {
          const named = clientNamedBy(message)
          if (named.name !== undefined || named.version !== undefined) client = named
          next(message)
        })
    }
  })
  return serveStdio(async ({ era }) => sdkServer(await build({ era, client })), { transport })
}

/**
 * Throw, naming `caller`, unless `server` was built by `createProtocolServer`
 * (which `createServer` calls) or is an SDK `McpServer` a deployer built. A
 * handle written by hand has `connect` and `close` but nothing to register on.
 */
export function assertServerHandle(server: McpServerHandle, caller: string): void {
  if (builtServers.has(server)) return
  if (typeof (server as Partial<McpServer>).registerTool === 'function') return
  throw new Error(
    `${caller}: the server was not built by mcp-rune. Pass the server createServer returns, ` +
      'or an McpServer from @modelcontextprotocol/server; ' +
      'an object written to the McpServerHandle interface cannot hold registrations.'
  )
}

/** The SDK server behind a handle `assertServerHandle` accepts. */
function sdkServer(server: McpServerHandle): McpServer {
  return server as McpServer
}

/** A tool's input shape as the object schema the SDK validates arguments against and lists. */
function objectSchema(shape: Record<string, unknown> | undefined): z.ZodObject | undefined {
  return shape && z.object(shape as Record<string, ZodTypeAny>)
}

/**
 * What a tool handler receives besides its arguments, read from the SDK's
 * request context. A log message goes through the context's own logger,
 * which sends nothing while the server declares no `logging` capability, so
 * it reaches no client and the call goes on.
 */
function toolCallExtra(ctx: ServerContext): ToolCallExtra {
  return {
    signal: ctx.mcpReq.signal,
    _meta: ctx.mcpReq._meta as ToolCallExtra['_meta'],
    sendNotification: (notification) =>
      notification.method === 'notifications/message'
        ? ctx.mcpReq.log(
            notification.params.level,
            notification.params.data,
            notification.params.logger
          )
        : ctx.mcpReq.notify(notification)
  }
}

/** Register a tool; its `inputSchema` validates the arguments before `handler` runs. */
export function registerTool(
  server: McpServerHandle,
  name: string,
  registration: ToolRegistration,
  handler: ToolCallHandler
): void {
  sdkServer(server).registerTool(
    name,
    { ...registration, inputSchema: objectSchema(registration.inputSchema) ?? z.object({}) },
    (args: Record<string, unknown>, ctx: ServerContext) => handler(args, toolCallExtra(ctx))
  )
}

/** Register an MCP App's tool, with the `_meta.ui` that links it to its view. */
export function registerAppTool(
  server: McpServerHandle,
  name: string,
  registration: AppToolRegistration,
  handler: (args: Record<string, unknown>) => Promise<ToolResult>
): void {
  const { ui, inputSchema, ...rest } = registration
  registerAppsTool(
    sdkServer(server),
    name,
    {
      ...rest,
      inputSchema: objectSchema(inputSchema) ?? z.object({}),
      _meta: { ui: ui as { resourceUri?: string; visibility: Array<'model' | 'app'> } }
    },
    (args: Record<string, unknown>) => handler(args)
  )
}

/** Register an MCP App's `ui://` resource, served with `APP_RESOURCE_MIME_TYPE`. */
export function registerAppResource(
  server: McpServerHandle,
  name: string,
  uri: string,
  registration: AppResourceRegistration,
  read: () => AppResourceContents
): void {
  const { cache, ...metadata } = registration
  const cacheHint: SdkCacheHint = { ttlMs: cache.ttlMs, cacheScope: cache.scope }
  // The Apps helper passes its config on to `registerResource` as given, which
  // takes the hint; its own config type does not name the field.
  const config = { ...metadata, cacheHint }
  registerAppsResource(sdkServer(server), name, uri, config, read)
}

/**
 * Declare the `prompts` and `completions` capabilities, which the SDK does
 * not infer for handlers set below its high-level API. Call before setting
 * the prompt and completion handlers.
 */
export function declarePromptCapabilities(server: McpServerHandle): void {
  sdkServer(server).server.registerCapabilities({ prompts: {}, completions: {} })
}

/** Answer `prompts/list`. */
export function setListPromptsHandler(
  server: McpServerHandle,
  handler: () => Promise<{ prompts: PromptListing[] }>
): void {
  sdkServer(server).server.setRequestHandler('prompts/list', () => handler())
}

/**
 * Answer `prompts/get`. A prompt `isKnownPrompt` does not recognise, or a
 * request lacking a required argument `missingArguments` names, is refused
 * with invalid params before `handler` runs. The messages a prompt builds go
 * to the client as built; the framework does not model their shape.
 */
export function setGetPromptHandler(
  server: McpServerHandle,
  handler: (params: { name: string; arguments?: Record<string, string> }) => Promise<PromptContent>,
  isKnownPrompt: (name: string) => boolean,
  missingArguments: (name: string, args?: Record<string, string>) => string[] = () => []
): void {
  sdkServer(server).server.setRequestHandler('prompts/get', async (request) => {
    if (!isKnownPrompt(request.params.name)) {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        `Prompt "${request.params.name}" not found`
      )
    }
    const missing = missingArguments(request.params.name, request.params.arguments)
    if (missing.length > 0) {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        `Prompt "${request.params.name}" is missing required arguments: ${missing.join(', ')}`
      )
    }
    return (await handler(request.params)) as GetPromptResult
  })
}

/** Answer `completion/complete`. */
export function setCompletionHandler(
  server: McpServerHandle,
  handler: (params: CompletionRequest) => Promise<CompletionResult>
): void {
  sdkServer(server).server.setRequestHandler('completion/complete', (request) =>
    handler(request.params)
  )
}

/**
 * Convert a tool's input shape to JSON Schema the way `tools/list` does:
 * through the Standard JSON Schema interface of its object schema, at the
 * draft the SDK targets, throwing what the conversion throws.
 */
export function serializeToolInputSchema(inputSchema: unknown): void {
  const schema = objectSchema(inputSchema as Record<string, unknown> | undefined)
  schema?.['~standard'].jsonSchema.input({ target: 'draft-2020-12' })
}

type Fits<Framework extends Sdk, Sdk> = [Framework, Sdk]
type _ToolResultFitsTheSdk = Fits<ToolResult, CallToolResult>
// Revision 2026-07-28 lets `structuredContent` be any JSON value; the framework
// speaks 2025-11-25, where it is an object, so the check holds for that shape.
type _SdkToolResultFitsTheFramework = Fits<
  CallToolResult & { structuredContent?: Record<string, unknown> },
  ToolResult
>
type _PromptMessageFitsTheSdk = Fits<PromptMessage, SdkPromptMessage>
type _ToolAnnotationsFitTheSdk = Fits<ToolAnnotations, SdkToolAnnotations>
type _SdkToolAnnotationsFitTheFramework = Fits<SdkToolAnnotations, ToolAnnotations>
type _ToolNotificationFitsTheSdk = Fits<ToolNotification, ServerNotification>
type _SdkServerFitsTheHandle = Fits<McpServer, McpServerHandle>
type _SdkStdioTransportFitsTheFramework = Fits<StdioServerTransport, ProtocolTransport>
type _ProtocolEraFitsTheSdk = Fits<ProtocolEra, McpRequestContext['era']>
type _SdkEraFitsTheFramework = Fits<McpRequestContext['era'], ProtocolEra>
type _SdkClientInfoFitsTheFramework = Fits<Implementation, ClientIdentity>
type _CacheScopeFitsTheSdk = Fits<CacheScope, NonNullable<SdkCacheHint['cacheScope']>>
