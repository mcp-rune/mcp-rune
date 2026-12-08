/**
 * The protocol seam: the one Node module that imports the MCP SDK
 * (`@modelcontextprotocol/sdk`) and the MCP Apps server helpers
 * (`@modelcontextprotocol/ext-apps/server`).
 *
 * Every other file under `src` reaches the protocol through what this module
 * exports: building a server, registering tools, app tools and app
 * resources, the low-level prompt and completion handlers, the client's
 * initialization, the Streamable HTTP and stdio transports, and the SDK's
 * `tools/list` schema serialization. Each registration is a typed function
 * whose handler is written in the framework's terms (`./protocol-definitions.ts`);
 * the request schema it pairs with, and the conversion of its result, live
 * here. The lint rule in `eslint.config.js` and the guard test
 * `only the protocol seam imports the MCP SDK packages` keep the SDK out of
 * every other file. The view bundles running in the host's iframe have their
 * own browser-side seam, `src/mcp/apps/shared/apps-client.js`.
 *
 * Moving to another SDK line (its 2.x packages, or the Apps package's 2.x)
 * changes this file: its imports, and the body of each function. What it
 * exports keeps its signature, so the rest of the framework compiles
 * unchanged; where the SDK's types stop matching the framework's, the
 * compiler fails here.
 *
 * See docs/architecture/decisions/0020-one-seam-around-the-mcp-sdk.md.
 */

import {
  registerAppResource as registerAppsResource,
  registerAppTool as registerAppsTool,
  RESOURCE_MIME_TYPE
} from '@modelcontextprotocol/ext-apps/server'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { normalizeObjectSchema } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import type {
  CallToolResult,
  GetPromptResult,
  ServerNotification,
  ToolAnnotations
} from '@modelcontextprotocol/sdk/types.js'
import {
  CompleteRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema
} from '@modelcontextprotocol/sdk/types.js'
import type { ZodTypeAny } from 'zod'

import type {
  CompletionRequest,
  CompletionResult,
  ConnectedClient,
  PromptContent,
  PromptListing
} from './protocol-definitions.js'

export { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
export { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
export type { CallToolResult, ServerNotification, ToolAnnotations }
export type { McpServer }

/** The MIME type of an MCP App's `ui://` resource. */
export const APP_RESOURCE_MIME_TYPE: string = RESOURCE_MIME_TYPE

/** What a tool's handler receives besides its arguments. */
export interface ToolCallExtra {
  signal?: AbortSignal
  sendNotification?: (notification: ServerNotification) => Promise<void>
  _meta?: { progressToken?: string | number; [key: string]: unknown }
}

export type ToolCallHandler = (
  args: Record<string, unknown>,
  extra?: ToolCallExtra
) => Promise<CallToolResult>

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

/** Build a server with no tools, prompts or resources registered yet. */
export function createProtocolServer(info: { name: string; version: string }): McpServer {
  return new McpServer(info)
}

/** Register a tool; its `inputSchema` validates the arguments before `handler` runs. */
export function registerTool(
  server: McpServer,
  name: string,
  registration: ToolRegistration,
  handler: ToolCallHandler
): void {
  server.registerTool(name, registration, handler)
}

/** Register an MCP App's tool, with the `_meta.ui` that links it to its view. */
export function registerAppTool(
  server: McpServer,
  name: string,
  registration: AppToolRegistration,
  handler: (args: Record<string, unknown>) => Promise<CallToolResult>
): void {
  const { ui, inputSchema, ...rest } = registration
  registerAppsTool(
    server,
    name,
    {
      ...rest,
      inputSchema: inputSchema as Record<string, ZodTypeAny> | undefined,
      _meta: { ui: ui as { resourceUri?: string; visibility: Array<'model' | 'app'> } }
    },
    handler
  )
}

/** Register an MCP App's `ui://` resource, served with `APP_RESOURCE_MIME_TYPE`. */
export function registerAppResource(
  server: McpServer,
  name: string,
  uri: string,
  registration: AppResourceRegistration,
  read: () => AppResourceContents
): void {
  registerAppsResource(server, name, uri, registration, read)
}

/**
 * Declare the `prompts` and `completions` capabilities, which the SDK does
 * not infer for handlers set below its high-level API. Call before setting
 * the prompt and completion handlers.
 */
export function declarePromptCapabilities(server: McpServer): void {
  server.server.registerCapabilities({ prompts: {}, completions: {} })
}

/** Answer `prompts/list`. */
export function setListPromptsHandler(
  server: McpServer,
  handler: () => Promise<{ prompts: PromptListing[] }>
): void {
  server.server.setRequestHandler(ListPromptsRequestSchema, () => handler())
}

/**
 * Answer `prompts/get`. The messages a prompt builds go to the client as
 * built; the framework does not model their shape.
 */
export function setGetPromptHandler(
  server: McpServer,
  handler: (params: { name: string; arguments?: Record<string, string> }) => Promise<PromptContent>
): void {
  server.server.setRequestHandler(
    GetPromptRequestSchema,
    async (request) => (await handler(request.params)) as GetPromptResult
  )
}

/** Answer `completion/complete`. */
export function setCompletionHandler(
  server: McpServer,
  handler: (params: CompletionRequest) => Promise<CompletionResult>
): void {
  server.server.setRequestHandler(CompleteRequestSchema, (request) => handler(request.params))
}

/** Call `listener` once the client has initialized its session. */
export function onClientInitialized(
  server: McpServer,
  listener: (client: ConnectedClient) => void
): void {
  const inner = server.server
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
 * Run a tool's input schema through the SDK's own `tools/list`
 * serialization, throwing what it throws.
 */
export function serializeToolInputSchema(inputSchema: unknown): void {
  const objectSchema = normalizeObjectSchema(
    inputSchema as Parameters<typeof normalizeObjectSchema>[0]
  )
  if (objectSchema) toJsonSchemaCompat(objectSchema, { strictUnions: true })
}
