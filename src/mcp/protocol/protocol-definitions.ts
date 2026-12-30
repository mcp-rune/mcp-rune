/**
 * The protocol vocabulary the framework owns.
 *
 * Every type a public subpath exports for tool results, their content, a
 * tool's requests for input and the answers to them, prompt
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
  TextContent | ImageContent | AudioContent | ResourceLink | EmbeddedResource

/**
 * What a tool call returns. A failure the model should see and correct is a
 * result with `isError: true`, not a thrown error. `structuredContent` is an
 * object, as revision 2025-11-25 requires; a tool declaring an output schema
 * returns one that validates against it, with its serialized JSON as the
 * text, since some hosts show the model only one of the two. An app tool
 * declaring one instead puts the data its view renders there and a summary
 * for the model first in `content`, as the MCP Apps revision 2026-01-26
 * puts it (the apps record).
 */
export interface ToolResult {
  content: ToolContent[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
  _meta?: Record<string, unknown>
  [key: string]: unknown
}

/** A value JSON can carry. */
export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue }

/**
 * A JSON Schema, draft 2020-12, the dialect `tools/list` declares schemas in.
 * A tool's `outputSchema` describes an object, so its root has
 * `type: 'object'`: revision 2025-11-25 allows no other structured content.
 */
export interface JsonSchema {
  type?: string | string[]
  description?: string
  [keyword: string]: unknown
}

export interface ElicitationStringField {
  type: 'string'
  title?: string
  description?: string
  minLength?: number
  maxLength?: number
  format?: 'email' | 'uri' | 'date' | 'date-time'
  default?: string
}

export interface ElicitationNumberField {
  type: 'number' | 'integer'
  title?: string
  description?: string
  minimum?: number
  maximum?: number
  default?: number
}

export interface ElicitationBooleanField {
  type: 'boolean'
  title?: string
  description?: string
  default?: boolean
}

/** A choice of one value, each listed bare or with a title. */
export type ElicitationSingleSelectField =
  | { type: 'string'; title?: string; description?: string; enum: string[]; default?: string }
  | {
      type: 'string'
      title?: string
      description?: string
      oneOf: Array<{ const: string; title: string }>
      default?: string
    }

/** A choice of several values, each listed bare or with a title. */
export type ElicitationMultiSelectField = {
  type: 'array'
  title?: string
  description?: string
  minItems?: number
  maxItems?: number
  default?: string[]
} & (
  | { items: { type: 'string'; enum: string[] } }
  | { items: { anyOf: Array<{ const: string; title: string }> } }
)

/** One field of a form a client shows the user; revision 2026-07-28 allows nothing nested. */
export type ElicitationField =
  | ElicitationStringField
  | ElicitationNumberField
  | ElicitationBooleanField
  | ElicitationSingleSelectField
  | ElicitationMultiSelectField

/** The flat object schema of the form a client shows the user. */
export interface ElicitationSchema {
  type: 'object'
  properties: Record<string, ElicitationField>
  required?: string[]
  [key: string]: unknown
}

/**
 * Ask the user to fill in a form. Never for a secret: a password, an API
 * key, an access token or payment details go through a URL the user opens.
 */
export interface FormElicitationRequest {
  method: 'elicitation/create'
  params: {
    mode?: 'form'
    /** Why the input is needed, shown to the user. */
    message: string
    requestedSchema: ElicitationSchema
  }
}

/**
 * Ask the user to open a URL and complete an interaction there, out of the
 * client's sight: where a secret, a payment or a third party's authorization
 * goes. The specification puts three rules on the server: the page behind the
 * URL verifies that the user who opens it is the one the request was made
 * for, so a link passed to someone else completes nothing for them; the URL
 * carries no credentials or personal data about the user; and it is never
 * pre-authenticated, since anyone holding it could act as the user. The
 * framework serves the request but provides no such page, nor a way for the
 * retry to learn that the interaction completed; the tool and the deployer
 * build both.
 */
export interface UrlElicitationRequest {
  method: 'elicitation/create'
  params: {
    mode: 'url'
    message: string
    url: string
  }
}

/**
 * How a client can ask the user for input: a form it shows, or a URL the user opens.
 *
 * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
 */
export type ElicitationMode = 'form' | 'url'

/**
 * One request for input a tool sends the client.
 *
 * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
 */
export type InputRequest = FormElicitationRequest | UrlElicitationRequest

/**
 * The requests for input of one result, keyed by names the tool chooses.
 *
 * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
 */
export type InputRequests = Record<string, InputRequest>

/**
 * What a tool returns to ask for input before it can complete: the client
 * fulfils `inputRequests` and calls the tool again with the same arguments
 * and the answers. `requestState` is handed back to the tool on that call;
 * the server seals it before it leaves, so the client can read it but cannot
 * alter it. At least one of the two is present.
 *
 * @experimental Follows the input-required results MCP revision 2026-07-28 introduced, which few hosts speak yet. Its tier is declared in `src/stability-tiers.ts`.
 */
export interface InputRequiredResult {
  resultType: 'input_required'
  inputRequests?: InputRequests
  requestState?: JsonValue
}

/** What a tool call returns: a complete result, or a request for input. */
export type ToolCallResult = ToolResult | InputRequiredResult

/** The user's answer to one request for input: accepted with its content, declined, or dismissed. */
export type ElicitationResponse<Content = Record<string, unknown>> =
  { action: 'accept'; content: Content } | { action: 'decline' } | { action: 'cancel' }

/** One message of a prompt: who says it, and one block of content. */
export interface PromptMessage {
  role: 'user' | 'assistant'
  content: ToolContent
}

/**
 * Who may reuse a cacheable result: `public` may be shared across callers and
 * by shared caches, `private` only by the caller it was served to.
 *
 * @experimental Follows `ttlMs` and `cacheScope`, which MCP revision 2026-07-28 introduced. Its tier is declared in `src/stability-tiers.ts`.
 */
export type CacheScope = 'public' | 'private'

/**
 * How long, and by whom, a revision 2026-07-28 client may reuse a cacheable
 * result (`ttlMs` and `cacheScope` on the wire). A field left out takes the
 * framework's default: five minutes, `private`.
 *
 * @experimental Follows `ttlMs` and `cacheScope`, which MCP revision 2026-07-28 introduced. Its tier is declared in `src/stability-tiers.ts`.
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
  'debug' | 'info' | 'notice' | 'warning' | 'error' | 'critical' | 'alert' | 'emergency'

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
 *
 * @experimental A later MCP revision may add a value. Its tier is declared in `src/stability-tiers.ts`.
 */
export type ProtocolEra = 'legacy' | 'modern'

/** The client a request names; each field is absent when the request does not say. */
export interface ClientIdentity {
  name?: string
  version?: string
  /**
   * Whether the host renders MCP App views: `true` when the capabilities the
   * request declares include the Apps extension, `false` when they omit it,
   * and absent when the request declares none, as a 2025-11-25 request over
   * HTTP does after its `initialize` (the apps record).
   */
  rendersViews?: boolean
}

/**
 * What an app's view declares to the host on its `resources/read` content
 * item (`_meta.ui`), after the `UIResourceMeta` of the MCP Apps revision
 * 2026-01-26. A host enforces the policy and blocks every origin it does not
 * name; omitted, it applies the specification's restrictive default.
 */
export interface AppResourcePolicy {
  /** The origins the view may reach; every list is empty when omitted. */
  csp?: {
    /** Origins for `fetch`, XHR and WebSocket (`connect-src`). */
    connectDomains?: string[]
    /** Origins for scripts, stylesheets, images, fonts and media. */
    resourceDomains?: string[]
    /** Origins for nested iframes (`frame-src`). */
    frameDomains?: string[]
    /** Origins the document's `<base>` may name (`base-uri`). */
    baseUriDomains?: string[]
  }
  /** Browser permissions the view asks the host for. */
  permissions?: {
    camera?: Record<string, never>
    microphone?: Record<string, never>
    geolocation?: Record<string, never>
    clipboardWrite?: Record<string, never>
  }
  /** A dedicated origin for the view, in the format the host documents; passed through as given. */
  domain?: string
  /** `true` asks for a visible border and background, `false` for none; omitted, the host decides. */
  prefersBorder?: boolean
}

/**
 * What `HttpServer`, once per request, and `StdioServer`, once per
 * connection, pass their `createServer` option for the server they build.
 */
export interface McpServerRequest {
  /** `streamable-http` or `stdio`. */
  transport: string
  /** @experimental Carries `ProtocolEra`, which a minor release may widen. Its tier is declared in `src/stability-tiers.ts`. */
  era: ProtocolEra
  client: ClientIdentity
  /** The caller the request's token names; absent in token mode and over stdio. */
  principal?: string
  /**
   * The scopes the request's token grants, expanded by the implications,
   * when `HttpServer`'s `scopes.filterLists` is on; absent otherwise and over
   * stdio. Hand it on to `createServer`, which then serves only the tools,
   * prompts and apps they satisfy; `HttpServer` refuses to start when the
   * server it builds was not filtered by it.
   */
  grantedScopes?: readonly string[]
  /**
   * Resolves the access token this request's tools reach the backend with: a
   * token issued for the backend, obtained for the request's principal in
   * OAuth mode, never the token the client presented; the configured token
   * in token mode and over stdio.
   */
  getAccessToken: () => Promise<string>
  /**
   * @deprecated There is no session: always `undefined`, and `createServer`
   * ignores it. Typed `never` so a callback written for the session-shaped
   * request, as every published scaffolder generates, still compiles. Removed
   * before 1.0.0.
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
