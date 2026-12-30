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
 * own browser-side seam, `src/mcp/apps/shared/apps-client.ts`.
 *
 * Moving to another SDK line changes this file: its imports, and the body of
 * each function. What it exports keeps its signature, so the rest of the
 * framework compiles unchanged; where the SDK's types stop matching the framework's, the
 * compiler fails here.
 *
 * Both entries serve revisions 2026-07-28 and 2025-11-25 from one builder,
 * with no session: the HTTP handler builds a server per request, the stdio
 * entry one per connection, and each tells the builder the request's era,
 * the client it names and the auth the framework attached (the protocol record). Each
 * entry seals the request state its servers' tools return with the key it is
 * given, bound to the principal, the tool and its arguments, for ten minutes.
 * A server's tools and resources are registered before it serves and never
 * change, so their capabilities say `listChanged: false`. Both entries hand
 * tools and app handlers the request's abort signal, aborted when the
 * client cancels the call or disconnects.
 *
 * See docs/adr/protocol.md.
 */

import { createHash } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import {
  getUiCapability,
  type McpUiAppResourceConfig,
  registerAppResource as registerAppsResource,
  registerAppTool as registerAppsTool,
  RESOURCE_MIME_TYPE
} from '@modelcontextprotocol/ext-apps/server'
import { toNodeHandler } from '@modelcontextprotocol/node'
import {
  acceptedContent,
  type AuthInfo,
  type CacheHint as SdkCacheHint,
  type CallToolResult,
  classifyInboundRequest,
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  type ClientCapabilities,
  createMcpHandler,
  createRequestStateCodec,
  type ElicitRequest,
  type ElicitRequestURLParams,
  fromJsonSchema,
  type GetPromptResult,
  type Icon as SdkIcon,
  type Implementation,
  type InputRequests as SdkInputRequests,
  inputRequired,
  type InputRequiredResult as SdkInputRequiredResult,
  inputResponse,
  type McpRequestContext,
  McpServer,
  type PromptMessage as SdkPromptMessage,
  ProtocolError,
  ProtocolErrorCode,
  type RequestStateCodec,
  type ServerContext,
  type ServerNotification,
  type StandardSchemaWithJSON,
  type ToolAnnotations as SdkToolAnnotations
} from '@modelcontextprotocol/server'
import { serveStdio, StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z, type ZodTypeAny } from 'zod'

import type {
  AppResourcePolicy,
  CacheHint,
  CacheScope,
  ClientIdentity,
  ElicitationMode,
  ElicitationResponse,
  ElicitationSchema,
  FormElicitationRequest,
  Icon,
  InputRequest,
  InputRequiredResult,
  JsonSchema,
  JsonValue,
  McpServerHandle,
  PromptMessage,
  ProtocolEra,
  ProtocolTransport,
  ToolAnnotations,
  ToolCallResult,
  ToolNotification,
  ToolResult,
  UrlElicitationRequest
} from './protocol-definitions.js'

/** The credentials a transport authenticated a request with. */
export interface RequestAuth {
  /** The access token the request's tools reach the backend with. */
  token: string
  /** The caller an active token names; absent in token mode. */
  principal?: string
  /** The scopes the token grants, expanded by the implications, when lists are filtered by them. */
  grantedScopes?: readonly string[]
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
  /** The client's answers to the requests for input the previous round asked, as it sent them. */
  inputResponses?: Record<string, unknown>
  /** The state the previous round returned, unsealed after its seal was verified. */
  requestState?: JsonValue
  /** The ways the server can ask this call's client for input; empty when it can ask none. */
  elicitationModes: ElicitationMode[]
}

export type ToolCallHandler = (
  args: Record<string, unknown>,
  extra?: ToolCallExtra
) => Promise<ToolCallResult>

export interface ToolRegistration {
  /** The name a person reads, where a client shows the tool. */
  title?: string
  description?: string
  inputSchema?: Record<string, ZodTypeAny>
  /**
   * The object every complete result's `structuredContent` validates
   * against; the SDK refuses a result that does not with an error result.
   */
  outputSchema?: JsonSchema
  annotations?: ToolAnnotations
  icons?: Icon[]
}

export interface AppToolRegistration {
  title?: string
  description?: string
  inputSchema?: Record<string, unknown>
  /**
   * The object the view reads from every complete result's
   * `structuredContent`; the SDK refuses a result that does not validate
   * against it with an error result.
   */
  outputSchema?: JsonSchema
  annotations?: Record<string, unknown>
  ui: { resourceUri?: string; visibility: string[] }
  /**
   * `false` keeps the tool out of `tools/list` while a call to it is still
   * served, for a tool the request's host is not listed but whose view may
   * call it. Default: listed.
   */
  listed?: boolean
}

/** What an MCP App's tool handler receives besides its arguments. */
export interface AppToolCallExtra {
  /** Aborted when the client cancels the call or disconnects. */
  signal?: AbortSignal
}

export interface AppResourceRegistration {
  description?: string
  /** How long, and by whom, a 2026-07-28 client may reuse what `resources/read` returns. */
  cache: { ttlMs: number; scope: CacheScope }
}

export type AppResourceContents = {
  contents: Array<{
    uri: string
    mimeType: string
    text: string
    /** What the view declares to the host, which reads it from this item. */
    _meta?: { ui?: AppResourcePolicy }
  }>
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

/** How long a sealed request state is accepted after it was minted: ten minutes. */
export const REQUEST_STATE_TTL_SECONDS: number = 600

/** The fewest bytes a request state key may have. */
export const REQUEST_STATE_MIN_KEY_BYTES: number = 32

/** What an entry seals the request state of its servers' tools with. */
export interface RequestStateSealing {
  /**
   * The HMAC-SHA256 key, at least `REQUEST_STATE_MIN_KEY_BYTES` long. Every
   * process that may receive a tool call's retry must hold the same key.
   */
  key: Uint8Array
}

type StateCodec = RequestStateCodec<JsonValue>

const CALL_BINDING = Symbol('mcp-rune.requestStateBinding')

type BoundContext = ServerContext & { [CALL_BINDING]?: string }

const stateCodecs = new WeakMap<McpServer, StateCodec>()
const statefulCallServers = new WeakSet<McpServer>()
const statelessLegacyServers = new WeakSet<McpServer>()

/**
 * The codec sealing request state with `sealing.key`: HMAC-SHA256 over the
 * state, its expiry and a tag of the call it belongs to (`callBinding`). The
 * client can read a sealed state but not alter it, move it to another call
 * or present it after it expires.
 */
function stateCodec(sealing: RequestStateSealing): StateCodec {
  return createRequestStateCodec<JsonValue>({
    key: sealing.key,
    ttlSeconds: REQUEST_STATE_TTL_SECONDS,
    bind: (ctx) => {
      const binding = (ctx as BoundContext)[CALL_BINDING]
      if (binding === undefined) throw new Error('unbound')
      return binding
    }
  })
}

/** A JSON text in which every object's keys are sorted, so equal values serialize alike. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

/**
 * The call a request state belongs to: the principal the request was
 * authenticated as (none over stdio and in token mode), the tool it names
 * and a SHA-256 digest of its arguments. The client's answers and the state
 * itself travel beside the arguments, not in them, so a retry carrying them
 * names the same call.
 */
function callBinding(ctx: ServerContext, params: unknown): string {
  const { name, arguments: args } = (params ?? {}) as { name?: unknown; arguments?: unknown }
  const principal = (ctx.http?.authInfo?.extra as RequestExtra | undefined)?.auth.principal ?? ''
  const digest = createHash('sha256')
    .update(canonicalJson(args ?? {}))
    .digest('base64url')
  return JSON.stringify([principal, name, digest])
}

function invalidRequestState(): ProtocolError {
  return new ProtocolError(ProtocolErrorCode.InvalidParams, 'Invalid or expired requestState', {
    reason: 'invalid_request_state'
  })
}

/**
 * Bind every `tools/call` on `server` to its call, and refuse with `-32602`,
 * before the tool runs, a request state that is malformed, altered, expired,
 * minted for another call or another principal, or that no key of this
 * server can verify. The refusal is the same whichever check failed.
 */
function bindToolCalls(server: McpServer): void {
  if (statefulCallServers.has(server)) return
  statefulCallServers.add(server)
  server.server.use('tools/call', async (request, ctx, next) => {
    const bound: BoundContext = { ...ctx, [CALL_BINDING]: callBinding(ctx, request.params) }
    const state = ctx.mcpReq.requestState()
    if (state !== undefined) {
      const codec = stateCodecs.get(server)
      try {
        if (codec === undefined || typeof state !== 'string') throw invalidRequestState()
        await codec.verify(state, bound)
      } catch {
        throw invalidRequestState()
      }
    }
    return next(request, bound)
  })
}

/** Seal the request state of `server`'s tools with `codec`; an entry calls it for every server it serves. */
function sealRequestState(server: McpServer, codec: StateCodec): McpServer {
  stateCodecs.set(server, codec)
  return server
}

/**
 * Build a server with no tools, prompts or resources registered yet. On a
 * 2026-07-28 request, `server/discover` and the lists carry `lists`, whose
 * absent fields take five minutes and `private`; a 2025-11-25 result carries
 * no cache fields. An invalid `ttlMs` throws a `RangeError`.
 */
export function createProtocolServer(
  info: { name: string; version: string; icons?: Icon[] },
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

/** The OAuth Client Credentials extension's identifier, stable at revision 2026-07-28. */
const CLIENT_CREDENTIALS_EXTENSION = 'io.modelcontextprotocol/oauth-client-credentials'

/**
 * Advertise the OAuth Client Credentials extension under
 * `capabilities.extensions`, in `server/discover` and a 2025-11-25
 * `initialize` result: a client with no user may obtain its token at the
 * authorization server with the client-credentials grant. The server only
 * validates that token, as any other. Call before the server is connected.
 */
export function declareClientCredentialsExtension(server: McpServerHandle): void {
  sdkServer(server).server.registerCapabilities({
    extensions: { [CLIENT_CREDENTIALS_EXTENSION]: {} }
  })
}

/**
 * Whether capabilities a client declared include the MCP Apps extension
 * with the app resource MIME type; `undefined` when it declared none.
 */
function rendersViewsBy(capabilities: unknown): boolean | undefined {
  if (typeof capabilities !== 'object' || capabilities === null) return undefined
  const ui = getUiCapability(capabilities as ClientCapabilities)
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(RESOURCE_MIME_TYPE)
}

/**
 * The client a JSON-RPC message names: the `clientInfo` and the capabilities
 * of a revision 2026-07-28 envelope, or of the `initialize` request that
 * opens a 2025-11-25 exchange. Any other 2025-11-25 message declares no
 * capabilities, so whether its host renders views is left unknown. A batch
 * names the client of its first message that names one.
 */
function clientNamedBy(body: unknown): ClientIdentity {
  for (const message of Array.isArray(body) ? body : [body]) {
    if (typeof message !== 'object' || message === null) continue
    const { method, params } = message as { method?: unknown; params?: Record<string, unknown> }
    const meta = params?._meta as Record<string, unknown> | undefined
    const opening = method === 'initialize'
    const info = (meta?.[CLIENT_INFO_META_KEY] ?? (opening ? params?.clientInfo : undefined)) as
      Partial<Implementation> | undefined
    const rendersViews = rendersViewsBy(
      meta?.[CLIENT_CAPABILITIES_META_KEY] ?? (opening ? params?.capabilities : undefined)
    )
    const named = info && typeof info === 'object'
    if (named || rendersViews !== undefined) {
      return {
        ...(named && typeof info.name === 'string' && { name: info.name }),
        ...(named && typeof info.version === 'string' && { version: info.version }),
        ...(rendersViews !== undefined && { rendersViews })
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
 * The era the MCP endpoint serves an HTTP request in, judged as
 * `createHttpRequestHandler` judges it: `modern` for a request carrying the
 * 2026-07-28 envelope (or one the modern path refuses), `legacy` for a
 * 2025-11-25 one. For code that answers before the request reaches the
 * handler, such as an authorization challenge.
 */
export function httpRequestEra(req: IncomingMessage, body: unknown): ProtocolEra {
  const header = (name: string): string | undefined => {
    const value = req.headers[name]
    return Array.isArray(value) ? value[0] : value
  }
  const protocolVersionHeader = header('mcp-protocol-version')
  const mcpMethodHeader = header('mcp-method')
  const mcpNameHeader = header('mcp-name')
  const outcome = classifyInboundRequest({
    httpMethod: req.method ?? 'POST',
    ...(protocolVersionHeader !== undefined && { protocolVersionHeader }),
    ...(mcpMethodHeader !== undefined && { mcpMethodHeader }),
    ...(mcpNameHeader !== undefined && { mcpNameHeader }),
    body
  })
  return outcome.kind === 'legacy' ? 'legacy' : 'modern'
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
export function createHttpRequestHandler(
  build: ServerBuilder,
  sealing: RequestStateSealing
): HttpRequestHandler {
  const codec = stateCodec(sealing)
  const handler = createMcpHandler(
    async (ctx: McpRequestContext) => {
      const extra = ctx.authInfo?.extra as RequestExtra | undefined
      const server = sdkServer(
        await build({
          era: ctx.era,
          client: extra?.client ?? {},
          ...(extra?.auth && { auth: extra.auth })
        })
      )
      if (ctx.era === 'legacy') statelessLegacyServers.add(server)
      return sealRequestState(server, codec)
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
export function serveStdioConnection(
  build: ServerBuilder,
  sealing: RequestStateSealing
): StdioConnection {
  const codec = stateCodec(sealing)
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
          if (Object.keys(named).length > 0) client = named
          next(message)
        })
    }
  })
  return serveStdio(
    async ({ era }) => sealRequestState(sdkServer(await build({ era, client })), codec),
    { transport }
  )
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

/**
 * A tool's input shape as the object schema the SDK validates arguments
 * against and lists. It refuses an argument the tool does not declare:
 * dropped silently, it would run a call other than the one the client asked for.
 */
function objectSchema(shape: Record<string, unknown> = {}): z.ZodObject {
  return z.strictObject(shape as Record<string, ZodTypeAny>)
}

type AppInputSchema = StandardSchemaWithJSON<Record<string, unknown>, Record<string, unknown>>

const appInputSchemas = new WeakMap<object, AppInputSchema>()
const NO_ARGUMENTS: Record<string, unknown> = {}

/**
 * An app tool's input shape as `objectSchema` builds it, built once per
 * shape and kept, with its JSON Schema converted once per target: an app's
 * shape is the same object on every server built for a request, so neither
 * the object nor the conversion `tools/list` asks for is redone per request.
 * It validates as the object schema does.
 */
function appInputSchema(shape: Record<string, unknown> = NO_ARGUMENTS): AppInputSchema {
  const kept = appInputSchemas.get(shape)
  if (kept) return kept
  const object = objectSchema(shape)
  const standard = object['~standard']
  const converted = new Map<string, Record<string, unknown>>()
  const convert =
    (io: 'input' | 'output') =>
    (options: { target: string }): Record<string, unknown> => {
      const key = `${io} ${options.target}`
      let json = converted.get(key)
      if (!json) {
        json = standard.jsonSchema[io](options as Parameters<typeof standard.jsonSchema.input>[0])
        converted.set(key, json)
      }
      return json
    }
  const schema = {
    '~standard': {
      version: 1,
      vendor: standard.vendor,
      validate: (value: unknown) => standard.validate(value),
      jsonSchema: { input: convert('input'), output: convert('output') }
    }
  } as unknown as AppInputSchema
  appInputSchemas.set(shape, schema)
  return schema
}

/**
 * What a tool handler receives besides its arguments, read from the SDK's
 * request context. A log message goes through the context's own logger,
 * which sends nothing while the server declares no `logging` capability, so
 * it reaches no client and the call goes on.
 */
async function toolCallExtra(server: McpServer, ctx: ServerContext): Promise<ToolCallExtra> {
  const state = ctx.mcpReq.requestState()
  const codec = stateCodecs.get(server)
  return {
    elicitationModes: elicitationModes(server, ctx),
    ...(ctx.mcpReq.inputResponses && { inputResponses: ctx.mcpReq.inputResponses }),
    ...(typeof state === 'string' &&
      codec && { requestState: await codec.verify(state, ctx as BoundContext) }),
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

/**
 * The elicitation modes the client of the call `ctx` declared, where the
 * server has a channel to ask it: the capabilities of a 2026-07-28 request's
 * envelope, or of the `initialize` that opened a 2025-11-25 stdio
 * connection. A 2025-11-25 request over HTTP has no channel, so none. A
 * declaration naming neither mode is form only, as the specification reads it.
 */
function elicitationModes(server: McpServer, ctx: ServerContext): ElicitationMode[] {
  if (statelessLegacyServers.has(server)) return []
  const envelope = ctx.mcpReq.envelope as Record<string, unknown> | undefined
  // A stand-in a unit test hands `registerTools` may hold only `use`.
  const connection: { getClientCapabilities?: () => unknown } = server.server
  const declared = (
    envelope === undefined
      ? connection.getClientCapabilities?.()
      : envelope[CLIENT_CAPABILITIES_META_KEY]
  ) as { elicitation?: unknown } | undefined
  const elicitation = declared?.elicitation
  if (elicitation === null || typeof elicitation !== 'object') return []
  const { form, url } = elicitation as { form?: unknown; url?: unknown }
  if (form === undefined && url === undefined) return ['form']
  return [
    ...(form !== undefined ? (['form'] as const) : []),
    ...(url !== undefined ? (['url'] as const) : [])
  ]
}

/**
 * Whether a tool call's result asks for input rather than completing.
 *
 * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
 */
export function isInputRequiredResult(result: ToolCallResult): result is InputRequiredResult {
  return (result as { resultType?: unknown }).resultType === 'input_required'
}

/**
 * The error result a 2025-11-25 client over HTTP gets for a tool that asks
 * for input: that revision is served there without a session, so the server
 * has no channel for the `elicitation/create` request (the protocol record).
 */
function unreachableInputResult(): CallToolResult {
  return {
    content: [
      {
        type: 'text',
        text:
          "This tool needs input from the user through the client's `elicitation` capability, " +
          'which the server cannot reach for a client speaking revision 2025-11-25 over HTTP: ' +
          'that revision is served without a session, so the server cannot send the client an ' +
          '`elicitation/create` request. Call it from a client speaking revision 2026-07-28, ' +
          'or over stdio.'
      }
    ],
    isError: true
  }
}

function sdkInputRequest(request: InputRequest): ElicitRequest {
  return request.params.mode === 'url'
    ? (inputRequired.elicitUrl({
        message: request.params.message,
        url: request.params.url
      }) as ElicitRequest)
    : (request as ElicitRequest)
}

/**
 * The SDK's input-required result for `result`, its state sealed for the
 * call `ctx` is bound to. A server no entry seals has no key, so a tool
 * returning state there fails.
 */
async function askForInput(
  server: McpServer,
  ctx: ServerContext,
  result: InputRequiredResult
): Promise<SdkInputRequiredResult | CallToolResult> {
  if (statelessLegacyServers.has(server)) return unreachableInputResult()
  const codec = stateCodecs.get(server)
  if (result.requestState !== undefined && codec === undefined) {
    throw new Error(
      'This tool returned request state, which only a server served by HttpServer or StdioServer can seal.'
    )
  }
  const inputRequests: SdkInputRequests | undefined =
    result.inputRequests &&
    Object.fromEntries(
      Object.entries(result.inputRequests).map(([key, request]) => [key, sdkInputRequest(request)])
    )
  return inputRequired({
    ...(inputRequests && { inputRequests }),
    ...(result.requestState !== undefined && {
      requestState: await codec!.mint(result.requestState, ctx as BoundContext)
    })
  })
}

const compiledSchemas = new WeakMap<JsonSchema, StandardSchemaWithJSON>()

/**
 * `schema` as the SDK's Standard Schema, validated by the SDK's default JSON
 * Schema validator. Compiled once per schema object: a schema built once and
 * handed to every per-request server costs one compilation.
 */
function compiledSchema(schema: JsonSchema): StandardSchemaWithJSON {
  let compiled = compiledSchemas.get(schema)
  if (!compiled) {
    compiled = fromJsonSchema(schema as Parameters<typeof fromJsonSchema>[0])
    compiledSchemas.set(schema, compiled)
  }
  return compiled
}

/**
 * Whether `value` validates against `schema`, by the validator the SDK
 * checks a tool's structured content with.
 */
export function matchesJsonSchema(schema: JsonSchema, value: unknown): boolean {
  const outcome = compiledSchema(schema)['~standard'].validate(value)
  if (outcome instanceof Promise) throw new Error('The JSON Schema validator is asynchronous')
  return outcome.issues === undefined
}

/**
 * Advertise the `kind` list as one that never changes (`listChanged: false`),
 * unless the server already declared it. The framework registers a server's
 * tools and resources before it serves a request and changes none of them
 * afterwards, so it never sends a `list_changed` notification; the SDK would
 * otherwise advertise `listChanged: true`, and a client listening for one
 * would wait for ever. A server that does change a list declares the
 * capability with `listChanged: true` before registering into it.
 */
function declareFixedList(server: McpServer, kind: 'tools' | 'resources'): void {
  // A stand-in a unit test hands a registry may hold no capabilities.
  const connection: Partial<Pick<McpServer['server'], 'getCapabilities' | 'registerCapabilities'>> =
    server.server
  if (!connection.getCapabilities || !connection.registerCapabilities) return
  if (connection.getCapabilities()[kind] !== undefined) return
  connection.registerCapabilities({ [kind]: { listChanged: false } })
}

/**
 * Register a tool; its `inputSchema` validates the arguments before
 * `handler` runs, and its `outputSchema` the structured content of every
 * complete result it returns. A request state the call carries is verified
 * before the tool runs and reaches it unsealed; one the tool returns is
 * sealed.
 */
export function registerTool(
  server: McpServerHandle,
  name: string,
  registration: ToolRegistration,
  handler: ToolCallHandler
): void {
  const sdk = sdkServer(server)
  declareFixedList(sdk, 'tools')
  bindToolCalls(sdk)
  const { inputSchema, outputSchema, ...metadata } = registration
  sdk.registerTool(
    name,
    {
      ...metadata,
      inputSchema: objectSchema(inputSchema),
      ...(outputSchema && { outputSchema: compiledSchema(outputSchema) })
    },
    async (args: Record<string, unknown>, ctx: ServerContext) => {
      const result = await handler(args, await toolCallExtra(sdk, ctx))
      return isInputRequiredResult(result) ? askForInput(sdk, ctx, result) : result
    }
  )
}

/**
 * A request for the user to fill in a form whose fields `schema`, a Zod
 * object of strings, numbers, booleans and enums, describes. Throws a
 * `TypeError` for a shape a form cannot express.
 */
export function formElicitation(message: string, schema: z.ZodObject): FormElicitationRequest {
  const request = inputRequired.elicit({ message, requestedSchema: schema }) as ElicitRequest
  return {
    method: 'elicitation/create',
    params: {
      message,
      requestedSchema: (request.params as { requestedSchema: ElicitationSchema }).requestedSchema
    }
  }
}

/**
 * The client's answer to the request for input named `key`, from the
 * answers a retry carries: `undefined` when it is missing, is not an answer
 * to a form, or, accepted, does not match `schema`.
 */
export function readElicitationResponse<S extends ZodTypeAny>(
  responses: Record<string, unknown> | undefined,
  key: string,
  schema: S
): ElicitationResponse<z.infer<S>> | undefined {
  const response = inputResponse(responses, key)
  if (response.kind !== 'elicit') return undefined
  if (response.action !== 'accept') return { action: response.action }
  const content = acceptedContent(responses, key, schema)
  return content === undefined ? undefined : { action: 'accept', content: content as z.infer<S> }
}

const unlistedTools = new WeakMap<McpServer, Set<string>>()

/**
 * Keep `name` out of `server`'s `tools/list`, leaving a call to it served:
 * the first tool kept out installs one filter on the list's result.
 */
function unlistTool(server: McpServer, name: string): void {
  let unlisted = unlistedTools.get(server)
  if (!unlisted) {
    const names = new Set<string>()
    unlisted = names
    unlistedTools.set(server, names)
    server.server.use('tools/list', async (request, ctx, next) => {
      const result = (await next(request, ctx)) as { tools?: Array<{ name: string }> }
      return Array.isArray(result.tools)
        ? { ...result, tools: result.tools.filter((tool) => !names.has(tool.name)) }
        : result
    })
  }
  unlisted.add(name)
}

/**
 * Register an MCP App's tool, with the `_meta.ui` that links it to its view,
 * and its `outputSchema`, which every complete result's structured content
 * validates against. Its handler receives the request's abort signal,
 * aborted when the client cancels the call or disconnects. A registration
 * with `listed: false` is served on a call and left out of `tools/list`.
 */
export function registerAppTool(
  server: McpServerHandle,
  name: string,
  registration: AppToolRegistration,
  handler: (args: Record<string, unknown>, extra: AppToolCallExtra) => Promise<ToolResult>
): void {
  const { ui, inputSchema, outputSchema, listed, ...rest } = registration
  declareFixedList(sdkServer(server), 'tools')
  if (listed === false) unlistTool(sdkServer(server), name)
  registerAppsTool(
    sdkServer(server),
    name,
    {
      ...rest,
      inputSchema: appInputSchema(inputSchema),
      ...(outputSchema && { outputSchema: compiledSchema(outputSchema) }),
      _meta: { ui: ui as { resourceUri?: string; visibility: Array<'model' | 'app'> } }
    },
    // A stand-in a unit test hands the Apps helper may call it without a request context.
    (args: Record<string, unknown>, ctx?: Partial<ServerContext>) => {
      const signal = ctx?.mcpReq?.signal
      return handler(args, signal ? { signal } : {})
    }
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
  declareFixedList(sdkServer(server), 'resources')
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
  schema['~standard'].jsonSchema.input({ target: 'draft-2020-12' })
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
type _IconFitsTheSdk = Fits<Icon, SdkIcon>
type _SdkToolAnnotationsFitTheFramework = Fits<SdkToolAnnotations, ToolAnnotations>
type _ToolNotificationFitsTheSdk = Fits<ToolNotification, ServerNotification>
type _SdkServerFitsTheHandle = Fits<McpServer, McpServerHandle>
type _SdkStdioTransportFitsTheFramework = Fits<StdioServerTransport, ProtocolTransport>
type _ProtocolEraFitsTheSdk = Fits<ProtocolEra, McpRequestContext['era']>
type _SdkEraFitsTheFramework = Fits<McpRequestContext['era'], ProtocolEra>
type _SdkClientInfoFitsTheFramework = Fits<Implementation, ClientIdentity>
type _AppResourcePolicyFitsTheApps = Fits<
  AppResourcePolicy,
  NonNullable<NonNullable<McpUiAppResourceConfig['_meta']>['ui']>
>
type _CacheScopeFitsTheSdk = Fits<CacheScope, NonNullable<SdkCacheHint['cacheScope']>>
type _FormElicitationFitsTheSdk = Fits<FormElicitationRequest, ElicitRequest>
type _UrlElicitationFitsTheSdk = Fits<
  UrlElicitationRequest['params'],
  Omit<ElicitRequestURLParams, 'elicitationId'>
>
