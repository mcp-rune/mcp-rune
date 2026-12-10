/**
 * The protocol vocabulary the framework owns.
 *
 * Every type a public subpath exports for tool results, their content, prompt
 * messages, cache hints, tool annotations, the notifications a tool sends,
 * the server handle, the transport it connects to, and what a server built
 * for one request is told
 * about it is declared here, in the framework's own terms, and imports
 * nothing. Each type declared here is
 * exported by name from a public subpath; a type only the seam's own
 * functions take is declared in the seam. The
 * protocol seam (`./index.ts`) maps each one onto the MCP SDK's type, and the
 * compiler checks that mapping there, so an SDK change that breaks it fails
 * the build in the seam rather than in a deployer's code.
 *
 * Each type is structurally what the specification revision the framework
 * speaks puts on the wire, so a literal a deployer writes against the SDK's
 * types type-checks against these unchanged.
 */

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

/** One message of a prompt: who says it, and one block of content. */
export interface PromptMessage {
  role: 'user' | 'assistant'
  content: ToolContent
}

/**
 * Who may reuse a cacheable result: `public` may be shared across callers and
 * by shared caches, `private` only by the caller it was served to.
 */
export type CacheScope = 'public' | 'private'

/**
 * How long, and by whom, a revision 2026-07-28 client may reuse a cacheable
 * result (`ttlMs` and `cacheScope` on the wire). A field left out takes the
 * framework's default: five minutes, `private`.
 */
export interface CacheHint {
  /** Milliseconds the result stays fresh; a non-negative integer, `0` meaning stale at once. */
  ttlMs?: number
  scope?: CacheScope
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

/** A message channel between a server and one client, such as stdio or an in-memory pair. */
export interface ProtocolTransport {
  start(): Promise<void>
  send(message: unknown): Promise<void>
  close(): Promise<void>
}

/**
 * The protocol revision a request is served under: `modern` for 2026-07-28,
 * where every request carries its version and the client's identity, and
 * `legacy` for 2025-11-25, opened by the `initialize` handshake.
 */
export type ProtocolEra = 'legacy' | 'modern'

/** The client a request names; either field is absent when the request does not say. */
export interface ClientIdentity {
  name?: string
  version?: string
}

/**
 * What `HttpServer`, once per request, and `StdioServer`, once per
 * connection, pass their `createServer` option for the server they build.
 */
export interface McpServerRequest {
  /** `streamable-http` or `stdio`. */
  transport: string
  era: ProtocolEra
  client: ClientIdentity
  /** The caller the request's token names; absent in token mode and over stdio. */
  principal?: string
  /** Resolves the access token this request's tools reach the backend with. */
  getAccessToken: () => Promise<string>
  /**
   * @deprecated There is no session: always `undefined`, and `createServer`
   * ignores it. Typed `never` so a callback written for the session-shaped
   * request, as every published scaffolder generates, still compiles. Removed
   * once the scaffolder no longer generates it.
   */
  sessionId: never
}

/**
 * A server built by `createServer`, holding the registries' tools, prompts
 * and apps, ready to serve one request or one connection. `HttpServer` and
 * `StdioServer` serve it themselves; connecting it directly is for a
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
