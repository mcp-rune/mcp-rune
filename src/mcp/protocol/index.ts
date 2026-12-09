/**
 * The protocol seam: the one Node module that imports the MCP SDK
 * (`@modelcontextprotocol/server`, `@modelcontextprotocol/node`) and the MCP
 * Apps server helpers (`@modelcontextprotocol/ext-apps/server`).
 *
 * Every other file under `src` reaches the protocol through what this module
 * exports: building a server, registering tools, app tools and app
 * resources, the low-level prompt and completion handlers, the client's
 * initialization, the Streamable HTTP and stdio transports, and the SDK's
 * `tools/list` schema serialization. Each registration is a typed function
 * whose handler is written in the framework's terms; the request schema it
 * pairs with, and the conversion of its result, live here.
 *
 * What may pass through: the framework-owned types of
 * `./protocol-definitions.ts`, which public modules import from that file and
 * never from here, and the types of this module's handler and option
 * parameters, declared below, which no public module names. The transports
 * are built by factories that take and return those types, so no module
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
 * compiler fails here. Two exports are shaped by the initialize handshake
 * and the session of revision 2025-11-25, `onClientInitialized` and
 * `createHttpSessionTransport`: a revision without either leaves them
 * compiling and silent, so their callers are redesigned with it (ADR 0021).
 *
 * See docs/architecture/decisions/0020-one-seam-around-the-mcp-sdk.md.
 */

import {
  registerAppResource as registerAppsResource,
  registerAppTool as registerAppsTool,
  RESOURCE_MIME_TYPE
} from '@modelcontextprotocol/ext-apps/server'
import {
  NodeStreamableHTTPServerTransport,
  type StreamableHTTPServerTransportOptions
} from '@modelcontextprotocol/node'
import {
  type CallToolResult,
  type GetPromptResult,
  McpServer,
  ProtocolError,
  ProtocolErrorCode,
  type ServerContext,
  type ServerNotification,
  type ToolAnnotations as SdkToolAnnotations
} from '@modelcontextprotocol/server'
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { z, type ZodTypeAny } from 'zod'

import type {
  HttpSessionTransport,
  McpServerHandle,
  ProtocolTransport,
  ToolAnnotations,
  ToolNotification,
  ToolResult
} from './protocol-definitions.js'

/** How `createHttpSessionTransport` opens a Streamable HTTP session. */
export interface HttpSessionTransportOptions {
  /** Returns the id of the session the client's initialization opens. */
  sessionIdGenerator: () => string
  /** Called with that id once the session is open. */
  onsessioninitialized?: (sessionId: string) => void | Promise<void>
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

/** What a client said about itself when it initialized a session. */
export interface ConnectedClient {
  name?: string
  version?: string
  capabilities?: {
    sampling?: object
    roots?: { listChanged?: boolean }
    experimental?: Record<string, object>
  }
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
}

export type AppResourceContents = {
  contents: Array<{ uri: string; mimeType: string; text: string }>
}

const builtServers = new WeakSet<McpServerHandle>()

/** Build a server with no tools, prompts or resources registered yet. */
export function createProtocolServer(info: { name: string; version: string }): McpServerHandle {
  const server = new McpServer(info)
  builtServers.add(server)
  return server
}

/** Build the transport of a server that speaks over the process's stdin and stdout. */
export function createStdioTransport(): ProtocolTransport {
  return new StdioServerTransport()
}

/** Build the transport of one Streamable HTTP session. */
export function createHttpSessionTransport(
  options: HttpSessionTransportOptions
): HttpSessionTransport {
  return new NodeStreamableHTTPServerTransport(options)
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
  registerAppsResource(sdkServer(server), name, uri, registration, read)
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
 * Answer `prompts/get`. A prompt `isKnownPrompt` does not recognise is
 * refused with invalid params before `handler` runs. The messages a prompt
 * builds go to the client as built; the framework does not model their shape.
 */
export function setGetPromptHandler(
  server: McpServerHandle,
  handler: (params: { name: string; arguments?: Record<string, string> }) => Promise<PromptContent>,
  isKnownPrompt: (name: string) => boolean
): void {
  sdkServer(server).server.setRequestHandler('prompts/get', async (request) => {
    if (!isKnownPrompt(request.params.name)) {
      throw new ProtocolError(
        ProtocolErrorCode.InvalidParams,
        `Prompt "${request.params.name}" not found`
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

/** Call `listener` once the client has initialized its session. */
export function onClientInitialized(
  server: McpServerHandle,
  listener: (client: ConnectedClient) => void
): void {
  const inner = sdkServer(server).server
  inner.oninitialized = () => {
    const version = inner.getClientVersion()
    listener({
      name: version?.name,
      version: version?.version,
      capabilities: inner.getClientCapabilities()
    })
  }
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
type _ToolAnnotationsFitTheSdk = Fits<ToolAnnotations, SdkToolAnnotations>
type _SdkToolAnnotationsFitTheFramework = Fits<SdkToolAnnotations, ToolAnnotations>
type _ToolNotificationFitsTheSdk = Fits<ToolNotification, ServerNotification>
type _SdkServerFitsTheHandle = Fits<McpServer, McpServerHandle>
type _SdkHttpTransportFitsTheFramework = Fits<
  NodeStreamableHTTPServerTransport,
  HttpSessionTransport
>
type _HttpSessionTransportOptionsFitTheSdk = Fits<
  HttpSessionTransportOptions,
  StreamableHTTPServerTransportOptions
>
type _SdkStdioTransportFitsTheFramework = Fits<StdioServerTransport, ProtocolTransport>
