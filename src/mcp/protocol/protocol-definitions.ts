/**
 * The protocol vocabulary the framework owns.
 *
 * Every type a public subpath exports for tool results, their content, tool
 * annotations, the notifications a tool sends, the server handle and the
 * transports it connects to is declared here, in the framework's own terms,
 * and imports nothing but Node's own types. The
 * protocol seam (`./index.ts`) maps each one onto the MCP SDK's type, and the
 * compiler checks that mapping there, so an SDK change that breaks it fails
 * the build in the seam rather than in a deployer's code.
 *
 * Each type is structurally what the specification revision the framework
 * speaks puts on the wire, so a literal a deployer writes against the SDK's
 * types type-checks against these unchanged.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

/** Hints for the client about who a piece of content is for and how much it matters. */
export interface ContentAnnotations {
  audience?: ('user' | 'assistant')[]
  /** From 0 (least important) to 1 (most important). */
  priority?: number
  /** ISO 8601 timestamp of the most recent modification. */
  lastModified?: string
}

export interface TextContent {
  type: 'text'
  text: string
  annotations?: ContentAnnotations
  _meta?: Record<string, unknown>
}

export interface ImageContent {
  type: 'image'
  /** Base64-encoded image data. */
  data: string
  mimeType: string
  annotations?: ContentAnnotations
  _meta?: Record<string, unknown>
}

export interface AudioContent {
  type: 'audio'
  /** Base64-encoded audio data. */
  data: string
  mimeType: string
  annotations?: ContentAnnotations
  _meta?: Record<string, unknown>
}

export interface Icon {
  src: string
  mimeType?: string
  sizes?: string[]
  theme?: 'light' | 'dark'
}

/** A link to a resource the client may read, which need not appear in `resources/list`. */
export interface ResourceLink {
  type: 'resource_link'
  uri: string
  name: string
  title?: string
  description?: string
  mimeType?: string
  size?: number
  icons?: Icon[]
  annotations?: ContentAnnotations
  _meta?: Record<string, unknown>
}

export interface TextResourceContents {
  uri: string
  mimeType?: string
  text: string
  _meta?: Record<string, unknown>
}

export interface BlobResourceContents {
  uri: string
  mimeType?: string
  /** Base64-encoded binary data. */
  blob: string
  _meta?: Record<string, unknown>
}

/** A resource's contents embedded in the result. */
export interface EmbeddedResource {
  type: 'resource'
  resource: TextResourceContents | BlobResourceContents
  annotations?: ContentAnnotations
  _meta?: Record<string, unknown>
}

/** One block of a tool result's `content`. */
export type ToolContent =
  | TextContent
  | ImageContent
  | AudioContent
  | ResourceLink
  | EmbeddedResource

/**
 * What a tool call returns. A failure the model should see and correct is a
 * result with `isError: true`, not a thrown error.
 */
export interface ToolResult {
  content: ToolContent[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
  _meta?: Record<string, unknown>
  [key: string]: unknown
}

/** Hints a client may use to present a tool and decide how to confirm its calls. */
export interface ToolAnnotations {
  title?: string
  readOnlyHint?: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface ProgressNotification {
  method: 'notifications/progress'
  params: {
    progressToken: string | number
    progress: number
    total?: number
    message?: string
    _meta?: Record<string, unknown>
  }
}

export type LoggingLevel =
  | 'debug'
  | 'info'
  | 'notice'
  | 'warning'
  | 'error'
  | 'critical'
  | 'alert'
  | 'emergency'

export interface LoggingMessageNotification {
  method: 'notifications/message'
  params: {
    level: LoggingLevel
    logger?: string
    data: unknown
    _meta?: Record<string, unknown>
  }
}

/** A notification a tool may send to the client while its call runs. */
export type ToolNotification = ProgressNotification | LoggingMessageNotification

/** A message channel between a server and one client, such as stdio or a Streamable HTTP session. */
export interface ProtocolTransport {
  start(): Promise<void>
  send(message: unknown): Promise<void>
  close(): Promise<void>
}

/** The transport of one Streamable HTTP session, as `HttpServer` holds it. */
export interface HttpSessionTransport extends ProtocolTransport {
  readonly sessionId?: string
  onclose?: () => void
  handleRequest(req: IncomingMessage, res: ServerResponse, parsedBody?: unknown): Promise<void>
}

/** How `createHttpSessionTransport` opens a Streamable HTTP session. */
export interface HttpSessionTransportOptions {
  /** Returns the id of the session the client's initialization opens. */
  sessionIdGenerator: () => string
  /** Called with that id once the session is open. */
  onsessioninitialized?: (sessionId: string) => void | Promise<void>
}

/**
 * A server built by `createServer`, holding the registries' tools, prompts
 * and apps, ready to be connected to one client's transport. `HttpServer`
 * and `StdioServer` connect it themselves; connecting it directly is for a
 * transport they do not serve, such as an in-memory pair in a test.
 *
 * The registries register only on a handle `createServer` returned, or on an
 * SDK `McpServer` a deployer built; they refuse an object written to this
 * interface by hand.
 */
export interface McpServerHandle {
  connect(transport: ProtocolTransport): Promise<void>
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
