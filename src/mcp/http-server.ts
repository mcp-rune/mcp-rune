/**
 * HttpServer - HTTP server that hosts MCP endpoints
 *
 * Handles HTTP concerns (Express, CORS, rate limiting) while delegating
 * MCP server creation to an injected factory.
 *
 * One endpoint serves protocol revisions 2026-07-28 and 2025-11-25, judged per
 * request, with no session (the protocol record): each request is authenticated, rate
 * limited and scope-checked on its own, then answered by a server the
 * `createServer` option builds for it, told the request's era, the client it
 * names, its principal and its token. GET and DELETE on the endpoint are
 * answered `405`, and a session header a 2025-11-25 client sends is ignored. State that
 * outlives a request is reached only through a handle bound to its
 * principal. `start()` builds one server before it listens, so a
 * configuration boot validation refuses rejects `start()`.
 *
 * A tool that asks the user for input hands the client a request state,
 * which comes back on the retry. The `requestState` option's key seals it;
 * every process behind the endpoint must hold the same key, and without one
 * each process draws its own and warns (see `src/mcp/request-state.ts`).
 *
 * Every route but `/health` is rate limited, after authentication: a request with an
 * active token counts against its principal, any other against its address
 * (see `src/mcp/middleware/rate-limit.ts`).
 *
 * Supports two authentication modes:
 * - **OAuth mode**: Full OAuth2 with token introspection (via oauth-router).
 *   Every server it builds advertises the OAuth Client Credentials extension:
 *   a client without a user obtains its token at the authorization server.
 *   Tools and apps never reach the backend with the token the client
 *   presented, whose audience is this server: a request's `getAccessToken`
 *   resolves a token for the backend, exchanged for it at the authorization
 *   server (RFC 8693) when `oauth` was built with its `backend` option, or
 *   returned by the deployer's `backendToken` function for any other grant.
 *   Construction throws unless exactly one of them is set, and a backend
 *   token equal to the client's is refused (see the authorization record).
 *   With `isProduction`, construction also throws unless `oauth` reaches its
 *   authorization server over HTTPS, or `allowPlainHttpAuthorizationServer`
 *   says a plain-HTTP one is meant (one on a private network, behind the
 *   deployer's own TLS); production stays production otherwise. The OAuth
 *   proxies forward only to endpoints the authorization server advertises
 *   as absolute `https:` URLs, or `http:` ones where a plain-HTTP
 *   authorization server is allowed: outside production, or with that option.
 * - **Token mode**: No MCP auth; uses a static ACCESS_TOKEN for API calls only
 *
 * In OAuth mode the `scopes` option turns on scope enforcement: the tools,
 * prompts and apps in the registries it names declare `requiredScopes`, and
 * a token lacking an operation's scopes is refused with 403
 * `insufficient_scope` (see `src/mcp/scope-enforcement.ts` and the authorization record).
 * With `scopes.filterLists`, each request's server is built for the scopes
 * its token grants (`grantedScopes` on the request the `createServer` option
 * receives), so it lists only what they satisfy.
 *
 * Under a `pathPrefix`, the endpoint answers at `${baseUrl}/mcp` and at
 * `${baseUrl}` itself (`baseUrl` is the public URL, prefix included), and in
 * OAuth mode the server serves Protected Resource Metadata at the origin
 * root. By default it is one resource, `oauth.resourceUri`
 * (`${baseUrl}/mcp` unless set): both endpoints' 401s point at its document,
 * and only tokens bound to it are accepted, since the bare prefix URL may
 * well name a sibling API. `basePathResource: true` declares the base path a
 * resource of its own: its 401 points at a document naming `${baseUrl}`,
 * the URL its client connected to (RFC 9728 §3.3), and tokens bound to it
 * are accepted too.
 *
 * Implements:
 * - MCP Streamable HTTP transport (revisions 2026-07-28 and 2025-11-25, stateless)
 * - RFC9728: OAuth 2.0 Protected Resource Metadata (OAuth mode only)
 * - RFC8707: Resource Indicators for OAuth 2.0 (OAuth mode only)
 * - RFC8693: OAuth 2.0 Token Exchange, for the backend token (OAuth mode with `oauth.backend`)
 * - RFC6750 §3.1: `insufficient_scope` (OAuth mode with `scopes` only)
 */

import type { Express, NextFunction, Request, Response } from 'express'
import express from 'express'

import { hintForError } from '#src/core/error-hints.js'
import {
  createHttpRequestHandler,
  declareClientCredentialsExtension,
  type HttpRequestHandler
} from '#src/mcp/protocol/index.js'
import type { McpServerHandle, McpServerRequest } from '#src/mcp/protocol/protocol-definitions.js'
import type { OAuthService } from '#src/oauth2/service.js'
import { tokenDigest } from '#src/oauth2/token-identity.js'
import {
  captureException,
  ErrorCategory,
  flushErrorTracking,
  isErrorTrackingEnabled
} from '#src/runtime/error-tracking.js'
import * as logger from '#src/runtime/logger.js'
import { closeTracing, flushTracing } from '#src/runtime/tracing.js'

import type { HttpExtensionMap } from './extensions/types.js'
import { createCorsMiddleware } from './middleware/cors.js'
import {
  type AuthenticatedMcpRequest,
  createMcpAuthenticationMiddleware,
  createMcpAuthMiddleware
} from './middleware/mcp-auth.js'
import {
  authorizationServerUnavailableHandler,
  createOAuthRouter,
  createProtectedResourceMetadataRouter
} from './middleware/oauth-router.js'
import { createOriginCheckMiddleware } from './middleware/origin-check.js'
import { createRateLimitMiddleware } from './middleware/rate-limit.js'
import { createRequestIdMiddleware } from './middleware/request-id.js'
import { createRequestLoggerMiddleware } from './middleware/request-logger.js'
import { createSecurityHeadersMiddleware } from './middleware/security-headers.js'
import { createStatusRouter } from './middleware/status-router.js'
import type { PromptRegistry } from './prompts/prompt-registry.js'
import { type RequestStateOptions, requestStateSealing } from './request-state.js'
import { grantedScopesOf, type ScopeEnforcement } from './scope-enforcement.js'

interface McpConfig {
  name: string
  /** Optional version shown in the startup banner (Astro-style "vX.Y.Z" suffix). */
  version?: string
  /** Builds the server that answers one request; called once per request. */
  createServer: (options: McpServerRequest) => McpServerHandle
  promptRegistry?: Pick<PromptRegistry, 'getStats'>
}

/** What `backendToken` is given: the token the client presented, and the principal it names. */
interface BackendTokenRequest {
  token: string
  principal: string
}

interface HttpServerConfig {
  port: number
  baseUrl?: string
  pathPrefix?: string
  oauth?: OAuthService
  accessToken?: string
  /**
   * OAuth mode only, in place of `oauth`'s `backend` option: obtains the
   * token tools and apps reach the backend with, for the principal the
   * client's token names, by whatever grant the deployer's authorization
   * server offers (an on-behalf-of `jwt-bearer` grant, a client-credentials
   * token for a service identity, a stored grant). It must never return the
   * client's own token, which is refused. Called lazily, once per request
   * that reaches the backend; it caches as it sees fit.
   */
  backendToken?: (request: BackendTokenRequest) => Promise<string>
  mcp: McpConfig
  isProduction?: boolean
  /**
   * OAuth mode with `isProduction` only: allow `oauth` to reach its
   * authorization server over plain HTTP, and the OAuth proxies to forward
   * to `http:` endpoints it advertises, which production otherwise refuses.
   * For an authorization server on a private network behind the deployer's
   * own TLS. Everything else production does stays on: HSTS, no loopback
   * origins admitted without a `corsOrigins` list, and no error message in
   * a 500. Off by default.
   */
  allowPlainHttpAuthorizationServer?: boolean
  /**
   * OAuth mode under a `pathPrefix` only: declare the base path, `baseUrl`,
   * a resource of its own beside `oauth.resourceUri`. Its 401 then points at
   * Protected Resource Metadata naming `baseUrl`, served at the origin root,
   * and a token bound to `baseUrl` is accepted. For a client configured with
   * the base path rather than `${baseUrl}/mcp`. Off by default, when the base
   * path is challenged as `oauth.resourceUri` and a token bound to the bare
   * prefix URL, perhaps a sibling API's, is refused. Construction throws when
   * `oauth`'s backend option names `baseUrl`.
   */
  basePathResource?: boolean
  corsOrigins?: string
  /**
   * Opt-in HTTP-layer extensions. Keys are user-chosen identifiers (the same
   * key is logged on registration and surfaced in error messages). Extensions
   * mount after the built-in OAuth and status routers and the MCP transport
   * route, and before the error handlers, so they cannot override
   * `/.well-known/*` routes, and an extension route or middleware on an MCP
   * path is never reached. See `docs/guides/10-extensions/extensions-http.md`.
   */
  extensions?: HttpExtensionMap
  /**
   * Scope enforcement on `/mcp`, OAuth mode only. Name the registries whose
   * tools, prompts and apps declare `requiredScopes`, and the implications
   * the authorization server's scopes follow:
   * `{ toolRegistry, promptRegistry, appRegistry, implications: { 'tasks:write': ['tasks:read'] } }`.
   * Omitted, every valid token may call every operation. Add
   * `filterLists: true` to list each caller only what its token's scopes
   * satisfy; the `createServer` option then passes the request's
   * `grantedScopes` on to `createServer`. See `src/mcp/scope-enforcement.ts`.
   */
  scopes?: ScopeEnforcement
  /**
   * The key sealing the request state a tool hands the client when it asks
   * for input: `{ key }`, at least 32 random bytes (`openssl rand -base64 32`), the same on every process
   * serving this endpoint. Omitted, each process draws a random key and
   * warns, and a retry reaching another process is refused. See
   * `src/mcp/request-state.ts`.
   *
   * @experimental Carries `RequestStateOptions`, which a minor release may change or remove. Its tier is declared in `src/stability-tiers.ts`.
   */
  requestState?: RequestStateOptions
}

/** JSON-RPC's code for a body that is not valid JSON. */
const PARSE_ERROR = -32700
/** JSON-RPC's code for a request that is not a valid one. */
const INVALID_REQUEST = -32600

/** The `type` prefixes of the errors the body parsers raise for a body they refuse. */
const BODY_ERROR_TYPES = ['entity.', 'encoding.', 'charset.', 'request.', 'parameters.']

/**
 * The answer to a body a body parser refused, with the parser's 4xx status:
 * malformed JSON is a parse error, JSON that is not an object or a batch
 * (the parser's strict mode refuses `123`, `null`, `"x"`) and any other
 * refusal an invalid request. `plainMessage`, when set, replaces a message
 * naming JSON-RPC on a route that is not the MCP endpoint. Any other error is
 * not a refusal of the body, and `undefined`.
 */
function bodyRefusal(
  err: unknown
): { status: number; code: number; message: string; plainMessage?: string } | undefined {
  const { type, status, body } = err as { type?: unknown; status?: unknown; body?: unknown }
  if (typeof type !== 'string' || !BODY_ERROR_TYPES.some((prefix) => type.startsWith(prefix))) {
    return undefined
  }
  if (typeof status !== 'number' || status < 400 || status > 499) return undefined
  if (type === 'entity.parse.failed') {
    return isJson(body)
      ? {
          status,
          code: INVALID_REQUEST,
          message: 'Invalid request: the body is not a JSON-RPC request object',
          plainMessage: 'Invalid request body: expected a JSON object or array'
        }
      : { status, code: PARSE_ERROR, message: 'Parse error: the body is not valid JSON' }
  }
  if (type === 'entity.too.large') {
    return { status, code: INVALID_REQUEST, message: 'Request body too large' }
  }
  return { status, code: INVALID_REQUEST, message: 'Invalid request body' }
}

/** Whether `text` is valid JSON. */
function isJson(text: unknown): boolean {
  if (typeof text !== 'string') return false
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** Extended request with requestId from request-id middleware. */
interface McpRequest extends Request {
  requestId?: string
}

export class HttpServer {
  private port: number
  private oauth: OAuthService | null
  private accessToken: string | null
  private _backendToken: ((request: BackendTokenRequest) => Promise<string>) | undefined
  private mcp: McpConfig
  private pathPrefix: string
  private baseUrl: string
  private mcpHandler: HttpRequestHandler
  private _isProduction: boolean
  private _isDevelopment: boolean
  /** Whether the base path is a resource of its own; see `basePathResource`. */
  private _basePathResource: boolean
  /** Whether a plain-HTTP authorization server is allowed: outside production, or by `allowPlainHttpAuthorizationServer`. */
  private _plainHttpAuthorizationServer: boolean
  private _corsOrigins: string | undefined
  private _extensions: HttpExtensionMap
  private _scopes: ScopeEnforcement | undefined
  app: Express
  private httpServer: ReturnType<Express['listen']> | null

  constructor({
    port,
    baseUrl,
    pathPrefix,
    oauth,
    accessToken,
    backendToken,
    mcp,
    isProduction,
    allowPlainHttpAuthorizationServer = false,
    basePathResource = false,
    corsOrigins,
    extensions,
    scopes,
    requestState
  }: HttpServerConfig) {
    if (!oauth && !accessToken) {
      throw new Error('HttpServer requires either oauth (OAuth mode) or accessToken (token mode)')
    }
    if (oauth && accessToken) {
      throw new Error('HttpServer cannot use both oauth and accessToken — choose one mode')
    }
    if (scopes && !oauth) {
      throw new Error(
        'HttpServer scope enforcement requires oauth: token mode has no per-request token to judge'
      )
    }
    if (backendToken && !oauth) {
      throw new Error(
        'HttpServer backendToken requires oauth: token mode reaches the backend with its accessToken'
      )
    }
    if (oauth && !oauth.backend && !backendToken) {
      throw new Error(
        "HttpServer in OAuth mode needs a way to obtain a token for the backend: set oauth's backend option (RFC 8693 token exchange) or backendToken. The MCP authorization specification forbids passing on the client's token."
      )
    }
    if (oauth?.backend && backendToken) {
      throw new Error('HttpServer takes either oauth.backend or backendToken, not both')
    }
    if (
      oauth &&
      isProduction &&
      !allowPlainHttpAuthorizationServer &&
      new URL(oauth.authServerUrl).protocol !== 'https:'
    ) {
      throw new Error(
        `Security Error: HTTPS is required for the authorization server in production; ` +
          `got ${oauth.authServerUrl}. Give oauth an https:// authServerUrl, or, for a ` +
          `plain-HTTP authorization server you mean to use, set ` +
          `allowPlainHttpAuthorizationServer: true on HttpServer.`
      )
    }

    this.port = port
    this._basePathResource = basePathResource
    this.oauth = oauth || null
    this.accessToken = accessToken || null
    this._backendToken = backendToken
    this.mcp = mcp

    // Path prefix for all routes (defaults to empty string for no prefix)
    this.pathPrefix = pathPrefix || ''

    // Base URL for this server (used for well-known endpoints)
    // In production, this should be the public URL (e.g., 'https://example.com/mcp')
    this.baseUrl = baseUrl || `http://localhost:${this.port}`

    // RFC 8707 single source of truth: the OAuth router will inject this same
    // `${baseUrl}/mcp` on authorize/token redirects, and OAuthService validates
    // it as the audience on introspection. Previously the OAuth router had its
    // own fallback while OAuthService.resourceUri stayed null when the caller
    // omitted it — which silently skipped the audience check in
    // OAuthService.introspectToken. Inject here so the two halves cannot drift.
    if (this.oauth) {
      this.oauth.applyDefaultResourceUri(`${this.baseUrl}/mcp`)
      // Declared a resource of its own, the base path is one a client that
      // connected there holds a token for (RFC 9728 §3.3).
      if (this.pathPrefix && basePathResource) {
        try {
          this.oauth.acceptResourceUri(this.baseUrl)
        } catch (err) {
          throw new Error(
            `HttpServer basePathResource declares ${this.baseUrl} a resource of this server, ` +
              `and oauth's backend option names it as the backend: ${(err as Error).message}. ` +
              'Turn basePathResource off, or give the backend option another resource.',
            { cause: err }
          )
        }
      }
    }

    this.mcpHandler = createHttpRequestHandler(
      ({ era, client, auth }) => {
        const server = this._buildServer({
          transport: 'streamable-http',
          sessionId: undefined as never,
          era,
          client,
          ...(auth?.principal !== undefined && { principal: auth.principal }),
          ...(auth?.grantedScopes && { grantedScopes: auth.grantedScopes }),
          getAccessToken: () => this._tokenForBackend(auth)
        })
        if (this.oauth) declareClientCredentialsExtension(server)
        return server
      },
      requestStateSealing(requestState, { server: mcp.name, warnWithoutKey: true })
    )

    // Environment flags -- injected, no process.env reads
    this._isProduction = isProduction ?? false
    this._isDevelopment = !this._isProduction
    this._plainHttpAuthorizationServer = !this._isProduction || allowPlainHttpAuthorizationServer
    this._corsOrigins = corsOrigins
    this._extensions = extensions ?? {}
    this._scopes = scopes

    // Express app
    this.app = express()
    this.httpServer = null

    this._setupMiddleware()
    this._registerRoutes()
  }

  /**
   * The token a request's tools reach the backend with: in token mode the
   * configured one, in OAuth mode one obtained for the backend, never the
   * client's.
   */
  private async _tokenForBackend(
    auth: { token: string; principal?: string } | undefined
  ): Promise<string> {
    if (!auth?.token) {
      throw new Error('The request carries no access token for the backend.')
    }
    if (!this.oauth) return auth.token

    const principal = auth.principal ?? `token:${tokenDigest(auth.token)}`
    const token = this._backendToken
      ? await this._backendToken({ token: auth.token, principal })
      : await this.oauth.backendToken(auth.token, principal)
    if (tokenDigest(token) === tokenDigest(auth.token)) {
      throw new Error(
        'The backend token is the token the client presented: the MCP authorization specification forbids a server to pass through the token it received from the client.'
      )
    }
    return token
  }

  /** Setup Express middleware */
  private _setupMiddleware(): void {
    this.app.use(
      createOriginCheckMiddleware({
        corsOrigins: this._corsOrigins,
        isProduction: this._isProduction,
        baseUrl: this.baseUrl
      })
    )

    this.app.use(createSecurityHeadersMiddleware({ isProduction: this._isProduction }))

    this.app.use(
      createCorsMiddleware({
        corsOrigins: this._corsOrigins,
        isProduction: this._isProduction,
        serviceName: this.mcp.name
      })
    )

    this.app.all(this._mcpPaths(), createMcpAuthenticationMiddleware({ oauth: this.oauth }))
    this.app.use(createRateLimitMiddleware({ unlimitedPaths: [`${this.pathPrefix}/health`] }))

    // Body parsers with size limits to prevent DoS via large payloads
    // 100kb should be sufficient for MCP JSON-RPC requests
    this.app.use(express.json({ limit: '100kb' }))
    // Parse URL-encoded bodies (OAuth token requests use application/x-www-form-urlencoded)
    this.app.use(express.urlencoded({ extended: true, limit: '10kb' }))

    // Request ID middleware - enables distributed tracing
    this.app.use(createRequestIdMiddleware())

    // Request logging middleware
    this.app.use(createRequestLoggerMiddleware())
  }

  /** The resource `${baseUrl}/mcp` is: `oauth.resourceUri`, `${baseUrl}/mcp` unless set. */
  private _mcpResource(): string {
    return this.oauth?.resourceUri ?? `${this.baseUrl}/mcp`
  }

  /**
   * The resource each endpoint's 401 names, so it points at a document the
   * server serves. At the root, `${baseUrl}/mcp`, whose document the OAuth
   * router serves naming `oauth.resourceUri`; under a prefix, the documents
   * served at the origin root: `oauth.resourceUri`, and for the base path
   * `baseUrl` when it is a resource of its own.
   */
  private _challengeResources(): { mcp: string; basePath: string } {
    if (!this.pathPrefix) {
      return { mcp: `${this.baseUrl}/mcp`, basePath: `${this.baseUrl}/mcp` }
    }
    const mcp = this._mcpResource()
    return { mcp, basePath: this._basePathResource ? this.baseUrl : mcp }
  }

  /** The paths the MCP transport answers on. */
  private _mcpPaths(): string[] {
    const prefix = this.pathPrefix
    // Also at the base path (for Claude Desktop compatibility): Claude
    // Desktop expects the MCP endpoint at the base URL, not /mcp subpath.
    return prefix ? [`${prefix}/mcp`, prefix] : ['/mcp']
  }

  /**
   * Whether `path` is one the MCP transport answers on, matched as the
   * router matches it: in any letter case, with or without a trailing slash.
   */
  private _isMcpPath(path: string): boolean {
    const normal = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p).toLowerCase()
    return this._mcpPaths().some((mcpPath) => normal(mcpPath) === normal(path))
  }

  /** Wrap async route handlers to catch errors and forward to error middleware */
  private _asyncHandler(
    fn: (req: Request, res: Response, next: NextFunction) => unknown
  ): (req: Request, res: Response, next: NextFunction) => void {
    return (req: Request, res: Response, next: NextFunction): void => {
      Promise.resolve(fn(req, res, next)).catch(next)
    }
  }

  /** Register all HTTP routes */
  private _registerRoutes(): void {
    const prefix = this.pathPrefix

    // OAuth routes (well-known endpoints, token, register, etc.) -- OAuth mode only.
    //
    // When mounted under a non-empty pathPrefix, the router under the prefix
    // cannot serve the RFC 9728 Protected Resource Metadata endpoints:
    // `.well-known` URIs are origin-scoped (RFC 9728 §3.1). The documents of
    // the resources it accepts, `oauth.resourceUri` and, with
    // `basePathResource`, `${baseUrl}`, are served at the origin root
    // instead; a reverse proxy forwards those paths, or serves the same
    // documents.
    if (this.oauth) {
      const oauthRouter = createOAuthRouter({
        oauth: this.oauth,
        mcpName: this.mcp.name,
        serveProtectedResourceMetadata: this.pathPrefix === '',
        allowPlainHttpEndpoints: this._plainHttpAuthorizationServer
      })
      if (this.pathPrefix) {
        this.app.use(
          createProtectedResourceMetadataRouter({
            oauth: this.oauth,
            mcpName: this.mcp.name,
            resources: [this._mcpResource(), ...(this._basePathResource ? [this.baseUrl] : [])]
          })
        )
      }
      this.app.use(prefix, oauthRouter)
    }

    // Health + cache-stats endpoints
    this.app.use(
      prefix,
      createStatusRouter({
        serviceName: this.mcp.name,
        promptRegistry: this.mcp.promptRegistry
      })
    )

    // MCP transport endpoint — auth runs as a route-scoped middleware so it
    // does not affect oauth-router / health / cache-stats.
    const mcpAuth = createMcpAuthMiddleware({
      oauth: this.oauth,
      accessToken: this.accessToken,
      baseUrl: this.baseUrl,
      pathPrefix: this.pathPrefix,
      challengeResources: this._challengeResources(),
      serviceName: this.mcp.name,
      scopes: this._scopes
    })
    this.app.all(
      this._mcpPaths(),
      mcpAuth,
      this._asyncHandler((req, res) => this._handleMcpRequest(req, res))
    )

    // Opt-in HTTP extensions. Mounted after the built-in OAuth and status
    // routers, so they cannot mask a route those serve, and after the MCP
    // transport route, which answers every request on an MCP path that the
    // global middleware lets through, or passes an error on, so no extension
    // route or middleware answers or observes one. Before the error
    // handlers, so an error an extension route throws reaches them unless the
    // extension's own error middleware answers it first. See docs/guides/10-extensions/extensions-http.md.
    this._applyExtensions()

    this.app.use(authorizationServerUnavailableHandler)

    // Error handling middleware (must be registered last)
    this.app.use((err: Error, req: McpRequest, res: Response, _next: NextFunction) => {
      const refusal = bodyRefusal(err)
      if (refusal) {
        logger.warn('Request body refused', {
          service: this.mcp.name,
          method: req.method,
          path: req.path,
          requestId: req.requestId,
          status: refusal.status,
          error: err.message
        })
        // Only the MCP endpoint speaks JSON-RPC; any other route that was sent a
        // body it cannot parse gets the server's ordinary error body.
        if (this._isMcpPath(req.path)) {
          res.status(refusal.status).json({
            jsonrpc: '2.0',
            id: null,
            error: { code: refusal.code, message: refusal.message }
          })
        } else {
          res.status(refusal.status).json({ error: refusal.plainMessage ?? refusal.message })
        }
        return
      }
      logger.error('Unhandled error', {
        service: this.mcp.name,
        method: req.method,
        path: req.path,
        requestId: req.requestId,
        error: err.message,
        stack: err.stack
      })

      res.status(500).json({
        error: 'Internal server error',
        message: this._isDevelopment ? err.message : undefined
      })
    })
  }

  /**
   * Register opt-in HTTP extensions. Validates `requires` capabilities and
   * mounts each extension's router at `pathPrefix`, after the MCP transport
   * route and before the error handlers. Object insertion order is the
   * mount order; key uniqueness is guaranteed by object semantics.
   *
   * Errors are thrown synchronously so misconfiguration surfaces at boot
   * rather than as a silent missing-route at runtime.
   */
  private _applyExtensions(): void {
    for (const [name, extension] of Object.entries(this._extensions)) {
      if (extension.requires?.includes('oauth') && !this.oauth) {
        throw new Error(`Extension "${name}" requires OAuth, but no OAuthService is configured.`)
      }

      const extRouter = express.Router()
      const result = extension.register({
        name,
        router: extRouter,
        baseUrl: this.baseUrl,
        pathPrefix: this.pathPrefix,
        mcpName: this.mcp.name,
        oauth: this.oauth,
        logger
      })

      // register() may return a Promise; the constructor cannot await it, so
      // we attach a rejection handler that logs+exits. Async registration is
      // supported but its failure mode is "kill the process at boot" — never
      // a half-mounted server.
      if (result instanceof Promise) {
        result.catch((err: Error) => {
          logger.error(`Extension "${name}" failed to register`, {
            service: this.mcp.name,
            extensionName: name,
            error: err.message,
            stack: err.stack
          })
          process.exit(1)
        })
      }

      this.app.use(this.pathPrefix, extRouter)
      logger.info(`Extension "${name}" registered`, {
        service: this.mcp.name,
        extensionName: name
      })
    }
  }

  /** Answer one request on the MCP endpoint, once the auth middleware let it through. */
  private async _handleMcpRequest(req: Request, res: Response): Promise<void> {
    const authReq = req as AuthenticatedMcpRequest
    // A `subscriptions/listen` stream stays open until the server shuts down.
    req.socket.setTimeout(0)
    const method = (req.body as { method?: unknown } | undefined)?.method
    if (typeof method === 'string') {
      logger.info('MCP request', {
        service: this.mcp.name,
        method,
        requestId: authReq.requestId
      })
    }
    await this.mcpHandler.handle(req, res, req.body, {
      token: authReq.requestAccessToken ?? '',
      ...(authReq.principal !== undefined && { principal: authReq.principal }),
      ...(authReq.grantedScopes && { grantedScopes: authReq.grantedScopes })
    })
  }

  /**
   * Build the server for one request with the `createServer` option. With
   * `scopes.filterLists`, a server not filtered by the request's granted
   * scopes would hold operations the middleware let through as unknown, so
   * it is refused. The errors name no scope: a request's reply carries them.
   */
  private _buildServer(request: McpServerRequest): McpServerHandle {
    const server = this.mcp.createServer(request)
    if (!this._scopes?.filterLists) return server
    const filteredBy = grantedScopesOf(server)
    if (!filteredBy) {
      throw new Error(
        "HttpServer scopes.filterLists: the createServer option must pass the request's " +
          'grantedScopes on to createServer, which builds a server holding only what they satisfy.'
      )
    }
    if (!sameScopes(filteredBy, request.grantedScopes ?? [])) {
      throw new Error(
        'HttpServer scopes.filterLists: the createServer option built a server for other scopes ' +
          "than the request grants; pass each request's own grantedScopes on to createServer, " +
          'never a fixed set or a server built for another request.'
      )
    }
    return server
  }

  /**
   * Build one server, as a request would, and close it: a configuration that
   * boot validation or a tool-flow extension refuses throws here. With
   * `scopes.filterLists` it is built for a scope no token grants, so a
   * callback that passes a fixed set of scopes throws here too.
   */
  private async _buildOnce(): Promise<void> {
    const server = this._buildServer({
      transport: 'streamable-http',
      sessionId: undefined as never,
      era: 'modern',
      client: {},
      ...(this._scopes?.filterLists && { grantedScopes: [START_UP_SCOPE] }),
      getAccessToken: async () => {
        throw new Error('No request is being served.')
      }
    })
    await server.close()
  }

  /**
   * Start the server. Rejects, before listening, when the configuration is
   * refused; resolves once the server listens.
   */
  async start(): Promise<void> {
    const toolRegistry = this._scopes?.toolRegistry
    if (this._scopes?.filterLists && toolRegistry && !toolRegistry.getDeclaredScopes) {
      throw new Error(
        'HttpServer scopes.filterLists: scopes.toolRegistry must give getDeclaredScopes(name), ' +
          "a tool's static requiredScopes, to tell which tools a caller is listed; " +
          'pass the ToolRegistry itself.'
      )
    }
    await this._buildOnce()
    const authMode = this.oauth ? 'oauth' : 'token'

    // Don't pass a success callback to app.listen. Express wraps it with
    // `once(callback)` and registers it as `once('error', done)`, which means a
    // bind failure invokes the callback with an error argument — silently
    // mis-firing our "started" log path. Subscribing to 'listening' / 'error'
    // explicitly keeps the two outcomes cleanly separated.
    this.httpServer = this.app.listen(this.port)

    this.httpServer.on('listening', () => {
      const base = `http://localhost:${this.port}${this.pathPrefix}`
      const mcpEndpoint = `${base}/mcp`
      const healthEndpoint = `${base}/health`

      if (logger.canPrintBanner()) {
        const rows: Array<readonly [string, string]> = [
          ['MCP', mcpEndpoint],
          ['Health', healthEndpoint]
        ]
        if (this.oauth) {
          rows.push(['OAuth', `${base}/.well-known/oauth-protected-resource`])
        }
        logger.printBanner({
          name: this.mcp.name,
          version: this.mcp.version,
          readyMs: Math.round(process.uptime() * 1000),
          rows
        })
      } else {
        logger.info(`${this.mcp.name} (Streamable HTTP, ${authMode}) started`, {
          service: this.mcp.name,
          port: this.port,
          authMode,
          mcpEndpoint,
          healthEndpoint
        })
      }
    })

    // Without this handler, a bind failure (EADDRINUSE, EACCES, …) raises
    // an unhandled 'error' event on the net.Server and Node exits the process
    // silently — no log line, no Sentry report. That makes a port-conflicted
    // prod container indistinguishable from "never started" in Loki/Grafana.
    this.httpServer.on('error', (err: NodeJS.ErrnoException) => {
      void this._handleListenError(err)
    })

    process.on('SIGTERM', () => {
      void this._shutdown()
    })
    process.on('SIGINT', () => {
      void this._shutdown()
    })

    await new Promise<void>((resolve) => this.httpServer!.once('listening', () => resolve()))
  }

  private async _handleListenError(err: NodeJS.ErrnoException): Promise<void> {
    const hint = hintForError(err)
    const suffix = hint ? ` — ${hint}` : ''
    logger.error(`HTTP server failed to bind on port ${this.port}: ${err.message}${suffix}`, {
      service: this.mcp.name,
      port: this.port,
      code: err.code,
      syscall: err.syscall,
      stack: err.stack,
      ...(hint && { hint })
    })

    if (isErrorTrackingEnabled()) {
      captureException(err, {
        tags: {
          'error.category': ErrorCategory.INTERNAL,
          'startup.phase': 'http_listen',
          'error.code': err.code ?? 'unknown'
        },
        extra: {
          port: this.port,
          service: this.mcp.name,
          syscall: err.syscall
        },
        level: 'fatal'
      })
      // Bounded wait so a wedged Sentry transport can't hang a prod restart loop.
      await flushErrorTracking(2000).catch(() => false)
    }

    process.exit(1)
  }

  /** Graceful shutdown */
  private async _shutdown(): Promise<void> {
    logger.info('Shutting down...', { service: this.mcp.name })

    // Ends every exchange in flight, and each open subscriptions/listen stream gracefully.
    await this.mcpHandler.close().catch((err: Error) => {
      logger.error('Error closing the MCP endpoint', { service: this.mcp.name, error: err.message })
    })

    // Flush and close tracing
    await flushTracing()
    await closeTracing()

    // Close HTTP server
    if (this.httpServer) {
      this.httpServer.close()
    }

    process.exit(0)
  }
}

const START_UP_SCOPE = 'mcp-rune:start-up-check'

function sameScopes(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a)
  const right = new Set(b)
  return left.size === right.size && [...left].every((scope) => right.has(scope))
}
